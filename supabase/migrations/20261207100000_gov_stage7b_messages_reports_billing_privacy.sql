-- Stage 7b: communications (P1.21), reports and exports (P1.23), billing
-- (P1.25), privacy, moderation and support access (P1.26).

-- =============================================================================
-- P1.21 Communications
-- =============================================================================

create sequence gov.thread_seq;

-- M25-R01: direct, group, operational (attached to a record), internal note
-- (customer only) and assistant threads. Threads always belong to the
-- customer organisation; the supplier sees the ones shared on an engagement.
create table gov.threads (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  kind text not null check (kind in ('direct', 'group', 'operational', 'internal', 'assistant')),
  title text not null check (length(btrim(title)) between 2 and 200),
  -- M25-R02: the record the discussion is about.
  entity text check (entity is null or entity in ('exception', 'obligation', 'work_item', 'change', 'invoice', 'dispute', 'engagement', 'supplier', 'demand')),
  entity_id uuid,
  engagement_id uuid references gov.engagements (id) on delete set null,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_side text not null default 'customer' check (created_side in ('customer', 'supplier')),
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  check ((entity is null) = (entity_id is null))
);
create index threads_tenant on gov.threads (tenant_id, last_message_at desc);
create index threads_entity on gov.threads (entity, entity_id);
create index threads_engagement on gov.threads (engagement_id);

create table gov.thread_participants (
  thread_id uuid not null references gov.threads (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  side text not null check (side in ('customer', 'supplier')),
  added_at timestamptz not null default now(),
  primary key (thread_id, user_id)
);

create table gov.messages (
  id uuid primary key default gen_random_uuid(),
  thread_id uuid not null references gov.threads (id) on delete cascade,
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  author_id uuid references auth.users (id) on delete set null,
  author_side text not null check (author_side in ('customer', 'supplier')),
  author_erased boolean not null default false,
  body text not null check (length(btrim(body)) between 1 and 10000),
  mentions uuid[] not null default '{}',
  ai_drafted boolean not null default false,   -- an AI draft a person reviewed and sent
  created_at timestamptz not null default now()
);
create index messages_thread on gov.messages (thread_id, created_at);
create index messages_author on gov.messages (author_id);

-- Supplier-visible: shared operational, direct and group threads on an
-- engagement the supplier organisation is a party to. Internal notes and
-- assistant threads never are.
-- A thread on an exception reaches the supplier only if the exception is shared.
create function gov.thread_shared(p_thread uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select t.entity is distinct from 'exception' or exists (select 1 from gov.exceptions x where x.id = t.entity_id and x.shared_with_supplier)
  from gov.threads t where t.id = p_thread;
$$;

create function gov.thread_side(p_thread uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when gov.is_member(t.tenant_id) then 'customer'
    when t.kind in ('operational', 'direct', 'group') and t.engagement_id is not null and gov.is_supplier_party(t.engagement_id)
         and gov.thread_shared(t.id) then 'supplier'
  end
  from gov.threads t where t.id = p_thread;
$$;

create function gov.can_see_thread(p_thread uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case gov.thread_side(t.id)
      when 'customer' then
        case t.kind
          when 'assistant' then t.created_by = auth.uid()
          when 'operational' then true
          when 'internal' then true
          else exists (select 1 from gov.thread_participants p where p.thread_id = t.id and p.user_id = auth.uid())
               or gov.has_role(t.tenant_id, array['org_admin']::gov.member_role[])
        end
      when 'supplier' then
        t.kind = 'operational' or exists (select 1 from gov.thread_participants p where p.thread_id = t.id and p.user_id = auth.uid())
      else false
    end
    from gov.threads t where t.id = p_thread), false);
$$;

-- Who may be told about (or mentioned in) a thread.
create function gov.user_can_see_thread(p_thread uuid, p_user uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  t gov.threads;
  st uuid;
begin
  select * into t from gov.threads where id = p_thread;
  if exists (select 1 from gov.memberships m where m.tenant_id = t.tenant_id and m.user_id = p_user) then
    return t.kind <> 'assistant' or t.created_by = p_user;
  end if;
  if t.kind not in ('operational', 'direct', 'group') or t.engagement_id is null then
    return false;
  end if;
  st := gov.engagement_supplier_tenant(t.engagement_id);
  return st is not null and gov.thread_shared(t.id) and exists (select 1 from gov.memberships m where m.tenant_id = st and m.user_id = p_user)
         and (t.kind = 'operational' or exists (select 1 from gov.thread_participants p where p.thread_id = t.id and p.user_id = p_user));
end;
$$;

create function gov.thread_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if coalesce(current_setting('gov.deciding', true), '') <> 'on' then
      raise exception 'Start a thread with start_thread' using errcode = 'insufficient_privilege';
    end if;
    new.ref := coalesce(new.ref, 'TH-' || lpad(nextval('gov.thread_seq')::text, 4, '0'));
  elsif (new.kind, new.tenant_id, new.engagement_id, new.entity, new.entity_id) is distinct from
        (old.kind, old.tenant_id, old.engagement_id, old.entity, old.entity_id) then
    raise exception 'A thread''s type and record cannot change' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger threads_rules before insert or update on gov.threads for each row execute function gov.thread_rules();

-- Posting goes through post_message so the side, mentions and tasks are right.
create function gov.message_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' and coalesce(current_setting('gov.deciding', true), '') <> 'on' then
    raise exception 'Send messages with post_message' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' and coalesce(current_setting('gov.deciding', true), '') <> 'on' then
    raise exception 'Messages are on the record and cannot be edited' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger messages_rules before insert or update on gov.messages for each row execute function gov.message_rules();

-- The engagement a linked record belongs to (so the supplier can see it).
create function gov.record_engagement(p_entity text, p_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select case p_entity
    when 'engagement' then p_id
    when 'exception' then (select engagement_id from gov.exceptions where id = p_id)
    when 'work_item' then (select engagement_id from gov.work_items where id = p_id)
  end;
$$;

create function gov.record_tenant(p_entity text, p_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select case p_entity
    when 'engagement' then (select tenant_id from gov.engagements where id = p_id)
    when 'exception' then (select tenant_id from gov.exceptions where id = p_id)
    when 'work_item' then (select tenant_id from gov.work_items where id = p_id)
    when 'obligation' then (select tenant_id from gov.extracted_items where id = p_id)
    when 'supplier' then (select tenant_id from gov.suppliers where id = p_id)
    when 'demand' then (select tenant_id from gov.demands where id = p_id)
  end;
$$;

create function gov.post_message(p_thread uuid, p_body text, p_mentions uuid[] default '{}', p_ai_drafted boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  t gov.threads;
  side text;
  msg uuid;
  u uuid;
  st uuid;
  link text;
  told uuid[];
begin
  select * into t from gov.threads where id = p_thread for update;
  if t.id is null or not gov.can_see_thread(p_thread) then
    raise exception 'Thread not found' using errcode = 'no_data_found';
  end if;
  side := gov.thread_side(p_thread);
  if side = 'customer' and gov.has_role(t.tenant_id, array['viewer']::gov.member_role[])
     and not gov.has_role(t.tenant_id, array['org_admin', 'vendor_lead', 'contract_manager', 'legal', 'finance', 'risk_compliance', 'engagement_owner', 'procurement']::gov.member_role[]) then
    raise exception 'Viewers cannot post messages' using errcode = 'insufficient_privilege';
  end if;
  if t.kind in ('direct', 'group') and not exists (select 1 from gov.thread_participants p where p.thread_id = t.id and p.user_id = auth.uid()) then
    raise exception 'Only participants post in this thread' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(btrim(p_body), '') = '' then
    raise exception 'Write a message' using errcode = 'check_violation';
  end if;
  -- M25-R03: everyone mentioned must be able to see the thread.
  foreach u in array coalesce(p_mentions, '{}') loop
    if not gov.user_can_see_thread(t.id, u) then
      raise exception 'Someone you mentioned cannot see this thread' using errcode = 'check_violation';
    end if;
  end loop;

  perform set_config('gov.deciding', 'on', true);
  insert into gov.messages (thread_id, tenant_id, author_id, author_side, body, mentions, ai_drafted)
  values (t.id, t.tenant_id, auth.uid(), side, btrim(p_body), coalesce(p_mentions, '{}'), coalesce(p_ai_drafted, false))
  returning id into msg;
  update gov.threads set last_message_at = now() where id = t.id;
  perform set_config('gov.deciding', 'off', true);

  -- Mentions become tasks with a link to the message.
  st := gov.engagement_supplier_tenant(t.engagement_id);
  foreach u in array coalesce(p_mentions, '{}') loop
    if u = auth.uid() then continue; end if;
    if exists (select 1 from gov.memberships m where m.tenant_id = t.tenant_id and m.user_id = u) then
      link := '/app/messages/' || t.id || '#' || msg;
      insert into gov.tasks (tenant_id, user_id, title, link, source, source_id, created_by)
      values (t.tenant_id, u, left('Reply to a mention in ' || t.title, 300), link, 'mention', msg, auth.uid());
      perform gov.notify(t.tenant_id, null, array[u], 'mention', 'You were mentioned in ' || t.title, left(p_body, 280), link);
    else
      link := '/app/messages/' || t.id || '#' || msg;
      insert into gov.tasks (tenant_id, user_id, title, link, source, source_id, created_by)
      values (st, u, left('Reply to a mention in ' || t.title, 300), link, 'mention', msg, auth.uid());
      perform gov.notify(st, null, array[u], 'mention', 'You were mentioned in ' || t.title, left(p_body, 280), link);
    end if;
    told := told || u;
  end loop;

  -- Other participants get an in-app notice; email arrives as a digest (M25-R05).
  for u in select p.user_id from gov.thread_participants p where p.thread_id = t.id and p.user_id <> auth.uid()
           and not (p.user_id = any (coalesce(told, '{}'))) loop
    if exists (select 1 from gov.memberships m where m.tenant_id = t.tenant_id and m.user_id = u) then
      perform gov.notify(t.tenant_id, null, array[u], 'message', 'New message in ' || t.title, left(p_body, 280), '/app/messages/' || t.id);
    elsif st is not null and gov.user_can_see_thread(t.id, u) then
      perform gov.notify(st, null, array[u], 'message', 'New message in ' || t.title, left(p_body, 280), '/app/messages/' || t.id);
    end if;
  end loop;
  return msg;
end;
$$;

-- Start a thread and post its first message.
create function gov.start_thread(p_tenant uuid, p_kind text, p_title text, p_body text,
                                 p_entity text default null, p_entity_id uuid default null,
                                 p_engagement uuid default null, p_participants uuid[] default '{}')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  side text;
  eng uuid := p_engagement;
  st uuid;
  th uuid;
  u uuid;
begin
  if p_kind not in ('direct', 'group', 'operational', 'internal', 'assistant') then
    raise exception 'Unknown thread type' using errcode = 'check_violation';
  end if;
  if p_entity is not null then
    if gov.record_tenant(p_entity, p_entity_id) is distinct from p_tenant
       and p_entity not in ('change', 'invoice', 'dispute') then
      raise exception 'Linked record not found' using errcode = 'no_data_found';
    end if;
    eng := coalesce(eng, gov.record_engagement(p_entity, p_entity_id));
  end if;
  if eng is not null and not exists (select 1 from gov.engagements e where e.id = eng and e.tenant_id = p_tenant) then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  if gov.is_member(p_tenant) then
    side := 'customer';
  elsif eng is not null and gov.is_supplier_party(eng) then
    side := 'supplier';
  else
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  if side = 'supplier' and p_kind in ('internal', 'assistant') then
    raise exception 'Internal notes are for the customer only' using errcode = 'insufficient_privilege';
  end if;
  if p_kind = 'operational' and p_entity is null and eng is null then
    raise exception 'An operational thread is attached to a record' using errcode = 'check_violation';
  end if;
  st := gov.engagement_supplier_tenant(eng);

  perform set_config('gov.deciding', 'on', true);
  insert into gov.threads (tenant_id, kind, title, entity, entity_id, engagement_id, created_side)
  values (p_tenant, p_kind, btrim(p_title), p_entity, p_entity_id, case when p_kind in ('internal', 'assistant') and side = 'customer' then eng else eng end, side)
  returning id into th;
  insert into gov.thread_participants (thread_id, user_id, side) values (th, auth.uid(), side);
  foreach u in array coalesce(p_participants, '{}') loop
    continue when u = auth.uid();
    if exists (select 1 from gov.memberships m where m.tenant_id = p_tenant and m.user_id = u) then
      insert into gov.thread_participants (thread_id, user_id, side) values (th, u, 'customer') on conflict do nothing;
    elsif p_kind in ('direct', 'group', 'operational') and st is not null
          and exists (select 1 from gov.memberships m where m.tenant_id = st and m.user_id = u) then
      insert into gov.thread_participants (thread_id, user_id, side) values (th, u, 'supplier') on conflict do nothing;
    else
      raise exception 'Everyone in a thread must belong to your organisation or the engagement''s supplier' using errcode = 'check_violation';
    end if;
  end loop;
  if p_kind = 'direct' and (select count(*) from gov.thread_participants where thread_id = th) <> 2 then
    raise exception 'A direct thread has exactly two people' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'off', true);
  perform gov.post_message(th, p_body, '{}');
  return th;
end;
$$;

-- M25-R04: a supplier user who lost access shows as 'former supplier user'.
create function gov.message_author_name(p_message uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when m.author_erased or m.author_id is null then 'Erased user'
    when m.author_side = 'supplier' and not exists (
      select 1 from gov.memberships x where x.user_id = m.author_id and x.tenant_id = gov.engagement_supplier_tenant(t.engagement_id))
      then 'Former supplier user'
    when m.author_side = 'customer' and not exists (select 1 from gov.memberships x where x.user_id = m.author_id and x.tenant_id = t.tenant_id)
      then 'Former colleague'
    else coalesce((select coalesce(nullif(to_jsonb(u) -> 'raw_user_meta_data' ->> 'full_name', ''), split_part(u.email::text, '@', 1))
                   from auth.users u where u.id = m.author_id), 'Unknown')
  end
  from gov.messages m join gov.threads t on t.id = m.thread_id where m.id = p_message;
$$;

create function gov.thread_messages(p_thread uuid)
returns table (id uuid, author_id uuid, author_name text, author_side text, body text, mentions uuid[], ai_drafted boolean, created_at timestamptz, mine boolean)
language sql stable security definer set search_path = '' as $$
  select m.id,
         case when gov.message_author_name(m.id) in ('Former supplier user', 'Former colleague', 'Erased user') then null else m.author_id end,
         gov.message_author_name(m.id), m.author_side, m.body, m.mentions, m.ai_drafted, m.created_at, m.author_id = auth.uid()
  from gov.messages m
  where m.thread_id = p_thread and gov.can_see_thread(p_thread)
  order by m.created_at;
$$;

-- Threads for a workspace: a customer sees its own; a supplier sees threads
-- shared on its engagements.
create function gov.inbox_threads(p_tenant uuid)
returns table (id uuid, ref text, kind text, title text, entity text, entity_id uuid, engagement_id uuid, engagement text,
               customer text, last_message_at timestamptz, last_body text, last_author text, messages integer)
language sql stable security definer set search_path = '' as $$
  select t.id, t.ref, t.kind, t.title, t.entity, t.entity_id, t.engagement_id, e.ref || ' ' || e.title, ct.name,
         t.last_message_at, lm.body, lm.author_name, (select count(*)::int from gov.messages m where m.thread_id = t.id)
  from gov.threads t
  join gov.tenants ct on ct.id = t.tenant_id
  left join gov.engagements e on e.id = t.engagement_id
  left join lateral (select m.body, gov.message_author_name(m.id) author_name from gov.messages m where m.thread_id = t.id
                     order by m.created_at desc limit 1) lm on true
  where gov.is_member(p_tenant) and gov.can_see_thread(t.id)
    and (t.tenant_id = p_tenant or gov.engagement_supplier_tenant(t.engagement_id) = p_tenant)
  order by t.last_message_at desc
  limit 300;
$$;

-- People who can be added to or mentioned in a thread, with their side.
create function gov.thread_people(p_thread uuid)
returns table (user_id uuid, name text, side text)
language sql stable security definer set search_path = '' as $$
  with t as (select * from gov.threads where id = p_thread and gov.can_see_thread(p_thread)),
  people as (
    select distinct m.user_id, 'customer'::text side from gov.memberships m, t where m.tenant_id = t.tenant_id
    union
    select distinct m.user_id, 'supplier' from gov.memberships m, t
    where t.kind in ('operational', 'direct', 'group') and m.tenant_id = gov.engagement_supplier_tenant(t.engagement_id)
  )
  select p.user_id, coalesce(nullif(to_jsonb(u) -> 'raw_user_meta_data' ->> 'full_name', ''), split_part(u.email::text, '@', 1)), p.side
  from people p join auth.users u on u.id = p.user_id, t
  where gov.user_can_see_thread(t.id, p.user_id)
  order by 3, 2;
$$;

-- Who would receive a message, shown before sending.
create function gov.thread_recipients(p_thread uuid)
returns table (name text, side text)
language sql stable security definer set search_path = '' as $$
  select p.name, p.side from gov.thread_people(p_thread) p
  join gov.threads t on t.id = p_thread
  where t.kind in ('operational', 'internal') or exists (select 1 from gov.thread_participants x where x.thread_id = p_thread and x.user_id = p.user_id);
$$;

-- =============================================================================
-- P1.23 Reports and exports
-- =============================================================================

-- M27-R02: each metric with its formula, sources, inclusion rules and refresh.
create function gov.report_definitions()
returns table (key text, name text, formula text, sources text, inclusion text, refresh text, by_engagement boolean)
language sql immutable set search_path = '' as $$
  values
  ('obligations_due', 'Obligations due and overdue',
   'Each active obligation with its due date; overdue = due date before today and not closed',
   'Confirmed contract items of kind obligation (key date, owner, document)', 'Active obligations with a due date in the period, or overdue now', 'Live', false),
  ('key_dates', 'Key dates and renewal pipeline',
   'Each key date with its action-by date = key date − notice days − buffer days',
   'Confirmed contract key dates', 'Active key dates falling in the period', 'Live', false),
  ('exceptions_ageing', 'Exceptions ageing',
   'Open exceptions counted by severity and age band (0–5, 6–15, 16+ days since raised)',
   'Exceptions (status, severity, raised date)', 'Exceptions open at the end of the period', 'Live', false),
  ('sla_results', 'SLA results by engagement',
   'Each measurement: result against target → met, breached or not calculable',
   'SLA measurements and definitions', 'Measurements whose period starts in the period', 'When a service report is processed', true),
  ('evidence_completeness', 'Evidence completeness',
   'Evidence items accepted as evidence ÷ evidence requested, per engagement and period',
   'Evidence requests (due in period, not cancelled) and the evidence submitted against them', 'Requests due in the period', 'Live', true),
  ('approvals_cycle', 'Approvals cycle time',
   'Average and longest hours from request to decision, by action type',
   'Approval requests (created and decided time)', 'Requests decided in the period', 'Live', false),
  ('supplier_list', 'Suppliers and participation',
   'Each supplier with status, risk tier and whether it takes part in Collabov',
   'Suppliers', 'All suppliers not offboarded', 'Live', false);
$$;

-- Report rows plus coverage and freshness shown at the top.
create function gov.run_report(p_tenant uuid, p_key text, p_from date default null, p_to date default null, p_engagement uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  d record;
  f date := coalesce(p_from, date_trunc('month', gov.today())::date);
  t date := coalesce(p_to, gov.today());
  rws jsonb;
  total integer;
  with_data integer;
  fresh timestamptz;
begin
  if not (gov.is_member(p_tenant) or gov.support_read(p_tenant)) then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into d from gov.report_definitions() r where r.key = p_key;
  if d.key is null then
    raise exception 'Unknown report' using errcode = 'invalid_parameter_value';
  end if;
  if t < f then
    raise exception 'The period ends before it starts' using errcode = 'check_violation';
  end if;

  if p_key = 'obligations_due' then
    select coalesce(jsonb_agg(jsonb_build_object('obligation', i.label, 'document', doc.title, 'owner', gov.user_label(i.owner_user),
             'due', i.key_date, 'overdue', i.key_date < gov.today()) order by i.key_date), '[]'), max(i.activated_at)
      into rws, fresh
    from gov.extracted_items i join gov.documents doc on doc.id = i.document_id
    where i.tenant_id = p_tenant and i.kind = 'obligation' and i.status = 'active' and i.key_date is not null
      and (i.key_date between f and t or i.key_date < gov.today());
  elsif p_key = 'key_dates' then
    select coalesce(jsonb_agg(jsonb_build_object('key_date', i.label, 'document', doc.title, 'date', i.key_date, 'action_by', i.action_by,
             'owner', gov.user_label(i.owner_user)) order by i.key_date), '[]'), max(i.activated_at)
      into rws, fresh
    from gov.extracted_items i join gov.documents doc on doc.id = i.document_id
    where i.tenant_id = p_tenant and i.status = 'active' and i.key_date between f and t;
  elsif p_key = 'exceptions_ageing' then
    select coalesce(jsonb_agg(jsonb_build_object('severity', x.severity, 'age_band', x.band, 'open', x.n) order by x.sev_order, x.band), '[]'), max(x.latest)
      into rws, fresh
    from (select e.severity, case when t - e.created_at::date <= 5 then '0-5' when t - e.created_at::date <= 15 then '6-15' else '16+' end band,
                 count(*) n, max(e.created_at) latest,
                 array_position(array['critical', 'high', 'medium', 'low'], e.severity) sev_order
          from gov.exceptions e
          where e.tenant_id = p_tenant and e.created_at::date <= t
            and (e.status not in ('closed', 'waived', 'resolved') or e.closed_at::date > t)
          group by 1, 2, 5) x;
  elsif p_key = 'sla_results' then
    select coalesce(jsonb_agg(jsonb_build_object('engagement', e.ref || ' ' || e.title, 'sla', sd.name, 'period', m.period_start,
             'target', sd.target, 'result', m.result, 'unit', sd.unit, 'outcome', m.outcome) order by e.ref, sd.name, m.period_start), '[]'),
           max(m.calculated_at)
      into rws, fresh
    from gov.sla_measurements m join gov.sla_definitions sd on sd.id = m.definition_id join gov.engagements e on e.id = m.engagement_id
    where m.tenant_id = p_tenant and m.period_start between f and t and (p_engagement is null or m.engagement_id = p_engagement);
    select count(*), count(*) filter (where exists (select 1 from gov.sla_measurements m where m.engagement_id = e.id and m.period_start between f and t))
      into total, with_data
    from gov.engagements e where e.tenant_id = p_tenant and e.status in ('mobilising', 'active') and (p_engagement is null or e.id = p_engagement);
  elsif p_key = 'evidence_completeness' then
    select coalesce(jsonb_agg(jsonb_build_object('engagement', x.engagement, 'requested', x.requested, 'accepted', x.accepted,
             'completeness_pct', case when x.requested > 0 then round(100.0 * x.accepted / x.requested, 1) end) order by x.engagement), '[]'),
           max(x.latest)
      into rws, fresh
    from (select e.ref || ' ' || e.title engagement, count(r.id) requested,
                 count(r.id) filter (where exists (select 1 from gov.evidence v where v.request_id = r.id and v.review_status = 'accepted')) accepted,
                 max(r.created_at) latest
          from gov.engagements e join gov.evidence_requests r on r.engagement_id = e.id and r.status <> 'cancelled' and r.due_date between f and t
          where e.tenant_id = p_tenant and (p_engagement is null or e.id = p_engagement)
          group by e.id, e.ref, e.title) x;
    select count(*), count(*) filter (where exists (select 1 from gov.evidence_requests r where r.engagement_id = e.id and r.status <> 'cancelled' and r.due_date between f and t))
      into total, with_data
    from gov.engagements e where e.tenant_id = p_tenant and e.status in ('mobilising', 'active') and (p_engagement is null or e.id = p_engagement);
  elsif p_key = 'approvals_cycle' then
    select coalesce(jsonb_agg(jsonb_build_object('action_type', x.action_type, 'decided', x.n, 'average_hours', x.avg_h, 'longest_hours', x.max_h)
             order by x.action_type), '[]'), max(x.latest)
      into rws, fresh
    from (select a.action_type, count(*) n, round(avg(extract(epoch from a.decided_at - a.created_at) / 3600)::numeric, 1) avg_h,
                 round(max(extract(epoch from a.decided_at - a.created_at) / 3600)::numeric, 1) max_h, max(a.decided_at) latest
          from gov.approval_requests a
          where a.tenant_id = p_tenant and a.decided_at::date between f and t and a.status in ('approved', 'rejected', 'changes_requested')
          group by a.action_type) x;
  elsif p_key = 'supplier_list' then
    select coalesce(jsonb_agg(jsonb_build_object('supplier', s.name, 'status', s.status, 'risk_tier', s.risk_tier, 'participation', s.participation,
             'type', s.supplier_type, 'since', s.relationship_since) order by s.name), '[]'), max(s.created_at)
      into rws, fresh
    from gov.suppliers s where s.tenant_id = p_tenant and s.status <> 'offboarded';
  end if;

  return jsonb_build_object(
    'key', d.key, 'name', d.name, 'formula', d.formula, 'from', f, 'to', t, 'generated_at', now(), 'freshness', fresh,
    'coverage', case when d.by_engagement then jsonb_build_object('engagements', total, 'with_data', with_data,
                     'pct', case when total > 0 then round(100.0 * with_data / total) end) end,
    'rows', rws);
end;
$$;

-- A person's display name, for reports.
create function gov.user_label(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(to_jsonb(u) -> 'raw_user_meta_data' ->> 'full_name', ''), split_part(u.email::text, '@', 1))
  from auth.users u where u.id = p_user;
$$;

-- M27-R04: every export leaving Collabov needs approval under the tenant's
-- export policy, and is logged with user, time and filter.
alter table gov.tenants add column export_policy text not null default 'approval' check (export_policy in ('approval', 'logged_only'));

create table gov.exports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  report_key text not null,
  format text not null check (format in ('csv', 'xlsx', 'pdf')),
  filters jsonb not null default '{}',
  requested_by uuid default auth.uid() references auth.users (id) on delete set null,
  status text not null default 'pending_approval' check (status in ('pending_approval', 'approved', 'refused', 'downloaded')),
  approval_request_id uuid references gov.approval_requests (id) on delete set null,
  schedule_id uuid,
  row_count integer,
  created_at timestamptz not null default now(),
  downloaded_at timestamptz
);
create index exports_tenant on gov.exports (tenant_id, created_at desc);

create table gov.report_schedules (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  report_key text not null,
  format text not null check (format in ('csv', 'xlsx', 'pdf')),
  cadence text not null check (cadence in ('weekly', 'monthly')),
  recipients uuid[] not null check (cardinality(recipients) between 1 and 20),
  next_run_on date not null,
  status text not null default 'pending_approval' check (status in ('pending_approval', 'active', 'paused', 'refused')),
  approval_request_id uuid references gov.approval_requests (id) on delete set null,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
alter table gov.exports add constraint exports_schedule_fk foreign key (schedule_id) references gov.report_schedules (id) on delete set null;

create function gov.export_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('gov.deciding', true), '') <> 'on' then
    raise exception 'Exports change only through their approval' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger exports_rules before insert or update on gov.exports for each row execute function gov.export_rules();
create trigger report_schedules_rules before insert or update on gov.report_schedules for each row execute function gov.export_rules();

create function gov.request_export(p_tenant uuid, p_key text, p_format text, p_filters jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ex uuid;
  req uuid;
  pol text;
begin
  if not gov.is_member(p_tenant) or gov.has_role(p_tenant, array['viewer']::gov.member_role[])
     and not gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'contract_manager', 'legal', 'finance', 'risk_compliance', 'engagement_owner', 'procurement']::gov.member_role[]) then
    raise exception 'Not allowed to export' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from gov.report_definitions() r where r.key = p_key) then
    raise exception 'Unknown report' using errcode = 'invalid_parameter_value';
  end if;
  select export_policy into pol from gov.tenants where id = p_tenant;
  perform set_config('gov.deciding', 'on', true);
  insert into gov.exports (tenant_id, report_key, format, filters, status)
  values (p_tenant, p_key, p_format, coalesce(p_filters, '{}'), case when pol = 'logged_only' then 'approved' else 'pending_approval' end)
  returning id into ex;
  if pol = 'approval' then
    insert into gov.approval_requests (tenant_id, action_type, title, payload, approver_role, requested_by, entity, entity_id)
    values (p_tenant, 'other', 'Export ' || (select name from gov.report_definitions() r where r.key = p_key) || ' as ' || upper(p_format),
            jsonb_build_object('report', p_key, 'format', p_format, 'filters', coalesce(p_filters, '{}')),
            'org_admin', auth.uid(), 'report_export', ex)
    returning id into req;
    update gov.exports set approval_request_id = req where id = ex;
  end if;
  perform set_config('gov.deciding', 'off', true);
  return jsonb_build_object('id', ex, 'status', case when pol = 'logged_only' then 'approved' else 'pending_approval' end);
end;
$$;

-- The data for an approved export. The requester (or, for a scheduled one, a
-- recipient who is still a member) downloads it; each download is logged.
create function gov.export_data(p_export uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x gov.exports;
  sch gov.report_schedules;
  data jsonb;
begin
  select * into x from gov.exports where id = p_export;
  if x.id is null or not gov.is_member(x.tenant_id) then
    raise exception 'Export not found' using errcode = 'no_data_found';
  end if;
  select * into sch from gov.report_schedules where id = x.schedule_id;
  if not (x.requested_by = auth.uid() or (sch.id is not null and auth.uid() = any (sch.recipients))) then
    raise exception 'Only the person who asked for this export can download it' using errcode = 'insufficient_privilege';
  end if;
  if x.status not in ('approved', 'downloaded') then
    raise exception 'This export has not been approved' using errcode = 'insufficient_privilege';
  end if;
  data := gov.run_report(x.tenant_id, x.report_key, (x.filters ->> 'from')::date, (x.filters ->> 'to')::date, (x.filters ->> 'engagement')::uuid);
  perform set_config('gov.deciding', 'on', true);
  update gov.exports set status = 'downloaded', downloaded_at = now(), row_count = jsonb_array_length(data -> 'rows') where id = x.id;
  perform set_config('gov.deciding', 'off', true);
  return data || jsonb_build_object('format', x.format, 'export_id', x.id);
end;
$$;

create function gov.schedule_report(p_tenant uuid, p_key text, p_format text, p_cadence text, p_recipients uuid[], p_first date default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  sid uuid;
  req uuid;
  u uuid;
begin
  if not gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'contract_manager', 'finance', 'risk_compliance', 'procurement']::gov.member_role[]) then
    raise exception 'Not allowed to schedule reports' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from gov.report_definitions() r where r.key = p_key) then
    raise exception 'Unknown report' using errcode = 'invalid_parameter_value';
  end if;
  foreach u in array coalesce(p_recipients, '{}') loop
    if not exists (select 1 from gov.memberships m where m.tenant_id = p_tenant and m.user_id = u) then
      raise exception 'Recipients must be members of your organisation' using errcode = 'check_violation';
    end if;
  end loop;
  perform set_config('gov.deciding', 'on', true);
  insert into gov.report_schedules (tenant_id, report_key, format, cadence, recipients, next_run_on)
  values (p_tenant, p_key, p_format, p_cadence, p_recipients,
          coalesce(p_first, case p_cadence when 'weekly' then gov.today() + 7 else (date_trunc('month', gov.today()) + interval '1 month')::date end))
  returning id into sid;
  insert into gov.approval_requests (tenant_id, action_type, title, payload, approver_role, requested_by, entity, entity_id)
  values (p_tenant, 'other', 'Scheduled ' || p_cadence || ' export of ' || (select name from gov.report_definitions() r where r.key = p_key),
          jsonb_build_object('report', p_key, 'format', p_format, 'cadence', p_cadence, 'recipients', p_recipients),
          'org_admin', auth.uid(), 'report_schedule', sid)
  returning id into req;
  update gov.report_schedules set approval_request_id = req where id = sid;
  perform set_config('gov.deciding', 'off', true);
  return sid;
end;
$$;

create function gov.set_schedule_status(p_schedule uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s gov.report_schedules;
begin
  select * into s from gov.report_schedules where id = p_schedule;
  if s.id is null or not (s.created_by = auth.uid() or gov.has_role(s.tenant_id, array['org_admin']::gov.member_role[])) then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  if p_status not in ('active', 'paused') or s.status not in ('active', 'paused') then
    raise exception 'Only an approved schedule can be paused or resumed' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.report_schedules set status = p_status where id = p_schedule;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- Edge case: a recipient who loses access is removed from every schedule.
create function gov.membership_removed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from gov.memberships m where m.tenant_id = old.tenant_id and m.user_id = old.user_id) then
    perform set_config('gov.deciding', 'on', true);
    update gov.report_schedules set recipients = array_remove(recipients, old.user_id)
     where tenant_id = old.tenant_id and old.user_id = any (recipients) and cardinality(recipients) > 1;
    update gov.report_schedules set status = 'paused'
     where tenant_id = old.tenant_id and recipients = array[old.user_id];
    perform set_config('gov.deciding', 'off', true);
  end if;
  return old;
end;
$$;
create trigger memberships_removed after delete on gov.memberships for each row execute function gov.membership_removed();

create function gov.run_daily_reports(p_today date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s gov.report_schedules;
  ex uuid;
  n integer := 0;
begin
  perform set_config('gov.deciding', 'on', true);
  for s in select * from gov.report_schedules where status = 'active' and next_run_on <= p_today loop
    insert into gov.exports (tenant_id, report_key, format, filters, requested_by, status, schedule_id)
    values (s.tenant_id, s.report_key, s.format,
            jsonb_build_object('from', case s.cadence when 'weekly' then p_today - 7 else (date_trunc('month', p_today) - interval '1 month')::date end,
                               'to', p_today - 1),
            s.created_by, 'approved', s.id)
    returning id into ex;
    perform gov.notify(s.tenant_id, null, s.recipients, 'scheduled_report',
                       (select name from gov.report_definitions() r where r.key = s.report_key) || ' is ready',
                       'Your scheduled report is ready to download in Collabov.', '/app/reports?export=' || ex, true);
    update gov.report_schedules set next_run_on = case s.cadence when 'weekly' then s.next_run_on + 7
                                                  else (s.next_run_on + interval '1 month')::date end
     where id = s.id;
    n := n + 1;
  end loop;
  perform set_config('gov.deciding', 'off', true);
  return jsonb_build_object('scheduled_reports_sent', n);
end;
$$;

-- =============================================================================
-- P1.25 Billing
-- =============================================================================

-- M30-R01: plans with entitlements. Prices are Collabov's own fees (R02);
-- no customer-to-supplier money ever passes through Collabov.
create table gov.plans (
  code text primary key,
  name text not null,
  monthly_price numeric(10, 2),
  currency char(3) not null default 'GBP',
  suppliers_limit integer,            -- suppliers under management; null = unlimited
  ai_tokens bigint not null,          -- monthly AI budget
  for_suppliers boolean not null default false,
  selectable boolean not null default true,
  psp_price_id text,                  -- set when card payments are configured
  sort integer not null default 0
);
insert into gov.plans (code, name, monthly_price, suppliers_limit, ai_tokens, for_suppliers, selectable, sort) values
  ('trial', 'Trial', 0, 10, 2000000, false, false, 0),
  ('starter', 'Starter', 290, 10, 2000000, false, true, 1),
  ('growth', 'Growth', 790, 50, 5000000, false, true, 2),
  ('scale', 'Scale', 1990, null, 20000000, false, true, 3),
  ('supplier_free', 'Supplier workspace', 0, null, 500000, true, false, 9);

create table gov.subscriptions (
  tenant_id uuid primary key references gov.tenants (id) on delete cascade,
  plan text not null references gov.plans (code),
  status text not null check (status in ('trialing', 'active', 'past_due', 'read_only', 'cancelled')),
  trial_ends_on date,
  current_period_end date,
  cancel_at_period_end boolean not null default false,
  cancelled_on date,
  export_until date,
  grace_until date,
  read_only_reason text,
  warned_80_on date,
  warned_100_on date,
  psp_customer_id text,
  psp_subscription_id text,
  updated_at timestamptz not null default now()
);

-- New organisations: customers start a 14-day trial without a card; supplier
-- workspaces are free (M30-R05).
create function gov.tenant_subscription()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'supplier' then
    insert into gov.subscriptions (tenant_id, plan, status) values (new.id, 'supplier_free', 'active') on conflict do nothing;
  else
    insert into gov.subscriptions (tenant_id, plan, status, trial_ends_on, current_period_end)
    values (new.id, 'trial', 'trialing', gov.today() + 14, gov.today() + 14) on conflict do nothing;
  end if;
  return new;
end;
$$;
create trigger tenants_subscription after insert on gov.tenants for each row execute function gov.tenant_subscription();

insert into gov.subscriptions (tenant_id, plan, status, trial_ends_on, current_period_end)
select t.id, case when t.kind = 'supplier' then 'supplier_free' else 'trial' end,
       case when t.kind = 'supplier' then 'active' else 'trialing' end,
       case when t.kind = 'customer' then current_date + 14 end, case when t.kind = 'customer' then current_date + 14 end
from gov.tenants t on conflict do nothing;

-- Writes are refused while an organisation is read-only (failed payment
-- after grace, trial ended without a plan, or cancelled). Reading and
-- exporting stay available; nothing is deleted for non-payment.
create function gov.tenant_read_only(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select s.status in ('read_only', 'cancelled') from gov.subscriptions s where s.tenant_id = p_tenant), false);
$$;

create function gov.block_when_read_only()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  tid uuid := case when tg_op = 'DELETE' then old.tenant_id else new.tenant_id end;
begin
  -- A running consequential workflow (an approval being decided) completes.
  if auth.uid() is not null and coalesce(current_setting('gov.deciding', true), '') <> 'on' and gov.tenant_read_only(tid) then
    raise exception 'This organisation is read-only until billing is sorted out. You can still view and export your data.'
      using errcode = 'insufficient_privilege';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

do $$
declare
  t text;
begin
  foreach t in array array['suppliers', 'engagements', 'demands', 'documents', 'extracted_items', 'exceptions', 'risks', 'work_items',
                           'evidence', 'evidence_requests', 'sow_versions', 'work_orders', 'timesheets', 'service_reports', 'connectors', 'tasks'] loop
    execute format('create trigger %I before insert or update or delete on gov.%I for each row execute function gov.block_when_read_only()',
                   t || '_read_only', t);
  end loop;
end;
$$;

-- M30-R03: usage against the plan; warnings at 80% and 100%. Usage limits
-- never interrupt work in progress, they only warn.
create function gov.usage_state(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  s gov.subscriptions;
  p gov.plans;
  sup integer;
  ai jsonb;
begin
  if not (gov.is_member(p_tenant) or auth.uid() is null) then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  select * into s from gov.subscriptions where tenant_id = p_tenant;
  select * into p from gov.plans where code = s.plan;
  select count(*) into sup from gov.suppliers where tenant_id = p_tenant and status not in ('rejected', 'offboarded');
  ai := gov.ai_budget_state(p_tenant);
  return jsonb_build_object(
    'plan', s.plan, 'plan_name', p.name, 'status', s.status, 'billing_applies', not p.for_suppliers,
    'trial_ends_on', s.trial_ends_on, 'period_end', s.current_period_end, 'cancel_at_period_end', s.cancel_at_period_end,
    'cancelled_on', s.cancelled_on, 'export_until', s.export_until, 'grace_until', s.grace_until,
    'read_only', s.status in ('read_only', 'cancelled'), 'read_only_reason', s.read_only_reason,
    'card_on_file', s.psp_customer_id is not null,
    'suppliers', jsonb_build_object('used', sup, 'limit', p.suppliers_limit,
                                    'ratio', case when p.suppliers_limit > 0 then round(sup::numeric / p.suppliers_limit, 3) end),
    'ai', ai);
end;
$$;

create function gov.check_usage(p_tenant uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  s gov.subscriptions;
  p gov.plans;
  sup integer;
  r numeric;
  air numeric;
  level text;
begin
  select * into s from gov.subscriptions where tenant_id = p_tenant;
  select * into p from gov.plans where code = s.plan;
  if s.tenant_id is null or p.for_suppliers then return null; end if;
  select count(*) into sup from gov.suppliers where tenant_id = p_tenant and status not in ('rejected', 'offboarded');
  r := case when p.suppliers_limit > 0 then sup::numeric / p.suppliers_limit else 0 end;
  air := coalesce((gov.ai_budget_state(p_tenant) ->> 'ratio')::numeric, 0);
  r := greatest(r, air);
  if r >= 1 and (s.warned_100_on is null or s.warned_100_on < coalesce(s.current_period_end, gov.today()) - 31) then
    update gov.subscriptions set warned_100_on = gov.today(), warned_80_on = coalesce(warned_80_on, gov.today()) where tenant_id = p_tenant;
    perform gov.notify(p_tenant, array['org_admin']::gov.member_role[], null, 'usage_limit',
      'You have reached your plan''s limit', 'Work in progress carries on. Upgrade your plan to add more suppliers or AI use.', '/app/settings/billing', true);
    level := '100';
  elsif r >= 0.8 and (s.warned_80_on is null or s.warned_80_on < coalesce(s.current_period_end, gov.today()) - 31) then
    update gov.subscriptions set warned_80_on = gov.today() where tenant_id = p_tenant;
    perform gov.notify(p_tenant, array['org_admin']::gov.member_role[], null, 'usage_warning',
      'You have used 80% of your plan', 'Consider upgrading before you reach the limit.', '/app/settings/billing', true);
    level := '80';
  end if;
  return level;
end;
$$;

create function gov.suppliers_usage()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform gov.check_usage(new.tenant_id);
  return new;
end;
$$;
create trigger suppliers_usage after insert on gov.suppliers for each row execute function gov.suppliers_usage();

-- M30-R04: cancel at period end; full data export for 30 days after.
create function gov.cancel_subscription(p_tenant uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s gov.subscriptions;
begin
  if not gov.has_role(p_tenant, array['org_admin']::gov.member_role[]) then
    raise exception 'Only an org admin can cancel' using errcode = 'insufficient_privilege';
  end if;
  select * into s from gov.subscriptions where tenant_id = p_tenant for update;
  if s.plan = 'supplier_free' then
    raise exception 'Supplier workspaces are free; there is nothing to cancel' using errcode = 'check_violation';
  end if;
  if s.status = 'cancelled' then
    raise exception 'Already cancelled' using errcode = 'check_violation';
  end if;
  update gov.subscriptions
     set cancel_at_period_end = true, cancelled_on = gov.today(),
         current_period_end = coalesce(current_period_end, trial_ends_on, gov.today()),
         export_until = coalesce(current_period_end, trial_ends_on, gov.today()) + 30, updated_at = now()
   where tenant_id = p_tenant
  returning * into s;
  perform gov.notify(p_tenant, array['org_admin']::gov.member_role[], null, 'subscription_cancelled', 'Your subscription will end',
    'Access continues until ' || to_char(s.current_period_end, 'FMDD Mon YYYY') || '; you can export everything until '
    || to_char(s.export_until, 'FMDD Mon YYYY') || '.', '/app/settings/billing', true);
  return jsonb_build_object('access_until', s.current_period_end, 'export_until', s.export_until);
end;
$$;

create function gov.resume_subscription(p_tenant uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not gov.has_role(p_tenant, array['org_admin']::gov.member_role[]) then
    raise exception 'Only an org admin can change billing' using errcode = 'insufficient_privilege';
  end if;
  update gov.subscriptions set cancel_at_period_end = false, cancelled_on = null, export_until = null, updated_at = now()
   where tenant_id = p_tenant and cancel_at_period_end and status not in ('cancelled');
  if not found then
    raise exception 'Nothing to resume' using errcode = 'check_violation';
  end if;
end;
$$;

-- Events from the payment service provider (the gov-billing function, with
-- the service role). Card details never reach Collabov.
create function gov.billing_event(p_tenant uuid, p_event text, p_data jsonb default '{}')
returns void language plpgsql security definer set search_path = '' as $$
declare
  pl text := p_data ->> 'plan';
  pe date := (p_data ->> 'period_end')::date;
begin
  if pl is not null and not exists (select 1 from gov.plans where code = pl and selectable) then
    raise exception 'Unknown plan' using errcode = 'invalid_parameter_value';
  end if;
  if p_event = 'checkout_completed' then
    update gov.subscriptions set plan = coalesce(pl, plan), status = 'active', trial_ends_on = null, current_period_end = coalesce(pe, gov.today() + 30),
           grace_until = null, read_only_reason = null, cancel_at_period_end = false, cancelled_on = null, export_until = null,
           psp_customer_id = coalesce(p_data ->> 'customer', psp_customer_id), psp_subscription_id = coalesce(p_data ->> 'subscription', psp_subscription_id),
           updated_at = now()
     where tenant_id = p_tenant;
    update gov.tenants set ai_budget_tokens = (select ai_tokens from gov.plans where code = coalesce(pl, 'starter')) where id = p_tenant;
  elsif p_event = 'payment_succeeded' then
    update gov.subscriptions set status = 'active', grace_until = null, read_only_reason = null,
           current_period_end = coalesce(pe, current_period_end), updated_at = now()
     where tenant_id = p_tenant and status <> 'cancelled';
  elsif p_event = 'payment_failed' then
    -- Edge case: 7-day grace with banners, then read-only.
    update gov.subscriptions set status = 'past_due', grace_until = coalesce(grace_until, gov.today() + 7), updated_at = now()
     where tenant_id = p_tenant and status in ('active', 'past_due');
    perform gov.notify(p_tenant, array['org_admin', 'finance']::gov.member_role[], null, 'payment_failed', 'A card payment failed',
      'Update your card within 7 days to keep full access. Your data is safe.', '/app/settings/billing', true);
  elsif p_event = 'subscription_deleted' then
    update gov.subscriptions set status = 'cancelled', read_only_reason = 'cancelled', cancel_at_period_end = false,
           cancelled_on = coalesce(cancelled_on, gov.today()), export_until = coalesce(export_until, gov.today() + 30), updated_at = now()
     where tenant_id = p_tenant;
  else
    raise exception 'Unknown billing event' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

create function gov.run_daily_billing(p_today date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  grace integer;
  trials integer;
  ended integer;
  t uuid;
begin
  with x as (update gov.subscriptions set status = 'read_only', read_only_reason = 'payment_failed', updated_at = now()
             where status = 'past_due' and grace_until < p_today returning tenant_id)
  select count(*) into grace from x;
  with x as (update gov.subscriptions set status = 'read_only', read_only_reason = 'trial_ended', export_until = trial_ends_on + 30, updated_at = now()
             where status = 'trialing' and trial_ends_on < p_today returning tenant_id)
  select count(*) into trials from x;
  with x as (update gov.subscriptions set status = 'cancelled', read_only_reason = 'cancelled', updated_at = now()
             where cancel_at_period_end and status <> 'cancelled' and current_period_end < p_today returning tenant_id)
  select count(*) into ended from x;
  -- Trial reminders three days before the end.
  for t in select tenant_id from gov.subscriptions where status = 'trialing' and trial_ends_on = p_today + 3 loop
    perform gov.notify(t, array['org_admin']::gov.member_role[], null, 'trial_ending', 'Your trial ends in 3 days',
      'Choose a plan to keep full access. Without one the workspace becomes read-only, and you can still export your data.', '/app/settings/billing', true);
  end loop;
  for t in select tenant_id from gov.subscriptions where status in ('trialing', 'active', 'past_due') loop
    perform gov.check_usage(t);
  end loop;
  return jsonb_build_object('billing_grace_ended', grace, 'trials_ended', trials, 'subscriptions_ended', ended);
end;
$$;

-- =============================================================================
-- P1.26 Privacy, moderation and support access
-- =============================================================================

-- Collabov staff roles: admin (platform), moderator (reviews supplier
-- verifications; never customer records) and support (customer records only
-- through a session the customer grants).
alter table gov.platform_admins add column role text not null default 'admin' check (role in ('admin', 'moderator', 'support'));

create function gov.platform_role()
returns text language sql stable security definer set search_path = '' as $$
  select role from gov.platform_admins where user_id = auth.uid();
$$;

-- Verification review is moderation (M31-R08): admins and moderators.
create or replace function gov.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from gov.platform_admins where user_id = auth.uid() and role in ('admin', 'moderator'));
$$;

-- Edge case: a moderator who is also a supplier user elsewhere cannot moderate
-- that supplier's items.
create or replace function gov.review_verification(p_verification uuid, p_decision text, p_expires date default null, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v gov.supplier_verifications;
begin
  if not gov.is_platform_admin() then
    raise exception 'Only Collabov platform staff review verifications' using errcode = 'insufficient_privilege';
  end if;
  select * into v from gov.supplier_verifications where id = p_verification for update;
  if v.id is null then
    raise exception 'Verification not found' using errcode = 'no_data_found';
  end if;
  if gov.is_member(v.supplier_tenant_id) then
    raise exception 'You belong to this supplier, so another moderator must review it' using errcode = 'insufficient_privilege';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected' using errcode = 'check_violation';
  end if;
  if p_decision = 'approved' and p_expires is null then
    raise exception 'Record when the reviewed document expires' using errcode = 'check_violation';
  end if;
  if p_decision = 'rejected' and coalesce(btrim(p_note), '') = '' then
    raise exception 'Give the supplier a reason' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.supplier_verifications set status = p_decision, reviewer = auth.uid(), reviewed_at = now(), expires_on = p_expires, note = p_note,
         reviewer_name = coalesce((select coalesce(nullif(to_jsonb(u) -> 'raw_user_meta_data' ->> 'full_name', ''), u.email::text) from auth.users u where u.id = auth.uid()), 'Collabov')
   where id = v.id;
  perform set_config('gov.deciding', 'off', true);
  perform gov.notify(v.supplier_tenant_id, array['org_admin']::gov.member_role[], null, 'verification_' || p_decision,
    case when p_decision = 'approved' then 'Your verification was approved' else 'Your verification needs another document' end,
    coalesce(p_note, ''), '/app/profile');
end;
$$;

-- AI releases and kill switches are for platform admins only.
create or replace function gov.release_skill_version(p_skill text, p_version text, p_scores jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  s gov.ai_skills;
  k text;
  fails text[] := '{}';
begin
  if gov.platform_role() is distinct from 'admin' then
    raise exception 'Only Collabov staff release skill versions' using errcode = 'insufficient_privilege';
  end if;
  select * into s from gov.ai_skills where skill = p_skill;
  if not found then
    raise exception 'Unknown skill' using errcode = 'no_data_found';
  end if;
  for k in select jsonb_object_keys(s.gate) loop
    if (p_scores ->> k) is null or (p_scores ->> k)::numeric < (s.gate ->> k)::numeric then
      fails := fails || (k || ' ' || coalesce(p_scores ->> k, 'missing') || ' < ' || (s.gate ->> k));
    end if;
  end loop;
  insert into gov.ai_skill_releases (skill, version, scores, passed, failures, released_by)
  values (p_skill, p_version, p_scores, cardinality(fails) = 0, fails, auth.uid());
  if cardinality(fails) > 0 then
    return false;
  end if;
  update gov.ai_skills set released_version = p_version where skill = p_skill;
  return true;
end;
$$;

create or replace function gov.set_skill_kill_switch(p_skill text, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if gov.platform_role() is distinct from 'admin' then
    raise exception 'Only Collabov staff change kill switches' using errcode = 'insufficient_privilege';
  end if;
  update gov.ai_skills set kill_switch = p_on where skill = p_skill;
  if not found then
    raise exception 'Unknown skill' using errcode = 'no_data_found';
  end if;
end;
$$;
drop policy ai_skill_releases_read on gov.ai_skill_releases;
create policy ai_skill_releases_read on gov.ai_skill_releases for select to authenticated using (gov.platform_role() = 'admin');

-- M31-R09: support access only through a session an org admin grants;
-- read-only, at most 14 days, recorded.
create table gov.support_sessions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  staff_user uuid not null references auth.users (id) on delete cascade,
  granted_by uuid not null default auth.uid() references auth.users (id),
  reason text not null check (length(btrim(reason)) between 3 and 500),
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  revoked_at timestamptz,
  revoked_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at and ends_at <= starts_at + interval '14 days')
);
create index support_sessions_staff on gov.support_sessions (staff_user, ends_at);

create table gov.support_access_log (
  id bigint generated always as identity primary key,
  session_id uuid not null references gov.support_sessions (id) on delete cascade,
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  staff_user uuid not null,
  what text not null,
  at timestamptz not null default now()
);

create function gov.support_read(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from gov.support_sessions s join gov.platform_admins p on p.user_id = s.staff_user and p.role in ('support', 'admin')
    where s.tenant_id = p_tenant and s.staff_user = auth.uid() and s.revoked_at is null and now() between s.starts_at and s.ends_at);
$$;

create function gov.grant_support_session(p_tenant uuid, p_staff_email text, p_days integer, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  staff uuid;
  sid uuid;
begin
  -- Edge case: no one but an org admin can grant, even in a critical incident.
  if not gov.has_role(p_tenant, array['org_admin']::gov.member_role[]) then
    raise exception 'Only an org admin can grant support access' using errcode = 'insufficient_privilege';
  end if;
  if p_days not between 1 and 14 then
    raise exception 'Support access lasts 1 to 14 days' using errcode = 'check_violation';
  end if;
  select u.id into staff from auth.users u join gov.platform_admins p on p.user_id = u.id and p.role in ('support', 'admin')
  where lower(u.email) = lower(btrim(p_staff_email));
  if staff is null then
    raise exception 'That email is not a Collabov support account' using errcode = 'no_data_found';
  end if;
  insert into gov.support_sessions (tenant_id, staff_user, reason, ends_at)
  values (p_tenant, staff, btrim(p_reason), now() + make_interval(days => p_days))
  returning id into sid;
  return sid;
end;
$$;

create function gov.revoke_support_session(p_session uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update gov.support_sessions set revoked_at = now(), revoked_by = auth.uid()
   where id = p_session and revoked_at is null and gov.has_role(tenant_id, array['org_admin']::gov.member_role[]);
  if not found then
    raise exception 'Session not found' using errcode = 'no_data_found';
  end if;
end;
$$;

-- Sessions granted to the signed-in support person.
create function gov.my_support_sessions()
returns table (id uuid, tenant_id uuid, tenant text, reason text, ends_at timestamptz, active boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, s.tenant_id, t.name, s.reason, s.ends_at, s.revoked_at is null and now() between s.starts_at and s.ends_at
  from gov.support_sessions s join gov.tenants t on t.id = s.tenant_id
  where s.staff_user = auth.uid()
  order by s.ends_at desc;
$$;

-- What a support person sees, read-only, with each look recorded.
create function gov.support_overview(p_tenant uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  sid uuid;
begin
  select s.id into sid from gov.support_sessions s
  where s.tenant_id = p_tenant and s.staff_user = auth.uid() and s.revoked_at is null and now() between s.starts_at and s.ends_at
  order by s.ends_at desc limit 1;
  if sid is null or not gov.support_read(p_tenant) then
    raise exception 'No support session for this organisation' using errcode = 'insufficient_privilege';
  end if;
  insert into gov.support_access_log (session_id, tenant_id, staff_user, what) values (sid, p_tenant, auth.uid(), 'overview');
  return jsonb_build_object(
    'tenant', (select name from gov.tenants where id = p_tenant),
    'subscription', (select to_jsonb(s) - 'psp_customer_id' - 'psp_subscription_id' from gov.subscriptions s where s.tenant_id = p_tenant),
    'members', (select count(distinct user_id) from gov.memberships where tenant_id = p_tenant),
    'suppliers', (select coalesce(jsonb_agg(jsonb_build_object('name', name, 'status', status, 'participation', participation) order by name), '[]')
                  from gov.suppliers where tenant_id = p_tenant),
    'engagements', (select coalesce(jsonb_agg(jsonb_build_object('ref', ref, 'title', title, 'status', status) order by ref), '[]')
                    from gov.engagements where tenant_id = p_tenant),
    'open_exceptions', (select count(*) from gov.exceptions where tenant_id = p_tenant and status not in ('closed', 'waived', 'resolved')),
    'connectors', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'status', status, 'last_error', last_error)), '[]')
                   from gov.connectors where tenant_id = p_tenant),
    'recent_errors', (select coalesce(jsonb_agg(jsonb_build_object('action', action, 'status', status, 'error', last_error, 'at', created_at)), '[]')
                      from (select * from gov.connector_jobs where tenant_id = p_tenant and last_error is not null order by created_at desc limit 20) j));
end;
$$;

-- Read-only access to core records while a session is active.
do $$
declare
  t text;
begin
  foreach t in array array['suppliers', 'engagements', 'exceptions', 'risks', 'demands', 'documents', 'extracted_items', 'work_items',
                           'evidence_requests', 'sla_definitions', 'sla_measurements', 'approval_requests', 'connectors'] loop
    execute format('create policy %I on gov.%I for select to authenticated using (gov.support_read(tenant_id))', t || '_support_read', t);
  end loop;
end;
$$;
create policy tenants_support_read on gov.tenants for select to authenticated using (gov.support_read(id));

-- M31-R04: data requests within 30 days; erasure respects legal hold.
create table gov.legal_holds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  subject_user uuid not null references auth.users (id) on delete cascade,
  reason text not null check (length(btrim(reason)) between 3 and 500),
  placed_by uuid not null default auth.uid() references auth.users (id),
  placed_at timestamptz not null default now(),
  released_at timestamptz,
  released_by uuid references auth.users (id)
);

create sequence gov.data_request_seq;
create table gov.data_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  kind text not null check (kind in ('access', 'export', 'erasure')),
  subject_user uuid references auth.users (id) on delete set null,
  subject_email text not null,
  requested_by uuid not null default auth.uid() references auth.users (id),
  status text not null default 'open' check (status in ('open', 'completed', 'refused')),
  due_on date not null,
  outcome text,
  refused_reason text,
  completed_by uuid references auth.users (id),
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create function gov.place_legal_hold(p_tenant uuid, p_user uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  hid uuid;
begin
  if not gov.has_role(p_tenant, array['org_admin', 'legal']::gov.member_role[]) then
    raise exception 'Only legal or an org admin can place a legal hold' using errcode = 'insufficient_privilege';
  end if;
  insert into gov.legal_holds (tenant_id, subject_user, reason) values (p_tenant, p_user, btrim(p_reason)) returning id into hid;
  return hid;
end;
$$;

create function gov.release_legal_hold(p_hold uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update gov.legal_holds set released_at = now(), released_by = auth.uid()
   where id = p_hold and released_at is null and gov.has_role(tenant_id, array['org_admin', 'legal']::gov.member_role[]);
  if not found then
    raise exception 'Hold not found' using errcode = 'no_data_found';
  end if;
end;
$$;

create function gov.create_data_request(p_tenant uuid, p_kind text, p_subject_email text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  rid uuid;
  subj uuid;
begin
  if not gov.has_role(p_tenant, array['org_admin', 'legal']::gov.member_role[]) then
    raise exception 'Only legal or an org admin records data requests' using errcode = 'insufficient_privilege';
  end if;
  if p_kind not in ('access', 'export', 'erasure') then
    raise exception 'Unknown request type' using errcode = 'check_violation';
  end if;
  -- Each customer handles its own part as controller; only people known to
  -- this organisation can be matched.
  select u.id into subj from auth.users u
  where lower(u.email) = lower(btrim(p_subject_email))
    and (exists (select 1 from gov.memberships m where m.tenant_id = p_tenant and m.user_id = u.id)
         or exists (select 1 from gov.messages m where m.tenant_id = p_tenant and m.author_id = u.id));
  insert into gov.data_requests (tenant_id, ref, kind, subject_user, subject_email, due_on)
  values (p_tenant, 'DR-' || lpad(nextval('gov.data_request_seq')::text, 4, '0'), p_kind, subj, lower(btrim(p_subject_email)), gov.today() + 30)
  returning id into rid;
  return rid;
end;
$$;

-- What this organisation holds about the subject (access and export requests).
create function gov.data_request_export(p_request uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r gov.data_requests;
begin
  select * into r from gov.data_requests where id = p_request;
  if r.id is null or not gov.has_role(r.tenant_id, array['org_admin', 'legal']::gov.member_role[]) then
    raise exception 'Request not found' using errcode = 'no_data_found';
  end if;
  return jsonb_build_object(
    'subject', r.subject_email,
    'roles', (select coalesce(jsonb_agg(role), '[]') from gov.memberships where tenant_id = r.tenant_id and user_id = r.subject_user),
    'messages', (select coalesce(jsonb_agg(jsonb_build_object('at', created_at, 'body', body) order by created_at), '[]')
                 from gov.messages where tenant_id = r.tenant_id and author_id = r.subject_user),
    'approvals_requested', (select count(*) from gov.approval_requests where tenant_id = r.tenant_id and requested_by = r.subject_user),
    'approvals_decided', (select count(*) from gov.approval_requests where tenant_id = r.tenant_id and decided_by = r.subject_user),
    'tasks', (select coalesce(jsonb_agg(jsonb_build_object('title', title, 'done', done_at is not null)), '[]')
              from gov.tasks where tenant_id = r.tenant_id and user_id = r.subject_user),
    'audit_events', (select count(*) from gov.audit_events where tenant_id = r.tenant_id and actor = r.subject_user));
end;
$$;

create function gov.complete_data_request(p_request uuid, p_note text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  r gov.data_requests;
  hold text;
begin
  select * into r from gov.data_requests where id = p_request for update;
  if r.id is null or not gov.has_role(r.tenant_id, array['org_admin', 'legal']::gov.member_role[]) then
    raise exception 'Request not found' using errcode = 'no_data_found';
  end if;
  if r.status <> 'open' then
    raise exception 'This request is already closed' using errcode = 'check_violation';
  end if;
  if r.kind = 'erasure' then
    select h.reason into hold from gov.legal_holds h
    where h.tenant_id = r.tenant_id and h.subject_user = r.subject_user and h.released_at is null limit 1;
    if hold is null and exists (select 1 from gov.documents d where d.tenant_id = r.tenant_id and d.created_by = r.subject_user and d.legal_hold) then
      hold := 'documents this person uploaded are under legal hold';
    end if;
    if hold is not null then
      update gov.data_requests set status = 'refused', refused_reason = 'Legal hold: ' || hold, completed_by = auth.uid(), completed_at = now()
       where id = r.id;
      return 'refused';
    end if;
    if r.subject_user is not null then
      -- Records stay (they are the organisation's record), the person is
      -- removed and shown as an erased user.
      perform set_config('gov.deciding', 'on', true);
      update gov.messages set author_erased = true where tenant_id = r.tenant_id and author_id = r.subject_user;
      perform set_config('gov.deciding', 'off', true);
      delete from gov.tasks where tenant_id = r.tenant_id and user_id = r.subject_user;
      delete from gov.memberships where tenant_id = r.tenant_id and user_id = r.subject_user;
    end if;
  end if;
  update gov.data_requests set status = 'completed', outcome = coalesce(p_note, case r.kind when 'erasure' then 'Erased' else 'Provided' end),
         completed_by = auth.uid(), completed_at = now()
   where id = r.id;
  return 'completed';
end;
$$;

create function gov.refuse_data_request(p_request uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Give a reason' using errcode = 'check_violation';
  end if;
  update gov.data_requests set status = 'refused', refused_reason = btrim(p_reason), completed_by = auth.uid(), completed_at = now()
   where id = p_request and status = 'open' and gov.has_role(tenant_id, array['org_admin', 'legal']::gov.member_role[]);
  if not found then
    raise exception 'Request not found' using errcode = 'no_data_found';
  end if;
end;
$$;

create function gov.run_daily_privacy(p_today date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r gov.data_requests;
  n integer := 0;
begin
  for r in select * from gov.data_requests where status = 'open' and due_on in (p_today + 5, p_today - 1) loop
    perform gov.notify(r.tenant_id, array['org_admin', 'legal']::gov.member_role[], null, 'data_request_due',
      case when r.due_on < p_today then r.ref || ' is overdue' else r.ref || ' is due in 5 days' end,
      'Data requests must be completed within 30 days.', '/app/settings/privacy', true);
    n := n + 1;
  end loop;
  -- Ended support sessions are closed off in the record.
  update gov.support_sessions set revoked_at = ends_at where revoked_at is null and ends_at < p_today::timestamptz;
  return jsonb_build_object('data_request_reminders', n);
end;
$$;

-- =============================================================================
-- Approval outcomes for exports and schedules
-- =============================================================================

create or replace function gov.approval_outcome()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  a gov.assignments;
  d gov.demands;
begin
  if new.status = old.status or new.entity is null then
    return new;
  end if;
  perform set_config('gov.deciding', 'on', true);
  if new.entity = 'sow_version' then
    if new.status = 'approved' then
      update gov.sow_versions set status = 'superseded'
       where engagement_id = (select engagement_id from gov.sow_versions where id = new.entity_id)
         and status = 'approved' and id <> new.entity_id;
      update gov.sow_versions set status = 'approved', approved_at = now() where id = new.entity_id;
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.sow_versions set status = 'draft', approval_request_id = null where id = new.entity_id and status = 'submitted';
    end if;
  elsif new.entity = 'go_live' and new.status = 'approved' then
    update gov.engagements set status = 'active', readiness = 'ready',
           go_live_date = coalesce(go_live_date, current_date) where id = new.entity_id;
  elsif new.entity = 'supplier_invitation' then
    if new.status = 'approved' then
      perform gov.send_supplier_invitation(new.entity_id);
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn') then
      update gov.supplier_invitations set status = 'rejected' where id = new.entity_id and status = 'pending_approval';
      update gov.suppliers set participation = 'non_participating'
       where id = (select supplier_id from gov.supplier_invitations where id = new.entity_id) and participation = 'invited';
    end if;
  elsif new.entity = 'exception_waiver' then
    if new.status = 'approved' then
      update gov.exceptions set status = 'waived', close_note = 'Waived after approval: ' || coalesce(waiver_reason, '')
       where id = new.entity_id and status not in ('closed', 'waived');
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.exceptions set waiver_request_id = null where id = new.entity_id and waiver_request_id = new.id;
    end if;
  elsif new.entity = 'exception_notice' then
    if new.status = 'approved' then
      perform gov.send_exception_notice(new.entity_id);
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.exceptions set notice_request_id = null where id = new.entity_id and notice_request_id = new.id;
    end if;
  elsif new.entity = 'assignment' then
    select * into a from gov.assignments where id = new.entity_id;
    if new.status = 'approved' then
      update gov.assignments set status = 'active' where id = new.entity_id and status = 'pending_approval';
      if a.replaces_id is not null then
        update gov.assignments set status = 'ended', end_date = greatest(start_date, a.start_date - 1) where id = a.replaces_id and status = 'active';
      end if;
    elsif new.status in ('rejected', 'withdrawn', 'invalidated') then
      update gov.assignments set status = 'rejected' where id = new.entity_id and status = 'pending_approval';
    end if;
  elsif new.entity = 'demand' then
    select * into d from gov.demands where id = new.entity_id;
    if new.status = 'approved' then
      update gov.demands set status = 'open', budget_approved = true where id = new.entity_id and approval_request_id = new.id;
    elsif new.status in ('rejected', 'changes_requested') then
      -- Edge case: the approver rejects → reason recorded, demand closed, requester told.
      update gov.demands set status = 'rejected', decision_note = new.decision_note where id = new.entity_id and approval_request_id = new.id;
      perform gov.notify(d.tenant_id, null, array[d.requested_by], 'demand_rejected', d.ref || ' was not approved',
                         coalesce(new.decision_note, ''), '/app/demands/' || d.id);
    end if;
  elsif new.entity = 'report_export' then
    update gov.exports set status = case new.status when 'approved' then 'approved' when 'pending' then 'pending_approval' else 'refused' end
     where id = new.entity_id and status in ('pending_approval', 'approved', 'refused');
    perform gov.notify(new.tenant_id, null, array[new.requested_by], 'export_' || new.status::text,
      case when new.status = 'approved' then 'Your export was approved' else 'Your export was not approved' end,
      coalesce(new.decision_note, ''), '/app/reports');
  elsif new.entity = 'report_schedule' then
    update gov.report_schedules set status = case when new.status = 'approved' then 'active' else 'refused' end
     where id = new.entity_id and status = 'pending_approval' and new.status <> 'pending';
  end if;
  perform set_config('gov.deciding', 'off', true);
  return new;
end;
$$;

-- =============================================================================
-- Daily job, audit, RLS, grants
-- =============================================================================

create or replace function gov.run_daily_all(p_today date default current_date)
returns jsonb language sql security definer set search_path = '' as $$
  select gov.run_daily(p_today) || gov.run_daily_suppliers(p_today) || gov.run_daily_invitations(p_today)
         || gov.run_daily_delivery(p_today) || gov.run_daily_stage7(p_today) || gov.run_daily_reports(p_today)
         || gov.run_daily_billing(p_today) || gov.run_daily_privacy(p_today);
$$;

create trigger threads_audit after insert on gov.threads for each row execute function gov.audit_row();
create trigger messages_audit after insert or update on gov.messages for each row execute function gov.audit_row();
create trigger exports_audit after insert or update on gov.exports for each row execute function gov.audit_row();
create trigger report_schedules_audit after insert or update on gov.report_schedules for each row execute function gov.audit_row();
create trigger subscriptions_audit after insert or update on gov.subscriptions for each row execute function gov.audit_row();
create trigger support_sessions_audit after insert or update on gov.support_sessions for each row execute function gov.audit_row();
create trigger legal_holds_audit after insert or update on gov.legal_holds for each row execute function gov.audit_row();
create trigger data_requests_audit after insert or update on gov.data_requests for each row execute function gov.audit_row();

alter table gov.threads enable row level security;
alter table gov.thread_participants enable row level security;
alter table gov.messages enable row level security;
alter table gov.exports enable row level security;
alter table gov.report_schedules enable row level security;
alter table gov.plans enable row level security;
alter table gov.subscriptions enable row level security;
alter table gov.support_sessions enable row level security;
alter table gov.support_access_log enable row level security;
alter table gov.legal_holds enable row level security;
alter table gov.data_requests enable row level security;

create policy threads_read on gov.threads for select to authenticated using (gov.can_see_thread(id));
create policy thread_participants_read on gov.thread_participants for select to authenticated using (gov.can_see_thread(thread_id));
create policy messages_read on gov.messages for select to authenticated using (gov.can_see_thread(thread_id));
create policy exports_read on gov.exports for select to authenticated
  using (requested_by = auth.uid() or gov.has_role(tenant_id, array['org_admin']::gov.member_role[])
         or exists (select 1 from gov.report_schedules s where s.id = schedule_id and auth.uid() = any (s.recipients)));
create policy report_schedules_read on gov.report_schedules for select to authenticated using (gov.is_member(tenant_id));
create policy plans_read on gov.plans for select to authenticated using (true);
create policy subscriptions_read on gov.subscriptions for select to authenticated using (gov.is_member(tenant_id));
create policy support_sessions_read on gov.support_sessions for select to authenticated
  using (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]) or staff_user = auth.uid());
create policy support_access_log_read on gov.support_access_log for select to authenticated using (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]));
create policy legal_holds_read on gov.legal_holds for select to authenticated using (gov.has_role(tenant_id, array['org_admin', 'legal']::gov.member_role[]));
create policy data_requests_read on gov.data_requests for select to authenticated using (gov.has_role(tenant_id, array['org_admin', 'legal']::gov.member_role[]));

grant select on gov.threads, gov.thread_participants, gov.messages, gov.exports, gov.report_schedules, gov.plans, gov.subscriptions,
  gov.support_sessions, gov.support_access_log, gov.legal_holds, gov.data_requests to authenticated;
grant update (export_policy) on gov.tenants to authenticated;
grant select on gov.plans to anon;

revoke execute on function gov.thread_rules(), gov.message_rules(), gov.export_rules(), gov.membership_removed(), gov.tenant_subscription(),
  gov.block_when_read_only(), gov.suppliers_usage(), gov.check_usage(uuid), gov.billing_event(uuid, text, jsonb),
  gov.run_daily_reports(date), gov.run_daily_billing(date), gov.run_daily_privacy(date), gov.user_can_see_thread(uuid, uuid)
  from public, anon, authenticated;
grant execute on function
  gov.thread_shared(uuid), gov.thread_side(uuid), gov.can_see_thread(uuid), gov.record_engagement(text, uuid), gov.record_tenant(text, uuid),
  gov.post_message(uuid, text, uuid[], boolean), gov.start_thread(uuid, text, text, text, text, uuid, uuid, uuid[]),
  gov.message_author_name(uuid), gov.thread_messages(uuid), gov.inbox_threads(uuid), gov.thread_people(uuid), gov.thread_recipients(uuid),
  gov.report_definitions(), gov.run_report(uuid, text, date, date, uuid), gov.user_label(uuid), gov.request_export(uuid, text, text, jsonb),
  gov.export_data(uuid), gov.schedule_report(uuid, text, text, text, uuid[], date), gov.set_schedule_status(uuid, text),
  gov.tenant_read_only(uuid), gov.usage_state(uuid), gov.cancel_subscription(uuid), gov.resume_subscription(uuid),
  gov.platform_role(), gov.support_read(uuid), gov.grant_support_session(uuid, text, integer, text), gov.revoke_support_session(uuid),
  gov.my_support_sessions(), gov.support_overview(uuid), gov.place_legal_hold(uuid, uuid, text), gov.release_legal_hold(uuid),
  gov.create_data_request(uuid, text, text), gov.data_request_export(uuid), gov.complete_data_request(uuid, text),
  gov.refuse_data_request(uuid, text)
  to authenticated;
