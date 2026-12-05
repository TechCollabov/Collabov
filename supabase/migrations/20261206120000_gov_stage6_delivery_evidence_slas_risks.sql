-- =============================================================================
-- Stage 6: running the engagement (spec P1.11 to P1.16)
--
--   * exceptions follow the spec lifecycle (Detected → Triaged → Raised to
--     supplier → Responded → Resolved → Closed, or Waived) with owner SLAs,
--     supplier response deadlines and escalation levels (M13-R04/R05/R06)
--   * work items with their own status model; blocking needs a reason;
--     Completed and Accepted are separate (M12-R08)
--   * evidence requests, evidence with its own review status, relink history
--     and conflict handling (M14-R01/R06/R07)
--   * acceptance cycles with conditional acceptance, a 4th rejection raising
--     an Issue, and deemed acceptance only where the clause was confirmed
--     (M14-R03/R04)
--   * SLA definitions, service reports (template v1), versioned calculation,
--     breach exceptions and engagement health (M16-R01/R02/R03)
--   * governance meetings, packs, minutes and actions (M13-R01/R02/R03)
--   * risk register and supplier events (M19-R01/R03)
--   * assignments with rate/role/location history, timesheets with lock and
--     correction, absence and capacity (M12-R03/R04/R05)
--
-- Customer-side rows carry the customer tenant_id. A participating supplier
-- reaches them through gov.is_supplier_party(engagement_id).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------

-- "Today" for rules that depend on the date. Tests may pin it with gov.today.
create function gov.today()
returns date language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('gov.today', true), '')::date, current_date);
$$;

create function gov.sub_business_days(p_from date, p_days integer)
returns date language plpgsql immutable set search_path = '' as $$
declare
  d date := p_from;
  n integer := 0;
begin
  while n < p_days loop
    d := d - 1;
    if extract(isodow from d) < 6 then n := n + 1; end if;
  end loop;
  return d;
end;
$$;

-- Which side of the engagement the caller is on.
create function gov.engagement_side(p_engagement uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from gov.engagements e where e.id = p_engagement and gov.is_member(e.tenant_id)) then 'customer'
    when gov.is_supplier_party(p_engagement) then 'supplier'
  end;
$$;

-- The supplier organisation's tenant, when it takes part in this engagement.
create function gov.engagement_supplier_tenant(p_engagement uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select s.supplier_tenant_id from gov.engagements e join gov.suppliers s on s.id = e.supplier_id
  where e.id = p_engagement and e.shared_with_supplier and s.participation = 'full_account';
$$;

-- Customer reviewers: the engagement owner, engagement owners, vendor leads,
-- contract managers and org admins of the customer.
create function gov.can_review_delivery(p_engagement uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from gov.engagements e where e.id = p_engagement and gov.is_member(e.tenant_id)
      and (e.owner_user = auth.uid()
           or gov.has_role(e.tenant_id, array['org_admin', 'vendor_lead', 'engagement_owner', 'contract_manager']::gov.member_role[])));
$$;

create function gov.engagement_party(p_engagement uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.engagement_side(p_engagement) is not null;
$$;

-- Tell the supplier's admins and delivery leads.
create function gov.notify_supplier(p_engagement uuid, p_kind text, p_title text, p_body text, p_link text, p_email boolean default false)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  st uuid := gov.engagement_supplier_tenant(p_engagement);
begin
  if st is null then return 0; end if;
  return gov.notify(st, array['org_admin', 'engagement_owner']::gov.member_role[], null, p_kind, p_title, p_body, p_link, p_email, auth.uid());
end;
$$;

-- Tell the engagement owner (or vendor leads when there is none).
create function gov.notify_engagement_owner(p_engagement uuid, p_kind text, p_title text, p_body text, p_link text, p_email boolean default false)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
begin
  select * into e from gov.engagements where id = p_engagement;
  if e.id is null then return 0; end if;
  return gov.notify(e.tenant_id, case when e.owner_user is null then array['vendor_lead']::gov.member_role[] end,
                    array[e.owner_user], p_kind, p_title, p_body, p_link, p_email, auth.uid());
end;
$$;

alter table gov.tenants add column waiver_threshold numeric(14, 2) not null default 5000 check (waiver_threshold >= 0);

-- -----------------------------------------------------------------------------
-- Exceptions lifecycle (M13-R04/R05/R06)
-- -----------------------------------------------------------------------------

alter table gov.exceptions drop constraint exceptions_status_check;
drop index gov.exceptions_one_open_per_entity;
update gov.exceptions set status = case status when 'open' then 'detected' when 'in_progress' then 'triaged' else status end
 where status in ('open', 'in_progress');
alter table gov.exceptions alter column status set default 'detected';
alter table gov.exceptions add constraint exceptions_status_check
  check (status in ('detected', 'triaged', 'raised', 'responded', 'resolved', 'closed', 'waived'));
create unique index exceptions_one_open_per_entity on gov.exceptions (tenant_id, kind, entity_id)
  where status not in ('closed', 'waived') and entity_id is not null;

alter table gov.exceptions
  add column engagement_id uuid references gov.engagements (id) on delete set null,
  add column supplier_id uuid references gov.suppliers (id) on delete set null,
  add column shared_with_supplier boolean not null default false,
  add column escalation_level integer not null default 0 check (escalation_level between 0 and 3),
  add column triaged_at timestamptz,
  add column triaged_by uuid references auth.users (id),
  add column raised_at timestamptz,
  add column response_due date,
  add column supplier_response text,
  add column responded_at timestamptz,
  add column responded_by uuid references auth.users (id),
  add column resolution text,
  add column resolved_at timestamptz,
  add column impact_amount numeric(14, 2) check (impact_amount is null or impact_amount >= 0),
  add column waiver_reason text,
  add column waiver_request_id uuid references gov.approval_requests (id),
  add column notice_request_id uuid references gov.approval_requests (id),
  add column owner_escalated_at timestamptz;
create index exceptions_engagement on gov.exceptions (engagement_id) where engagement_id is not null;

create function gov.exception_sla_days(p_severity text)
returns integer language sql immutable set search_path = '' as $$
  select case p_severity when 'critical' then 2 when 'high' then 5 when 'medium' then 10 else 20 end;
$$;

create or replace function gov.exception_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
  allowed text[];
  e gov.engagements;
begin
  if new.engagement_id is not null and (tg_op = 'INSERT' or new.engagement_id is distinct from old.engagement_id) then
    select * into e from gov.engagements where id = new.engagement_id;
    if e.id is null or e.tenant_id <> new.tenant_id then
      raise exception 'Engagement belongs to another organisation' using errcode = 'foreign_key_violation';
    end if;
    new.supplier_id := coalesce(new.supplier_id, e.supplier_id);
  end if;
  if new.supplier_id is not null and not exists (select 1 from gov.suppliers s where s.id = new.supplier_id and s.tenant_id = new.tenant_id) then
    raise exception 'Supplier belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;

  if tg_op = 'INSERT' then
    new.ref := coalesce(new.ref, 'EX-' || lpad(nextval('gov.exception_seq')::text, 4, '0'));
    new.status := 'detected';
    new.closed_at := null; new.closed_by := null;
    new.escalation_level := 0; new.shared_with_supplier := false;
    new.raised_at := null; new.response_due := null; new.supplier_response := null; new.responded_at := null;
    new.triaged_at := null; new.resolved_at := null; new.waiver_request_id := null; new.notice_request_id := null;
    new.due_at := coalesce(new.due_at, gov.add_business_days(gov.today(), gov.exception_sla_days(new.severity))::timestamptz + interval '17 hours');
    return new;
  end if;

  if not deciding and (new.escalation_level is distinct from old.escalation_level or new.shared_with_supplier is distinct from old.shared_with_supplier
       or new.raised_at is distinct from old.raised_at or new.response_due is distinct from old.response_due
       or new.supplier_response is distinct from old.supplier_response or new.responded_at is distinct from old.responded_at
       or new.waiver_request_id is distinct from old.waiver_request_id or new.notice_request_id is distinct from old.notice_request_id
       or new.ref is distinct from old.ref or new.kind is distinct from old.kind) then
    raise exception 'Use the exception actions for this change' using errcode = 'insufficient_privilege';
  end if;

  if new.status is distinct from old.status then
    if old.status in ('closed', 'waived') then
      raise exception 'This exception is already %', old.status using errcode = 'check_violation';
    end if;
    allowed := case old.status
      when 'detected' then array['triaged', 'closed']
      when 'triaged' then array['raised', 'resolved', 'closed']
      when 'raised' then array['responded', 'resolved']
      when 'responded' then array['resolved', 'raised']
      when 'resolved' then array['closed', 'triaged']
      else '{}'::text[] end;
    if new.status in ('waived', 'closed') and deciding then
      null;  -- approved waiver, or closed by the system
    elsif not (new.status = any (allowed)) then
      if old.status = 'detected' and new.status = 'resolved' then
        raise exception 'Triage the exception before resolving it' using errcode = 'check_violation';
      end if;
      raise exception 'An exception cannot move from % to %', old.status, new.status using errcode = 'check_violation';
    end if;
    if new.status in ('raised', 'responded', 'waived') and not deciding then
      raise exception 'Use the exception actions for this change' using errcode = 'insufficient_privilege';
    end if;
    if new.status = 'triaged' then
      new.triaged_at := now(); new.triaged_by := auth.uid();
      new.owner_user := coalesce(new.owner_user, auth.uid());
      new.resolved_at := null;
    elsif new.status = 'resolved' then
      if coalesce(btrim(new.resolution), '') = '' then
        raise exception 'Say how the exception was resolved' using errcode = 'check_violation';
      end if;
      new.resolved_at := now();
    elsif new.status in ('closed', 'waived') then
      if coalesce(btrim(new.close_note), '') = '' then
        raise exception 'Say how the exception was resolved' using errcode = 'check_violation';
      end if;
      new.closed_at := now(); new.closed_by := auth.uid();
    end if;
  end if;
  return new;
end;
$$;

-- Owner actions: triage, resolve, close, reopen.
create function gov.move_exception(p_exception uuid, p_to text, p_note text default null)
returns gov.exceptions language plpgsql security definer set search_path = '' as $$
declare
  x gov.exceptions;
begin
  select * into x from gov.exceptions where id = p_exception for update;
  if x.id is null or not gov.is_member(x.tenant_id) then
    raise exception 'Exception not found' using errcode = 'no_data_found';
  end if;
  if not (gov.can_manage_contracts(x.tenant_id) or x.owner_user = auth.uid()
          or gov.has_role(x.tenant_id, array['risk_compliance', 'finance', 'engagement_owner']::gov.member_role[])) then
    raise exception 'Only the owner or a manager can move this exception' using errcode = 'insufficient_privilege';
  end if;
  if p_to not in ('triaged', 'resolved', 'closed') then
    raise exception 'Use the raise, response or waiver actions for this step' using errcode = 'invalid_parameter_value';
  end if;
  update gov.exceptions set status = p_to,
         resolution = case when p_to = 'resolved' then coalesce(p_note, resolution) else resolution end,
         close_note = case when p_to = 'closed' then coalesce(p_note, resolution) else close_note end
   where id = p_exception returning * into x;
  return x;
end;
$$;

-- M13-R05: raise to the supplier. A participating supplier sees it at once;
-- otherwise an email notice goes out after vendor-lead approval.
create function gov.raise_exception_to_supplier(p_exception uuid, p_message text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  x gov.exceptions;
  s gov.suppliers;
  req uuid;
begin
  select * into x from gov.exceptions where id = p_exception for update;
  if x.id is null or not gov.is_member(x.tenant_id) then
    raise exception 'Exception not found' using errcode = 'no_data_found';
  end if;
  if not (gov.can_manage_contracts(x.tenant_id) or x.owner_user = auth.uid()
          or gov.has_role(x.tenant_id, array['risk_compliance', 'engagement_owner']::gov.member_role[])) then
    raise exception 'Only the owner or a manager can raise this exception' using errcode = 'insufficient_privilege';
  end if;
  if x.status not in ('triaged', 'responded') then
    raise exception 'Triage the exception before raising it to the supplier' using errcode = 'check_violation';
  end if;
  if x.supplier_id is null then
    raise exception 'Link the exception to an engagement or supplier first' using errcode = 'check_violation';
  end if;
  select * into s from gov.suppliers where id = x.supplier_id;
  perform set_config('gov.deciding', 'on', true);
  if x.engagement_id is not null and gov.engagement_supplier_tenant(x.engagement_id) is not null then
    update gov.exceptions set status = 'raised', shared_with_supplier = true, raised_at = now(),
           response_due = gov.add_business_days(gov.today(), 5),
           detail = case when coalesce(btrim(p_message), '') <> '' then detail || E'\n\n' || btrim(p_message) else detail end
     where id = p_exception;
    perform gov.notify_supplier(x.engagement_id, 'exception_raised', 'Exception ' || x.ref || ': ' || x.title,
      'Please respond within 5 business days.', '/app/engagements/' || x.engagement_id, true);
    perform set_config('gov.deciding', 'off', true);
    return 'raised';
  end if;
  if coalesce(btrim(s.contact_email), '') = '' then
    perform set_config('gov.deciding', 'off', true);
    raise exception 'Add a contact email for % to send the notice', s.name using errcode = 'check_violation';
  end if;
  if x.notice_request_id is not null and exists (select 1 from gov.approval_requests a where a.id = x.notice_request_id and a.status = 'pending') then
    perform set_config('gov.deciding', 'off', true);
    raise exception 'A notice for this exception is already waiting for approval' using errcode = 'check_violation';
  end if;
  insert into gov.approval_requests (tenant_id, action_type, title, payload, requested_by, entity, entity_id, levels)
  values (x.tenant_id, 'notice', 'Notice to ' || s.name || ': ' || x.ref,
          jsonb_build_object('exception', x.ref || ' ' || x.title, 'severity', x.severity, 'to', s.contact_email,
                             'detail', x.detail, 'message', coalesce(p_message, '')),
          auth.uid(), 'exception_notice', x.id, array['vendor_lead']::gov.member_role[])
  returning id into req;
  update gov.exceptions set notice_request_id = req where id = p_exception;
  perform set_config('gov.deciding', 'off', true);
  return 'pending_approval';
end;
$$;

-- Sends the approved notice (called from the approval outcome).
create function gov.send_exception_notice(p_exception uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  x gov.exceptions;
  s gov.suppliers;
  msg text;
begin
  select * into x from gov.exceptions where id = p_exception for update;
  select * into s from gov.suppliers where id = x.supplier_id;
  select coalesce(a.payload ->> 'message', '') into msg from gov.approval_requests a where a.id = x.notice_request_id;
  update gov.exceptions set status = 'raised', raised_at = now(), response_due = gov.add_business_days(gov.today(), 5)
   where id = p_exception and status in ('triaged', 'responded');
  insert into gov.email_outbox (tenant_id, to_email, subject, body)
  values (x.tenant_id, s.contact_email, 'Notice from ' || (select t.name from gov.tenants t where t.id = x.tenant_id) || ': ' || x.title,
          x.detail || case when msg <> '' then E'\n\n' || msg else '' end || E'\n\nPlease reply within 5 business days.');
end;
$$;

-- The supplier responds (or the owner records a non-participating supplier's reply).
-- Escalation stops at the level it reached.
create function gov.respond_exception(p_exception uuid, p_response text)
returns gov.exceptions language plpgsql security definer set search_path = '' as $$
declare
  x gov.exceptions;
  side text;
begin
  select * into x from gov.exceptions where id = p_exception for update;
  if x.id is null then
    raise exception 'Exception not found' using errcode = 'no_data_found';
  end if;
  side := case when gov.is_member(x.tenant_id) then 'customer'
               when x.shared_with_supplier and x.engagement_id is not null and gov.is_supplier_party(x.engagement_id) then 'supplier' end;
  if side is null then
    raise exception 'Exception not found' using errcode = 'no_data_found';
  end if;
  if side = 'customer' and not (gov.can_manage_contracts(x.tenant_id) or x.owner_user = auth.uid()
                                or gov.has_role(x.tenant_id, array['risk_compliance', 'engagement_owner']::gov.member_role[])) then
    raise exception 'Only the owner can record the supplier''s reply' using errcode = 'insufficient_privilege';
  end if;
  if x.status <> 'raised' then
    raise exception 'This exception is not waiting for a response' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_response), '') = '' then
    raise exception 'Write the response' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.exceptions set status = 'responded', supplier_response = btrim(p_response), responded_at = now(), responded_by = auth.uid()
   where id = p_exception returning * into x;
  perform set_config('gov.deciding', 'off', true);
  if side = 'supplier' then
    perform gov.notify(x.tenant_id, null, array[x.owner_user], 'exception_response', 'Supplier responded to ' || x.ref,
                       left(btrim(p_response), 300), '/app/exceptions/' || x.id);
  end if;
  return x;
end;
$$;

-- Waiver: a reason always; above the organisation's threshold, an approval.
create function gov.waive_exception(p_exception uuid, p_reason text, p_impact numeric default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  x gov.exceptions;
  threshold numeric;
  impact numeric;
  req uuid;
begin
  select * into x from gov.exceptions where id = p_exception for update;
  if x.id is null or not gov.is_member(x.tenant_id) then
    raise exception 'Exception not found' using errcode = 'no_data_found';
  end if;
  if not (gov.can_manage_contracts(x.tenant_id) or x.owner_user = auth.uid()
          or gov.has_role(x.tenant_id, array['risk_compliance', 'finance', 'engagement_owner']::gov.member_role[])) then
    raise exception 'Only the owner or a manager can waive this exception' using errcode = 'insufficient_privilege';
  end if;
  if x.status in ('closed', 'waived') then
    raise exception 'This exception is already %', x.status using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Give a reason for the waiver' using errcode = 'check_violation';
  end if;
  if x.waiver_request_id is not null and exists (select 1 from gov.approval_requests a where a.id = x.waiver_request_id and a.status = 'pending') then
    raise exception 'A waiver for this exception is already waiting for approval' using errcode = 'check_violation';
  end if;
  impact := coalesce(p_impact, x.impact_amount, 0);
  select t.waiver_threshold into threshold from gov.tenants t where t.id = x.tenant_id;
  perform set_config('gov.deciding', 'on', true);
  if impact > threshold then
    insert into gov.approval_requests (tenant_id, action_type, title, payload, amount, requested_by, entity, entity_id)
    values (x.tenant_id, 'exception_waiver', 'Waive ' || x.ref || ': ' || x.title,
            jsonb_build_object('exception', x.ref || ' ' || x.title, 'severity', x.severity, 'impact', impact, 'reason', btrim(p_reason)),
            impact, auth.uid(), 'exception_waiver', x.id)
    returning id into req;
    update gov.exceptions set waiver_request_id = req, waiver_reason = btrim(p_reason), impact_amount = impact where id = p_exception;
    perform set_config('gov.deciding', 'off', true);
    return 'pending_approval';
  end if;
  update gov.exceptions set status = 'waived', waiver_reason = btrim(p_reason), impact_amount = nullif(impact, 0),
         close_note = 'Waived: ' || btrim(p_reason) where id = p_exception;
  perform set_config('gov.deciding', 'off', true);
  return 'waived';
end;
$$;

-- Closing by the system (decisions recorded elsewhere) uses gov.deciding.
create or replace function gov.decide_key_date(p_item uuid, p_note text)
returns gov.extracted_items language plpgsql security definer set search_path = '' as $$
declare
  it gov.extracted_items;
begin
  select * into it from gov.extracted_items where id = p_item and kind = 'key_date' for update;
  if it.id is null or not gov.is_member(it.tenant_id) then
    raise exception 'Key date not found' using errcode = 'no_data_found';
  end if;
  if not (gov.can_manage_contracts(it.tenant_id) or it.owner_user = auth.uid()) then
    raise exception 'Only the owner or a contract manager can record the decision' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'Write down what was decided' using errcode = 'check_violation';
  end if;
  if it.decided_at is not null then
    raise exception 'A decision is already recorded for this date' using errcode = 'check_violation';
  end if;
  update gov.extracted_items set decision_note = btrim(p_note), decided_by = auth.uid(), decided_at = now()
   where id = p_item returning * into it;
  perform set_config('gov.deciding', 'on', true);
  update gov.exceptions set status = 'closed', close_note = 'Decision recorded: ' || btrim(p_note)
   where entity_id = p_item and kind = 'key_date_unactioned' and status not in ('closed', 'waived');
  perform set_config('gov.deciding', 'off', true);
  return it;
end;
$$;

create or replace function gov.record_screening(p_supplier uuid, p_result text, p_note text default null)
returns gov.suppliers language plpgsql security definer set search_path = '' as $$
declare
  s gov.suppliers;
begin
  select * into s from gov.suppliers where id = p_supplier for update;
  if s.id is null or not gov.is_member(s.tenant_id) then
    raise exception 'Supplier not found' using errcode = 'no_data_found';
  end if;
  if not gov.has_role(s.tenant_id, array['risk_compliance', 'org_admin']::gov.member_role[]) then
    raise exception 'Only risk and compliance can record screening results' using errcode = 'insufficient_privilege';
  end if;
  if p_result not in ('clear', 'possible_match', 'cleared', 'confirmed_match') then
    raise exception 'Unknown screening result' using errcode = 'invalid_parameter_value';
  end if;
  if p_result in ('cleared', 'confirmed_match') and coalesce(btrim(p_note), '') = '' then
    raise exception 'Record the reason for the disposition' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.suppliers set
    screening_status = p_result, screening_note = p_note, screened_at = now(), screened_by = auth.uid(),
    status = case
      when p_result in ('possible_match', 'confirmed_match') and status in ('active', 'conditional') then 'onboarding'
      when p_result = 'confirmed_match' then 'rejected'
      when p_result in ('clear', 'cleared') and fast_track and status = 'onboarding' then 'active'
      else status end
  where id = p_supplier returning * into s;
  if p_result = 'possible_match' then
    insert into gov.exceptions (tenant_id, kind, severity, title, detail, entity, entity_id, supplier_id, created_by)
    values (s.tenant_id, 'screening_match', 'high', 'Screening possible match: ' || s.name,
            coalesce(p_note, 'Risk and compliance must review the match before the supplier can be active.'), 'supplier', s.id, s.id, auth.uid())
    on conflict do nothing;
    perform gov.notify(s.tenant_id, array['risk_compliance']::gov.member_role[], null, 'screening_match',
      'Screening possible match: ' || s.name, 'Record a disposition to unblock this supplier.', '/app/suppliers/' || s.id, true);
  elsif p_result in ('clear', 'cleared') then
    update gov.exceptions set status = 'closed', close_note = 'Screening ' || p_result || coalesce(': ' || p_note, '')
     where entity_id = s.id and kind = 'screening_match' and status not in ('closed', 'waived');
  end if;
  perform set_config('gov.deciding', 'off', true);
  return s;
end;
$$;

-- -----------------------------------------------------------------------------
-- Work items (M12-R08)
-- -----------------------------------------------------------------------------

create sequence gov.work_item_seq;
create table gov.work_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  ref text,
  title text not null check (length(btrim(title)) between 2 and 200),
  description text not null default '',
  owner_user uuid references auth.users (id),
  owner_side text not null default 'supplier' check (owner_side in ('customer', 'supplier')),
  due_date date,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'critical')),
  status text not null default 'planned' check (status in (
    'planned', 'in_progress', 'blocked', 'evidence_due', 'review_required', 'completed', 'accepted', 'rejected_corrective')),
  sow_line_id uuid references gov.sow_lines (id) on delete set null,
  obligation_id uuid references gov.extracted_items (id) on delete set null,
  evidence_required boolean not null default false,
  blocked_reason text,
  rejection_reason text,
  corrective_due date,
  jira_key text,
  jira_status text,
  entered_by_customer boolean not null default false,
  created_side text not null default 'customer' check (created_side in ('customer', 'supplier')),
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  accepted_at timestamptz,
  escalated_at timestamptz
);
create index work_items_engagement on gov.work_items (engagement_id, status);

create function gov.work_item_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
  e gov.engagements;
  side text;
  st uuid;
  lt text;
begin
  select * into e from gov.engagements where id = new.engagement_id;
  if e.id is null or e.tenant_id <> new.tenant_id then
    raise exception 'Engagement belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;
  if tg_op = 'UPDATE' and (new.engagement_id <> old.engagement_id or new.tenant_id <> old.tenant_id) then
    raise exception 'A work item cannot move to another engagement' using errcode = 'check_violation';
  end if;
  side := gov.engagement_side(new.engagement_id);
  if side is null and not deciding then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  st := (select s.supplier_tenant_id from gov.suppliers s where s.id = e.supplier_id);

  if new.sow_line_id is not null and (tg_op = 'INSERT' or new.sow_line_id is distinct from old.sow_line_id) then
    select l.line_type into lt from gov.sow_lines l join gov.sow_versions v on v.id = l.sow_version_id
     where l.id = new.sow_line_id and v.engagement_id = new.engagement_id;
    if lt is null then
      raise exception 'That SOW line belongs to another engagement' using errcode = 'foreign_key_violation';
    end if;
    if lt in ('deliverable', 'milestone') then new.evidence_required := true; end if;
  end if;
  if new.obligation_id is not null and (tg_op = 'INSERT' or new.obligation_id is distinct from old.obligation_id) then
    if not exists (select 1 from gov.extracted_items i where i.id = new.obligation_id and i.tenant_id = new.tenant_id and i.kind = 'obligation') then
      raise exception 'That obligation belongs to another organisation' using errcode = 'foreign_key_violation';
    end if;
    new.evidence_required := true;
  end if;

  if new.owner_user is not null and (tg_op = 'INSERT' or new.owner_user is distinct from old.owner_user) then
    if exists (select 1 from gov.memberships m where m.tenant_id = new.tenant_id and m.user_id = new.owner_user) then
      new.owner_side := 'customer';
    elsif st is not null and exists (select 1 from gov.memberships m where m.tenant_id = st and m.user_id = new.owner_user) then
      new.owner_side := 'supplier';
    else
      raise exception 'The owner must be someone on this engagement' using errcode = 'check_violation';
    end if;
  end if;

  if tg_op = 'INSERT' then
    new.ref := coalesce(new.ref, 'WI-' || lpad(nextval('gov.work_item_seq')::text, 4, '0'));
    if not deciding then
      new.status := 'planned';
      new.completed_at := null; new.accepted_at := null; new.blocked_reason := null;
      new.rejection_reason := null; new.corrective_due := null;
    end if;
    new.created_side := coalesce(side, 'customer');
    new.entered_by_customer := new.created_side = 'customer' and new.owner_side = 'supplier';
    return new;
  end if;

  if not deciding and (new.status is distinct from old.status or new.completed_at is distinct from old.completed_at
       or new.accepted_at is distinct from old.accepted_at or new.blocked_reason is distinct from old.blocked_reason
       or new.rejection_reason is distinct from old.rejection_reason or new.corrective_due is distinct from old.corrective_due
       or new.ref is distinct from old.ref or new.created_side is distinct from old.created_side
       or new.entered_by_customer is distinct from old.entered_by_customer) then
    raise exception 'Use the work item actions to change its status' using errcode = 'insufficient_privilege';
  end if;
  if not deciding and old.status in ('completed', 'accepted')
     and ((new.sow_line_id is not null and new.sow_line_id is distinct from old.sow_line_id)
          or (new.obligation_id is not null and new.obligation_id is distinct from old.obligation_id)) then
    raise exception 'A completed work item keeps its links' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger work_items_rules before insert or update on gov.work_items
  for each row execute function gov.work_item_rules();

-- May the caller act as the work item's owner?
create function gov.acts_as_work_owner(w gov.work_items)
returns boolean language sql stable security definer set search_path = '' as $$
  select w.owner_user = auth.uid()
      or (gov.engagement_side(w.engagement_id) = 'customer' and (gov.can_review_delivery(w.engagement_id) and (w.owner_side = 'customer' or w.entered_by_customer
            or gov.engagement_supplier_tenant(w.engagement_id) is null)))
      or (gov.engagement_side(w.engagement_id) = 'supplier' and w.owner_side = 'supplier'
          and gov.is_supplier_editor(gov.engagement_supplier_tenant(w.engagement_id)));
$$;

create function gov.move_work_item(p_item uuid, p_to text, p_reason text default null, p_corrective_due date default null)
returns gov.work_items language plpgsql security definer set search_path = '' as $$
declare
  w gov.work_items;
  side text;
  target text := p_to;
begin
  select * into w from gov.work_items where id = p_item for update;
  side := case when w.id is not null then gov.engagement_side(w.engagement_id) end;
  if side is null then
    raise exception 'Work item not found' using errcode = 'no_data_found';
  end if;
  if p_to = 'accepted' then
    raise exception 'Work is accepted only through the acceptance cycle' using errcode = 'check_violation';
  end if;
  if p_to = 'rejected_corrective' then
    if not (side = 'customer' and gov.can_review_delivery(w.engagement_id)) then
      raise exception 'Only a customer reviewer can reject work' using errcode = 'insufficient_privilege';
    end if;
    if w.status not in ('review_required', 'completed') then
      raise exception 'Only work under review or completed can be rejected' using errcode = 'check_violation';
    end if;
    if coalesce(btrim(p_reason), '') = '' or p_corrective_due is null then
      raise exception 'Give the reason and the corrective action due date' using errcode = 'check_violation';
    end if;
  else
    if not gov.acts_as_work_owner(w) then
      raise exception 'Only the owner can move this work item' using errcode = 'insufficient_privilege';
    end if;
    if p_to = 'blocked' and coalesce(btrim(p_reason), '') = '' then
      raise exception 'Say why the work is blocked' using errcode = 'check_violation';
    end if;
    if p_to = 'completed' and w.evidence_required then
      target := case when exists (select 1 from gov.evidence ev where ev.work_item_id = w.id and ev.review_status = 'submitted')
                     then 'review_required' else 'evidence_due' end;
    end if;
    if not ((w.status = 'planned' and p_to = 'in_progress')
         or (w.status = 'in_progress' and p_to in ('blocked', 'completed'))
         or (w.status = 'blocked' and p_to = 'in_progress')
         or (w.status = 'rejected_corrective' and p_to = 'in_progress')) then
      raise exception 'A work item cannot move from % to %', replace(w.status, '_', ' '), replace(p_to, '_', ' ') using errcode = 'check_violation';
    end if;
  end if;

  perform set_config('gov.deciding', 'on', true);
  update gov.work_items set status = target,
         blocked_reason = case when target = 'blocked' then btrim(p_reason) when target = 'in_progress' then null else blocked_reason end,
         rejection_reason = case when target = 'rejected_corrective' then btrim(p_reason) else rejection_reason end,
         corrective_due = case when target = 'rejected_corrective' then p_corrective_due else corrective_due end,
         completed_at = case when target = 'completed' then now() when target in ('in_progress', 'rejected_corrective') then null else completed_at end
   where id = p_item returning * into w;
  perform set_config('gov.deciding', 'off', true);

  if target = 'blocked' then
    perform gov.notify_engagement_owner(w.engagement_id, 'work_blocked', w.ref || ' is blocked: ' || w.title, btrim(p_reason),
                                        '/app/engagements/' || w.engagement_id || '?tab=work');
  elsif target = 'rejected_corrective' then
    perform gov.notify_supplier(w.engagement_id, 'work_rejected', w.ref || ' needs corrective action', btrim(p_reason),
                                '/app/supplier/engagements/' || w.engagement_id);
  end if;
  return w;
end;
$$;

-- Bulk close only for items that need no evidence; returns how many closed.
create function gov.bulk_complete_work_items(p_items uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare
  w gov.work_items;
  n integer := 0;
begin
  for w in select * from gov.work_items where id = any (p_items) and status = 'in_progress' and not evidence_required loop
    if gov.acts_as_work_owner(w) then
      perform gov.move_work_item(w.id, 'completed');
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

create table gov.work_item_comments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  work_item_id uuid not null references gov.work_items (id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 4000),
  author uuid not null default auth.uid() references auth.users (id),
  author_side text not null default 'customer',
  created_at timestamptz not null default now()
);
create index work_item_comments_item on gov.work_item_comments (work_item_id, created_at);

create function gov.work_item_comment_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  w gov.work_items;
begin
  select * into w from gov.work_items where id = new.work_item_id;
  new.tenant_id := w.tenant_id;
  new.author := auth.uid();
  new.author_side := coalesce(gov.engagement_side(w.engagement_id), 'customer');
  return new;
end;
$$;
create trigger work_item_comments_rules before insert on gov.work_item_comments
  for each row execute function gov.work_item_comment_rules();

-- A work item linked to a line no longer in the current approved SOW.
create function gov.work_item_line_in_baseline(p_item uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when w.sow_line_id is null then true else exists (
    select 1 from gov.sow_lines l2 join gov.sow_versions v2 on v2.id = l2.sow_version_id
    where v2.engagement_id = w.engagement_id and v2.status = 'approved' and l2.ref = l.ref) end
  from gov.work_items w left join gov.sow_lines l on l.id = w.sow_line_id where w.id = p_item;
$$;

-- -----------------------------------------------------------------------------
-- Evidence (M14-R01/R06/R07)
-- -----------------------------------------------------------------------------

create table gov.evidence_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  sow_line_id uuid references gov.sow_lines (id) on delete set null,
  obligation_id uuid references gov.extracted_items (id) on delete set null,
  work_item_id uuid references gov.work_items (id) on delete set null,
  description text not null check (length(btrim(description)) between 3 and 2000),
  evidence_type text not null default 'document',
  due_date date not null,
  status text not null default 'open' check (status in ('open', 'fulfilled', 'cancelled')),
  requested_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
create index evidence_requests_engagement on gov.evidence_requests (engagement_id, status);

create function gov.evidence_request_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from gov.engagements e where e.id = new.engagement_id and e.tenant_id = new.tenant_id) then
    raise exception 'Engagement belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;
  if new.work_item_id is not null and not exists (select 1 from gov.work_items w where w.id = new.work_item_id and w.engagement_id = new.engagement_id) then
    raise exception 'That work item belongs to another engagement' using errcode = 'foreign_key_violation';
  end if;
  if new.sow_line_id is not null and not exists (select 1 from gov.sow_lines l join gov.sow_versions v on v.id = l.sow_version_id
                                                 where l.id = new.sow_line_id and v.engagement_id = new.engagement_id) then
    raise exception 'That SOW line belongs to another engagement' using errcode = 'foreign_key_violation';
  end if;
  if tg_op = 'INSERT' then
    new.status := 'open';
    perform gov.notify_supplier(new.engagement_id, 'evidence_requested', 'Evidence requested',
      new.description || ' (due ' || to_char(new.due_date, 'FMDD Mon YYYY') || ')', '/app/supplier/engagements/' || new.engagement_id, true);
  end if;
  return new;
end;
$$;
create trigger evidence_requests_rules before insert or update on gov.evidence_requests
  for each row execute function gov.evidence_request_rules();

create table gov.evidence (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  sow_version_id uuid references gov.sow_versions (id) on delete set null,
  sow_line_id uuid references gov.sow_lines (id) on delete set null,
  obligation_id uuid references gov.extracted_items (id) on delete set null,
  work_item_id uuid references gov.work_items (id) on delete set null,
  request_id uuid references gov.evidence_requests (id) on delete set null,
  title text not null check (length(btrim(title)) between 2 and 200),
  evidence_type text not null default 'document' check (evidence_type in (
    'document', 'test_report', 'screenshot', 'log', 'service_report', 'sign_off', 'jira_issue', 'other')),
  source text not null default 'upload' check (source in ('native', 'upload', 'jira', 'message')),
  source_ref text,
  document_id uuid references gov.documents (id) on delete set null,
  file_hash text,
  derivation text not null default 'manual' check (derivation in ('direct', 'derived', 'manual')),
  visibility text not null default 'shared' check (visibility in ('internal', 'shared')),
  period_start date,
  period_end date,
  note text not null default '',
  submitted_by uuid default auth.uid() references auth.users (id),
  submitted_side text not null default 'customer' check (submitted_side in ('customer', 'supplier')),
  captured_at timestamptz not null default now(),
  review_status text not null default 'submitted' check (review_status in ('submitted', 'accepted', 'insufficient', 'rejected')),
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz,
  review_note text,
  source_changed boolean not null default false,
  inaccessible boolean not null default false,
  conflicting boolean not null default false,
  conflict_with uuid references gov.evidence (id) on delete set null,
  ai_summary text,
  ai_provenance jsonb,
  check (period_end is null or period_start is null or period_end >= period_start)
);
create index evidence_engagement on gov.evidence (engagement_id, review_status);
create index evidence_work_item on gov.evidence (work_item_id) where work_item_id is not null;

-- Link history: every link an evidence item has had (relinks keep the old one).
create table gov.evidence_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  evidence_id uuid not null references gov.evidence (id) on delete cascade,
  sow_line_id uuid,
  obligation_id uuid,
  work_item_id uuid,
  note text,
  changed_by uuid default auth.uid() references auth.users (id),
  changed_at timestamptz not null default now()
);

create function gov.evidence_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
  e gov.engagements;
  side text;
  st uuid;
  d gov.documents;
begin
  select * into e from gov.engagements where id = new.engagement_id;
  if e.id is null or e.tenant_id <> new.tenant_id then
    raise exception 'Engagement belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;
  if new.work_item_id is not null and not exists (select 1 from gov.work_items w where w.id = new.work_item_id and w.engagement_id = new.engagement_id) then
    raise exception 'That work item belongs to another engagement' using errcode = 'foreign_key_violation';
  end if;
  if new.sow_line_id is not null then
    select l.sow_version_id into new.sow_version_id from gov.sow_lines l join gov.sow_versions v on v.id = l.sow_version_id
     where l.id = new.sow_line_id and v.engagement_id = new.engagement_id;
    if new.sow_version_id is null then
      raise exception 'That SOW line belongs to another engagement' using errcode = 'foreign_key_violation';
    end if;
  end if;
  if new.obligation_id is not null and not exists (select 1 from gov.extracted_items i where i.id = new.obligation_id and i.tenant_id = new.tenant_id) then
    raise exception 'That obligation belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;
  if tg_op = 'UPDATE' then
    return new;  -- no update grant: only the evidence actions (and FK set-null) get here
  end if;

  side := gov.engagement_side(new.engagement_id);
  if side is null then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  st := gov.engagement_supplier_tenant(new.engagement_id);
  if new.document_id is not null then
    select * into d from gov.documents where id = new.document_id;
    if d.id is null or not (d.tenant_id = new.tenant_id or d.tenant_id = st) then
      raise exception 'That document belongs to another organisation' using errcode = 'foreign_key_violation';
    end if;
    new.file_hash := coalesce(new.file_hash, d.file_hash);
  end if;
  if new.work_item_id is null and new.sow_line_id is null and new.obligation_id is null and new.request_id is null then
    raise exception 'Link the evidence to a SOW line, obligation, work item or request' using errcode = 'check_violation';
  end if;
  if new.request_id is not null then
    if not exists (select 1 from gov.evidence_requests r where r.id = new.request_id and r.engagement_id = new.engagement_id) then
      raise exception 'That request belongs to another engagement' using errcode = 'foreign_key_violation';
    end if;
    select coalesce(new.sow_line_id, r.sow_line_id), coalesce(new.obligation_id, r.obligation_id), coalesce(new.work_item_id, r.work_item_id)
      into new.sow_line_id, new.obligation_id, new.work_item_id from gov.evidence_requests r where r.id = new.request_id;
  end if;
  new.submitted_by := auth.uid();
  new.submitted_side := side;
  if side = 'supplier' then new.visibility := 'shared'; end if;
  new.review_status := 'submitted';
  new.reviewed_by := null; new.reviewed_at := null; new.review_note := null;
  new.conflicting := false; new.conflict_with := null; new.inaccessible := false; new.source_changed := false;
  new.captured_at := now();
  return new;
end;
$$;
create trigger evidence_rules before insert or update on gov.evidence
  for each row execute function gov.evidence_rules();

create function gov.evidence_after_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into gov.evidence_links (tenant_id, evidence_id, sow_line_id, obligation_id, work_item_id, note, changed_by)
  values (new.tenant_id, new.id, new.sow_line_id, new.obligation_id, new.work_item_id, 'Submitted', new.submitted_by);
  perform set_config('gov.deciding', 'on', true);
  if new.work_item_id is not null then
    update gov.work_items set status = 'review_required' where id = new.work_item_id and status = 'evidence_due';
  end if;
  if new.request_id is not null then
    update gov.evidence_requests set status = 'fulfilled' where id = new.request_id and status = 'open';
  end if;
  perform set_config('gov.deciding', 'off', true);
  if new.submitted_side = 'supplier' then
    perform gov.notify_engagement_owner(new.engagement_id, 'evidence_submitted', 'Evidence to review: ' || new.title, '',
                                        '/app/engagements/' || new.engagement_id || '?tab=evidence');
  end if;
  return new;
end;
$$;
create trigger evidence_after_insert after insert on gov.evidence
  for each row execute function gov.evidence_after_insert();

create function gov.review_evidence(p_evidence uuid, p_decision text, p_note text default null)
returns gov.evidence language plpgsql security definer set search_path = '' as $$
declare
  ev gov.evidence;
begin
  select * into ev from gov.evidence where id = p_evidence for update;
  if ev.id is null or not gov.can_review_delivery(ev.engagement_id) then
    raise exception 'Only a customer reviewer can review evidence' using errcode = 'insufficient_privilege';
  end if;
  if p_decision not in ('accepted', 'insufficient', 'rejected') then
    raise exception 'Unknown review decision' using errcode = 'invalid_parameter_value';
  end if;
  if p_decision <> 'accepted' and coalesce(btrim(p_note), '') = '' then
    raise exception 'Say what is missing or wrong' using errcode = 'check_violation';
  end if;
  if p_decision = 'accepted' and ev.conflicting then
    raise exception 'Resolve the conflicting evidence first' using errcode = 'check_violation';
  end if;
  if ev.submitted_by = auth.uid() and ev.submitted_side = 'customer' and p_decision = 'accepted' then
    raise exception 'Someone else must review evidence you submitted' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.evidence set review_status = p_decision, reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(btrim(p_note), '')
   where id = p_evidence returning * into ev;
  if ev.work_item_id is not null then
    if p_decision = 'accepted' then
      update gov.work_items set status = 'completed', completed_at = now() where id = ev.work_item_id and status = 'review_required';
    elsif not exists (select 1 from gov.evidence x where x.work_item_id = ev.work_item_id and x.review_status = 'submitted') then
      update gov.work_items set status = 'evidence_due' where id = ev.work_item_id and status = 'review_required';
    end if;
  end if;
  perform set_config('gov.deciding', 'off', true);
  if ev.submitted_side = 'supplier' then
    perform gov.notify_supplier(ev.engagement_id, 'evidence_reviewed', 'Evidence ' || replace(p_decision, '_', ' ') || ': ' || ev.title,
                                coalesce(p_note, ''), '/app/supplier/engagements/' || ev.engagement_id);
  end if;
  return ev;
end;
$$;

-- The reviewer relinks evidence uploaded against the wrong commitment.
create function gov.relink_evidence(p_evidence uuid, p_sow_line uuid, p_work_item uuid, p_obligation uuid, p_note text default null)
returns gov.evidence language plpgsql security definer set search_path = '' as $$
declare
  ev gov.evidence;
begin
  select * into ev from gov.evidence where id = p_evidence for update;
  if ev.id is null or not gov.can_review_delivery(ev.engagement_id) then
    raise exception 'Only a customer reviewer can relink evidence' using errcode = 'insufficient_privilege';
  end if;
  if p_sow_line is null and p_work_item is null and p_obligation is null then
    raise exception 'Link the evidence to a SOW line, obligation or work item' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.evidence set sow_line_id = p_sow_line, work_item_id = p_work_item, obligation_id = p_obligation,
         sow_version_id = case when p_sow_line is null then null else sow_version_id end
   where id = p_evidence returning * into ev;
  perform set_config('gov.deciding', 'off', true);
  insert into gov.evidence_links (tenant_id, evidence_id, sow_line_id, obligation_id, work_item_id, note)
  values (ev.tenant_id, ev.id, p_sow_line, p_obligation, p_work_item, coalesce(nullif(btrim(p_note), ''), 'Relinked'));
  return ev;
end;
$$;

-- Two sources disagree: both marked conflicting until the reviewer picks one.
create function gov.mark_evidence_conflict(p_evidence uuid, p_other uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a gov.evidence;
  b gov.evidence;
begin
  select * into a from gov.evidence where id = p_evidence for update;
  select * into b from gov.evidence where id = p_other for update;
  if a.id is null or b.id is null or a.engagement_id <> b.engagement_id or not gov.can_review_delivery(a.engagement_id) then
    raise exception 'Only a customer reviewer can mark evidence on the same engagement as conflicting' using errcode = 'insufficient_privilege';
  end if;
  if a.id = b.id then
    raise exception 'Pick two different evidence items' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.evidence set conflicting = true, conflict_with = b.id where id = a.id;
  update gov.evidence set conflicting = true, conflict_with = a.id where id = b.id;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

create function gov.resolve_evidence_conflict(p_valid uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a gov.evidence;
begin
  select * into a from gov.evidence where id = p_valid for update;
  if a.id is null or not gov.can_review_delivery(a.engagement_id) then
    raise exception 'Only a customer reviewer can resolve a conflict' using errcode = 'insufficient_privilege';
  end if;
  if not a.conflicting then
    raise exception 'This evidence is not in conflict' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'Say why this source is the valid one' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.evidence set conflicting = false, conflict_with = null, review_status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(),
         review_note = 'Conflicts with ' || a.title || ': ' || btrim(p_note)
   where id = a.conflict_with;
  update gov.evidence set conflicting = false, conflict_with = null where id = a.id;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- A connector was disconnected (or reconnected): its evidence stays, flagged.
create function gov.set_evidence_source_access(p_tenant uuid, p_source text, p_accessible boolean)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  if not gov.has_role(p_tenant, array['org_admin']::gov.member_role[]) then
    raise exception 'Only an org admin can change connector access' using errcode = 'insufficient_privilege';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.evidence set inaccessible = not p_accessible where tenant_id = p_tenant and source = p_source;
  get diagnostics n = row_count;
  perform set_config('gov.deciding', 'off', true);
  return n;
end;
$$;

-- -----------------------------------------------------------------------------
-- Acceptance (M14-R03/R04)
-- -----------------------------------------------------------------------------

alter table gov.engagements
  add column deemed_acceptance_days integer check (deemed_acceptance_days is null or deemed_acceptance_days between 1 and 90),
  add column deemed_confirmed_by uuid references auth.users (id),
  add column deemed_confirmed_at timestamptz,
  add column timesheet_deadline_days integer check (timesheet_deadline_days is null or timesheet_deadline_days between 0 and 60);
alter table gov.sow_lines add column allow_conditional boolean not null default true;

-- The customer confirms the contract's deemed-acceptance clause (or removes it).
create function gov.confirm_deemed_acceptance(p_engagement uuid, p_days integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
begin
  select * into e from gov.engagements where id = p_engagement for update;
  if e.id is null or not gov.is_member(e.tenant_id) then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  if not gov.has_role(e.tenant_id, array['contract_manager', 'legal', 'org_admin']::gov.member_role[]) then
    raise exception 'Only a contract manager or legal can confirm the deemed-acceptance clause' using errcode = 'insufficient_privilege';
  end if;
  update gov.engagements set deemed_acceptance_days = p_days,
         deemed_confirmed_by = case when p_days is null then null else auth.uid() end,
         deemed_confirmed_at = case when p_days is null then null else now() end
   where id = p_engagement;
end;
$$;

create table gov.acceptance_submissions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  sow_version_id uuid not null references gov.sow_versions (id),
  sow_line_id uuid not null references gov.sow_lines (id),
  cycle integer not null default 1,
  status text not null default 'submitted' check (status in ('submitted', 'accepted', 'conditionally_accepted', 'rejected', 'deemed', 'withdrawn')),
  note text not null default '',
  submitted_by uuid default auth.uid() references auth.users (id),
  submitted_side text not null default 'supplier',
  submitted_on date not null default current_date,
  deemed_on date,
  warned_3 boolean not null default false,
  warned_1 boolean not null default false,
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  decision_note text,
  conditions text,
  condition_due date,
  issue_exception_id uuid references gov.exceptions (id),
  created_at timestamptz not null default now()
);
create unique index acceptance_one_open_per_line on gov.acceptance_submissions (sow_line_id) where status = 'submitted';
create index acceptance_engagement on gov.acceptance_submissions (engagement_id, status);

create function gov.acceptance_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  e gov.engagements;
begin
  if coalesce(current_setting('gov.deciding', true), '') <> 'on' then
    raise exception 'Use the acceptance actions' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'INSERT' or new.submitted_on is distinct from old.submitted_on then
    select * into e from gov.engagements where id = new.engagement_id;
    new.deemed_on := case when e.deemed_confirmed_at is not null and e.deemed_acceptance_days is not null
                          then gov.add_business_days(new.submitted_on, e.deemed_acceptance_days) end;
  end if;
  return new;
end;
$$;
create trigger acceptance_rules before insert or update on gov.acceptance_submissions
  for each row execute function gov.acceptance_rules();

create function gov.submit_acceptance(p_line uuid, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  l gov.sow_lines;
  v gov.sow_versions;
  side text;
  n integer;
  sid uuid;
begin
  select * into l from gov.sow_lines where id = p_line;
  select * into v from gov.sow_versions where id = l.sow_version_id;
  side := case when v.id is not null then gov.engagement_side(v.engagement_id) end;
  if side is null then
    raise exception 'SOW line not found' using errcode = 'no_data_found';
  end if;
  if side = 'customer' and not (gov.can_review_delivery(v.engagement_id) and gov.engagement_supplier_tenant(v.engagement_id) is null) then
    raise exception 'The supplier submits work for acceptance' using errcode = 'insufficient_privilege';
  end if;
  if v.status <> 'approved' then
    raise exception 'Submit against the current approved SOW version' using errcode = 'check_violation';
  end if;
  if l.line_type not in ('deliverable', 'milestone') then
    raise exception 'Only deliverables and milestones go through acceptance' using errcode = 'check_violation';
  end if;
  if exists (select 1 from gov.acceptance_submissions a where a.sow_line_id = p_line and a.status = 'submitted') then
    raise exception 'This line is already waiting for a decision' using errcode = 'check_violation';
  end if;
  if exists (select 1 from gov.acceptance_submissions a where a.sow_line_id = p_line and a.status in ('accepted', 'conditionally_accepted', 'deemed')) then
    raise exception 'This line is already accepted' using errcode = 'check_violation';
  end if;
  if exists (select 1 from gov.evidence ev left join gov.work_items w on w.id = ev.work_item_id
             where ev.engagement_id = v.engagement_id and ev.conflicting
               and (ev.sow_line_id = p_line or w.sow_line_id = p_line)) then
    raise exception 'Conflicting evidence must be resolved before acceptance' using errcode = 'check_violation';
  end if;
  select count(*) into n from gov.acceptance_submissions a where a.sow_line_id = p_line and a.status = 'rejected';
  perform set_config('gov.deciding', 'on', true);
  insert into gov.acceptance_submissions (tenant_id, engagement_id, sow_version_id, sow_line_id, cycle, note, submitted_by, submitted_side, submitted_on)
  values (v.tenant_id, v.engagement_id, v.id, p_line, n + 1, coalesce(btrim(p_note), ''), auth.uid(), side, gov.today())
  returning id into sid;
  perform set_config('gov.deciding', 'off', true);
  perform gov.notify_engagement_owner(v.engagement_id, 'acceptance_submitted', 'Acceptance requested: ' || l.ref || ' ' || l.title,
    'Criteria: ' || coalesce(l.acceptance_criteria, ''), '/app/engagements/' || v.engagement_id || '?tab=acceptance', true);
  return sid;
end;
$$;

create function gov.decide_acceptance(p_submission uuid, p_decision text, p_note text default null,
                                      p_conditions text default null, p_condition_due date default null)
returns gov.acceptance_submissions language plpgsql security definer set search_path = '' as $$
declare
  a gov.acceptance_submissions;
  l gov.sow_lines;
  rejections integer;
  xid uuid;
begin
  select * into a from gov.acceptance_submissions where id = p_submission for update;
  if a.id is null or not gov.can_review_delivery(a.engagement_id) then
    raise exception 'Only the acceptance owner can decide' using errcode = 'insufficient_privilege';
  end if;
  if a.status <> 'submitted' then
    raise exception 'This submission is already decided' using errcode = 'check_violation';
  end if;
  select * into l from gov.sow_lines where id = a.sow_line_id;
  if p_decision not in ('accepted', 'conditionally_accepted', 'rejected') then
    raise exception 'Unknown acceptance decision' using errcode = 'invalid_parameter_value';
  end if;
  if p_decision = 'conditionally_accepted' and not l.allow_conditional then
    raise exception 'This line does not allow conditional acceptance' using errcode = 'check_violation';
  end if;
  if p_decision <> 'accepted' and coalesce(btrim(p_note), '') = '' then
    raise exception 'Give the reasons for the decision' using errcode = 'check_violation';
  end if;
  if p_decision = 'conditionally_accepted' and (coalesce(btrim(p_conditions), '') = '' or p_condition_due is null) then
    raise exception 'State the conditions and when they are due' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.acceptance_submissions set status = p_decision, decided_by = auth.uid(), decided_at = now(),
         decision_note = nullif(btrim(p_note), ''), conditions = nullif(btrim(p_conditions), ''), condition_due = p_condition_due
   where id = p_submission returning * into a;
  if p_decision = 'rejected' then
    select count(*) into rejections from gov.acceptance_submissions x where x.sow_line_id = a.sow_line_id and x.status = 'rejected';
    if rejections >= 4 then
      insert into gov.exceptions (tenant_id, kind, severity, title, detail, entity, entity_id, engagement_id, created_by)
      values (a.tenant_id, 'issue', 'high', 'Acceptance rejected ' || rejections || ' times: ' || l.ref || ' ' || l.title,
              'The deliverable has failed acceptance more than three cycles. Latest reason: ' || btrim(p_note),
              'sow_line', a.sow_line_id, a.engagement_id, auth.uid())
      on conflict do nothing
      returning id into xid;
      update gov.acceptance_submissions set issue_exception_id = xid where id = a.id returning * into a;
    end if;
  else
    update gov.work_items w set status = 'accepted', accepted_at = now()
     where w.engagement_id = a.engagement_id and w.status = 'completed'
       and w.sow_line_id in (select l2.id from gov.sow_lines l2 join gov.sow_versions v2 on v2.id = l2.sow_version_id
                             where v2.engagement_id = a.engagement_id and l2.ref = l.ref);
  end if;
  perform set_config('gov.deciding', 'off', true);
  perform gov.notify_supplier(a.engagement_id, 'acceptance_decided', l.ref || ' ' || replace(p_decision, '_', ' '),
                              coalesce(p_note, ''), '/app/supplier/engagements/' || a.engagement_id, true);
  return a;
end;
$$;

create function gov.withdraw_acceptance(p_submission uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a gov.acceptance_submissions;
begin
  select * into a from gov.acceptance_submissions where id = p_submission for update;
  if a.id is null or gov.engagement_side(a.engagement_id) is distinct from a.submitted_side then
    raise exception 'Submission not found' using errcode = 'no_data_found';
  end if;
  if a.status <> 'submitted' then
    raise exception 'Only a pending submission can be withdrawn' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.acceptance_submissions set status = 'withdrawn' where id = p_submission;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- Service levels (M16-R01/R02/R03)
-- -----------------------------------------------------------------------------

create table gov.sla_definitions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  metric_key text not null check (metric_key ~ '^[a-z][a-z0-9_]{1,59}$'),
  name text not null check (length(btrim(name)) between 2 and 200),
  pattern text not null default 'availability' check (pattern in ('availability', 'response_time', 'resolution_time', 'count', 'other')),
  target numeric(14, 4) not null,
  unit text not null default '%',
  direction text not null default 'at_least' check (direction in ('at_least', 'at_most')),
  measurement_window text not null default 'monthly' check (measurement_window in ('monthly', 'quarterly')),
  time_zone text not null default 'Europe/London',
  business_calendar text not null default 'GB',
  priority text,
  priority_mapping jsonb not null default '{}',
  exclusions text[] not null default '{}',
  pause_rules text not null default '',
  data_source text not null default 'service_report',
  missing_data_rule text not null default 'not_calculable',
  credit_rule jsonb,
  active boolean not null default true,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  unique (engagement_id, metric_key)
);

create table gov.service_reports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  template_version text not null default 'v1',
  uploaded_by uuid default auth.uid() references auth.users (id),
  uploaded_side text not null check (uploaded_side in ('customer', 'supplier')),
  on_behalf boolean not null default false,
  document_id uuid references gov.documents (id) on delete set null,
  status text not null default 'current' check (status in ('current', 'superseded', 'disputed')),
  late boolean not null default false,
  submitted_at timestamptz not null default now()
);
create index service_reports_period on gov.service_reports (engagement_id, period_start);

create table gov.service_report_rows (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  report_id uuid not null references gov.service_reports (id) on delete cascade,
  metric_key text not null,
  period_start date not null,
  period_end date not null,
  value numeric(18, 4),
  numerator numeric(18, 4),
  denominator numeric(18, 4),
  exclusions jsonb not null default '{}'
);
create index service_report_rows_report on gov.service_report_rows (report_id);

create table gov.sla_measurements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  definition_id uuid not null references gov.sla_definitions (id) on delete cascade,
  period_start date not null,
  period_end date not null,
  calc_version text not null default 'v1',
  inputs jsonb not null default '{}',
  result numeric(18, 4),
  data_complete boolean not null default false,
  outcome text not null check (outcome in ('met', 'breached', 'not_calculable', 'not_supported', 'interim', 'disputed')),
  explanation text not null default '',
  calculated_at timestamptz not null default now(),
  unique (definition_id, period_start)
);

-- Deterministic calculation, version v1. The same inputs give the same result.
create function gov.calculate_sla_period(p_engagement uuid, p_period date)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  d gov.sla_definitions;
  ps date := date_trunc('month', p_period)::date;
  pe date := (date_trunc('month', p_period) + interval '1 month - 1 day')::date;
  qs date;
  num numeric; den numeric; val numeric; excl numeric; months integer;
  ignored text[];
  res numeric;
  v_outcome text;
  miss_ratio boolean;
  want integer;
  miss_val boolean;
  complete boolean;
  disputed boolean;
  expl text;
  mid uuid;
  e gov.engagements;
  n integer := 0;
  r record;
begin
  select * into e from gov.engagements where id = p_engagement;
  disputed := exists (select 1 from gov.service_reports s where s.engagement_id = p_engagement and s.period_start = ps and s.status = 'disputed');
  perform set_config('gov.deciding', 'on', true);
  for d in select * from gov.sla_definitions where engagement_id = p_engagement and active loop
    num := null; den := null; val := null; excl := 0; ignored := '{}'; res := null; complete := false; months := 0;
    v_outcome := null; expl := null; miss_ratio := false; miss_val := false;
    qs := case when d.measurement_window = 'quarterly' then date_trunc('quarter', ps)::date else ps end;
    want := (extract(year from ps)::integer * 12 + extract(month from ps)::integer) - (extract(year from qs)::integer * 12 + extract(month from qs)::integer) + 1;
    -- Sum the rows from the current reports in the window (one month, or the quarter to date).
    for r in
      select rw.* from gov.service_report_rows rw join gov.service_reports s on s.id = rw.report_id
      where s.engagement_id = p_engagement and s.status = 'current' and rw.metric_key = d.metric_key
        and rw.period_start between qs and ps
    loop
      months := months + 1;
      if r.numerator is not null then num := coalesce(num, 0) + r.numerator; end if;
      if r.denominator is not null then den := coalesce(den, 0) + r.denominator; end if;
      if r.value is not null then val := coalesce(val, 0) + r.value; end if;
      select coalesce(sum((x.value)::numeric) filter (where x.key = any (d.exclusions)), 0) + excl,
             ignored || coalesce(array_agg(x.key) filter (where not (x.key = any (d.exclusions))), '{}')
        into excl, ignored from jsonb_each_text(r.exclusions) x;
      -- a missing numerator, denominator or value in any month makes the window incomplete
      miss_ratio := miss_ratio or r.numerator is null or r.denominator is null;
      miss_val := miss_val or r.value is null;
    end loop;
    if miss_ratio then num := null; den := null; end if;
    if miss_val then val := null; end if;
    if d.pattern = 'other' then
      v_outcome := 'not_supported';
      expl := d.name || ': this metric pattern is not calculable in this release.';
    elsif disputed then
      v_outcome := 'disputed';
      expl := d.name || ': the customer and supplier figures differ. Excluded from health until resolved.';
    elsif d.pattern = 'count' then
      complete := val is not null and months = want;
      res := case when complete then val end;
    elsif num is not null and den is not null and den - excl > 0 and months = want then
      complete := true;
      res := round(num / (den - excl) * 100, 3);
    end if;
    if v_outcome is null or v_outcome not in ('not_supported', 'disputed') then
      if not complete then
        v_outcome := 'not_calculable';
        expl := d.name || ': not calculable for ' || to_char(ps, 'FMMon YYYY') || ' because the report is missing '
                || case when d.pattern = 'count' then 'the value' else 'the numerator or denominator' end || '.';
      else
        v_outcome := case when (d.direction = 'at_least' and res >= d.target) or (d.direction = 'at_most' and res <= d.target) then 'met' else 'breached' end;
        if d.measurement_window = 'quarterly' and extract(month from ps)::integer % 3 <> 0 then
          v_outcome := 'interim';
        end if;
        expl := d.name || ' ' || to_char(ps, 'FMMon YYYY') || ': ' || trim(to_char(res, 'FM999999990.999')) || d.unit
                || ' against a target of ' || case d.direction when 'at_least' then 'at least ' else 'at most ' end
                || trim(to_char(d.target, 'FM999999990.999')) || d.unit
                || case when d.pattern = 'count' then '' else ' (' || trim(to_char(num, 'FM999999999990.##')) || ' of '
                        || trim(to_char(den - excl, 'FM999999999990.##')) || case when excl > 0 then ' after excluding ' || trim(to_char(excl, 'FM999999999990.##')) else '' end || ')' end
                || case when v_outcome = 'interim' then '. Interim: the quarterly result is calculated at quarter end.'
                        else ': ' || case v_outcome when 'met' then 'met' else 'missed' end || '.' end
                || case when cardinality(ignored) > 0 then ' Not excluded (not in the SLA definition): ' || array_to_string(ignored, ', ') || '.' else '' end;
      end if;
    end if;
    insert into gov.sla_measurements as m (tenant_id, engagement_id, definition_id, period_start, period_end, calc_version, inputs, result, data_complete, outcome, explanation, calculated_at)
    values (d.tenant_id, p_engagement, d.id, ps, pe, 'v1',
            jsonb_build_object('numerator', num, 'denominator', den, 'value', val, 'excluded', excl, 'months', months, 'window_start', qs, 'target', d.target, 'direction', d.direction),
            res, complete, v_outcome, expl, now())
    on conflict (definition_id, period_start) do update set inputs = excluded.inputs, result = excluded.result, data_complete = excluded.data_complete,
      outcome = excluded.outcome, explanation = excluded.explanation, calc_version = excluded.calc_version, calculated_at = excluded.calculated_at
    returning m.id into mid;
    if v_outcome = 'breached' then
      insert into gov.exceptions (tenant_id, kind, severity, title, detail, entity, entity_id, engagement_id, created_by)
      values (d.tenant_id, 'sla_breach', 'high', d.name || ' missed in ' || to_char(ps, 'FMMon YYYY'), expl, 'sla_measurement', mid, p_engagement, null)
      on conflict do nothing;
    else
      update gov.exceptions set status = 'closed', close_note = 'Corrected: the recalculated result is ' || v_outcome
       where entity_id = mid and kind = 'sla_breach' and status in ('detected');
    end if;
    n := n + 1;
  end loop;
  perform set_config('gov.deciding', 'off', true);
  return n;
end;
$$;

-- M16-R02: one report per period per side; row-level validation.
-- p_rows: [{metric_key, value, numerator, denominator, exclusions, period_start, period_end}]
create function gov.submit_service_report(p_engagement uuid, p_period date, p_rows jsonb, p_document uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
  side text := gov.engagement_side(p_engagement);
  ps date := date_trunc('month', p_period)::date;
  pe date := (date_trunc('month', p_period) + interval '1 month - 1 day')::date;
  rw jsonb;
  i integer := 0;
  errs text[] := '{}';
  seen text[] := '{}';
  rid uuid;
  other gov.service_reports;
  differs boolean;
  k text;
begin
  select * into e from gov.engagements where id = p_engagement;
  if side is null then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  if side = 'customer' and not gov.can_review_delivery(p_engagement) then
    raise exception 'Only a customer reviewer can upload a report on the supplier''s behalf' using errcode = 'insufficient_privilege';
  end if;
  if side = 'supplier' and not gov.is_supplier_editor(gov.engagement_supplier_tenant(p_engagement)) then
    raise exception 'Only the supplier''s admins and delivery leads can upload reports' using errcode = 'insufficient_privilege';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'The report has no rows' using errcode = 'check_violation';
  end if;
  for rw in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    k := rw ->> 'metric_key';
    if k is null or not exists (select 1 from gov.sla_definitions d where d.engagement_id = p_engagement and d.metric_key = k) then
      errs := errs || ('Row ' || i || ': unknown metric ' || coalesce(k, '(blank)'));
      continue;
    end if;
    if k = any (seen) then
      errs := errs || ('Row ' || i || ': ' || k || ' appears twice');
    end if;
    seen := seen || k;
    if coalesce((rw ->> 'period_start')::date, ps) <> ps or coalesce((rw ->> 'period_end')::date, pe) <> pe then
      errs := errs || ('Row ' || i || ': one period per row (' || to_char(ps, 'FMMon YYYY') || ')');
    end if;
    begin
      if (rw ->> 'numerator')::numeric < 0 or (rw ->> 'denominator')::numeric < 0 or (rw ->> 'value')::numeric < 0 then
        errs := errs || ('Row ' || i || ': figures cannot be negative');
      elsif (rw ->> 'numerator')::numeric > (rw ->> 'denominator')::numeric then
        errs := errs || ('Row ' || i || ': numerator is larger than the denominator');
      end if;
    exception when invalid_text_representation then
      errs := errs || ('Row ' || i || ': figures must be numbers');
    end;
  end loop;
  if cardinality(errs) > 0 then
    raise exception '%', array_to_string(errs, '; ') using errcode = 'check_violation';
  end if;

  insert into gov.service_reports (tenant_id, engagement_id, period_start, period_end, uploaded_side, on_behalf, document_id, late)
  values (e.tenant_id, p_engagement, ps, pe, side, side = 'customer', p_document, gov.today() > gov.add_business_days(pe, 5))
  returning id into rid;
  insert into gov.service_report_rows (tenant_id, report_id, metric_key, period_start, period_end, value, numerator, denominator, exclusions)
  select e.tenant_id, rid, r ->> 'metric_key', ps, pe, (r ->> 'value')::numeric, (r ->> 'numerator')::numeric, (r ->> 'denominator')::numeric,
         coalesce(r -> 'exclusions', '{}')
  from jsonb_array_elements(p_rows) r;

  -- Earlier current report for the same period: same side → superseded; other
  -- side with different figures → both kept and marked disputed.
  for other in select * from gov.service_reports s where s.engagement_id = p_engagement and s.period_start = ps and s.id <> rid and s.status in ('current', 'disputed') loop
    if other.uploaded_side = side then
      update gov.service_reports set status = 'superseded' where id = other.id;
    else
      select exists (select metric_key, value, numerator, denominator, exclusions from gov.service_report_rows where report_id = other.id
                     except select metric_key, value, numerator, denominator, exclusions from gov.service_report_rows where report_id = rid)
          or exists (select metric_key, value, numerator, denominator, exclusions from gov.service_report_rows where report_id = rid
                     except select metric_key, value, numerator, denominator, exclusions from gov.service_report_rows where report_id = other.id)
        into differs;
      if differs then
        update gov.service_reports set status = 'disputed' where id in (other.id, rid);
      else
        update gov.service_reports set status = 'superseded' where id = other.id;
      end if;
    end if;
  end loop;

  perform set_config('gov.deciding', 'on', true);
  update gov.exceptions set status = 'closed', close_note = 'Service report received'
   where entity_id = md5('service_report:' || p_engagement || ':' || ps)::uuid and kind = 'obligation_overdue' and status not in ('closed', 'waived');
  perform set_config('gov.deciding', 'off', true);
  perform gov.calculate_sla_period(p_engagement, ps);
  return rid;
end;
$$;

-- Resolve a dispute: the chosen report becomes current, the other superseded.
create function gov.resolve_report_dispute(p_report uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s gov.service_reports;
begin
  select * into s from gov.service_reports where id = p_report for update;
  if s.id is null or not gov.can_review_delivery(s.engagement_id) then
    raise exception 'Only a customer reviewer can resolve a report dispute' using errcode = 'insufficient_privilege';
  end if;
  if s.status <> 'disputed' then
    raise exception 'This report is not disputed' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'Say why these figures are the right ones' using errcode = 'check_violation';
  end if;
  update gov.service_reports set status = 'superseded' where engagement_id = s.engagement_id and period_start = s.period_start and status = 'disputed' and id <> s.id;
  update gov.service_reports set status = 'current' where id = s.id;
  perform gov.calculate_sla_period(s.engagement_id, s.period_start);
end;
$$;

create function gov.recalculate_sla(p_engagement uuid, p_period date)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if not gov.can_review_delivery(p_engagement) then
    raise exception 'Only a customer reviewer can recalculate' using errcode = 'insufficient_privilege';
  end if;
  return gov.calculate_sla_period(p_engagement, p_period);
end;
$$;

-- Engagement health: unknown when the latest SLA inputs are incomplete;
-- red on a breach or critical exception; amber on high exceptions or blocked
-- or overdue work; otherwise green. Disputed measurements do not count.
create function gov.engagement_health(p_engagement uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  latest date;
begin
  if gov.engagement_side(p_engagement) is null then
    return null;
  end if;
  select max(period_start) into latest from gov.sla_measurements where engagement_id = p_engagement and outcome <> 'disputed';
  if exists (select 1 from gov.sla_definitions d where d.engagement_id = p_engagement and d.active and d.pattern <> 'other') then
    if latest is null or exists (select 1 from gov.sla_measurements m where m.engagement_id = p_engagement and m.period_start = latest and m.outcome = 'not_calculable') then
      return 'unknown';
    end if;
  end if;
  if exists (select 1 from gov.sla_measurements m where m.engagement_id = p_engagement and m.period_start = latest and m.outcome = 'breached')
     or exists (select 1 from gov.exceptions x where x.engagement_id = p_engagement and x.severity = 'critical' and x.status not in ('closed', 'waived', 'resolved')) then
    return 'red';
  end if;
  if exists (select 1 from gov.exceptions x where x.engagement_id = p_engagement and x.severity = 'high' and x.status not in ('closed', 'waived', 'resolved'))
     or exists (select 1 from gov.work_items w where w.engagement_id = p_engagement
                and (w.status = 'blocked' or (w.due_date < gov.today() and w.status not in ('completed', 'accepted')))) then
    return 'amber';
  end if;
  return 'green';
end;
$$;

-- -----------------------------------------------------------------------------
-- Governance cadence (M13-R01/R02/R03)
-- -----------------------------------------------------------------------------

create table gov.governance_meetings (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  kind text not null default 'monthly_service_review' check (kind in ('monthly_service_review', 'quarterly_business_review', 'ad_hoc')),
  scheduled_for date not null,
  window_end date not null,
  status text not null default 'scheduled' check (status in ('scheduled', 'held', 'cancelled')),
  pack_status text not null default 'not_started' check (pack_status in ('not_started', 'draft', 'approved')),
  pack jsonb,
  pack_drafted_at timestamptz,
  notes text not null default '',
  minutes text,
  minutes_status text not null default 'none' check (minutes_status in ('none', 'draft', 'approved')),
  minutes_approved_by uuid references auth.users (id),
  minutes_approved_at timestamptz,
  shared_with_supplier boolean not null default false,
  rescheduled_from date,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
create index governance_meetings_engagement on gov.governance_meetings (engagement_id, scheduled_for);

create function gov.governance_meeting_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from gov.engagements e where e.id = new.engagement_id and e.tenant_id = new.tenant_id) then
    raise exception 'Engagement belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;
  if coalesce(current_setting('gov.deciding', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    new.status := 'scheduled'; new.pack_status := 'not_started'; new.pack := null; new.minutes_status := 'none';
    new.shared_with_supplier := false; new.minutes_approved_by := null; new.minutes_approved_at := null;
    new.window_end := coalesce(new.window_end, (date_trunc('month', new.scheduled_for) + interval '1 month - 1 day')::date);
    return new;
  end if;
  if new.status is distinct from old.status or new.pack_status is distinct from old.pack_status or new.pack is distinct from old.pack
     or new.minutes_status is distinct from old.minutes_status or new.shared_with_supplier is distinct from old.shared_with_supplier
     or new.scheduled_for is distinct from old.scheduled_for or new.window_end is distinct from old.window_end then
    raise exception 'Use the meeting actions for this change' using errcode = 'insufficient_privilege';
  end if;
  if old.minutes_status = 'approved' and new.minutes is distinct from old.minutes then
    raise exception 'Approved minutes cannot be edited' using errcode = 'check_violation';
  end if;
  if new.minutes is distinct from old.minutes and new.minutes is not null then
    new.minutes_status := 'draft';
  end if;
  return new;
end;
$$;
create trigger governance_meetings_rules before insert or update on gov.governance_meetings
  for each row execute function gov.governance_meeting_rules();

create table gov.governance_actions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  meeting_id uuid references gov.governance_meetings (id) on delete set null,
  title text not null check (length(btrim(title)) between 2 and 300),
  owner_user uuid references auth.users (id),
  owner_side text not null default 'customer' check (owner_side in ('customer', 'supplier')),
  due_date date,
  status text not null default 'open' check (status in ('open', 'done')),
  shared boolean not null default false,
  done_at timestamptz,
  escalated_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

-- Monthly service reviews (and quarterly business reviews for high or
-- critical risk-tier suppliers) for the next p_months months.
create function gov.schedule_governance(p_engagement uuid, p_months integer default 3, p_from date default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
  tier text;
  m date;
  day date;
  n integer := 0;
  k text;
begin
  select * into e from gov.engagements where id = p_engagement;
  if e.id is null or not gov.can_review_delivery(p_engagement) then
    raise exception 'Only a customer reviewer can schedule governance' using errcode = 'insufficient_privilege';
  end if;
  select s.risk_tier into tier from gov.suppliers s where s.id = e.supplier_id;
  for i in 0 .. greatest(p_months, 1) - 1 loop
    m := (date_trunc('month', coalesce(p_from, gov.today())) + make_interval(months => i + 1))::date;
    foreach k in array case when tier in ('high', 'critical') and extract(month from m)::integer % 3 = 0
                            then array['monthly_service_review', 'quarterly_business_review'] else array['monthly_service_review'] end loop
      if not exists (select 1 from gov.governance_meetings g where g.engagement_id = p_engagement and g.kind = k
                     and date_trunc('month', g.scheduled_for) = m and g.status <> 'cancelled') then
        day := m + 14;  -- the 15th, moved to the next business day
        while extract(isodow from day) > 5 loop day := day + 1; end loop;
        if k = 'quarterly_business_review' then day := day + 1; while extract(isodow from day) > 5 loop day := day + 1; end loop; end if;
        insert into gov.governance_meetings (tenant_id, engagement_id, kind, scheduled_for, window_end)
        values (e.tenant_id, p_engagement, k, day, (m + interval '1 month - 1 day')::date);
        n := n + 1;
      end if;
    end loop;
  end loop;
  return n;
end;
$$;

-- The pack: a snapshot of where the engagement stands (drafted 5 business days ahead).
create function gov.compile_governance_pack(p_meeting uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  g gov.governance_meetings;
begin
  select * into g from gov.governance_meetings where id = p_meeting;
  return jsonb_build_object(
    'compiled_at', now(),
    'health', gov.engagement_health(g.engagement_id),
    'work', (select coalesce(jsonb_object_agg(status, c), '{}') from (select status, count(*) c from gov.work_items where engagement_id = g.engagement_id group by status) x),
    'evidence_to_review', (select count(*) from gov.evidence where engagement_id = g.engagement_id and review_status = 'submitted'),
    'acceptance', (select coalesce(jsonb_agg(jsonb_build_object('line', l.ref || ' ' || l.title, 'status', a.status, 'cycle', a.cycle) order by l.ref), '[]')
                   from gov.acceptance_submissions a join gov.sow_lines l on l.id = a.sow_line_id
                   where a.engagement_id = g.engagement_id and (a.status = 'submitted' or a.decided_at > now() - interval '45 days')),
    'service_levels', (select coalesce(jsonb_agg(jsonb_build_object('sla', d.name, 'period', m.period_start, 'outcome', m.outcome, 'result', m.result, 'target', d.target) order by d.name), '[]')
                       from gov.sla_measurements m join gov.sla_definitions d on d.id = m.definition_id
                       where m.engagement_id = g.engagement_id and m.period_start = (select max(period_start) from gov.sla_measurements where engagement_id = g.engagement_id)),
    'exceptions', (select coalesce(jsonb_agg(jsonb_build_object('ref', x.ref, 'title', x.title, 'severity', x.severity, 'status', x.status) order by x.created_at), '[]')
                   from gov.exceptions x where x.engagement_id = g.engagement_id and x.status not in ('closed', 'waived')),
    'risks', (select coalesce(jsonb_agg(jsonb_build_object('ref', r.ref, 'title', r.title, 'band', r.band) order by r.score desc nulls last), '[]')
              from gov.risks r join gov.engagements e on e.id = g.engagement_id
              where r.status = 'open' and (r.engagement_id = g.engagement_id or r.supplier_id = e.supplier_id)),
    'actions', (select coalesce(jsonb_agg(jsonb_build_object('title', a.title, 'due', a.due_date, 'side', a.owner_side) order by a.due_date), '[]')
                from gov.governance_actions a where a.engagement_id = g.engagement_id and a.status = 'open'));
end;
$$;

create function gov.meeting_action(p_meeting uuid, p_action text, p_date date default null, p_note text default null)
returns gov.governance_meetings language plpgsql security definer set search_path = '' as $$
declare
  g gov.governance_meetings;
begin
  select * into g from gov.governance_meetings where id = p_meeting for update;
  if g.id is null or not gov.can_review_delivery(g.engagement_id) then
    raise exception 'Only a customer reviewer can manage governance meetings' using errcode = 'insufficient_privilege';
  end if;
  perform set_config('gov.deciding', 'on', true);
  if p_action = 'draft_pack' then
    update gov.governance_meetings set pack = gov.compile_governance_pack(p_meeting), pack_status = 'draft', pack_drafted_at = now()
     where id = p_meeting returning * into g;
  elsif p_action = 'approve_pack' then
    if g.pack_status <> 'draft' then
      raise exception 'Draft the pack first' using errcode = 'check_violation';
    end if;
    update gov.governance_meetings set pack_status = 'approved' where id = p_meeting returning * into g;
  elsif p_action = 'held' then
    update gov.governance_meetings set status = 'held' where id = p_meeting returning * into g;
  elsif p_action = 'approve_minutes' then
    if coalesce(btrim(g.minutes), '') = '' then
      raise exception 'Write the minutes first' using errcode = 'check_violation';
    end if;
    update gov.governance_meetings set minutes_status = 'approved', minutes_approved_by = auth.uid(), minutes_approved_at = now(),
           shared_with_supplier = true, status = 'held' where id = p_meeting returning * into g;
    update gov.governance_actions set shared = true where meeting_id = p_meeting;
    perform gov.notify_supplier(g.engagement_id, 'minutes_shared', 'Minutes shared: ' || replace(g.kind, '_', ' ') || ' ' || to_char(g.scheduled_for, 'FMDD Mon YYYY'),
                                '', '/app/supplier/engagements/' || g.engagement_id);
  elsif p_action = 'reschedule' then
    if p_date is null or p_date < gov.today() or p_date > g.window_end then
      raise exception 'Reschedule within the cadence window (by %)', to_char(g.window_end, 'FMDD Mon YYYY') using errcode = 'check_violation';
    end if;
    update gov.governance_meetings set rescheduled_from = coalesce(rescheduled_from, scheduled_for), scheduled_for = p_date,
           notes = case when coalesce(btrim(p_note), '') = '' then notes else notes || E'\nRescheduled: ' || btrim(p_note) end
     where id = p_meeting returning * into g;
  elsif p_action = 'cancel' then
    if coalesce(btrim(p_note), '') = '' then
      raise exception 'Say why the meeting is cancelled' using errcode = 'check_violation';
    end if;
    update gov.governance_meetings set status = 'cancelled', notes = notes || E'\nCancelled: ' || btrim(p_note) where id = p_meeting returning * into g;
  else
    perform set_config('gov.deciding', 'off', true);
    raise exception 'Unknown meeting action' using errcode = 'invalid_parameter_value';
  end if;
  perform set_config('gov.deciding', 'off', true);
  return g;
end;
$$;

-- What the supplier sees of governance: dates, and minutes once approved.
create function gov.supplier_meetings(p_engagement uuid)
returns table (id uuid, kind text, scheduled_for date, status text, minutes text, minutes_approved_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select g.id, g.kind, g.scheduled_for, g.status, case when g.shared_with_supplier then g.minutes end, g.minutes_approved_at
  from gov.governance_meetings g
  where g.engagement_id = p_engagement and gov.is_supplier_party(p_engagement) and g.status <> 'cancelled'
  order by g.scheduled_for;
$$;

create function gov.complete_governance_action(p_action uuid, p_done boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a gov.governance_actions;
  side text;
begin
  select * into a from gov.governance_actions where id = p_action for update;
  side := case when a.id is not null then gov.engagement_side(a.engagement_id) end;
  if side is null or (side = 'supplier' and not (a.shared and a.owner_side = 'supplier')) then
    raise exception 'Action not found' using errcode = 'no_data_found';
  end if;
  update gov.governance_actions set status = case when p_done then 'done' else 'open' end,
         done_at = case when p_done then now() end where id = p_action;
end;
$$;

-- -----------------------------------------------------------------------------
-- Risks and supplier events (M19-R01/R03)
-- -----------------------------------------------------------------------------

create sequence gov.risk_seq;
create table gov.risks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  supplier_id uuid references gov.suppliers (id) on delete cascade,
  engagement_id uuid references gov.engagements (id) on delete cascade,
  title text not null check (length(btrim(title)) between 2 and 200),
  description text not null default '',
  likelihood integer check (likelihood between 1 and 5),
  impact integer check (impact between 1 and 5),
  score integer generated always as (likelihood * impact) stored,
  band text generated always as (case
    when likelihood is null or impact is null then 'unrated'
    when likelihood * impact <= 4 then 'low'
    when likelihood * impact <= 9 then 'moderate'
    when likelihood * impact <= 16 then 'high'
    else 'critical' end) stored,
  owner_user uuid references auth.users (id),
  mitigation text not null default '',
  review_date date not null default (current_date + 90),
  status text not null default 'open' check (status in ('open', 'closed')),
  source_event_id uuid,
  review_notified_on date,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  check (supplier_id is not null or engagement_id is not null)
);
create index risks_tenant on gov.risks (tenant_id, status, review_date);

create function gov.risk_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.ref := coalesce(new.ref, 'RK-' || lpad(nextval('gov.risk_seq')::text, 4, '0'));
  end if;
  if new.engagement_id is not null then
    if not exists (select 1 from gov.engagements e where e.id = new.engagement_id and e.tenant_id = new.tenant_id) then
      raise exception 'Engagement belongs to another organisation' using errcode = 'foreign_key_violation';
    end if;
    new.supplier_id := coalesce(new.supplier_id, (select e.supplier_id from gov.engagements e where e.id = new.engagement_id));
  end if;
  if new.supplier_id is not null and not exists (select 1 from gov.suppliers s where s.id = new.supplier_id and s.tenant_id = new.tenant_id) then
    raise exception 'Supplier belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;
  if new.owner_user is not null and not exists (select 1 from gov.memberships m where m.tenant_id = new.tenant_id and m.user_id = new.owner_user) then
    raise exception 'The owner must be a member of your organisation' using errcode = 'check_violation';
  end if;
  if tg_op = 'UPDATE' and new.review_date is distinct from old.review_date then
    new.review_notified_on := null;
  end if;
  return new;
end;
$$;
create trigger risks_rules before insert or update on gov.risks
  for each row execute function gov.risk_rules();

create table gov.supplier_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  supplier_id uuid not null references gov.suppliers (id) on delete cascade,
  event_type text not null check (event_type in ('sanctions', 'pep', 'insolvency_rumour', 'security_incident', 'adverse_news', 'other')),
  event_date date not null,
  source text not null default 'manual' check (source in ('screening', 'manual')),
  title text not null check (length(btrim(title)) between 2 and 200),
  detail text not null default '',
  suggested_severity text check (suggested_severity in ('low', 'medium', 'high', 'critical')),
  severity text check (severity in ('low', 'medium', 'high', 'critical')),
  affected_engagements uuid[] not null default '{}',
  status text not null default 'pending_review' check (status in ('pending_review', 'confirmed', 'not_a_match', 'dismissed')),
  report_count integer not null default 1,
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  decision_note text,
  risk_id uuid references gov.risks (id) on delete set null,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  unique (supplier_id, event_type, event_date)
);

-- Record (or merge) a supplier event. Nothing changes on the supplier until
-- risk and compliance decide.
create function gov.record_supplier_event(p_supplier uuid, p_type text, p_date date, p_title text, p_detail text default '',
                                          p_source text default 'manual', p_suggested text default null, p_engagements uuid[] default '{}')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  s gov.suppliers;
  eid uuid;
  merged boolean;
begin
  select * into s from gov.suppliers where id = p_supplier;
  if s.id is null or not gov.is_member(s.tenant_id) then
    raise exception 'Supplier not found' using errcode = 'no_data_found';
  end if;
  if not gov.has_role(s.tenant_id, array['risk_compliance', 'vendor_lead', 'engagement_owner', 'org_admin']::gov.member_role[]) then
    raise exception 'Only risk and compliance, vendor leads and engagement owners can record supplier events' using errcode = 'insufficient_privilege';
  end if;
  insert into gov.supplier_events as x (tenant_id, supplier_id, event_type, event_date, source, title, detail, suggested_severity, affected_engagements)
  values (s.tenant_id, p_supplier, p_type, p_date, p_source, p_title, coalesce(p_detail, ''), p_suggested,
          (select coalesce(array_agg(e.id), '{}') from gov.engagements e where e.id = any (coalesce(p_engagements, '{}')) and e.supplier_id = p_supplier))
  on conflict (supplier_id, event_type, event_date) do update
    set report_count = x.report_count + 1,
        detail = case when coalesce(excluded.detail, '') = '' then x.detail else x.detail || E'\n---\n' || excluded.detail end
  returning x.id, x.report_count > 1 into eid, merged;
  if not merged then
    perform gov.notify(s.tenant_id, array['risk_compliance']::gov.member_role[], null, 'supplier_event',
      'Review supplier event: ' || s.name || ' · ' || p_title, 'Confirm, dismiss or mark as not a match.', '/app/risks?tab=events', true);
  end if;
  return eid;
end;
$$;

create function gov.decide_supplier_event(p_event uuid, p_decision text, p_severity text default null, p_note text default null)
returns gov.supplier_events language plpgsql security definer set search_path = '' as $$
declare
  ev gov.supplier_events;
  s gov.suppliers;
  rid uuid;
begin
  select * into ev from gov.supplier_events where id = p_event for update;
  if ev.id is null or not gov.is_member(ev.tenant_id) then
    raise exception 'Event not found' using errcode = 'no_data_found';
  end if;
  if not gov.has_role(ev.tenant_id, array['risk_compliance']::gov.member_role[]) then
    raise exception 'Only risk and compliance can decide supplier events' using errcode = 'insufficient_privilege';
  end if;
  if ev.status <> 'pending_review' then
    raise exception 'This event is already decided' using errcode = 'check_violation';
  end if;
  if p_decision not in ('confirmed', 'not_a_match', 'dismissed') then
    raise exception 'Unknown decision' using errcode = 'invalid_parameter_value';
  end if;
  if p_decision in ('not_a_match', 'dismissed') and coalesce(btrim(p_note), '') = '' then
    raise exception 'Record the reason' using errcode = 'check_violation';
  end if;
  if p_decision = 'confirmed' and p_severity is null then
    raise exception 'Set the severity' using errcode = 'check_violation';
  end if;
  select * into s from gov.suppliers where id = ev.supplier_id;
  if p_decision = 'confirmed' and p_severity in ('high', 'critical') then
    insert into gov.risks (tenant_id, supplier_id, title, description, likelihood, impact, owner_user, source_event_id)
    values (ev.tenant_id, ev.supplier_id, s.name || ': ' || ev.title, ev.detail,
            case when p_severity = 'critical' then 5 else 4 end, 4, auth.uid(), ev.id)
    returning id into rid;
    perform gov.notify(ev.tenant_id, array['vendor_lead']::gov.member_role[], null, 'supplier_event_confirmed',
      initcap(p_severity) || ' supplier event: ' || s.name, ev.title || '. A risk was opened.', '/app/risks', true);
  end if;
  update gov.supplier_events set status = p_decision, severity = p_severity, decided_by = auth.uid(), decided_at = now(),
         decision_note = nullif(btrim(p_note), ''), risk_id = rid where id = p_event returning * into ev;
  return ev;
end;
$$;

-- -----------------------------------------------------------------------------
-- Team, assignments and time (M12-R03/R04/R05)
-- -----------------------------------------------------------------------------

create table gov.assignments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  person_name text not null check (length(btrim(person_name)) between 2 and 200),
  person_email text,
  user_id uuid references auth.users (id),
  role text not null check (length(btrim(role)) between 2 and 120),
  sow_line_id uuid references gov.sow_lines (id) on delete set null,
  rate numeric(14, 2) check (rate is null or rate >= 0),
  rate_unit text not null default 'day' check (rate_unit in ('hour', 'day')),
  location text,
  start_date date not null,
  end_date date,
  key_personnel boolean not null default false,
  booked_hours_per_week numeric(6, 2) check (booked_hours_per_week is null or booked_hours_per_week between 0 and 168),
  status text not null default 'active' check (status in ('pending_approval', 'active', 'ended', 'rejected')),
  replaces_id uuid references gov.assignments (id),
  approval_request_id uuid references gov.approval_requests (id),
  created_side text not null default 'customer',
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date)
);
create index assignments_engagement on gov.assignments (engagement_id);

-- Rate, role and location history (rates valued per day; IR35 inputs for Phase 2).
create table gov.assignment_history (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  assignment_id uuid not null references gov.assignments (id) on delete cascade,
  field text not null check (field in ('rate', 'role', 'location')),
  old_value text,
  new_value text,
  effective_from date not null,
  changed_by uuid default auth.uid() references auth.users (id),
  changed_at timestamptz not null default now()
);
create index assignment_history_lookup on gov.assignment_history (assignment_id, field, effective_from);

create function gov.assignment_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
  side text;
  e gov.engagements;
  req uuid;
begin
  select * into e from gov.engagements where id = new.engagement_id;
  if e.id is null or e.tenant_id <> new.tenant_id then
    raise exception 'Engagement belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;
  side := gov.engagement_side(new.engagement_id);
  if side is null and not deciding then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  if new.sow_line_id is not null and not exists (select 1 from gov.sow_lines l join gov.sow_versions v on v.id = l.sow_version_id
                                                 where l.id = new.sow_line_id and v.engagement_id = new.engagement_id and l.line_type in ('role', 'capacity')) then
    raise exception 'Pick a role or capacity line from this engagement''s SOW' using errcode = 'check_violation';
  end if;
  if new.replaces_id is not null and not exists (select 1 from gov.assignments a where a.id = new.replaces_id and a.engagement_id = new.engagement_id) then
    raise exception 'The replaced person is on another engagement' using errcode = 'foreign_key_violation';
  end if;
  new.person_email := lower(nullif(btrim(new.person_email), ''));
  if tg_op = 'INSERT' then
    new.created_side := coalesce(side, 'customer');
    new.status := case when new.key_personnel and not deciding then 'pending_approval' else 'active' end;
    new.approval_request_id := null;
    return new;
  end if;
  if not deciding then
    if new.status is distinct from old.status and not (old.status = 'active' and new.status = 'ended') then
      raise exception 'Key personnel changes need customer approval' using errcode = 'insufficient_privilege';
    end if;
    if new.rate is distinct from old.rate then
      raise exception 'Use the rate change action so the date it applies from is recorded' using errcode = 'check_violation';
    end if;
    if new.key_personnel is distinct from old.key_personnel or new.approval_request_id is distinct from old.approval_request_id then
      raise exception 'Key personnel changes need customer approval' using errcode = 'insufficient_privilege';
    end if;
  end if;
  if new.status = 'ended' and new.end_date is null then new.end_date := gov.today(); end if;
  return new;
end;
$$;
create trigger assignments_rules before insert or update on gov.assignments
  for each row execute function gov.assignment_rules();

create function gov.assignment_after()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  req uuid;
begin
  if tg_op = 'INSERT' then
    insert into gov.assignment_history (tenant_id, assignment_id, field, new_value, effective_from) values
      (new.tenant_id, new.id, 'rate', new.rate::text, new.start_date),
      (new.tenant_id, new.id, 'role', new.role, new.start_date),
      (new.tenant_id, new.id, 'location', new.location, new.start_date);
    if new.status = 'pending_approval' then
      insert into gov.approval_requests (tenant_id, action_type, title, payload, requested_by, entity, entity_id, levels)
      values (new.tenant_id, 'other', 'Key personnel: ' || new.person_name || ' as ' || new.role,
              jsonb_build_object('person', new.person_name, 'role', new.role, 'rate', new.rate, 'rate_unit', new.rate_unit,
                                 'location', new.location, 'start', new.start_date,
                                 'replaces', (select a.person_name from gov.assignments a where a.id = new.replaces_id)),
              coalesce(auth.uid(), new.created_by), 'assignment', new.id, array['engagement_owner']::gov.member_role[])
      returning id into req;
      perform set_config('gov.deciding', 'on', true);
      update gov.assignments set approval_request_id = req where id = new.id;
      perform set_config('gov.deciding', 'off', true);
    end if;
  else
    if new.role is distinct from old.role then
      insert into gov.assignment_history (tenant_id, assignment_id, field, old_value, new_value, effective_from)
      values (new.tenant_id, new.id, 'role', old.role, new.role, gov.today());
    end if;
    if new.location is distinct from old.location then
      insert into gov.assignment_history (tenant_id, assignment_id, field, old_value, new_value, effective_from)
      values (new.tenant_id, new.id, 'location', old.location, new.location, gov.today());
    end if;
  end if;
  return null;
end;
$$;
create trigger assignments_after after insert or update on gov.assignments
  for each row execute function gov.assignment_after();

create function gov.change_assignment_rate(p_assignment uuid, p_rate numeric, p_from date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a gov.assignments;
begin
  select * into a from gov.assignments where id = p_assignment for update;
  if a.id is null or not gov.can_review_delivery(a.engagement_id) then
    raise exception 'Only a customer reviewer can change a rate' using errcode = 'insufficient_privilege';
  end if;
  if p_rate is null or p_rate < 0 or p_from is null then
    raise exception 'Give the new rate and the date it applies from' using errcode = 'check_violation';
  end if;
  insert into gov.assignment_history (tenant_id, assignment_id, field, old_value, new_value, effective_from)
  values (a.tenant_id, a.id, 'rate', a.rate::text, p_rate::text, p_from);
  if p_from <= gov.today() then
    perform set_config('gov.deciding', 'on', true);
    update gov.assignments set rate = p_rate where id = p_assignment;
    perform set_config('gov.deciding', 'off', true);
  end if;
end;
$$;

create function gov.assignment_rate_on(p_assignment uuid, p_day date)
returns numeric language sql stable security definer set search_path = '' as $$
  select nullif(h.new_value, '')::numeric from gov.assignment_history h
  where h.assignment_id = p_assignment and h.field = 'rate' and h.effective_from <= p_day
  order by h.effective_from desc, h.changed_at desc limit 1;
$$;

create table gov.timesheets (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  assignment_id uuid not null references gov.assignments (id) on delete cascade,
  period_kind text not null default 'weekly' check (period_kind in ('weekly', 'monthly')),
  period_start date not null,
  period_end date not null,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected', 'superseded')),
  corrects_id uuid references gov.timesheets (id),
  submitted_by uuid references auth.users (id),
  submitted_at timestamptz,
  approved_by uuid references auth.users (id),
  approved_at timestamptz,
  decision_note text,
  late boolean not null default false,
  created_side text not null default 'supplier',
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
create unique index timesheets_one_per_period on gov.timesheets (assignment_id, period_start) where corrects_id is null;
create index timesheets_engagement on gov.timesheets (engagement_id, status);

create function gov.timesheet_locked(t gov.timesheets)
returns boolean language sql stable set search_path = '' as $$
  select t.corrects_id is null and gov.today() >= gov.add_business_days(t.period_end, 5);
$$;

create function gov.timesheet_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
  a gov.assignments;
  side text;
begin
  select * into a from gov.assignments where id = new.assignment_id;
  if a.id is null or a.engagement_id <> new.engagement_id or a.tenant_id <> new.tenant_id then
    raise exception 'That assignment is on another engagement' using errcode = 'foreign_key_violation';
  end if;
  if tg_op = 'INSERT' then
    side := gov.engagement_side(new.engagement_id);
    if side is null then
      raise exception 'Engagement not found' using errcode = 'no_data_found';
    end if;
    if new.period_kind = 'weekly' then
      new.period_start := date_trunc('week', new.period_start)::date;
      new.period_end := new.period_start + 6;
    else
      new.period_start := date_trunc('month', new.period_start)::date;
      new.period_end := (date_trunc('month', new.period_start) + interval '1 month - 1 day')::date;
    end if;
    if a.status not in ('active', 'ended') then
      raise exception 'The assignment is not active' using errcode = 'check_violation';
    end if;
    if new.period_end < a.start_date or (a.end_date is not null and new.period_start > a.end_date) then
      raise exception 'The assignment does not cover this period' using errcode = 'check_violation';
    end if;
    if not deciding then
      new.status := 'draft'; new.submitted_by := null; new.submitted_at := null; new.approved_by := null; new.approved_at := null;
      new.corrects_id := null;
      if gov.timesheet_locked(new) then
        raise exception 'This period is locked. Submit a correcting timesheet instead.' using errcode = 'check_violation';
      end if;
    end if;
    new.created_side := side;
    return new;
  end if;
  if not deciding then
    raise exception 'Use the timesheet actions' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger timesheets_rules before insert or update on gov.timesheets
  for each row execute function gov.timesheet_rules();

create table gov.timesheet_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  timesheet_id uuid not null references gov.timesheets (id) on delete cascade,
  work_date date not null,
  hours numeric(5, 2) not null default 0 check (hours >= 0),
  absence_reason text,
  note text,
  unique (timesheet_id, work_date),
  -- M12-R05: an absence is a zero entry with a reason.
  check (hours > 0 or length(btrim(coalesce(absence_reason, ''))) > 0)
);

create function gov.timesheet_entry_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  t gov.timesheets;
  a gov.assignments;
  total numeric;
  rec gov.timesheet_entries := coalesce(new, old);
begin
  select * into t from gov.timesheets where id = rec.timesheet_id;
  if tg_op = 'DELETE' and t.id is null then
    return old;
  end if;
  if t.id is null or gov.engagement_side(t.engagement_id) is null then
    raise exception 'Timesheet not found' using errcode = 'no_data_found';
  end if;
  if gov.timesheet_locked(t) then
    raise exception 'This timesheet is locked. Submit a correcting timesheet instead.' using errcode = 'check_violation';
  end if;
  if t.status not in ('draft', 'rejected') then
    raise exception 'Only a draft or returned timesheet can be edited' using errcode = 'check_violation';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  new.tenant_id := t.tenant_id;
  select * into a from gov.assignments where id = t.assignment_id;
  if new.work_date not between t.period_start and t.period_end then
    raise exception 'That day is outside the timesheet period' using errcode = 'check_violation';
  end if;
  if new.work_date < a.start_date or (a.end_date is not null and new.work_date > a.end_date) then
    raise exception 'The assignment does not cover %', to_char(new.work_date, 'FMDD Mon YYYY') using errcode = 'check_violation';
  end if;
  -- M12-R04: at most 24 hours a day for the person, across engagements and timesheets.
  select coalesce(sum(x.hours), 0) into total
  from gov.timesheet_entries x
  join gov.timesheets t2 on t2.id = x.timesheet_id
  join gov.assignments a2 on a2.id = t2.assignment_id
  where x.work_date = new.work_date and x.id <> new.id
    and t2.status not in ('superseded', 'rejected')
    and t2.id is distinct from t.corrects_id
    and (a2.id = a.id or (a.user_id is not null and a2.user_id = a.user_id) or (a.person_email is not null and a2.person_email = a.person_email));
  if total + new.hours > 24 then
    raise exception 'No more than 24 hours in one day (% would make %)', to_char(new.work_date, 'FMDD Mon YYYY'), total + new.hours
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger timesheet_entries_rules before insert or update or delete on gov.timesheet_entries
  for each row execute function gov.timesheet_entry_rules();

create function gov.submit_timesheet(p_timesheet uuid)
returns gov.timesheets language plpgsql security definer set search_path = '' as $$
declare
  t gov.timesheets;
  e gov.engagements;
  is_late boolean;
begin
  select * into t from gov.timesheets where id = p_timesheet for update;
  if t.id is null or gov.engagement_side(t.engagement_id) is null then
    raise exception 'Timesheet not found' using errcode = 'no_data_found';
  end if;
  if t.status not in ('draft', 'rejected') then
    raise exception 'This timesheet is already submitted' using errcode = 'check_violation';
  end if;
  if gov.timesheet_locked(t) then
    raise exception 'This timesheet is locked. Submit a correcting timesheet instead.' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from gov.timesheet_entries x where x.timesheet_id = t.id) then
    raise exception 'Add the days worked (or absences) first' using errcode = 'check_violation';
  end if;
  select * into e from gov.engagements where id = t.engagement_id;
  is_late := e.timesheet_deadline_days is not null and gov.today() > t.period_end + e.timesheet_deadline_days;
  perform set_config('gov.deciding', 'on', true);
  update gov.timesheets set status = 'submitted', submitted_by = auth.uid(), submitted_at = now(), late = is_late,
         approved_by = null, approved_at = null where id = p_timesheet returning * into t;
  if is_late then
    insert into gov.exceptions (tenant_id, kind, severity, title, detail, entity, entity_id, engagement_id, created_by)
    values (t.tenant_id, 'obligation_overdue', 'low', 'Timesheet submitted late: ' || (select a.person_name from gov.assignments a where a.id = t.assignment_id),
            'Period ' || to_char(t.period_start, 'FMDD Mon') || ' to ' || to_char(t.period_end, 'FMDD Mon YYYY') || ' was due within '
            || e.timesheet_deadline_days || ' days of period end.', 'timesheet', t.id, t.engagement_id, null)
    on conflict do nothing;
  end if;
  perform set_config('gov.deciding', 'off', true);
  perform gov.notify_engagement_owner(t.engagement_id, 'timesheet_submitted', 'Timesheet to approve', '',
                                      '/app/engagements/' || t.engagement_id || '?tab=team');
  return t;
end;
$$;

create function gov.decide_timesheet(p_timesheet uuid, p_decision text, p_note text default null)
returns gov.timesheets language plpgsql security definer set search_path = '' as $$
declare
  t gov.timesheets;
  e gov.engagements;
begin
  select * into t from gov.timesheets where id = p_timesheet for update;
  if t.id is null or gov.engagement_side(t.engagement_id) is null then
    raise exception 'Timesheet not found' using errcode = 'no_data_found';
  end if;
  select * into e from gov.engagements where id = t.engagement_id;
  if gov.engagement_side(t.engagement_id) <> 'customer'
     or not (e.owner_user = auth.uid() or gov.has_role(e.tenant_id, array['org_admin', 'vendor_lead', 'engagement_owner', 'finance']::gov.member_role[])) then
    raise exception 'Only the customer can approve timesheets' using errcode = 'insufficient_privilege';
  end if;
  if t.submitted_by = auth.uid() then
    raise exception 'You cannot approve a timesheet you submitted' using errcode = 'check_violation';
  end if;
  if t.status <> 'submitted' then
    raise exception 'This timesheet is not waiting for approval' using errcode = 'check_violation';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Unknown decision' using errcode = 'invalid_parameter_value';
  end if;
  if p_decision = 'rejected' and coalesce(btrim(p_note), '') = '' then
    raise exception 'Say what needs correcting' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.timesheets set status = p_decision, approved_by = auth.uid(), approved_at = now(), decision_note = nullif(btrim(p_note), '')
   where id = p_timesheet returning * into t;
  if p_decision = 'approved' and t.corrects_id is not null then
    update gov.timesheets set status = 'superseded' where id = t.corrects_id;
  end if;
  perform set_config('gov.deciding', 'off', true);
  return t;
end;
$$;

-- After lock, the only change is a correcting timesheet (copied for editing).
create function gov.correct_timesheet(p_timesheet uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  t gov.timesheets;
  nid uuid;
begin
  select * into t from gov.timesheets where id = p_timesheet;
  if t.id is null or gov.engagement_side(t.engagement_id) is null then
    raise exception 'Timesheet not found' using errcode = 'no_data_found';
  end if;
  if t.status not in ('approved', 'submitted', 'draft', 'rejected') or t.corrects_id is not null then
    raise exception 'This timesheet cannot be corrected' using errcode = 'check_violation';
  end if;
  if not gov.timesheet_locked(t) then
    raise exception 'The timesheet is not locked yet; edit it instead' using errcode = 'check_violation';
  end if;
  if exists (select 1 from gov.timesheets c where c.corrects_id = t.id and c.status in ('draft', 'submitted', 'rejected')) then
    raise exception 'A correction is already in progress' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  insert into gov.timesheets (tenant_id, engagement_id, assignment_id, period_kind, period_start, period_end, status, corrects_id, created_side)
  values (t.tenant_id, t.engagement_id, t.assignment_id, t.period_kind, t.period_start, t.period_end, 'draft', t.id,
          gov.engagement_side(t.engagement_id))
  returning id into nid;
  perform set_config('gov.deciding', 'off', true);
  insert into gov.timesheet_entries (tenant_id, timesheet_id, work_date, hours, absence_reason, note)
  select t.tenant_id, nid, x.work_date, x.hours, x.absence_reason, x.note from gov.timesheet_entries x where x.timesheet_id = t.id;
  return nid;
end;
$$;

-- Value of a timesheet at the rate valid on each day (day rates over 8 hours).
create function gov.timesheet_value(p_timesheet uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select round(coalesce(sum(x.hours * coalesce(gov.assignment_rate_on(a.id, x.work_date), 0) / case when a.rate_unit = 'day' then 8 else 1 end), 0), 2)
  from gov.timesheets t join gov.assignments a on a.id = t.assignment_id
  join gov.timesheet_entries x on x.timesheet_id = t.id
  where t.id = p_timesheet and gov.engagement_side(t.engagement_id) is not null;
$$;

-- Dedicated-team capacity: booked hours to date against approved hours used.
create function gov.team_capacity(p_engagement uuid)
returns table (assignment_id uuid, person_name text, role text, booked_hours numeric, used_hours numeric, absence_days integer)
language sql stable security definer set search_path = '' as $$
  select a.id, a.person_name, a.role,
         round(coalesce(a.booked_hours_per_week, 0) * greatest(0, (least(coalesce(a.end_date, gov.today()), gov.today()) - a.start_date + 1))::numeric / 7, 1),
         coalesce((select sum(x.hours) from gov.timesheet_entries x join gov.timesheets t on t.id = x.timesheet_id
                   where t.assignment_id = a.id and t.status = 'approved'), 0),
         coalesce((select count(*)::integer from gov.timesheet_entries x join gov.timesheets t on t.id = x.timesheet_id
                   where t.assignment_id = a.id and t.status = 'approved' and x.hours = 0), 0)
  from gov.assignments a
  where a.engagement_id = p_engagement and a.status in ('active', 'ended') and gov.engagement_side(p_engagement) is not null
  order by a.person_name;
$$;

-- -----------------------------------------------------------------------------
-- Approval outcomes (adds waivers, notices and key personnel)
-- -----------------------------------------------------------------------------

create or replace function gov.approval_outcome()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  a gov.assignments;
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
  end if;
  perform set_config('gov.deciding', 'off', true);
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- Attention queue: what is waiting on the caller in this organisation
-- -----------------------------------------------------------------------------

create function gov.my_attention(p_tenant uuid)
returns table (kind text, ref text, title text, due date, link text)
language sql stable security definer set search_path = '' as $$
  select 'risk_review', r.ref, r.title, r.review_date, '/app/risks'
    from gov.risks r where r.tenant_id = p_tenant and r.owner_user = auth.uid() and r.status = 'open' and r.review_date < gov.today()
  union all
  select 'exception', x.ref, x.title, x.due_at::date, '/app/exceptions/' || x.id
    from gov.exceptions x where x.tenant_id = p_tenant and x.owner_user = auth.uid() and x.status in ('detected', 'triaged', 'responded')
  union all
  select 'work_item', w.ref, w.title, w.due_date, '/app/engagements/' || w.engagement_id || '?tab=work'
    from gov.work_items w where w.tenant_id = p_tenant and w.owner_user = auth.uid() and w.status not in ('completed', 'accepted')
  union all
  select 'evidence_review', null, ev.title, null::date, '/app/engagements/' || ev.engagement_id || '?tab=evidence'
    from gov.evidence ev where ev.tenant_id = p_tenant and ev.review_status = 'submitted' and gov.can_review_delivery(ev.engagement_id)
      and ev.submitted_by is distinct from auth.uid()
  union all
  select 'acceptance', l.ref, l.title, a.deemed_on, '/app/engagements/' || a.engagement_id || '?tab=acceptance'
    from gov.acceptance_submissions a join gov.sow_lines l on l.id = a.sow_line_id
    where a.tenant_id = p_tenant and a.status = 'submitted' and gov.can_review_delivery(a.engagement_id)
  union all
  select 'timesheet', null, s.person_name || ' · ' || to_char(t.period_start, 'FMDD Mon'), null::date, '/app/engagements/' || t.engagement_id || '?tab=team'
    from gov.timesheets t join gov.assignments s on s.id = t.assignment_id join gov.engagements e on e.id = t.engagement_id
    where t.tenant_id = p_tenant and t.status = 'submitted' and t.submitted_by is distinct from auth.uid()
      and gov.is_member(p_tenant) and (e.owner_user = auth.uid() or gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'engagement_owner', 'finance']::gov.member_role[]))
  union all
  select 'governance_action', null, g.title, g.due_date, '/app/engagements/' || g.engagement_id || '?tab=governance'
    from gov.governance_actions g where g.tenant_id = p_tenant and g.owner_user = auth.uid() and g.status = 'open';
$$;

-- -----------------------------------------------------------------------------
-- Daily run for delivery
-- -----------------------------------------------------------------------------

create function gov.run_daily_delivery(p_today date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n_esc integer := 0;
  n_owner integer := 0;
  n_overdue integer := 0;
  n_deemed integer := 0;
  n_warn integer := 0;
  n_reports integer := 0;
  n_packs integer := 0;
  n_misc integer := 0;
  pe date;
  ps date;
  rid uuid;
begin
  perform set_config('gov.today', p_today::text, true);
  perform set_config('gov.deciding', 'on', true);

  -- M13-R05: each missed supplier response raises the escalation level.
  for r in select x.*, e.owner_user as eo from gov.exceptions x left join gov.engagements e on e.id = x.engagement_id
           where x.status = 'raised' and x.response_due <= p_today and x.escalation_level < 3 for update of x loop
    update gov.exceptions set escalation_level = r.escalation_level + 1, response_due = gov.add_business_days(r.response_due, 5) where id = r.id;
    perform gov.notify(r.tenant_id,
      case r.escalation_level + 1 when 1 then case when r.eo is null then array['engagement_owner']::gov.member_role[] end
                                  when 2 then array['vendor_lead']::gov.member_role[] else array['org_admin']::gov.member_role[] end,
      case when r.escalation_level + 1 = 1 then array[r.eo] end, 'exception_escalated',
      'Escalation level ' || (r.escalation_level + 1) || ': ' || r.ref || ' ' || r.title, 'The supplier has not responded.',
      '/app/exceptions/' || r.id, true);
    n_esc := n_esc + 1;
  end loop;

  -- M13-R06: customer-side tasks 10 business days overdue go to vendor leads.
  for r in select * from gov.exceptions x where x.status in ('detected', 'triaged', 'responded', 'resolved') and x.owner_escalated_at is null
             and x.due_at is not null and gov.business_days_between(x.due_at::date, p_today) >= 10 loop
    update gov.exceptions set owner_escalated_at = now() where id = r.id;
    perform gov.notify(r.tenant_id, array['vendor_lead']::gov.member_role[], null, 'task_overdue',
      'Overdue 10 business days: ' || r.ref || ' ' || r.title, 'The owner has not closed this exception.', '/app/exceptions/' || r.id);
    n_owner := n_owner + 1;
  end loop;
  for r in select * from gov.work_items w where w.owner_side = 'customer' and w.escalated_at is null and w.due_date is not null
             and w.status not in ('completed', 'accepted') and gov.business_days_between(w.due_date, p_today) >= 10 loop
    update gov.work_items set escalated_at = now() where id = r.id;
    perform gov.notify(r.tenant_id, array['vendor_lead']::gov.member_role[], null, 'task_overdue',
      'Overdue 10 business days: ' || r.ref || ' ' || r.title, '', '/app/engagements/' || r.engagement_id || '?tab=work');
    n_owner := n_owner + 1;
  end loop;
  for r in select * from gov.governance_actions g where g.owner_side = 'customer' and g.escalated_at is null and g.due_date is not null
             and g.status = 'open' and gov.business_days_between(g.due_date, p_today) >= 10 loop
    update gov.governance_actions set escalated_at = now() where id = r.id;
    perform gov.notify(r.tenant_id, array['vendor_lead']::gov.member_role[], null, 'task_overdue',
      'Overdue 10 business days: ' || r.title, '', '/app/engagements/' || r.engagement_id || '?tab=governance');
    n_owner := n_owner + 1;
  end loop;

  -- P1.11: work linked to an obligation, 1 business day overdue.
  for r in select w.* from gov.work_items w where w.obligation_id is not null and w.due_date is not null
             and w.status not in ('completed', 'accepted') and p_today >= gov.add_business_days(w.due_date, 1)
             and not exists (select 1 from gov.exceptions x where x.entity_id = w.id and x.kind = 'obligation_overdue') loop
    insert into gov.exceptions (tenant_id, kind, severity, title, detail, owner_user, entity, entity_id, engagement_id, created_by)
    values (r.tenant_id, 'obligation_overdue', 'high', r.ref || ' overdue: ' || r.title,
            'Linked to a contract obligation and due ' || to_char(r.due_date, 'FMDD Mon YYYY') || '.',
            (select e.owner_user from gov.engagements e where e.id = r.engagement_id), 'work_item', r.id, r.engagement_id, null)
    on conflict do nothing;
    n_overdue := n_overdue + 1;
  end loop;

  -- Evidence requested and not received a business day after it was due.
  for r in select q.* from gov.evidence_requests q where q.status = 'open' and p_today >= gov.add_business_days(q.due_date, 1)
             and not exists (select 1 from gov.exceptions x where x.entity_id = q.id and x.kind = 'evidence_missing') loop
    insert into gov.exceptions (tenant_id, kind, severity, title, detail, owner_user, entity, entity_id, engagement_id, created_by)
    values (r.tenant_id, 'evidence_missing', 'medium', 'Evidence not received: ' || left(r.description, 120),
            'Requested for ' || to_char(r.due_date, 'FMDD Mon YYYY') || '.', r.requested_by, 'evidence_request', r.id, r.engagement_id, null)
    on conflict do nothing;
    n_misc := n_misc + 1;
  end loop;

  -- Access past its 90-day review, or held by someone whose assignment ended.
  for r in select g.* from gov.access_grants g where g.status = 'provisioned'
             and (g.review_due < p_today or exists (select 1 from gov.assignments a where a.engagement_id = g.engagement_id
                    and a.person_email is not null and a.person_email = lower(g.person_email) and a.status = 'ended'
                    and not exists (select 1 from gov.assignments b where b.engagement_id = g.engagement_id and b.person_email = a.person_email and b.status = 'active')))
             and not exists (select 1 from gov.exceptions x where x.entity_id = g.id and x.kind = 'access_stale') loop
    insert into gov.exceptions (tenant_id, kind, severity, title, detail, owner_user, entity, entity_id, engagement_id, created_by)
    values (r.tenant_id, 'access_stale', 'medium', 'Review access: ' || r.person_name || ' to ' || r.system_name,
            'Access needs review or removal.', r.system_owner, 'access_grant', r.id, r.engagement_id, null)
    on conflict do nothing;
    n_misc := n_misc + 1;
  end loop;

  -- M14-R04: deemed acceptance warnings (T−3, T−1 business days) and the deemed date.
  for r in select a.*, l.ref as line_ref, l.title as line_title from gov.acceptance_submissions a join gov.sow_lines l on l.id = a.sow_line_id
           where a.status = 'submitted' and a.deemed_on is not null for update of a loop
    if p_today >= r.deemed_on then
      update gov.acceptance_submissions set status = 'deemed', decided_at = now(), decision_note = 'Deemed accepted under the contract' where id = r.id;
      update gov.work_items w set status = 'accepted', accepted_at = now()
       where w.engagement_id = r.engagement_id and w.status = 'completed'
         and w.sow_line_id in (select l2.id from gov.sow_lines l2 join gov.sow_versions v2 on v2.id = l2.sow_version_id
                               where v2.engagement_id = r.engagement_id and l2.ref = r.line_ref);
      perform gov.notify_engagement_owner(r.engagement_id, 'acceptance_deemed', r.line_ref || ' deemed accepted', '', '/app/engagements/' || r.engagement_id || '?tab=acceptance', true);
      n_deemed := n_deemed + 1;
    elsif gov.business_days_between(p_today, r.deemed_on) = 3 and not r.warned_3 then
      update gov.acceptance_submissions set warned_3 = true where id = r.id;
      perform gov.notify_engagement_owner(r.engagement_id, 'acceptance_warning', r.line_ref || ' will be deemed accepted in 3 business days',
        'Decide by ' || to_char(r.deemed_on - 1, 'FMDD Mon YYYY') || '.', '/app/engagements/' || r.engagement_id || '?tab=acceptance', true);
      n_warn := n_warn + 1;
    elsif gov.business_days_between(p_today, r.deemed_on) = 1 and not r.warned_1 then
      update gov.acceptance_submissions set warned_1 = true where id = r.id;
      perform gov.notify_engagement_owner(r.engagement_id, 'acceptance_warning', r.line_ref || ' will be deemed accepted tomorrow',
        '', '/app/engagements/' || r.engagement_id || '?tab=acceptance', true);
      n_warn := n_warn + 1;
    end if;
  end loop;

  -- M16-R02: last month's service report is due by the 5th business day.
  ps := (date_trunc('month', p_today) - interval '1 month')::date;
  pe := (date_trunc('month', p_today) - interval '1 day')::date;
  if p_today > gov.add_business_days(pe, 5) then
    for r in select distinct e.id, e.tenant_id, e.title, e.owner_user from gov.engagements e join gov.sla_definitions d on d.engagement_id = e.id
             where e.status = 'active' and d.active
               and not exists (select 1 from gov.service_reports s where s.engagement_id = e.id and s.period_start = ps) loop
      rid := md5('service_report:' || r.id || ':' || ps)::uuid;
      if not exists (select 1 from gov.exceptions x where x.entity_id = rid and x.kind = 'obligation_overdue') then
        insert into gov.exceptions (tenant_id, kind, severity, title, detail, owner_user, entity, entity_id, engagement_id, created_by)
        values (r.tenant_id, 'obligation_overdue', 'medium', 'Service report missing: ' || r.title || ' ' || to_char(ps, 'FMMon YYYY'),
                'Due by the 5th business day after period end.', r.owner_user, 'service_report', rid, r.id, null)
        on conflict do nothing;
        n_reports := n_reports + 1;
      end if;
    end loop;
  end if;

  -- M13-R02: draft the pack 5 business days before the meeting.
  for r in select * from gov.governance_meetings g where g.status = 'scheduled' and g.pack_status = 'not_started'
             and p_today >= gov.sub_business_days(g.scheduled_for, 5) loop
    update gov.governance_meetings set pack = gov.compile_governance_pack(r.id), pack_status = 'draft', pack_drafted_at = now() where id = r.id;
    perform gov.notify_engagement_owner(r.engagement_id, 'pack_drafted', 'Governance pack drafted for ' || to_char(r.scheduled_for, 'FMDD Mon'),
      'Review and approve before the meeting.', '/app/engagements/' || r.engagement_id || '?tab=governance');
    n_packs := n_packs + 1;
  end loop;

  -- M19-R01: risks past their review date reach the owner once.
  for r in select * from gov.risks k where k.status = 'open' and k.review_date < p_today and k.review_notified_on is null and k.owner_user is not null loop
    update gov.risks set review_notified_on = p_today where id = r.id;
    perform gov.notify(r.tenant_id, null, array[r.owner_user], 'risk_review', 'Risk review due: ' || r.ref || ' ' || r.title, '', '/app/risks');
  end loop;

  perform set_config('gov.deciding', 'off', true);
  return jsonb_build_object('exceptions_escalated', n_esc, 'tasks_escalated', n_owner, 'work_overdue', n_overdue,
                            'acceptance_deemed', n_deemed, 'acceptance_warnings', n_warn, 'reports_missing', n_reports,
                            'packs_drafted', n_packs, 'other_exceptions', n_misc);
end;
$$;

create or replace function gov.run_daily_all(p_today date default current_date)
returns jsonb language sql security definer set search_path = '' as $$
  select gov.run_daily(p_today) || gov.run_daily_suppliers(p_today) || gov.run_daily_invitations(p_today) || gov.run_daily_delivery(p_today);
$$;

-- -----------------------------------------------------------------------------
-- Audit, RLS, grants
-- -----------------------------------------------------------------------------

create trigger work_items_audit after insert or update or delete on gov.work_items for each row execute function gov.audit_row();
create trigger evidence_requests_audit after insert or update on gov.evidence_requests for each row execute function gov.audit_row();
create trigger evidence_audit after insert or update on gov.evidence for each row execute function gov.audit_row();
create trigger acceptance_audit after insert or update on gov.acceptance_submissions for each row execute function gov.audit_row();
create trigger sla_definitions_audit after insert or update or delete on gov.sla_definitions for each row execute function gov.audit_row();
create trigger service_reports_audit after insert or update on gov.service_reports for each row execute function gov.audit_row();
create trigger sla_measurements_audit after insert or update on gov.sla_measurements for each row execute function gov.audit_row();
create trigger governance_meetings_audit after insert or update on gov.governance_meetings for each row execute function gov.audit_row();
create trigger governance_actions_audit after insert or update or delete on gov.governance_actions for each row execute function gov.audit_row();
create trigger risks_audit after insert or update or delete on gov.risks for each row execute function gov.audit_row();
create trigger supplier_events_audit after insert or update on gov.supplier_events for each row execute function gov.audit_row();
create trigger assignments_audit after insert or update on gov.assignments for each row execute function gov.audit_row();
create trigger timesheets_audit after insert or update on gov.timesheets for each row execute function gov.audit_row();
create trigger timesheet_entries_audit after insert or update or delete on gov.timesheet_entries for each row execute function gov.audit_row();

alter table gov.work_items enable row level security;
alter table gov.work_item_comments enable row level security;
alter table gov.evidence_requests enable row level security;
alter table gov.evidence enable row level security;
alter table gov.evidence_links enable row level security;
alter table gov.acceptance_submissions enable row level security;
alter table gov.sla_definitions enable row level security;
alter table gov.service_reports enable row level security;
alter table gov.service_report_rows enable row level security;
alter table gov.sla_measurements enable row level security;
alter table gov.governance_meetings enable row level security;
alter table gov.governance_actions enable row level security;
alter table gov.risks enable row level security;
alter table gov.supplier_events enable row level security;
alter table gov.assignments enable row level security;
alter table gov.assignment_history enable row level security;
alter table gov.timesheets enable row level security;
alter table gov.timesheet_entries enable row level security;

-- Shared delivery records: both parties read and write (rules in the triggers).
create policy work_items_read on gov.work_items for select to authenticated using (gov.is_member(tenant_id) or gov.is_supplier_party(engagement_id));
create policy work_items_insert on gov.work_items for insert to authenticated
  with check ((gov.is_member(tenant_id) and not gov.has_role(tenant_id, array['viewer']::gov.member_role[])) or gov.is_supplier_party(engagement_id));
create policy work_items_update on gov.work_items for update to authenticated
  using (gov.can_review_delivery(engagement_id) or owner_user = auth.uid() or (gov.is_supplier_party(engagement_id) and owner_side = 'supplier'))
  with check (gov.engagement_party(engagement_id));
create policy work_items_delete on gov.work_items for delete to authenticated
  using (status = 'planned' and (gov.can_review_delivery(engagement_id) or created_by = auth.uid()));

create policy work_item_comments_read on gov.work_item_comments for select to authenticated
  using (exists (select 1 from gov.work_items w where w.id = work_item_id and (gov.is_member(w.tenant_id) or gov.is_supplier_party(w.engagement_id))));
create policy work_item_comments_insert on gov.work_item_comments for insert to authenticated
  with check (exists (select 1 from gov.work_items w where w.id = work_item_id and gov.engagement_party(w.engagement_id)));

create policy evidence_requests_read on gov.evidence_requests for select to authenticated using (gov.is_member(tenant_id) or gov.is_supplier_party(engagement_id));
create policy evidence_requests_insert on gov.evidence_requests for insert to authenticated with check (gov.can_review_delivery(engagement_id));
create policy evidence_requests_update on gov.evidence_requests for update to authenticated using (gov.can_review_delivery(engagement_id));

create policy evidence_read on gov.evidence for select to authenticated
  using (gov.is_member(tenant_id) or (visibility = 'shared' and gov.is_supplier_party(engagement_id)));
create policy evidence_insert on gov.evidence for insert to authenticated with check (gov.engagement_party(engagement_id));
create policy evidence_links_read on gov.evidence_links for select to authenticated using (gov.is_member(tenant_id));

create policy acceptance_read on gov.acceptance_submissions for select to authenticated using (gov.is_member(tenant_id) or gov.is_supplier_party(engagement_id));

create policy sla_definitions_read on gov.sla_definitions for select to authenticated using (gov.is_member(tenant_id) or gov.is_supplier_party(engagement_id));
create policy sla_definitions_write on gov.sla_definitions for all to authenticated
  using (gov.can_review_delivery(engagement_id)) with check (gov.can_review_delivery(engagement_id) and
         exists (select 1 from gov.engagements e where e.id = engagement_id and e.tenant_id = sla_definitions.tenant_id));
create policy service_reports_read on gov.service_reports for select to authenticated using (gov.is_member(tenant_id) or gov.is_supplier_party(engagement_id));
create policy service_report_rows_read on gov.service_report_rows for select to authenticated
  using (exists (select 1 from gov.service_reports s where s.id = report_id and (gov.is_member(s.tenant_id) or gov.is_supplier_party(s.engagement_id))));
create policy sla_measurements_read on gov.sla_measurements for select to authenticated using (gov.is_member(tenant_id) or gov.is_supplier_party(engagement_id));

-- Governance and risk are customer records (suppliers see minutes via supplier_meetings).
create policy governance_meetings_read on gov.governance_meetings for select to authenticated using (gov.is_member(tenant_id));
create policy governance_meetings_insert on gov.governance_meetings for insert to authenticated with check (gov.can_review_delivery(engagement_id));
create policy governance_meetings_update on gov.governance_meetings for update to authenticated using (gov.can_review_delivery(engagement_id));
create policy governance_actions_read on gov.governance_actions for select to authenticated
  using (gov.is_member(tenant_id) or (shared and gov.is_supplier_party(engagement_id)));
create policy governance_actions_write on gov.governance_actions for all to authenticated
  using (gov.can_review_delivery(engagement_id)) with check (gov.can_review_delivery(engagement_id) and
         exists (select 1 from gov.engagements e where e.id = engagement_id and e.tenant_id = governance_actions.tenant_id));

create policy risks_read on gov.risks for select to authenticated using (gov.is_member(tenant_id));
create policy risks_write on gov.risks for all to authenticated
  using (gov.has_role(tenant_id, array['risk_compliance', 'vendor_lead', 'engagement_owner', 'org_admin']::gov.member_role[]))
  with check (gov.has_role(tenant_id, array['risk_compliance', 'vendor_lead', 'engagement_owner', 'org_admin']::gov.member_role[]));
create policy supplier_events_read on gov.supplier_events for select to authenticated using (gov.is_member(tenant_id));

create policy assignments_read on gov.assignments for select to authenticated using (gov.is_member(tenant_id) or gov.is_supplier_party(engagement_id));
create policy assignments_insert on gov.assignments for insert to authenticated
  with check (gov.can_review_delivery(engagement_id) or (gov.is_supplier_party(engagement_id) and gov.is_supplier_editor(gov.engagement_supplier_tenant(engagement_id))));
create policy assignments_update on gov.assignments for update to authenticated
  using (gov.can_review_delivery(engagement_id) or (gov.is_supplier_party(engagement_id) and gov.is_supplier_editor(gov.engagement_supplier_tenant(engagement_id))));
create policy assignment_history_read on gov.assignment_history for select to authenticated
  using (exists (select 1 from gov.assignments a where a.id = assignment_id and (gov.is_member(a.tenant_id) or gov.is_supplier_party(a.engagement_id))));

create policy timesheets_read on gov.timesheets for select to authenticated using (gov.is_member(tenant_id) or gov.is_supplier_party(engagement_id));
create policy timesheets_insert on gov.timesheets for insert to authenticated with check (gov.engagement_party(engagement_id));
create policy timesheets_delete on gov.timesheets for delete to authenticated
  using (status = 'draft' and created_by = auth.uid());
create policy timesheet_entries_read on gov.timesheet_entries for select to authenticated
  using (exists (select 1 from gov.timesheets t where t.id = timesheet_id and (gov.is_member(t.tenant_id) or gov.is_supplier_party(t.engagement_id))));
create policy timesheet_entries_write on gov.timesheet_entries for all to authenticated
  using (exists (select 1 from gov.timesheets t where t.id = timesheet_id and gov.engagement_party(t.engagement_id)))
  with check (exists (select 1 from gov.timesheets t where t.id = timesheet_id and gov.engagement_party(t.engagement_id)));

-- Exceptions raised to a participating supplier are visible to it.
create policy exceptions_supplier_read on gov.exceptions for select to authenticated
  using (shared_with_supplier and engagement_id is not null and gov.is_supplier_party(engagement_id));

grant select on gov.work_items, gov.work_item_comments, gov.evidence_requests, gov.evidence, gov.evidence_links,
  gov.acceptance_submissions, gov.sla_definitions, gov.service_reports, gov.service_report_rows, gov.sla_measurements,
  gov.governance_meetings, gov.governance_actions, gov.risks, gov.supplier_events, gov.assignments, gov.assignment_history,
  gov.timesheets, gov.timesheet_entries to authenticated;
grant insert, update, delete on gov.work_items to authenticated;
grant insert on gov.work_item_comments, gov.evidence to authenticated;
grant insert, update on gov.evidence_requests, gov.assignments to authenticated;
grant insert, update, delete on gov.sla_definitions, gov.governance_actions, gov.risks, gov.timesheet_entries to authenticated;
grant insert, update on gov.governance_meetings to authenticated;
grant insert, delete on gov.timesheets to authenticated;

revoke execute on function gov.run_daily_delivery(date), gov.calculate_sla_period(uuid, date), gov.send_exception_notice(uuid),
  gov.notify_supplier(uuid, text, text, text, text, boolean), gov.notify_engagement_owner(uuid, text, text, text, text, boolean)
  from public, anon, authenticated;

-- Evidence files are readable by both parties of the engagement.
do $$
begin
  if to_regclass('storage.objects') is not null then
    create policy gov_documents_evidence_read on storage.objects for select to authenticated
    using (bucket_id = 'gov-documents'
           and exists (select 1 from gov.evidence ev join gov.documents d on d.id = ev.document_id
                       where d.storage_path = storage.objects.name
                         and (gov.is_member(ev.tenant_id) or (ev.visibility = 'shared' and gov.is_supplier_party(ev.engagement_id)))));
  end if;
end;
$$;
