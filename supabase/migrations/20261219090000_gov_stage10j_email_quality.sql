-- =============================================================================
-- Stage 10j: email quality (found in the first live send)
--
--   1. Clearer content. "Approval waiting" emails say who asked, what for, the
--      type, amount, step and the decide-by date. Decision emails say who
--      decided and why. Supplier-incident emails say what the decision means
--      for day-to-day work. Every email carries the organisation's name
--      (added by the gov-notify job).
--   2. One person, one email per request. Someone who approved an earlier
--      level cannot decide a later one (gov.decide_approval), so they are no
--      longer emailed about it; multi-level subjects say "level n of m".
--   3. No stale emails. Before each send run, gov.next_email_batch skips
--      emails that no longer apply (the approval was decided or moved on, the
--      incident was reversed) and notification emails more than 3 days old
--      (14 days for invitations and other direct emails). Skipped emails keep
--      the reason, and the in-app notification is unaffected.
-- =============================================================================

alter table gov.email_outbox
  add column if not exists kind text,
  add column if not exists context jsonb,
  add column if not exists skipped_at timestamptz,
  add column if not exists skipped_reason text;

drop index if exists gov.email_outbox_unsent;
create index email_outbox_unsent on gov.email_outbox (created_at) where sent_at is null and skipped_at is null;

-- A person's name as colleagues see it: their full name, else the part of
-- their email before the @.
create function gov.person_name(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select coalesce(nullif(btrim(u.raw_user_meta_data ->> 'full_name'), ''), split_part(u.email::text, '@', 1))
                     from auth.users u where u.id = p_user), 'Someone');
$$;

-- -----------------------------------------------------------------------------
-- gov.notify gains p_skip_users (people to leave out) and p_context (what the
-- email is about, so a stale one can be skipped).
-- -----------------------------------------------------------------------------
drop function gov.notify(uuid, gov.member_role[], uuid[], text, text, text, text, boolean, uuid);
create function gov.notify(
  p_tenant uuid, p_roles gov.member_role[], p_users uuid[], p_kind text, p_title text,
  p_body text default '', p_link text default null, p_email boolean default false, p_skip uuid default null,
  p_skip_users uuid[] default null, p_context jsonb default null
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  n integer := 0;
  r record;
begin
  for r in
    select distinct x.user_id from (
      select m.user_id from gov.memberships m where m.tenant_id = p_tenant and m.role = any (coalesce(p_roles, '{}'))
      union
      select d.to_user from gov.delegations d
        join gov.memberships m on m.tenant_id = d.tenant_id and m.user_id = d.from_user and m.role = d.role
        where d.tenant_id = p_tenant and d.role = any (coalesce(p_roles, '{}')) and now() between d.starts_at and d.ends_at
      union
      select u from unnest(coalesce(p_users, '{}')) u
        where exists (select 1 from gov.memberships m where m.tenant_id = p_tenant and m.user_id = u)
    ) x
    where x.user_id is distinct from p_skip
      and not (x.user_id = any (coalesce(p_skip_users, '{}')))
  loop
    insert into gov.notifications (tenant_id, user_id, kind, title, body, link)
    values (p_tenant, r.user_id, p_kind, p_title, coalesce(p_body, ''), p_link);
    if p_email then
      insert into gov.email_outbox (tenant_id, to_email, subject, body, link, kind, context)
      select p_tenant, u.email, p_title, coalesce(p_body, ''), p_link, p_kind, p_context
        from auth.users u where u.id = r.user_id and u.email is not null;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- -----------------------------------------------------------------------------
-- Approval emails
-- -----------------------------------------------------------------------------
create function gov.approval_type_label(p_type text)
returns text language sql immutable set search_path = '' as $$
  select case p_type
    when 'sow_version' then 'SOW version'
    when 'rfx_publish' then 'Publish a sourcing event'
    when 'other' then 'Other'
    else upper(left(replace(p_type, '_', ' '), 1)) || substr(replace(p_type, '_', ' '), 2)
  end;
$$;

create or replace function gov.approval_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  total integer := coalesce(array_length(new.levels, 1), 1);
  earlier uuid[];
  body text;
  who text;
begin
  if new.status = 'pending' and (tg_op = 'INSERT' or new.level <> old.level or new.approver_role <> old.approver_role) then
    -- People who approved an earlier level cannot decide this one.
    select coalesce(array_agg(distinct s.decided_by), '{}') into earlier
      from gov.approval_steps s where s.request_id = new.id and s.payload_hash = new.payload_hash;
    body := gov.person_name(new.requested_by) || ' asked for your approval.' || E'\n\n'
      || 'What: ' || new.title || E'\n'
      || 'Type: ' || gov.approval_type_label(new.action_type) || E'\n'
      || case when new.amount is not null then 'Amount: £' || to_char(new.amount, 'FM999,999,990.00') || E'\n' else '' end
      || case when total > 1 then 'Step: level ' || new.level || ' of ' || total
           || case when new.level > 1 then ' (earlier levels are approved)' else '' end || E'\n' else '' end
      || case when new.due_at is not null then 'Decide by: ' || to_char(new.due_at at time zone 'Europe/London', 'FMDD Mon YYYY, HH24:MI') || E'\n' else '' end
      || E'\nYou approve the exact version shown. If it changes afterwards, it comes back for approval.';
    perform gov.notify(new.tenant_id, array[new.approver_role], null, 'approval_waiting',
      'Approval waiting' || case when total > 1 then ' (level ' || new.level || ' of ' || total || ')' else '' end || ': ' || new.title,
      body, '/app/approvals/' || new.id, true, new.requested_by,
      p_skip_users => earlier,
      p_context => jsonb_build_object('approval_id', new.id, 'status', 'pending', 'level', new.level, 'payload_hash', new.payload_hash));
  elsif tg_op = 'UPDATE' and new.status <> old.status and new.status in ('approved', 'rejected', 'changes_requested', 'invalidated') then
    who := gov.person_name(new.decided_by);
    body := case new.status
        when 'approved' then who || ' approved your request.'
        when 'rejected' then who || ' rejected your request.'
        when 'changes_requested' then who || ' asked for changes to your request.'
        else 'The request changed after it was raised, so earlier approvals no longer count. It has been sent for approval again.'
      end
      || E'\n\nWhat: ' || new.title
      || case when new.status <> 'invalidated' and coalesce(btrim(new.decision_note), '') <> '' then E'\nReason: ' || new.decision_note else '' end;
    perform gov.notify(new.tenant_id, null, array[new.requested_by],
      'approval_' || new.status, initcap(replace(new.status::text, '_', ' ')) || ': ' || new.title,
      body, '/app/approvals/' || new.id, new.status <> 'approved',
      p_context => jsonb_build_object('approval_id', new.id, 'status', new.status));
  end if;
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Supplier-incident decision emails
-- -----------------------------------------------------------------------------
create or replace function gov.apply_incident_decision(p_incident uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  i gov.supplier_incidents;
  s gov.suppliers;
  owners uuid[];
  affected integer;
  meaning text;
  outcome text;
begin
  select * into i from gov.supplier_incidents where id = p_incident for update;
  select * into s from gov.suppliers where id = i.supplier_id for update;
  perform set_config('gov.deciding', 'on', true);
  update gov.supplier_incidents set status = 'decided', previous_control = s.control_status, notified_at = now() where id = i.id;
  if i.decision in ('monitor', 'restrict', 'suspend') then
    update gov.suppliers set control_status = case i.decision when 'monitor' then 'monitor' when 'restrict' then 'restricted' else 'suspended' end,
           control_incident_id = i.id where id = s.id;
  end if;
  perform gov.incident_step(i.id, 'decided', i.decision || ': ' || coalesce(i.decision_reason, ''));
  -- Notify every affected engagement owner (several business units each hear).
  select coalesce(array_agg(distinct (x ->> 'owner_user')::uuid), '{}'), count(*) into owners, affected
    from jsonb_array_elements(coalesce(i.impact -> 'engagements', '[]')) x where x ->> 'owner_user' is not null;
  outcome := case i.decision when 'monitor' then 'to be monitored' when 'restrict' then 'restricted' when 'suspend' then 'suspended'
                             when 'step_in' then 'step-in' else 'exit' end;
  meaning := case i.decision
    when 'monitor' then 'Work carries on as normal. The supplier is marked for closer monitoring.'
    when 'restrict' then 'No new work orders can be issued to this supplier, and its new invoices are held for risk and compliance review. Existing work carries on.'
    when 'suspend' then 'No new work orders or awards for this supplier, and its new invoices are held for risk and compliance review.'
    when 'step_in' then 'Step-in under the contract has been decided. Follow the incident''s plan in Collabov.'
    else 'Exit from this supplier has been decided. Follow the incident''s plan in Collabov.'
  end;
  perform gov.notify(i.tenant_id, array['vendor_lead', 'risk_compliance']::gov.member_role[], owners, 'supplier_incident',
    'Supplier decision: ' || s.name || ' ' || outcome || ' (' || i.ref || ')',
    'Decision: ' || initcap(replace(i.decision, '_', ' ')) || '. ' || meaning || E'\n\n'
      || 'Incident: ' || coalesce(i.ref || ' ', '') || i.title || E'\n'
      || case when coalesce(btrim(i.decision_reason), '') <> '' then 'Reason: ' || i.decision_reason || E'\n' else '' end
      || case when auth.uid() is not null then 'Confirmed by: ' || gov.person_name(auth.uid()) || E'\n' else '' end
      || case when affected > 0 then 'Engagements affected: ' || affected || E'\n' else '' end,
    '/app/incidents/' || i.id, true,
    p_context => jsonb_build_object('incident_id', i.id));
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- The send job's batch: skip what no longer applies, then claim the rest.
-- -----------------------------------------------------------------------------
create function gov.next_email_batch(p_limit integer default 50)
returns table (id uuid, to_email text, subject text, body text, link text, organisation text)
language plpgsql security definer set search_path = '' as $$
begin
  update gov.email_outbox o set skipped_at = now(), skipped_reason = r.reason
    from (
      select e.id, case
        when e.context ? 'approval_id' and not exists (
               select 1 from gov.approval_requests a where a.id = (e.context ->> 'approval_id')::uuid
                  and a.status::text = coalesce(e.context ->> 'status', 'pending')
                  and (e.context ->> 'level' is null or a.level = (e.context ->> 'level')::integer)
                  and (e.context ->> 'payload_hash' is null or a.payload_hash = e.context ->> 'payload_hash'))
          then 'The approval is no longer at this step'
        when e.context ? 'incident_id' and exists (
               select 1 from gov.supplier_incidents x where x.id = (e.context ->> 'incident_id')::uuid and x.status in ('reversal_pending', 'reversed'))
          then 'The incident decision is being reversed'
        when e.kind is not null and e.created_at < now() - interval '3 days' then 'More than 3 days old'
        when e.kind is null and e.created_at < now() - interval '14 days' then 'More than 14 days old'
      end as reason
      from gov.email_outbox e
      where e.sent_at is null and e.skipped_at is null and e.attempts < 5
    ) r
   where o.id = r.id and r.reason is not null;

  return query
  with claimed as (
    update gov.email_outbox o set attempts = o.attempts + 1
     where o.id in (select e.id from gov.email_outbox e
                     where e.sent_at is null and e.skipped_at is null and e.attempts < 5
                     order by e.created_at limit p_limit for update skip locked)
    returning o.id, o.to_email, o.subject, o.body, o.link, o.tenant_id, o.created_at
  )
  select c.id, c.to_email, c.subject, c.body, c.link, t.name
    from claimed c left join gov.tenants t on t.id = c.tenant_id
   order by c.created_at;
end;
$$;

-- Health counts only emails that are still meant to go.
create or replace function gov.health()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  email_age numeric;
  extraction_stuck integer;
begin
  select extract(epoch from now() - min(created_at)) / 60 into email_age
    from gov.email_outbox where sent_at is null and skipped_at is null and attempts < 5;
  select count(*) into extraction_stuck from gov.documents
   where extraction_status in ('queued', 'running') and created_at < now() - interval '30 minutes';
  return jsonb_build_object(
    'status', case when coalesce(email_age, 0) > 15 or extraction_stuck > 0 then 'degraded' else 'ok' end,
    'time', now(),
    'database', 'ok',
    'email_queue_oldest_minutes', round(coalesce(email_age, 0), 1),
    'extraction_stuck', extraction_stuck);
end;
$$;

revoke all on function gov.notify(uuid, gov.member_role[], uuid[], text, text, text, text, boolean, uuid, uuid[], jsonb),
  gov.person_name(uuid), gov.approval_type_label(text), gov.next_email_batch(integer) from public;
grant execute on function gov.notify(uuid, gov.member_role[], uuid[], text, text, text, text, boolean, uuid, uuid[], jsonb),
  gov.person_name(uuid), gov.approval_type_label(text), gov.next_email_batch(integer) to service_role;
