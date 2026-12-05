-- Stage 8 (Phase 2): commitments and variance (P2.1), service credits and
-- performance (P2.2), change control (P2.3), invoice validation and finance
-- handoff (P2.4), spend and value (P2.5), disputes (P2.6).
-- Collabov never pays, holds or moves money: it checks, records and exports.

-- =============================================================================
-- P2.1 Commitments, variance and receipts
-- =============================================================================

-- What the owner maintains on a commitment (an SOW line). Everything else is
-- derived from the SOW, acceptance and evidence.
create table gov.commitment_updates (
  sow_line_id uuid primary key references gov.sow_lines (id) on delete cascade,
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  owner_user uuid references auth.users (id),
  forecast_date date,
  forecast_by uuid references auth.users (id),
  next_decision text,
  customer_dependency text,
  customer_dependency_due date,
  customer_dependency_done date,
  updated_at timestamptz not null default now()
);

-- Baseline history: a change moves the baseline from its effective date; the
-- old baseline stays in history.
create table gov.commitment_baselines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  sow_line_id uuid not null references gov.sow_lines (id) on delete cascade,
  baseline_date date not null,
  effective_from date not null,
  change_request_id uuid,
  created_at timestamptz not null default now()
);

-- AI slippage flags (M12-R11): shown with evidence and reason; never change
-- status or dates.
create table gov.slippage_flags (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  sow_line_id uuid not null references gov.sow_lines (id) on delete cascade,
  reason text not null,
  evidence jsonb not null default '[]',
  source text not null default 'ai' check (source in ('ai', 'rules')),
  dismissed_by uuid references auth.users (id),
  dismissed_at timestamptz,
  created_at timestamptz not null default now()
);

-- M14-R05: accepted work creates a receipt; invoice lines for that SOW line
-- pass the acceptance check only up to the receipted amount.
create table gov.receipts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  sow_line_id uuid not null references gov.sow_lines (id) on delete cascade,
  acceptance_id uuid unique references gov.acceptance_submissions (id) on delete set null,
  amount numeric(14, 2) not null,
  quantity numeric(12, 2),
  partial boolean not null default false,
  created_at timestamptz not null default now()
);

alter table gov.acceptance_submissions add column accepted_portion numeric(5, 4) check (accepted_portion is null or accepted_portion between 0 and 1);

create function gov.acceptance_receipt()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  l gov.sow_lines;
  portion numeric := coalesce(new.accepted_portion, 1);
begin
  if new.status in ('accepted', 'deemed', 'conditionally_accepted') and (tg_op = 'INSERT' or old.status is distinct from new.status) then
    select * into l from gov.sow_lines where id = new.sow_line_id;
    if l.amount is not null or l.quantity is not null then
      insert into gov.receipts (tenant_id, engagement_id, sow_line_id, acceptance_id, amount, quantity, partial)
      values (new.tenant_id, new.engagement_id, new.sow_line_id, new.id,
              round(coalesce(l.amount, l.quantity * coalesce(l.rate, 0)) * portion, 2), l.quantity * portion, portion < 1)
      on conflict (acceptance_id) do nothing;
    end if;
  end if;
  return new;
end;
$$;
create trigger acceptance_receipts after insert or update of status on gov.acceptance_submissions
  for each row execute function gov.acceptance_receipt();

-- M12-R10: business-day variance; amber +1..+5, red above +5.
create function gov.variance_rag(p_days integer)
returns text language sql immutable set search_path = '' as $$
  select case when p_days is null then 'unknown' when p_days <= 0 then 'green' when p_days <= 5 then 'amber' else 'red' end;
$$;

create function gov.commitments(p_engagement uuid)
returns table (
  sow_line_id uuid, ref text, title text, line_type text, sow_version integer, amount numeric, acceptance_criteria text,
  baseline_date date, forecast_date date, actual_date date, status text, variance_days integer, rag text, cause text,
  customer_dependency text, customer_dependency_late_days integer, evidence_requested integer, evidence_accepted integer,
  evidence_pct numeric, receipted numeric, owner_user uuid, next_decision text, blocked boolean, open_flags integer, baseline_changed boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  side text := gov.engagement_side(p_engagement);
begin
  if side is null then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  return query
  with v as (select id, version from gov.sow_versions where engagement_id = p_engagement and status = 'approved'),
  lines as (select l.* from gov.sow_lines l join v on v.id = l.sow_version_id),
  x as (
    select l.id, l.ref, l.title, l.line_type, (select version from v), l.amount, l.acceptance_criteria,
           coalesce((select b.baseline_date from gov.commitment_baselines b where b.sow_line_id = l.id and b.effective_from <= gov.today()
                     order by b.effective_from desc, b.created_at desc limit 1), l.planned_end) baseline,
           u.forecast_date fc, u.owner_user, u.next_decision, u.customer_dependency, u.customer_dependency_due, u.customer_dependency_done,
           (select max(coalesce(a.decided_at::date, a.deemed_on)) from gov.acceptance_submissions a
             where a.sow_line_id = l.id and a.status in ('accepted', 'deemed', 'conditionally_accepted')) accepted_on,
           (select a.status from gov.acceptance_submissions a where a.sow_line_id = l.id order by a.created_at desc limit 1) acc_status,
           exists (select 1 from gov.work_items w where w.sow_line_id = l.id and w.status = 'blocked') is_blocked,
           (select count(*)::int from gov.evidence_requests r where r.sow_line_id = l.id and r.status <> 'cancelled') ev_req,
           (select count(*)::int from gov.evidence e where e.sow_line_id = l.id and e.review_status = 'accepted') ev_acc,
           (select coalesce(sum(r.amount), 0) from gov.receipts r where r.sow_line_id = l.id) rec,
           (select count(*)::int from gov.slippage_flags f where f.sow_line_id = l.id and f.dismissed_at is null) flags,
           exists (select 1 from gov.commitment_baselines b where b.sow_line_id = l.id) changed
    from lines l left join gov.commitment_updates u on u.sow_line_id = l.id
  ),
  y as (
    select x.*,
           case when x.accepted_on is null then coalesce(x.fc, case when x.is_blocked then null else x.baseline end) end forecast,
           case when x.customer_dependency_due is null then 0
                else greatest(0, gov.business_days_between(x.customer_dependency_due, coalesce(x.customer_dependency_done, gov.today()))) end dep_late
    from x
  )
  select y.id, y.ref, y.title, y.line_type, y.version, y.amount, y.acceptance_criteria, y.baseline, y.forecast, y.accepted_on,
         case when y.accepted_on is not null then 'accepted' when y.acc_status = 'submitted' then 'awaiting_acceptance'
              when y.acc_status = 'rejected' then 'rejected' when y.is_blocked then 'blocked'
              when y.baseline is not null and y.baseline < gov.today() then 'late' else 'on_track' end,
         case when y.baseline is null then null else gov.business_days_between(y.baseline, coalesce(y.accepted_on, y.forecast, gov.today())) end vd,
         case when y.baseline is null then 'unknown'
              when y.is_blocked and y.accepted_on is null and y.fc is null then 'red'
              else gov.variance_rag(gov.business_days_between(y.baseline, coalesce(y.accepted_on, y.forecast, gov.today()))) end,
         case when y.baseline is null then null
              when gov.business_days_between(y.baseline, coalesce(y.accepted_on, y.forecast, gov.today())) <= 0 then null
              when y.dep_late > 0 then 'customer_dependency' else 'supplier' end,
         case when side = 'customer' then y.customer_dependency else null end, y.dep_late,
         y.ev_req, y.ev_acc, case when y.ev_req > 0 then round(100.0 * least(y.ev_acc, y.ev_req) / y.ev_req, 1) end,
         y.rec, y.owner_user, case when side = 'customer' then y.next_decision end, y.is_blocked, y.flags, y.changed
  from y order by y.ref;
end;
$$;

create function gov.update_commitment(p_line uuid, p_forecast date default null, p_owner uuid default null, p_next_decision text default null,
                                      p_dependency text default null, p_dependency_due date default null, p_dependency_done date default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  l gov.sow_lines;
  e uuid;
  cur gov.commitment_updates;
begin
  select * into l from gov.sow_lines where id = p_line;
  select engagement_id into e from gov.sow_versions where id = l.sow_version_id;
  select * into cur from gov.commitment_updates where sow_line_id = p_line;
  -- Forecast dates are set by the commitment owner (or the engagement's managers).
  if not (gov.can_review_delivery(e) or cur.owner_user = auth.uid()) then
    raise exception 'Only the commitment owner or the engagement''s managers update a commitment' using errcode = 'insufficient_privilege';
  end if;
  insert into gov.commitment_updates (sow_line_id, tenant_id, owner_user, forecast_date, forecast_by, next_decision, customer_dependency,
                                      customer_dependency_due, customer_dependency_done)
  values (p_line, l.tenant_id, p_owner, p_forecast, case when p_forecast is not null then auth.uid() end, p_next_decision, p_dependency,
          p_dependency_due, p_dependency_done)
  on conflict (sow_line_id) do update set
    owner_user = coalesce(excluded.owner_user, gov.commitment_updates.owner_user),
    forecast_date = coalesce(excluded.forecast_date, gov.commitment_updates.forecast_date),
    forecast_by = coalesce(excluded.forecast_by, gov.commitment_updates.forecast_by),
    next_decision = coalesce(excluded.next_decision, gov.commitment_updates.next_decision),
    customer_dependency = coalesce(excluded.customer_dependency, gov.commitment_updates.customer_dependency),
    customer_dependency_due = coalesce(excluded.customer_dependency_due, gov.commitment_updates.customer_dependency_due),
    customer_dependency_done = coalesce(excluded.customer_dependency_done, gov.commitment_updates.customer_dependency_done),
    updated_at = now();
end;
$$;

create function gov.flag_slippage(p_line uuid, p_reason text, p_evidence jsonb default '[]', p_source text default 'ai')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  l gov.sow_lines;
  fid uuid;
begin
  select * into l from gov.sow_lines where id = p_line;
  if l.id is null then
    raise exception 'Commitment not found' using errcode = 'no_data_found';
  end if;
  if auth.uid() is not null and not gov.is_member(l.tenant_id) then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  insert into gov.slippage_flags (tenant_id, sow_line_id, reason, evidence, source) values (l.tenant_id, p_line, p_reason, coalesce(p_evidence, '[]'), p_source)
  returning id into fid;
  return fid;
end;
$$;

create function gov.dismiss_slippage_flag(p_flag uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update gov.slippage_flags set dismissed_by = auth.uid(), dismissed_at = now() where id = p_flag and gov.is_member(tenant_id) and dismissed_at is null;
  if not found then raise exception 'Flag not found' using errcode = 'no_data_found'; end if;
end;
$$;

-- =============================================================================
-- P2.2 Service credits, performance snapshots and coaching
-- =============================================================================

-- M16-R04: a credit rule, e.g.
--   {"percent_per_step": 5, "step": 0.5, "monthly_charge": 20000, "cap_percent": 15, "earn_back": false}
-- Steps are the shortfall divided by the step, rounded up; the cap applies after.
create function gov.calc_credit(p_rule jsonb, p_target numeric, p_result numeric, p_direction text default 'at_least')
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  shortfall numeric;
  steps integer;
  charge numeric := (p_rule ->> 'monthly_charge')::numeric;
  pct numeric;
  credit numeric;
  capped numeric;
begin
  if p_rule is null or p_result is null or charge is null then
    return null;
  end if;
  shortfall := case when p_direction = 'at_most' then p_result - p_target else p_target - p_result end;
  if shortfall <= 0 then
    return jsonb_build_object('shortfall', 0, 'credit', 0);
  end if;
  steps := ceil(round(shortfall / coalesce(nullif((p_rule ->> 'step')::numeric, 0), shortfall), 6));
  pct := steps * coalesce((p_rule ->> 'percent_per_step')::numeric, 0);
  credit := round(charge * pct / 100, 2);
  capped := case when p_rule ? 'cap_percent' then least(credit, round(charge * (p_rule ->> 'cap_percent')::numeric / 100, 2)) else credit end;
  return jsonb_build_object('shortfall', round(shortfall, 4), 'steps', steps, 'percent', pct, 'monthly_charge', charge,
                            'credit_before_cap', credit, 'cap_applied', capped < credit, 'credit', capped);
end;
$$;

create sequence gov.credit_seq;
create table gov.credit_claims (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  definition_id uuid not null references gov.sla_definitions (id) on delete cascade,
  measurement_id uuid unique references gov.sla_measurements (id) on delete set null,
  amount numeric(14, 2) not null,
  calc jsonb not null,
  letter text not null default '',
  status text not null default 'draft' check (status in ('draft', 'pending_approval', 'approved', 'sent', 'received', 'withdrawn')),
  approval_request_id uuid references gov.approval_requests (id) on delete set null,
  sent_at timestamptz,
  sent_by uuid references auth.users (id),
  received_amount numeric(14, 2),
  received_at timestamptz,
  created_at timestamptz not null default now()
);

create function gov.credit_claim_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('gov.deciding', true), '') <> 'on' then
    if tg_op = 'INSERT' then
      raise exception 'Credit claims are drafted from SLA results' using errcode = 'insufficient_privilege';
    end if;
    if (new.status, new.amount, new.calc, new.approval_request_id, new.sent_at, new.received_amount)
       is distinct from (old.status, old.amount, old.calc, old.approval_request_id, old.sent_at, old.received_amount) then
      raise exception 'Use the credit claim actions' using errcode = 'insufficient_privilege';
    end if;
    if old.status <> 'draft' and new.letter is distinct from old.letter then
      raise exception 'The letter is fixed once sent for approval' using errcode = 'check_violation';
    end if;
  end if;
  if tg_op = 'INSERT' then
    new.ref := coalesce(new.ref, 'CC-' || lpad(nextval('gov.credit_seq')::text, 4, '0'));
  end if;
  return new;
end;
$$;
create trigger credit_claims_rules before insert or update on gov.credit_claims for each row execute function gov.credit_claim_rules();

-- A breach with a credit rule drafts a claim. Nothing is deducted or sent.
create function gov.draft_credit_claim()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  d gov.sla_definitions;
  c jsonb;
  e gov.engagements;
begin
  if new.outcome <> 'breached' then return new; end if;
  select * into d from gov.sla_definitions where id = new.definition_id;
  if d.credit_rule is null then return new; end if;
  c := gov.calc_credit(d.credit_rule, d.target, new.result, d.direction);
  if c is null or (c ->> 'credit')::numeric <= 0 then return new; end if;
  select * into e from gov.engagements where id = new.engagement_id;
  perform set_config('gov.deciding', 'on', true);
  insert into gov.credit_claims (tenant_id, engagement_id, definition_id, measurement_id, amount, calc, letter)
  values (new.tenant_id, new.engagement_id, d.id, new.id, (c ->> 'credit')::numeric, c,
          format(E'Service credit claim: %s\n\nFor the period starting %s, %s was %s%s against a target of %s%s. '
                 'Under the service credit terms this gives a credit of %s %s. Please confirm the credit will be applied to the next invoice.',
                 e.ref || ' ' || e.title, to_char(new.period_start, 'FMDD Mon YYYY'), d.name, new.result, d.unit, d.target, d.unit,
                 e.currency, to_char((c ->> 'credit')::numeric, 'FM999,999,990.00')))
  on conflict (measurement_id) do update set amount = excluded.amount, calc = excluded.calc
    where gov.credit_claims.status = 'draft';
  perform set_config('gov.deciding', 'off', true);
  perform gov.notify(new.tenant_id, array['finance', 'vendor_lead']::gov.member_role[], null, 'credit_drafted',
                     'A service credit claim was drafted', d.name || ': ' || e.currency || ' ' || (c ->> 'credit'), '/app/credits');
  return new;
end;
$$;
create trigger sla_measurements_credit after insert or update of outcome, result on gov.sla_measurements
  for each row execute function gov.draft_credit_claim();

create function gov.submit_credit_claim(p_claim uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c gov.credit_claims;
  req uuid;
begin
  select * into c from gov.credit_claims where id = p_claim for update;
  if c.id is null or not gov.has_role(c.tenant_id, array['org_admin', 'vendor_lead', 'finance', 'engagement_owner', 'contract_manager']::gov.member_role[]) then
    raise exception 'Credit claim not found' using errcode = 'no_data_found';
  end if;
  if c.status <> 'draft' then
    raise exception 'Only a draft claim can be sent for approval' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  insert into gov.approval_requests (tenant_id, action_type, title, payload, amount, requested_by, entity, entity_id)
  values (c.tenant_id, 'credit_claim', 'Send service credit claim ' || c.ref,
          jsonb_build_object('amount', c.amount, 'calculation', c.calc, 'letter', c.letter), c.amount, auth.uid(), 'credit_claim', c.id)
  returning id into req;
  update gov.credit_claims set status = 'pending_approval', approval_request_id = req where id = c.id;
  perform set_config('gov.deciding', 'off', true);
  return req;
end;
$$;

-- Sending is a person's act after approval (by email or the supplier portal).
create function gov.mark_credit_sent(p_claim uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c gov.credit_claims;
begin
  select * into c from gov.credit_claims where id = p_claim for update;
  if c.id is null or not gov.has_role(c.tenant_id, array['org_admin', 'vendor_lead', 'finance', 'engagement_owner', 'contract_manager']::gov.member_role[]) then
    raise exception 'Credit claim not found' using errcode = 'no_data_found';
  end if;
  if c.status <> 'approved' then
    raise exception 'A claim is sent only after approval' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.credit_claims set status = 'sent', sent_at = now(), sent_by = auth.uid() where id = c.id;
  perform set_config('gov.deciding', 'off', true);
  perform gov.notify_supplier(c.engagement_id, 'credit_claim', 'Service credit claim ' || c.ref, c.letter, '/app/customers/engagements/' || c.engagement_id, true);
end;
$$;

-- Monthly SupplierPerformanceSnapshot per customer–supplier pair (M16-R06).
create table gov.performance_snapshots (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  supplier_id uuid not null references gov.suppliers (id) on delete cascade,
  supplier_tenant_id uuid references gov.tenants (id) on delete set null,
  month date not null,
  metrics jsonb not null,
  frozen boolean not null default false,
  created_at timestamptz not null default now(),
  unique (supplier_id, month)
);

create function gov.build_snapshots(p_month date)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  m date := date_trunc('month', p_month)::date;
  me date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  s record;
  n integer := 0;
begin
  for s in select sp.* from gov.suppliers sp
           where sp.status in ('active', 'conditional')
             and exists (select 1 from gov.engagements e where e.supplier_id = sp.id and e.status in ('mobilising', 'active')) loop
    insert into gov.performance_snapshots (tenant_id, supplier_id, supplier_tenant_id, month, metrics)
    select s.tenant_id, s.id, s.supplier_tenant_id, m, jsonb_build_object(
      'sla_met', (select count(*) from gov.sla_measurements x join gov.engagements e on e.id = x.engagement_id where e.supplier_id = s.id and x.period_start between m and me and x.outcome = 'met'),
      'sla_breached', (select count(*) from gov.sla_measurements x join gov.engagements e on e.id = x.engagement_id where e.supplier_id = s.id and x.period_start between m and me and x.outcome = 'breached'),
      'acceptances', (select count(*) from gov.acceptance_submissions a join gov.engagements e on e.id = a.engagement_id where e.supplier_id = s.id and a.decided_at::date between m and me),
      'first_time_acceptances', (select count(*) from gov.acceptance_submissions a join gov.engagements e on e.id = a.engagement_id
                                 where e.supplier_id = s.id and a.decided_at::date between m and me and a.cycle = 1 and a.status in ('accepted', 'deemed')),
      'exceptions_opened', (select count(*) from gov.exceptions x where x.supplier_id = s.id and x.created_at::date between m and me),
      'evidence_on_time_pct', (select round(100.0 * count(*) filter (where r.status = 'fulfilled') / nullif(count(*), 0), 1)
                               from gov.evidence_requests r join gov.engagements e on e.id = r.engagement_id where e.supplier_id = s.id and r.due_date between m and me))
    on conflict (supplier_id, month) do update set metrics = excluded.metrics where not gov.performance_snapshots.frozen;
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- M16-R07: the cohort benchmark is published only with at least 5 suppliers
-- from at least 3 customer organisations; it never names anyone.
create function gov.cohort_benchmark(p_supplier_tenant uuid, p_month date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  m date := date_trunc('month', p_month)::date;
  sups integer;
  custs integer;
  own jsonb;
begin
  if not gov.is_member(p_supplier_tenant) then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(jsonb_object_agg(k, v), '{}') into own from (
    select key k, sum((value)::numeric) v from gov.performance_snapshots p, jsonb_each_text(p.metrics)
    where p.supplier_tenant_id = p_supplier_tenant and p.month = m and value ~ '^[0-9.]+$' group by key) o;
  select count(distinct coalesce(p.supplier_tenant_id, p.supplier_id)), count(distinct p.tenant_id) into sups, custs
  from gov.performance_snapshots p where p.month = m and p.supplier_tenant_id is distinct from p_supplier_tenant;
  if sups < 5 or custs < 3 then
    return jsonb_build_object('published', false, 'message', 'Not enough comparable suppliers yet', 'own', own);
  end if;
  return jsonb_build_object('published', true, 'own', own, 'suppliers', sups, 'customers', custs, 'cohort', (
    select jsonb_object_agg(k, v) from (
      select key k, round(avg((value)::numeric), 2) v from gov.performance_snapshots p, jsonb_each_text(p.metrics)
      where p.month = m and p.supplier_tenant_id is distinct from p_supplier_tenant and value ~ '^[0-9.]+$' group by key) c));
end;
$$;

-- =============================================================================
-- P2.3 Change control
-- =============================================================================

create sequence gov.change_seq;
create table gov.change_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  title text not null check (length(btrim(title)) between 3 and 200),
  description text not null default '',
  reason text not null default '',
  raised_side text not null default 'customer' check (raised_side in ('customer', 'supplier', 'rules')),
  raised_by uuid default auth.uid() references auth.users (id),
  detection_rule text,
  detection_key text,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'impact_assessment', 'awaiting_approval', 'approved',
                                                          'sent_for_signature', 'executed', 'rejected', 'withdrawn')),
  retrospective boolean not null default false,
  cost_impact numeric(14, 2),
  schedule_days integer,
  affected_lines uuid[] not null default '{}',
  affected_slas uuid[] not null default '{}',
  risk_note text,
  supplier_response text check (supplier_response in ('accepted', 'counter_proposed', 'rejected')),
  supplier_response_note text,
  response_due date,
  counter_version integer not null default 0,
  ccn_text text,
  approval_request_id uuid references gov.approval_requests (id) on delete set null,
  signature_request_id uuid references gov.approval_requests (id) on delete set null,
  base_sow_version_id uuid references gov.sow_versions (id),
  new_sow_version_id uuid references gov.sow_versions (id),
  effective_date date,
  signed_document_id uuid references gov.documents (id) on delete set null,
  created_at timestamptz not null default now(),
  submitted_at timestamptz,
  executed_at timestamptz,
  unique (engagement_id, detection_key)
);

create table gov.change_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  change_id uuid not null references gov.change_requests (id) on delete cascade,
  action text not null check (action in ('add', 'modify', 'remove')),
  sow_line_id uuid references gov.sow_lines (id) on delete set null,
  title text not null check (length(btrim(title)) between 2 and 200),
  line_type text not null default 'deliverable' check (line_type in ('deliverable', 'milestone', 'service', 'role', 'capacity')),
  quantity numeric(12, 2),
  unit text,
  rate numeric(14, 2),
  rate_line_id uuid references gov.extracted_items (id) on delete set null,
  amount numeric(14, 2),
  schedule_days integer not null default 0,
  acceptance_criteria text,
  counter_version integer not null default 0,
  created_at timestamptz not null default now(),
  check (action = 'add' or sow_line_id is not null)
);

create function gov.change_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.ref := coalesce(new.ref, 'CR-' || lpad(nextval('gov.change_seq')::text, 4, '0'));
    if coalesce(current_setting('gov.deciding', true), '') <> 'on' then
      new.status := 'draft';
      new.raised_side := gov.engagement_side(new.engagement_id);
      new.raised_by := auth.uid();
      new.cost_impact := null; new.approval_request_id := null; new.signature_request_id := null; new.new_sow_version_id := null;
      if new.raised_side is null then
        raise exception 'Not allowed' using errcode = 'insufficient_privilege';
      end if;
    end if;
    new.tenant_id := (select tenant_id from gov.engagements where id = new.engagement_id);
  elsif coalesce(current_setting('gov.deciding', true), '') <> 'on' then
    if (new.status, new.cost_impact, new.approval_request_id, new.signature_request_id, new.new_sow_version_id, new.supplier_response,
        new.counter_version, new.engagement_id, new.raised_side, new.effective_date)
       is distinct from (old.status, old.cost_impact, old.approval_request_id, old.signature_request_id, old.new_sow_version_id, old.supplier_response,
        old.counter_version, old.engagement_id, old.raised_side, old.effective_date) then
      raise exception 'Use the change actions' using errcode = 'insufficient_privilege';
    end if;
    if old.status not in ('draft', 'submitted', 'impact_assessment') then
      raise exception 'A change cannot be edited once it is awaiting approval' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
create trigger change_requests_rules before insert or update on gov.change_requests for each row execute function gov.change_rules();

create function gov.change_line_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  c gov.change_requests;
begin
  select * into c from gov.change_requests where id = coalesce(new.change_id, old.change_id);
  if coalesce(current_setting('gov.deciding', true), '') <> 'on' and c.status not in ('draft', 'submitted', 'impact_assessment') then
    raise exception 'A change''s lines are fixed once it goes for approval' using errcode = 'check_violation';
  end if;
  if tg_op <> 'DELETE' then
    new.tenant_id := c.tenant_id;
    if new.sow_line_id is not null and not exists (
      select 1 from gov.sow_lines l join gov.sow_versions v on v.id = l.sow_version_id where l.id = new.sow_line_id and v.engagement_id = c.engagement_id) then
      raise exception 'That SOW line belongs to another engagement' using errcode = 'foreign_key_violation';
    end if;
    return new;
  end if;
  return old;
end;
$$;
create trigger change_lines_rules before insert or update or delete on gov.change_lines for each row execute function gov.change_line_rules();

-- The rate that applies: the line's own rate, else the confirmed rate line.
create function gov.change_line_cost(p_line gov.change_lines)
returns numeric language sql stable security definer set search_path = '' as $$
  select case
    when p_line.amount is not null then p_line.amount * case when p_line.action = 'remove' then -1 else 1 end
    else coalesce(p_line.quantity, 0) * coalesce(p_line.rate, (select (i.value ->> 'rate')::numeric from gov.extracted_items i where i.id = p_line.rate_line_id),
                                                (select l.rate from gov.sow_lines l where l.id = p_line.sow_line_id), 0)
         * case when p_line.action = 'remove' then -1 else 1 end
  end;
$$;

-- M15-R02: cost = quantity × rate (or fixed amount); schedule impact in business days.
create function gov.assess_change(p_change uuid, p_risk_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c gov.change_requests;
  cost numeric;
  days integer;
  lines uuid[];
  slas uuid[];
begin
  select * into c from gov.change_requests where id = p_change for update;
  if c.id is null or gov.engagement_side(c.engagement_id) is null then
    raise exception 'Change not found' using errcode = 'no_data_found';
  end if;
  if c.status not in ('draft', 'submitted', 'impact_assessment') then
    raise exception 'This change has already been assessed' using errcode = 'check_violation';
  end if;
  select coalesce(sum(gov.change_line_cost(l)), 0), coalesce(max(l.schedule_days), 0), coalesce(array_agg(l.sow_line_id) filter (where l.sow_line_id is not null), '{}')
    into cost, days, lines
  from gov.change_lines l where l.change_id = c.id and l.counter_version = c.counter_version;
  if not exists (select 1 from gov.change_lines l where l.change_id = c.id) then
    raise exception 'Add at least one line to the change' using errcode = 'check_violation';
  end if;
  select coalesce(array_agg(d.id), '{}') into slas from gov.sla_definitions d where d.engagement_id = c.engagement_id and d.active;
  perform set_config('gov.deciding', 'on', true);
  update gov.change_requests set cost_impact = round(cost, 2), schedule_days = days, affected_lines = lines,
         affected_slas = case when cardinality(lines) > 0 then slas else '{}' end, risk_note = coalesce(p_risk_note, risk_note),
         status = case when status = 'draft' then 'draft' else 'impact_assessment' end,
         base_sow_version_id = (select id from gov.sow_versions where engagement_id = c.engagement_id and status = 'approved')
   where id = c.id;
  perform set_config('gov.deciding', 'off', true);
  return jsonb_build_object('cost_impact', round(cost, 2), 'schedule_days', days, 'affected_lines', lines);
end;
$$;

-- Submit: a customer-raised change goes to the supplier for a response
-- within 5 business days; a detected change stays a draft until a person submits it.
create function gov.submit_change(p_change uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  c gov.change_requests;
  side text;
  st uuid;
begin
  select * into c from gov.change_requests where id = p_change for update;
  side := gov.engagement_side(c.engagement_id);
  if c.id is null or side is null then
    raise exception 'Change not found' using errcode = 'no_data_found';
  end if;
  if side = 'customer' and not gov.has_role(c.tenant_id, array['org_admin', 'vendor_lead', 'engagement_owner', 'contract_manager']::gov.member_role[]) then
    raise exception 'Engagement owners and contract managers raise changes' using errcode = 'insufficient_privilege';
  end if;
  if c.status <> 'draft' then
    raise exception 'Already submitted' using errcode = 'check_violation';
  end if;
  perform gov.assess_change(p_change);
  st := gov.engagement_supplier_tenant(c.engagement_id);
  perform set_config('gov.deciding', 'on', true);
  update gov.change_requests set status = 'impact_assessment', submitted_at = now(),
         raised_side = case when raised_side = 'rules' then side else raised_side end,
         response_due = case when side = 'customer' and st is not null then gov.add_business_days(gov.today(), 5) end
   where id = c.id;
  perform set_config('gov.deciding', 'off', true);
  if side = 'customer' and st is not null then
    perform gov.notify_supplier(c.engagement_id, 'change_request', 'Change ' || c.ref || ' needs your response', c.title,
                                '/app/customers/engagements/' || c.engagement_id || '/changes', true);
  elsif side = 'supplier' then
    perform gov.notify_engagement_owner(c.engagement_id, 'change_request', 'The supplier proposed change ' || c.ref, c.title, '/app/changes/' || c.id, true);
  end if;
  return 'impact_assessment';
end;
$$;

-- Supplier response: accept, counter-propose (up to 3 versions) or reject.
create function gov.respond_change(p_change uuid, p_response text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c gov.change_requests;
begin
  select * into c from gov.change_requests where id = p_change for update;
  if c.id is null or gov.engagement_side(c.engagement_id) is distinct from 'supplier' then
    raise exception 'Change not found' using errcode = 'no_data_found';
  end if;
  if not gov.is_supplier_editor(gov.engagement_supplier_tenant(c.engagement_id)) then
    raise exception 'Not allowed' using errcode = 'insufficient_privilege';
  end if;
  if c.raised_side <> 'customer' or c.status <> 'impact_assessment' then
    raise exception 'This change is not waiting for your response' using errcode = 'check_violation';
  end if;
  if p_response not in ('accepted', 'counter_proposed', 'rejected') then
    raise exception 'Respond accept, counter-propose or reject' using errcode = 'check_violation';
  end if;
  if p_response in ('counter_proposed', 'rejected') and coalesce(btrim(p_note), '') = '' then
    raise exception 'Say why' using errcode = 'check_violation';
  end if;
  if p_response = 'counter_proposed' and c.counter_version >= 3 then
    raise exception 'Three counter-proposals have been made; raise an issue instead' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  if p_response = 'counter_proposed' then
    -- The supplier's counter-proposal starts as a copy of the current lines.
    insert into gov.change_lines (tenant_id, change_id, action, sow_line_id, title, line_type, quantity, unit, rate, rate_line_id, amount,
                                  schedule_days, acceptance_criteria, counter_version)
    select tenant_id, change_id, action, sow_line_id, title, line_type, quantity, unit, rate, rate_line_id, amount, schedule_days, acceptance_criteria,
           c.counter_version + 1
    from gov.change_lines where change_id = c.id and counter_version = c.counter_version;
  end if;
  update gov.change_requests set supplier_response = p_response, supplier_response_note = p_note,
         counter_version = counter_version + case when p_response = 'counter_proposed' then 1 else 0 end
   where id = c.id;
  perform set_config('gov.deciding', 'off', true);
  perform gov.notify_engagement_owner(c.engagement_id, 'change_response', 'The supplier ' || replace(p_response, '_', ' ') || ' change ' || c.ref,
                                      coalesce(p_note, ''), '/app/changes/' || c.id, true);
end;
$$;

-- Approval by DoA on the cost impact; work already done needs one level more.
create function gov.request_change_approval(p_change uuid, p_ccn text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c gov.change_requests;
  req uuid;
begin
  select * into c from gov.change_requests where id = p_change for update;
  if c.id is null or not gov.has_role(c.tenant_id, array['org_admin', 'vendor_lead', 'engagement_owner', 'contract_manager']::gov.member_role[]) then
    raise exception 'Change not found' using errcode = 'no_data_found';
  end if;
  if c.status <> 'impact_assessment' then
    raise exception 'Assess the change before asking for approval' using errcode = 'check_violation';
  end if;
  if c.raised_side = 'customer' and c.response_due is not null and c.supplier_response is null and gov.today() <= c.response_due then
    raise exception 'Wait for the supplier''s response (due %)', to_char(c.response_due, 'FMDD Mon YYYY') using errcode = 'check_violation';
  end if;
  if c.supplier_response = 'rejected' then
    raise exception 'The supplier rejected this change; withdraw it or raise an issue' using errcode = 'check_violation';
  end if;
  perform gov.assess_change(p_change);
  select * into c from gov.change_requests where id = p_change;
  perform set_config('gov.deciding', 'on', true);
  insert into gov.approval_requests (tenant_id, action_type, title, payload, amount, escalate_one_level, requested_by, entity, entity_id)
  values (c.tenant_id, 'change_request', 'Change ' || c.ref || ': ' || c.title,
          jsonb_build_object('cost_impact', c.cost_impact, 'schedule_days', c.schedule_days, 'retrospective', c.retrospective,
                             'lines', (select jsonb_agg(jsonb_build_object('action', action, 'title', title, 'quantity', quantity, 'rate', rate, 'amount', amount))
                                       from gov.change_lines where change_id = c.id and counter_version = c.counter_version)),
          abs(c.cost_impact), c.retrospective, auth.uid(), 'change_request', c.id)
  returning id into req;
  update gov.change_requests set status = 'awaiting_approval', approval_request_id = req, ccn_text = coalesce(p_ccn, ccn_text) where id = c.id;
  perform set_config('gov.deciding', 'off', true);
  return req;
end;
$$;

-- Signature through DocuSign needs its own send approval.
create function gov.send_change_for_signature(p_change uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c gov.change_requests;
  req uuid;
begin
  select * into c from gov.change_requests where id = p_change for update;
  if c.id is null or not gov.has_role(c.tenant_id, array['org_admin', 'vendor_lead', 'contract_manager', 'legal']::gov.member_role[]) then
    raise exception 'Change not found' using errcode = 'no_data_found';
  end if;
  if c.status <> 'approved' or c.signature_request_id is not null then
    raise exception 'Only an approved change is sent for signature' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  insert into gov.approval_requests (tenant_id, action_type, title, payload, approver_role, requested_by, entity, entity_id)
  values (c.tenant_id, 'send_for_signature', 'Send change note ' || c.ref || ' for signature',
          jsonb_build_object('change', c.ref, 'cost_impact', c.cost_impact, 'ccn', c.ccn_text), 'contract_manager', auth.uid(), 'change_signature', c.id)
  returning id into req;
  update gov.change_requests set signature_request_id = req where id = c.id;
  perform set_config('gov.deciding', 'off', true);
  return req;
end;
$$;

-- M15-R04: once executed, a new SOW version becomes the baseline from the
-- effective date. Evidence and acceptances stay on the version they were made under.
create function gov.execute_change(p_change uuid, p_effective date, p_document uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c gov.change_requests;
  base gov.sow_versions;
  nv uuid;
  l record;
  newline uuid;
begin
  select * into c from gov.change_requests where id = p_change for update;
  if c.id is null or not (auth.uid() is null or gov.has_role(c.tenant_id, array['org_admin', 'vendor_lead', 'contract_manager', 'legal']::gov.member_role[])) then
    raise exception 'Change not found' using errcode = 'no_data_found';
  end if;
  if c.status <> 'sent_for_signature' then
    raise exception 'A change is executed only after signature' using errcode = 'check_violation';
  end if;
  select * into base from gov.sow_versions where engagement_id = c.engagement_id and status = 'approved';
  if base.id is null then
    raise exception 'The engagement has no approved SOW' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  insert into gov.sow_versions (tenant_id, engagement_id, version, status, objective, in_scope, out_of_scope, customer_responsibilities,
                                supplier_responsibilities, acceptance_window_days, invoicing_cadence, cap_amount, document_id, executed, approved_at, created_by)
  select tenant_id, engagement_id, (select max(version) + 1 from gov.sow_versions where engagement_id = c.engagement_id), 'approved', objective, in_scope,
         out_of_scope, customer_responsibilities, supplier_responsibilities, acceptance_window_days, invoicing_cadence,
         case when cap_amount is not null then cap_amount + coalesce(c.cost_impact, 0) end, coalesce(p_document, document_id), true, now(), auth.uid()
  from gov.sow_versions where id = base.id
  returning id into nv;
  update gov.sow_versions set status = 'superseded' where id = base.id;
  update gov.sow_versions set status = 'approved', executed = true, approved_at = now() where id = nv;
  -- Carry every line forward, applying modifications and removals.
  for l in select s.*, cl.action, cl.quantity cq, cl.rate cr, cl.amount ca, cl.schedule_days sd, cl.title ct
           from gov.sow_lines s
           left join gov.change_lines cl on cl.sow_line_id = s.id and cl.change_id = c.id and cl.counter_version = c.counter_version
           where s.sow_version_id = base.id loop
    continue when l.action = 'remove';
    insert into gov.sow_lines (tenant_id, sow_version_id, ref, line_type, title, description, price_basis, amount, rate, unit, quantity,
                               acceptance_criteria, planned_start, planned_end, depends_on, source, allow_conditional, supplier_provided)
    values (l.tenant_id, nv, l.ref, l.line_type, coalesce(l.ct, l.title), l.description, l.price_basis,
            case when l.action = 'modify' and l.ca is not null then l.amount + l.ca else l.amount end,
            coalesce(case when l.action = 'modify' then l.cr end, l.rate), l.unit,
            case when l.action = 'modify' and l.cq is not null then coalesce(l.quantity, 0) + l.cq else l.quantity end,
            l.acceptance_criteria, l.planned_start,
            case when l.action = 'modify' and l.sd <> 0 then gov.add_business_days(l.planned_end, l.sd) else l.planned_end end,
            l.depends_on, l.source, l.allow_conditional, l.supplier_provided)
    returning id into newline;
    if l.action = 'modify' and l.sd <> 0 and l.planned_end is not null then
      insert into gov.commitment_baselines (tenant_id, sow_line_id, baseline_date, effective_from, change_request_id)
      values (l.tenant_id, newline, gov.add_business_days(l.planned_end, l.sd), p_effective, c.id);
    end if;
  end loop;
  insert into gov.sow_lines (tenant_id, sow_version_id, ref, line_type, title, price_basis, amount, rate, unit, quantity, acceptance_criteria, planned_end, source)
  select cl.tenant_id, nv, c.ref || '-' || row_number() over (order by cl.created_at), cl.line_type, cl.title,
         case when cl.amount is not null then 'fixed' else 'unit' end, cl.amount,
         coalesce(cl.rate, (select (i.value ->> 'rate')::numeric from gov.extracted_items i where i.id = cl.rate_line_id)), cl.unit, cl.quantity,
         coalesce(cl.acceptance_criteria, case when cl.line_type in ('deliverable', 'milestone') then 'As described in change ' || c.ref end),
         case when cl.schedule_days > 0 then gov.add_business_days(p_effective, cl.schedule_days) end, 'manual'
  from gov.change_lines cl where cl.change_id = c.id and cl.action = 'add' and cl.counter_version = c.counter_version;
  update gov.change_requests set status = 'executed', executed_at = now(), effective_date = p_effective, new_sow_version_id = nv,
         signed_document_id = coalesce(p_document, signed_document_id)
   where id = c.id;
  perform set_config('gov.deciding', 'off', true);
  perform gov.notify_supplier(c.engagement_id, 'change_executed', 'Change ' || c.ref || ' is executed', 'A new SOW version is the baseline from '
                              || to_char(p_effective, 'FMDD Mon YYYY') || '.', '/app/customers/engagements/' || c.engagement_id);
  return nv;
end;
$$;

create function gov.withdraw_change(p_change uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c gov.change_requests;
begin
  select * into c from gov.change_requests where id = p_change for update;
  if c.id is null or gov.engagement_side(c.engagement_id) is distinct from c.raised_side and not gov.has_role(c.tenant_id, array['org_admin']::gov.member_role[]) then
    raise exception 'Only the side that raised a change withdraws it' using errcode = 'insufficient_privilege';
  end if;
  if c.status in ('executed', 'rejected', 'withdrawn') then
    raise exception 'This change is already closed' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.change_requests set status = 'withdrawn', reason = coalesce(nullif(btrim(p_reason), ''), reason) where id = c.id;
  update gov.approval_requests set status = 'withdrawn' where id in (c.approval_request_id, c.signature_request_id) and status = 'pending';
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- M15-R01: changes detected by rules are drafts only. Timesheet days on an
-- assignment with no SOW line; work items unlinked for over 10 business days.
create function gov.detect_changes(p_today date default current_date)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r record;
  cid uuid;
  n integer := 0;
begin
  perform set_config('gov.deciding', 'on', true);
  for r in select a.engagement_id, a.id assignment_id, a.person_name, a.role, a.rate,
                  sum(te.hours) / 8.0 days, min(te.work_date) first_day
           from gov.assignments a join gov.timesheets t on t.assignment_id = a.id and t.status in ('submitted', 'approved')
           join gov.timesheet_entries te on te.timesheet_id = t.id and te.hours > 0
           where a.sow_line_id is null group by a.engagement_id, a.id, a.person_name, a.role, a.rate loop
    insert into gov.change_requests (engagement_id, title, description, raised_side, raised_by, detection_rule, detection_key, status, retrospective)
    values (r.engagement_id, 'Time logged outside the SOW: ' || r.role,
            format('%s logged %s days from %s on an assignment with no SOW line.', r.person_name, round(r.days, 1), to_char(r.first_day, 'FMDD Mon YYYY')),
            'rules', null, 'timesheet_no_sow_line', 'ts:' || r.assignment_id, 'draft', true)
    on conflict (engagement_id, detection_key) do update set description = excluded.description
      where gov.change_requests.status = 'draft'
    returning id into cid;
    if cid is not null then
      delete from gov.change_lines where change_id = cid;
      insert into gov.change_lines (change_id, action, title, line_type, quantity, unit, rate)
      values (cid, 'add', r.role, 'role', round(r.days, 2), 'day', r.rate);
      n := n + 1;
    end if;
    cid := null;
  end loop;
  for r in select w.engagement_id, w.id, w.title from gov.work_items w
           where w.sow_line_id is null and w.status not in ('completed', 'accepted')
             and gov.business_days_between(w.created_at::date, p_today) > 10 loop
    insert into gov.change_requests (engagement_id, title, description, raised_side, detection_rule, detection_key, status)
    values (r.engagement_id, 'Work outside the SOW: ' || left(r.title, 150), 'A work item has had no SOW line for more than 10 business days.',
            'rules', 'work_item_no_sow_line', 'wi:' || r.id, 'draft')
    on conflict (engagement_id, detection_key) do nothing;
    if found then n := n + 1; end if;
  end loop;
  perform set_config('gov.deciding', 'off', true);
  return n;
end;
$$;

-- =============================================================================
-- P2.4 Invoice validation and finance handoff
-- =============================================================================

-- M17-R05: Bank of England rate on the invoice date, ECB as fallback.
create table gov.fx_rates (
  currency char(3) not null,
  rate_date date not null,
  gbp_per_unit numeric(18, 8) not null check (gbp_per_unit > 0),
  source text not null default 'boe' check (source in ('boe', 'ecb', 'manual')),
  primary key (currency, rate_date, source)
);

create function gov.fx_to(p_amount numeric, p_from char(3), p_to char(3), p_on date)
returns numeric language plpgsql stable security definer set search_path = '' as $$
declare
  a numeric;
  b numeric;
begin
  if p_amount is null or p_from = p_to then return p_amount; end if;
  a := case when p_from = 'GBP' then 1 else (select gbp_per_unit from gov.fx_rates where currency = p_from and rate_date <= p_on
                                             order by rate_date desc, case source when 'boe' then 0 when 'ecb' then 1 else 2 end limit 1) end;
  b := case when p_to = 'GBP' then 1 else (select gbp_per_unit from gov.fx_rates where currency = p_to and rate_date <= p_on
                                           order by rate_date desc, case source when 'boe' then 0 when 'ecb' then 1 else 2 end limit 1) end;
  if a is null or b is null then return null; end if;
  return round(p_amount * a / b, 2);
end;
$$;

create sequence gov.invoice_seq;
create table gov.invoices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  supplier_id uuid not null references gov.suppliers (id) on delete restrict,
  engagement_id uuid references gov.engagements (id) on delete set null,
  invoice_number text not null check (length(btrim(invoice_number)) between 1 and 60),
  invoice_date date not null,
  due_date date,
  currency char(3) not null default 'GBP',
  net_total numeric(14, 2),
  tax_total numeric(14, 2),
  gross_total numeric(14, 2),
  po_number text,
  credit_note boolean not null default false,
  credits_invoice_id uuid references gov.invoices (id),
  supersedes_id uuid references gov.invoices (id),
  file_hash text,
  document_id uuid references gov.documents (id) on delete set null,
  source text not null default 'upload' check (source in ('portal', 'inbox', 'upload')),
  submitted_side text not null default 'customer' check (submitted_side in ('customer', 'supplier')),
  status text not null default 'received' check (status in ('received', 'checking', 'approved', 'partially_approved', 'rejected', 'held', 'superseded')),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'scheduled', 'paid', 'part_paid')),
  paid_on date,
  business_unit text,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
-- M17-R01: duplicate detection on supplier + invoice number (a corrected
-- re-issue supersedes the original once FA confirms) and on file hash.
create unique index invoices_number_unique on gov.invoices (supplier_id, lower(invoice_number), credit_note) where status <> 'superseded';
create unique index invoices_hash_unique on gov.invoices (tenant_id, file_hash) where file_hash is not null and status <> 'superseded';

create table gov.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  invoice_id uuid not null references gov.invoices (id) on delete cascade,
  line_no integer not null,
  description text not null,
  quantity numeric(12, 2),
  unit text,
  unit_price numeric(14, 4),
  amount numeric(14, 2) not null,
  tax_rate numeric(5, 2),
  tax_amount numeric(14, 2),
  engagement_id uuid references gov.engagements (id) on delete set null,
  sow_line_id uuid references gov.sow_lines (id) on delete set null,
  rate_line_id uuid references gov.extracted_items (id) on delete set null,
  work_order_id uuid references gov.work_orders (id) on delete set null,
  credits_line_id uuid references gov.invoice_lines (id) on delete set null,
  period_start date,
  period_end date,
  mapping_confidence numeric(3, 2),
  mapped_by text not null default 'person' check (mapped_by in ('person', 'ai')),
  checks jsonb not null default '[]',
  result text check (result in ('matched', 'exception', 'insufficient_evidence', 'out_of_scope')),
  checked_at timestamptz,
  decision text not null default 'pending' check (decision in ('pending', 'approved', 'rejected', 'held')),
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  decision_note text,
  hold_dispute_id uuid,
  category text,
  category_suggestion text,
  category_confidence numeric(3, 2),
  exported_at timestamptz,
  export_id uuid,
  created_at timestamptz not null default now(),
  unique (invoice_id, line_no)
);
create index invoice_lines_sow on gov.invoice_lines (sow_line_id);

create function gov.invoice_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  s gov.suppliers;
begin
  if tg_op = 'INSERT' then
    new.ref := coalesce(new.ref, 'IN-' || lpad(nextval('gov.invoice_seq')::text, 5, '0'));
    select * into s from gov.suppliers where id = new.supplier_id;
    if s.tenant_id is distinct from new.tenant_id then
      raise exception 'Supplier not found' using errcode = 'foreign_key_violation';
    end if;
    if coalesce(current_setting('gov.deciding', true), '') <> 'on' then
      new.status := 'received';
      new.submitted_side := case when gov.is_member(new.tenant_id) then 'customer' else 'supplier' end;
      new.source := case when new.submitted_side = 'supplier' then 'portal' else new.source end;
      if new.submitted_side = 'supplier' and (new.engagement_id is null or not gov.is_supplier_party(new.engagement_id)
                                              or (select supplier_id from gov.engagements where id = new.engagement_id) <> new.supplier_id) then
        raise exception 'Submit invoices against an engagement shared with you' using errcode = 'insufficient_privilege';
      end if;
      if exists (select 1 from gov.invoices i where i.supplier_id = new.supplier_id and lower(i.invoice_number) = lower(new.invoice_number)
                 and i.credit_note = new.credit_note and i.status <> 'superseded') then
        raise exception 'Duplicate invoice: % is already recorded for this supplier', new.invoice_number using errcode = 'unique_violation';
      end if;
      if new.file_hash is not null and exists (select 1 from gov.invoices i where i.tenant_id = new.tenant_id and i.file_hash = new.file_hash and i.status <> 'superseded') then
        raise exception 'Duplicate invoice: the same file was already received' using errcode = 'unique_violation';
      end if;
    end if;
    new.created_by := coalesce(auth.uid(), new.created_by);
  elsif coalesce(current_setting('gov.deciding', true), '') <> 'on' then
    if (new.status, new.supplier_id, new.tenant_id, new.payment_status, new.supersedes_id) is distinct from
       (old.status, old.supplier_id, old.tenant_id, old.payment_status, old.supersedes_id) then
      raise exception 'Invoice status comes from its lines' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end;
$$;
create trigger invoices_rules before insert or update on gov.invoices for each row execute function gov.invoice_rules();

create function gov.invoice_line_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  i gov.invoices;
begin
  select * into i from gov.invoices where id = coalesce(new.invoice_id, old.invoice_id);
  if tg_op = 'DELETE' then
    if exists (select 1 from gov.invoice_lines where id = old.id and decision <> 'pending') then
      raise exception 'Decided lines cannot be removed' using errcode = 'check_violation';
    end if;
    return old;
  end if;
  new.tenant_id := i.tenant_id;
  new.engagement_id := coalesce(new.engagement_id, i.engagement_id);
  if coalesce(current_setting('gov.deciding', true), '') <> 'on' then
    if tg_op = 'UPDATE' and (new.decision, new.decided_by, new.checks, new.result, new.exported_at, new.export_id, new.hold_dispute_id, new.amount)
                            is distinct from (old.decision, old.decided_by, old.checks, old.result, old.exported_at, old.export_id, old.hold_dispute_id, old.amount) then
      raise exception 'Use the invoice line actions' using errcode = 'insufficient_privilege';
    end if;
    if tg_op = 'INSERT' then
      new.decision := 'pending'; new.checks := '[]'; new.result := null; new.exported_at := null; new.export_id := null; new.hold_dispute_id := null;
    end if;
    -- A person's mapping is not AI's; AI mappings come through the service role.
    if new.mapping_confidence is not null and new.mapped_by = 'person' then new.mapping_confidence := 1; end if;
  end if;
  if new.sow_line_id is not null and not exists (
    select 1 from gov.sow_lines l join gov.sow_versions v on v.id = l.sow_version_id join gov.engagements e on e.id = v.engagement_id
    where l.id = new.sow_line_id and e.tenant_id = i.tenant_id) then
    raise exception 'SOW line not found' using errcode = 'foreign_key_violation';
  end if;
  return new;
end;
$$;
create trigger invoice_lines_rules before insert or update or delete on gov.invoice_lines for each row execute function gov.invoice_line_rules();

-- Expected VAT (M17-R04): domestic UK supply 20%; supplier outside the UK to
-- a UK business customer → reverse charge (0% on the invoice, accounted for
-- by the customer). Collabov flags; it does not advise.
create function gov.expected_vat(p_supplier uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select case when s.country = 'GB' then 20 else 0 end from gov.suppliers s where s.id = p_supplier;
$$;

-- M17-R03: ten checks per line, each with a citation and rule version.
create function gov.check_invoice_line(p_line uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ln gov.invoice_lines;
  inv gov.invoices;
  sl gov.sow_lines;
  sv gov.sow_versions;
  rl gov.extracted_items;
  eng gov.engagements;
  cks jsonb := '[]';
  rate numeric;
  rcpt numeric;
  billed_before numeric;
  days numeric;
  cap_used numeric;
  open_credit numeric;
  first_line integer;
  exp_vat numeric;
  dup integer;
  res text;
  ck jsonb;
  add_check text := 'v1';
begin
  select * into ln from gov.invoice_lines where id = p_line;
  select * into inv from gov.invoices where id = ln.invoice_id;
  select * into sl from gov.sow_lines where id = ln.sow_line_id;
  select * into sv from gov.sow_versions where id = sl.sow_version_id;
  select * into rl from gov.extracted_items where id = ln.rate_line_id;
  select * into eng from gov.engagements where id = coalesce(ln.engagement_id, inv.engagement_id);

  -- Mapping below 0.85 → unmapped_line; nothing is compared automatically.
  if (ln.sow_line_id is null and ln.rate_line_id is null and ln.work_order_id is null) or coalesce(ln.mapping_confidence, 1) < 0.85 then
    cks := jsonb_build_array(jsonb_build_object('check', 'mapping', 'status', 'fail', 'detail',
      'Line is not mapped to a rate line, SOW line, work order or licence with enough confidence', 'flag', 'unmapped_line', 'rule_version', add_check));
    perform set_config('gov.deciding', 'on', true);
    update gov.invoice_lines set checks = cks, result = 'out_of_scope', checked_at = now() where id = p_line;
    perform set_config('gov.deciding', 'off', true);
    return jsonb_build_object('result', 'out_of_scope', 'checks', cks);
  end if;

  -- 1 Rate
  rate := coalesce((rl.value ->> 'rate')::numeric, sl.rate);
  cks := cks || case
    when rate is null or ln.unit_price is null then jsonb_build_object('check', 'rate', 'status', 'not_applicable', 'detail', 'No contracted rate applies to this line')
    when ln.unit_price > rate then jsonb_build_object('check', 'rate', 'status', 'fail', 'variance', round((ln.unit_price - rate) * coalesce(ln.quantity, 1), 2),
      'detail', format('Billed %s per %s against a contracted %s', ln.unit_price, coalesce(ln.unit, 'unit'), rate),
      'citation', case when rl.id is not null then coalesce(rl.label, 'Rate line') || coalesce(', page ' || rl.page, '') else 'SOW line ' || sl.ref end)
    else jsonb_build_object('check', 'rate', 'status', 'pass', 'detail', format('Billed %s within the contracted %s', ln.unit_price, rate),
      'citation', case when rl.id is not null then coalesce(rl.label, 'Rate line') else 'SOW line ' || sl.ref end) end;

  -- 2 Quantity (against what the SOW line allows, less what was approved before)
  select coalesce(sum(x.quantity), 0) into billed_before from gov.invoice_lines x
   where x.sow_line_id = ln.sow_line_id and x.id <> ln.id and x.decision = 'approved';
  cks := cks || case
    when sl.quantity is null or ln.quantity is null then jsonb_build_object('check', 'quantity', 'status', 'not_applicable', 'detail', 'No contracted quantity')
    when billed_before + ln.quantity > sl.quantity then jsonb_build_object('check', 'quantity', 'status', 'fail',
      'detail', format('%s billed plus %s already approved exceeds the %s on SOW line %s', ln.quantity, billed_before, sl.quantity, sl.ref), 'citation', 'SOW line ' || sl.ref)
    else jsonb_build_object('check', 'quantity', 'status', 'pass', 'detail', format('Within the %s on SOW line %s', sl.quantity, sl.ref), 'citation', 'SOW line ' || sl.ref) end;

  -- 3 PO: not applicable when the customer does not use POs.
  cks := cks || case
    when inv.po_number is null and ln.work_order_id is null then jsonb_build_object('check', 'po', 'status', 'not_applicable', 'detail', 'No purchase order is used')
    when ln.work_order_id is not null and exists (select 1 from gov.work_orders w where w.id = ln.work_order_id and w.status in ('accepted', 'started', 'completed'))
      then jsonb_build_object('check', 'po', 'status', 'pass', 'detail', 'Work order is in force')
    when ln.work_order_id is not null then jsonb_build_object('check', 'po', 'status', 'fail', 'detail', 'The work order is not accepted by the supplier')
    else jsonb_build_object('check', 'po', 'status', 'pass', 'detail', 'PO ' || inv.po_number || ' quoted') end;

  -- 4 Acceptance: milestones and deliverables pass only up to the receipted amount.
  if sl.line_type in ('milestone', 'deliverable') then
    select coalesce(sum(r.amount), 0) into rcpt from gov.receipts r where r.sow_line_id = sl.id;
    select coalesce(sum(x.amount), 0) into billed_before from gov.invoice_lines x
     where x.sow_line_id = ln.sow_line_id and x.id <> ln.id and x.decision = 'approved';
    cks := cks || case
      when rcpt = 0 then jsonb_build_object('check', 'acceptance', 'status', 'insufficient', 'detail', 'No accepted milestone or deliverable yet', 'citation', 'SOW line ' || sl.ref)
      when billed_before + ln.amount > rcpt then jsonb_build_object('check', 'acceptance', 'status', 'fail', 'variance', billed_before + ln.amount - rcpt,
        'detail', format('Billed %s against %s receipted for accepted work', billed_before + ln.amount, rcpt), 'citation', 'Receipt for SOW line ' || sl.ref)
      else jsonb_build_object('check', 'acceptance', 'status', 'pass', 'detail', format('Within %s receipted', rcpt), 'citation', 'Receipt for SOW line ' || sl.ref) end;
  else
    cks := cks || jsonb_build_object('check', 'acceptance', 'status', 'not_applicable', 'detail', 'Not a milestone or deliverable');
  end if;

  -- 5 Timesheet: time-based lines need approved time in the period.
  if sl.line_type in ('role', 'capacity') or ln.unit in ('day', 'hour') then
    select coalesce(sum(te.hours), 0) / case when coalesce(ln.unit, 'day') = 'hour' then 1 else 8 end into days
    from gov.timesheets t join gov.assignments a on a.id = t.assignment_id join gov.timesheet_entries te on te.timesheet_id = t.id
    where t.status = 'approved' and (a.sow_line_id = ln.sow_line_id or (ln.sow_line_id is null and a.engagement_id = eng.id))
      and te.work_date between coalesce(ln.period_start, '-infinity'::date) and coalesce(ln.period_end, 'infinity'::date);
    cks := cks || case
      when ln.quantity is null then jsonb_build_object('check', 'timesheet', 'status', 'not_applicable', 'detail', 'No quantity billed')
      when days = 0 then jsonb_build_object('check', 'timesheet', 'status', 'insufficient', 'detail', 'No approved time in the period')
      when ln.quantity > days then jsonb_build_object('check', 'timesheet', 'status', 'fail', 'variance', round((ln.quantity - days) * coalesce(ln.unit_price, 0), 2),
        'detail', format('%s billed against %s approved', ln.quantity, round(days, 2)), 'citation', 'Approved timesheets')
      else jsonb_build_object('check', 'timesheet', 'status', 'pass', 'detail', format('%s approved in the period', round(days, 2)), 'citation', 'Approved timesheets') end;
  else
    cks := cks || jsonb_build_object('check', 'timesheet', 'status', 'not_applicable', 'detail', 'Not billed by time');
  end if;

  -- 6 Cap on the SOW version
  select coalesce(sum(x.amount), 0) into cap_used from gov.invoice_lines x join gov.sow_lines l on l.id = x.sow_line_id
   where l.sow_version_id = sv.id and x.decision = 'approved' and x.id <> ln.id;
  cks := cks || case
    when sv.cap_amount is null then jsonb_build_object('check', 'cap', 'status', 'not_applicable', 'detail', 'No cap')
    when cap_used + ln.amount > sv.cap_amount then jsonb_build_object('check', 'cap', 'status', 'fail', 'variance', cap_used + ln.amount - sv.cap_amount,
      'detail', format('Approved %s plus %s exceeds the cap of %s', cap_used, ln.amount, sv.cap_amount), 'citation', 'SOW version ' || sv.version)
    else jsonb_build_object('check', 'cap', 'status', 'pass', 'detail', format('%s of %s cap used', cap_used + ln.amount, sv.cap_amount), 'citation', 'SOW version ' || sv.version) end;

  -- 7 Credit: approved service credits not yet reflected. Checked once per
  -- invoice and engagement, on its first line, unless the invoice carries a credit.
  select coalesce(sum(c.amount), 0) into open_credit from gov.credit_claims c where c.engagement_id = eng.id and c.status in ('approved', 'sent');
  first_line := (select min(x.line_no) from gov.invoice_lines x where x.invoice_id = ln.invoice_id
                  and coalesce(x.engagement_id, inv.engagement_id) is not distinct from eng.id);
  cks := cks || case
    when open_credit = 0 then jsonb_build_object('check', 'credit', 'status', 'pass', 'detail', 'No outstanding service credits')
    when exists (select 1 from gov.invoice_lines x where x.invoice_id = ln.invoice_id and x.amount < 0) or inv.credit_note
      then jsonb_build_object('check', 'credit', 'status', 'pass', 'detail', 'The invoice carries a credit')
    when ln.line_no <> first_line then jsonb_build_object('check', 'credit', 'status', 'pass', 'detail', format('Outstanding credits are checked on line %s', first_line))
    else jsonb_build_object('check', 'credit', 'status', 'fail', 'variance', open_credit,
                            'detail', format('Service credits of %s are claimed and not yet applied', open_credit)) end;

  -- 8 Indexation: only where the rate line defines one.
  cks := cks || case when rl.value ? 'indexation'
    then jsonb_build_object('check', 'indexation', 'status', case when ln.unit_price <= rate * (1 + coalesce((rl.value ->> 'indexation')::numeric, 0) / 100) then 'pass' else 'fail' end,
                            'detail', 'Indexation of ' || (rl.value ->> 'indexation') || '% allowed', 'citation', rl.label)
    else jsonb_build_object('check', 'indexation', 'status', 'not_applicable', 'detail', 'No indexation clause') end;

  -- 9 Tax
  exp_vat := gov.expected_vat(inv.supplier_id);
  cks := cks || case
    when ln.tax_rate is null then jsonb_build_object('check', 'tax', 'status', 'insufficient', 'detail', 'No VAT rate on the line')
    when ln.tax_rate <> exp_vat then jsonb_build_object('check', 'tax', 'status', 'fail', 'flag', 'tax_mismatch',
      'detail', format('VAT %s%% charged; %s expected for this supplier and place of supply%s', ln.tax_rate, exp_vat,
                       case when exp_vat = 0 then ' (reverse charge: account for VAT on your side)' else '' end))
    else jsonb_build_object('check', 'tax', 'status', 'pass', 'detail', format('VAT %s%% as expected', ln.tax_rate)) end;

  -- 10 Duplicate: the same SOW line and period on another live invoice.
  select count(*) into dup from gov.invoice_lines x join gov.invoices i2 on i2.id = x.invoice_id
   where x.id <> ln.id and x.sow_line_id = ln.sow_line_id and i2.status <> 'superseded' and x.decision <> 'rejected' and not i2.credit_note
     and x.period_start is not distinct from ln.period_start and x.period_end is not distinct from ln.period_end and x.invoice_id <> ln.invoice_id;
  cks := cks || case when dup > 0
    then jsonb_build_object('check', 'duplicate', 'status', 'fail', 'detail', 'The same SOW line and period is on another invoice')
    else jsonb_build_object('check', 'duplicate', 'status', 'pass', 'detail', 'No duplicate found') end;

  -- FX: compare in contract currency; flag for FA when it differs.
  if eng.currency is not null and inv.currency <> eng.currency then
    cks := cks || jsonb_build_object('check', 'fx', 'status', 'fail', 'flag', 'currency_differs',
      'detail', format('Invoiced in %s; the contract is in %s (%s at the invoice-date rate)', inv.currency, eng.currency,
                       coalesce(gov.fx_to(ln.amount, inv.currency, eng.currency, inv.invoice_date)::text, 'no rate available')));
  end if;

  select jsonb_agg(c || jsonb_build_object('rule_version', add_check)) into cks from jsonb_array_elements(cks) c;
  res := case
    when exists (select 1 from jsonb_array_elements(cks) c where c ->> 'status' = 'fail') then 'exception'
    when exists (select 1 from jsonb_array_elements(cks) c where c ->> 'status' = 'insufficient') then 'insufficient_evidence'
    else 'matched' end;
  perform set_config('gov.deciding', 'on', true);
  update gov.invoice_lines set checks = cks, result = res, checked_at = now() where id = p_line;
  perform set_config('gov.deciding', 'off', true);
  return jsonb_build_object('result', res, 'checks', cks);
end;
$$;

create function gov.check_invoice(p_invoice uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  i gov.invoices;
  l uuid;
begin
  select * into i from gov.invoices where id = p_invoice;
  if i.id is null or not (gov.is_member(i.tenant_id) or auth.uid() is null) then
    raise exception 'Invoice not found' using errcode = 'no_data_found';
  end if;
  for l in select id from gov.invoice_lines where invoice_id = p_invoice and decision = 'pending' order by line_no loop
    perform gov.check_invoice_line(l);
  end loop;
  perform gov.refresh_invoice_status(p_invoice);
  return (select jsonb_object_agg(coalesce(result, 'unchecked'), n) from (select result, count(*) n from gov.invoice_lines where invoice_id = p_invoice group by result) x);
end;
$$;

-- M17-R06: the header is derived from its lines.
create function gov.refresh_invoice_status(p_invoice uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  n integer; ap integer; rj integer; hd integer; pe integer;
  st text;
begin
  select count(*), count(*) filter (where decision = 'approved'), count(*) filter (where decision = 'rejected'),
         count(*) filter (where decision = 'held'), count(*) filter (where decision = 'pending')
    into n, ap, rj, hd, pe from gov.invoice_lines where invoice_id = p_invoice;
  st := case
    when n = 0 then 'received'
    when pe > 0 then 'checking'
    when ap = n then 'approved'
    when rj = n then 'rejected'
    when hd = n then 'held'
    when ap > 0 then 'partially_approved'
    when hd > 0 then 'held'
    else 'rejected' end;
  perform set_config('gov.deciding', 'on', true);
  update gov.invoices set status = st where id = p_invoice and status <> 'superseded';
  perform set_config('gov.deciding', 'off', true);
  return st;
end;
$$;

create function gov.decide_invoice_line(p_line uuid, p_decision text, p_note text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  ln gov.invoice_lines;
  inv gov.invoices;
begin
  select * into ln from gov.invoice_lines where id = p_line for update;
  select * into inv from gov.invoices where id = ln.invoice_id;
  if ln.id is null or not gov.has_role(ln.tenant_id, array['finance', 'vendor_lead', 'org_admin']::gov.member_role[]) then
    raise exception 'Only finance or a vendor lead decides invoice lines' using errcode = 'insufficient_privilege';
  end if;
  if inv.created_by = auth.uid() then
    raise exception 'You cannot decide lines on an invoice you uploaded' using errcode = 'insufficient_privilege';
  end if;
  if p_decision not in ('approved', 'rejected', 'held', 'pending') then
    raise exception 'Unknown decision' using errcode = 'check_violation';
  end if;
  if ln.hold_dispute_id is not null and p_decision <> 'held' then
    raise exception 'This line is held by a dispute; it is released on settlement or withdrawal' using errcode = 'check_violation';
  end if;
  if ln.exported_at is not null then
    raise exception 'This line has been exported; record a reversal instead' using errcode = 'check_violation';
  end if;
  if p_decision in ('rejected', 'held') and coalesce(btrim(p_note), '') = '' then
    raise exception 'Give a reason' using errcode = 'check_violation';
  end if;
  if p_decision = 'approved' and ln.result is null then
    perform gov.check_invoice_line(p_line);
    select * into ln from gov.invoice_lines where id = p_line;
  end if;
  if p_decision = 'approved' and ln.result in ('exception', 'insufficient_evidence', 'out_of_scope') and coalesce(btrim(p_note), '') = '' then
    raise exception 'This line did not pass its checks; say why you approve it' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.invoice_lines set decision = p_decision, decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = p_line;
  perform set_config('gov.deciding', 'off', true);
  return gov.refresh_invoice_status(ln.invoice_id);
end;
$$;

-- A corrected re-issue with the same number replaces the original once FA confirms.
create function gov.supersede_invoice(p_original uuid, p_number_suffix text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  i gov.invoices;
begin
  select * into i from gov.invoices where id = p_original;
  if i.id is null or not gov.has_role(i.tenant_id, array['finance']::gov.member_role[]) then
    raise exception 'Only finance confirms a replacement invoice' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from gov.invoice_lines where invoice_id = p_original and exported_at is not null) then
    raise exception 'Lines of this invoice were exported; ask for a credit note instead' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.invoices set status = 'superseded' where id = p_original;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- M17-R07: approved lines go to finance as a file; each export needs approval;
-- a repeat export is flagged and needs FA confirmation; held lines never go.
create table gov.finance_exports (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  layout text not null check (layout in ('generic', 'xero', 'quickbooks', 'sage')),
  format text not null default 'csv' check (format in ('csv', 'xlsx')),
  line_ids uuid[] not null,
  total numeric(14, 2) not null,
  duplicate boolean not null default false,
  duplicate_confirmed_by uuid references auth.users (id),
  status text not null default 'pending_approval' check (status in ('awaiting_confirmation', 'pending_approval', 'approved', 'refused', 'downloaded')),
  approval_request_id uuid references gov.approval_requests (id) on delete set null,
  requested_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  downloaded_at timestamptz
);

create function gov.request_finance_export(p_tenant uuid, p_layout text, p_format text default 'csv', p_lines uuid[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ids uuid[];
  tot numeric;
  dup boolean;
  ex uuid;
  req uuid;
begin
  if not gov.has_role(p_tenant, array['finance', 'org_admin']::gov.member_role[]) then
    raise exception 'Only finance exports invoice lines' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(array_agg(l.id order by l.invoice_id, l.line_no), '{}'), coalesce(sum(l.amount * case when i.credit_note then -1 else 1 end), 0),
         bool_or(l.exported_at is not null)
    into ids, tot, dup
  from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id
  where l.tenant_id = p_tenant and l.decision = 'approved' and l.hold_dispute_id is null and i.status <> 'superseded'
    and (p_lines is null and l.exported_at is null or l.id = any (p_lines));
  if cardinality(ids) = 0 then
    raise exception 'No approved lines to export' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  insert into gov.finance_exports (tenant_id, layout, format, line_ids, total, duplicate, status)
  values (p_tenant, p_layout, p_format, ids, tot, coalesce(dup, false), case when dup then 'awaiting_confirmation' else 'pending_approval' end)
  returning id into ex;
  if not coalesce(dup, false) then
    insert into gov.approval_requests (tenant_id, action_type, title, payload, amount, requested_by, entity, entity_id)
    values (p_tenant, 'invoice_export', 'Export ' || cardinality(ids) || ' approved invoice lines (' || p_layout || ')',
            jsonb_build_object('lines', cardinality(ids), 'total', tot, 'layout', p_layout), abs(tot), auth.uid(), 'finance_export', ex)
    returning id into req;
    update gov.finance_exports set approval_request_id = req where id = ex;
  end if;
  perform set_config('gov.deciding', 'off', true);
  return jsonb_build_object('id', ex, 'lines', cardinality(ids), 'total', tot, 'duplicate', coalesce(dup, false));
end;
$$;

create function gov.confirm_duplicate_export(p_export uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  x gov.finance_exports;
  req uuid;
begin
  select * into x from gov.finance_exports where id = p_export for update;
  if x.id is null or not gov.has_role(x.tenant_id, array['finance']::gov.member_role[]) then
    raise exception 'Only finance confirms a duplicate export' using errcode = 'insufficient_privilege';
  end if;
  if x.status <> 'awaiting_confirmation' then
    raise exception 'Nothing to confirm' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  insert into gov.approval_requests (tenant_id, action_type, title, payload, amount, requested_by, entity, entity_id)
  values (x.tenant_id, 'invoice_export', 'Duplicate export of ' || cardinality(x.line_ids) || ' invoice lines',
          jsonb_build_object('lines', cardinality(x.line_ids), 'total', x.total, 'duplicate', true), abs(x.total), auth.uid(), 'finance_export', x.id)
  returning id into req;
  update gov.finance_exports set duplicate_confirmed_by = auth.uid(), status = 'pending_approval', approval_request_id = req where id = x.id;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

create function gov.finance_export_rows(p_export uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  x gov.finance_exports;
  rws jsonb;
begin
  select * into x from gov.finance_exports where id = p_export;
  if x.id is null or not gov.has_role(x.tenant_id, array['finance', 'org_admin']::gov.member_role[]) then
    raise exception 'Export not found' using errcode = 'no_data_found';
  end if;
  if x.status not in ('approved', 'downloaded') then
    raise exception 'This export has not been approved' using errcode = 'insufficient_privilege';
  end if;
  select jsonb_agg(case x.layout
      when 'xero' then jsonb_build_object('ContactName', s.name, 'InvoiceNumber', i.invoice_number, 'InvoiceDate', i.invoice_date, 'DueDate', i.due_date,
                                         'Description', l.description, 'Quantity', coalesce(l.quantity, 1), 'UnitAmount', sgn * coalesce(l.unit_price, l.amount),
                                         'TaxType', case when l.tax_rate = 0 then 'Reverse Charge' else '20% (VAT on Expenses)' end, 'Currency', i.currency)
      when 'quickbooks' then jsonb_build_object('Vendor', s.name, 'Bill No', i.invoice_number, 'Bill Date', i.invoice_date, 'Due Date', i.due_date,
                                               'Memo', l.description, 'Amount', sgn * l.amount, 'Tax', sgn * coalesce(l.tax_amount, 0), 'Currency', i.currency)
      when 'sage' then jsonb_build_object('Type', case when sgn < 0 then 'PC' else 'PI' end, 'Account Reference', left(upper(regexp_replace(s.name, '[^A-Za-z0-9]', '', 'g')), 8),
                                         'Date', i.invoice_date, 'Reference', i.invoice_number, 'Details', l.description, 'Net Amount', l.amount,
                                         'Tax Amount', coalesce(l.tax_amount, 0))
      else jsonb_build_object('supplier', s.name, 'invoice_number', i.invoice_number, 'invoice_date', i.invoice_date, 'line', l.line_no,
                              'description', l.description, 'quantity', l.quantity, 'unit_price', l.unit_price, 'net', sgn * l.amount,
                              'vat', sgn * coalesce(l.tax_amount, 0), 'currency', i.currency, 'engagement', e.ref, 'sow_line', sl.ref,
                              'business_unit', i.business_unit, 'category', l.category)
    end order by i.invoice_date, i.invoice_number, l.line_no)
    into rws
  from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id join gov.suppliers s on s.id = i.supplier_id
  left join gov.engagements e on e.id = l.engagement_id left join gov.sow_lines sl on sl.id = l.sow_line_id,
  lateral (select case when i.credit_note then -1 else 1 end sgn) z
  where l.id = any (x.line_ids) and l.hold_dispute_id is null;
  perform set_config('gov.deciding', 'on', true);
  update gov.invoice_lines set exported_at = coalesce(exported_at, now()), export_id = coalesce(export_id, x.id) where id = any (x.line_ids) and hold_dispute_id is null;
  update gov.finance_exports set status = 'downloaded', downloaded_at = now() where id = x.id;
  perform set_config('gov.deciding', 'off', true);
  return jsonb_build_object('layout', x.layout, 'format', x.format, 'duplicate', x.duplicate, 'rows', coalesce(rws, '[]'));
end;
$$;

-- M17-R08: payment status from the customer's payment-run file or by hand.
-- Payments to payees with no supplier record are kept for spend coverage.
create table gov.payment_records (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  payee text not null,
  amount numeric(14, 2) not null,
  currency char(3) not null default 'GBP',
  paid_on date not null,
  invoice_number text,
  invoice_id uuid references gov.invoices (id) on delete set null,
  supplier_id uuid references gov.suppliers (id) on delete set null,
  imported_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create function gov.import_payments(p_tenant uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  sup uuid;
  inv uuid;
  matched integer := 0;
  unmanaged integer := 0;
begin
  if not gov.has_role(p_tenant, array['finance', 'org_admin']::gov.member_role[]) then
    raise exception 'Only finance imports payment files' using errcode = 'insufficient_privilege';
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    select id into sup from gov.suppliers where tenant_id = p_tenant and lower(name) = lower(btrim(r ->> 'payee')) limit 1;
    select id into inv from gov.invoices where tenant_id = p_tenant and supplier_id = sup and lower(invoice_number) = lower(r ->> 'invoice_number')
      and status <> 'superseded' limit 1;
    insert into gov.payment_records (tenant_id, payee, amount, currency, paid_on, invoice_number, invoice_id, supplier_id)
    values (p_tenant, btrim(r ->> 'payee'), (r ->> 'amount')::numeric, coalesce(r ->> 'currency', 'GBP'), (r ->> 'paid_on')::date, r ->> 'invoice_number', inv, sup);
    if inv is not null then
      perform set_config('gov.deciding', 'on', true);
      update gov.invoices set payment_status = 'paid', paid_on = (r ->> 'paid_on')::date where id = inv;
      perform set_config('gov.deciding', 'off', true);
      matched := matched + 1;
    end if;
    if sup is null then unmanaged := unmanaged + 1; end if;
    sup := null; inv := null;
  end loop;
  return jsonb_build_object('rows', jsonb_array_length(p_rows), 'matched', matched, 'unmanaged', unmanaged);
end;
$$;

create function gov.set_payment_status(p_invoice uuid, p_status text, p_paid_on date default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_status not in ('unpaid', 'scheduled', 'paid', 'part_paid') then
    raise exception 'Unknown payment status' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.invoices set payment_status = p_status, paid_on = case when p_status in ('paid', 'part_paid') then coalesce(p_paid_on, gov.today()) end
   where id = p_invoice and gov.has_role(tenant_id, array['finance']::gov.member_role[]);
  if not found then raise exception 'Invoice not found' using errcode = 'no_data_found'; end if;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- M17-R09: budget variance per business unit and period.
create table gov.budgets (
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  business_unit text not null,
  period date not null,             -- first day of the month
  amount numeric(14, 2) not null check (amount >= 0),
  primary key (tenant_id, business_unit, period)
);

-- GBP amount of an invoice line at its invoice-date rate; credit notes count negative.
create function gov.line_gbp(p_line uuid)
returns numeric language sql stable security definer set search_path = '' as $$
  select gov.fx_to(l.amount, i.currency, 'GBP', i.invoice_date) * case when i.credit_note then -1 else 1 end
  from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id where l.id = p_line;
$$;

-- Who may see spend: VL, FA, OO for everything; an EO for its own engagements.
create function gov.can_see_spend(p_tenant uuid, p_engagement uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'finance']::gov.member_role[])
      or exists (select 1 from gov.engagements e where e.id = p_engagement and e.tenant_id = p_tenant and e.owner_user = auth.uid());
$$;

create function gov.budget_variance(p_tenant uuid, p_from date, p_to date)
returns table (business_unit text, period date, budget numeric, spend numeric, variance numeric)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'finance']::gov.member_role[]) then
    raise exception 'Only finance, vendor leads and org admins see budgets' using errcode = 'insufficient_privilege';
  end if;
  return query
  with s as (
    select coalesce(i.business_unit, 'Unassigned') bu, date_trunc('month', i.invoice_date)::date p, sum(gov.line_gbp(l.id)) amt
    from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id
    where l.tenant_id = p_tenant and l.decision = 'approved' and i.status <> 'superseded' and i.invoice_date between p_from and p_to
    group by 1, 2)
  select coalesce(b.business_unit, s.bu), coalesce(b.period, s.p), b.amount, coalesce(s.amt, 0), coalesce(s.amt, 0) - coalesce(b.amount, 0)
  from (select * from gov.budgets where tenant_id = p_tenant and period between date_trunc('month', p_from)::date and p_to) b
  full join s on s.bu = b.business_unit and s.p = b.period
  order by 2, 1;
end;
$$;

-- M00-R05: open exception impact + unclaimed credits + held lines.
create function gov.money_at_risk(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  ex numeric; cr numeric; hl numeric;
begin
  if not gov.is_member(p_tenant) then
    raise exception 'Organisation not found' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(sum(impact_amount), 0) into ex from gov.exceptions where tenant_id = p_tenant and status not in ('closed', 'waived', 'resolved');
  select coalesce(sum(amount), 0) into cr from gov.credit_claims where tenant_id = p_tenant and status in ('draft', 'pending_approval', 'approved');
  select coalesce(sum(gov.line_gbp(id)), 0) into hl from gov.invoice_lines where tenant_id = p_tenant and decision = 'held';
  return jsonb_build_object('exceptions', ex, 'unclaimed_credits', cr, 'held_lines', hl, 'total', ex + cr + hl);
end;
$$;

-- =============================================================================
-- P2.5 Spend and value
-- =============================================================================

create function gov.spend_view(p_tenant uuid, p_from date, p_to date, p_group text default 'supplier')
returns table (grp text, period date, amount numeric, lines bigint)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not gov.is_member(p_tenant) then
    raise exception 'Organisation not found' using errcode = 'insufficient_privilege';
  end if;
  if p_group not in ('supplier', 'category', 'business_unit', 'engagement') then
    raise exception 'Unknown grouping' using errcode = 'check_violation';
  end if;
  return query
  select case p_group when 'supplier' then s.name when 'category' then coalesce(l.category, 'Uncategorised')
                      when 'business_unit' then coalesce(i.business_unit, 'Unassigned') else coalesce(e.ref || ' ' || e.title, 'No engagement') end,
         date_trunc('month', i.invoice_date)::date, round(sum(gov.line_gbp(l.id)), 2), count(*)
  from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id join gov.suppliers s on s.id = i.supplier_id
  left join gov.engagements e on e.id = l.engagement_id
  where l.tenant_id = p_tenant and l.decision = 'approved' and i.status <> 'superseded'
    and i.invoice_date between p_from and p_to and gov.can_see_spend(p_tenant, l.engagement_id)
  group by 1, 2 order by 2, 3 desc;
end;
$$;

create function gov.spend_lines(p_tenant uuid, p_from date, p_to date)
returns table (line_id uuid, invoice_id uuid, invoice_ref text, invoice_number text, invoice_date date, supplier text, engagement text,
               description text, amount numeric, currency text, amount_gbp numeric, category text, category_suggestion text,
               business_unit text, credit_note boolean)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  if not gov.is_member(p_tenant) then
    raise exception 'Organisation not found' using errcode = 'insufficient_privilege';
  end if;
  return query
  select l.id, i.id, i.ref, i.invoice_number, i.invoice_date, s.name, e.ref, l.description, l.amount, i.currency::text, gov.line_gbp(l.id),
         l.category, l.category_suggestion, i.business_unit, i.credit_note
  from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id join gov.suppliers s on s.id = i.supplier_id
  left join gov.engagements e on e.id = l.engagement_id
  where l.tenant_id = p_tenant and l.decision = 'approved' and i.status <> 'superseded'
    and i.invoice_date between p_from and p_to and gov.can_see_spend(p_tenant, l.engagement_id)
  order by i.invoice_date, i.invoice_number, l.line_no;
end;
$$;

-- M18-R03: governed ÷ (governed + payments to payees with no supplier record).
create function gov.spend_coverage(p_tenant uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  gv numeric; um numeric; payees jsonb;
begin
  if not gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'finance']::gov.member_role[]) then
    raise exception 'Only finance, vendor leads and org admins see coverage' using errcode = 'insufficient_privilege';
  end if;
  select coalesce(sum(gov.line_gbp(l.id)), 0) into gv from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id
   where l.tenant_id = p_tenant and l.decision = 'approved' and i.status <> 'superseded' and i.invoice_date between p_from and p_to;
  select coalesce(sum(amt), 0), coalesce(jsonb_agg(jsonb_build_object('payee', payee, 'amount', amt, 'payments', n) order by amt desc), '[]')
    into um, payees
  from (select payee, sum(gov.fx_to(amount, currency, 'GBP', paid_on)) amt, count(*) n
        from gov.payment_records where tenant_id = p_tenant and supplier_id is null and paid_on between p_from and p_to group by payee) x;
  return jsonb_build_object('governed', gv, 'unmanaged', um,
                            'coverage', case when gv + um = 0 then null else round(gv / (gv + um), 4) end,
                            'unmanaged_payees', payees);
end;
$$;

-- M18-R04: AI suggests a category; below 0.80 the line stays uncategorised for a person.
create function gov.suggest_line_category(p_line uuid, p_category text, p_confidence numeric)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not exists (select 1 from gov.invoice_lines l where l.id = p_line and gov.is_member(l.tenant_id)) then
    raise exception 'Line not found' using errcode = 'no_data_found';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.invoice_lines set category_suggestion = case when p_confidence >= 0.80 then p_category end,
         category_confidence = p_confidence where id = p_line;
  perform set_config('gov.deciding', 'off', true);
  return case when p_confidence >= 0.80 then p_category end;
end;
$$;

create function gov.set_line_category(p_line uuid, p_category text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('gov.deciding', 'on', true);
  update gov.invoice_lines set category = nullif(btrim(p_category), ''), category_suggestion = null
   where id = p_line and gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'finance']::gov.member_role[]);
  if not found then raise exception 'Line not found' using errcode = 'no_data_found'; end if;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- M18-R02: value ledger. One source record per entry; counts only once FA validates.
create table gov.value_entries (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  kind text not null check (kind in ('leakage_recovered', 'credit', 'cost_avoided', 'hard_saving')),
  amount numeric(14, 2) not null check (amount > 0),
  currency char(3) not null default 'GBP',
  description text not null default '',
  engagement_id uuid references gov.engagements (id) on delete set null,
  supplier_id uuid references gov.suppliers (id) on delete set null,
  source_entity text not null check (source_entity in ('invoice_line', 'credit_claim', 'dispute', 'renewal', 'change_request', 'other')),
  source_id uuid,
  covers_line_id uuid references gov.invoice_lines (id) on delete set null,
  baseline numeric(14, 2),
  entry_date date not null default gov.today(),
  status text not null default 'pending_validation' check (status in ('pending_validation', 'validated', 'rejected')),
  validated_by uuid references auth.users (id),
  validated_at timestamptz,
  validation_note text,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  check (kind <> 'hard_saving' or baseline is not null),
  check (source_entity = 'other' or source_id is not null)
);
create unique index value_entries_source on gov.value_entries (source_entity, source_id) where status <> 'rejected' and source_id is not null;
create unique index value_entries_line on gov.value_entries (covers_line_id) where status <> 'rejected' and covers_line_id is not null;

create function gov.value_entry_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  ln gov.invoice_lines;
begin
  if tg_op = 'INSERT' then
    if coalesce(current_setting('gov.deciding', true), '') <> 'on' then
      new.status := 'pending_validation'; new.validated_by := null; new.validated_at := null;
    end if;
    -- A rejected line and the credit note that reverses it are the same money.
    if new.source_entity = 'invoice_line' then
      select * into ln from gov.invoice_lines where id = new.source_id and tenant_id = new.tenant_id;
      if ln.id is null then raise exception 'Invoice line not found' using errcode = 'foreign_key_violation'; end if;
      new.covers_line_id := coalesce(ln.credits_line_id, ln.id);
      new.engagement_id := coalesce(new.engagement_id, ln.engagement_id);
    end if;
    if new.covers_line_id is not null and exists (select 1 from gov.value_entries v where v.covers_line_id = new.covers_line_id and v.status <> 'rejected') then
      raise exception 'This money is already counted in another value entry' using errcode = 'unique_violation';
    end if;
    new.created_by := coalesce(auth.uid(), new.created_by);
  elsif coalesce(current_setting('gov.deciding', true), '') <> 'on'
        and (new.status, new.validated_by, new.amount, new.source_id, new.covers_line_id) is distinct from
            (old.status, old.validated_by, old.amount, old.source_id, old.covers_line_id) then
    raise exception 'Finance validates value entries' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger value_entries_rules before insert or update on gov.value_entries for each row execute function gov.value_entry_rules();

create function gov.validate_value_entry(p_entry uuid, p_valid boolean, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v gov.value_entries;
begin
  select * into v from gov.value_entries where id = p_entry for update;
  if v.id is null or not gov.has_role(v.tenant_id, array['finance']::gov.member_role[]) then
    raise exception 'Only finance validates value entries' using errcode = 'insufficient_privilege';
  end if;
  if v.created_by = auth.uid() then
    raise exception 'Someone other than the author validates a value entry' using errcode = 'insufficient_privilege';
  end if;
  if v.status <> 'pending_validation' then
    raise exception 'Already decided' using errcode = 'check_violation';
  end if;
  if not p_valid and coalesce(btrim(p_note), '') = '' then
    raise exception 'Give a reason' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.value_entries set status = case when p_valid then 'validated' else 'rejected' end, validated_by = auth.uid(), validated_at = now(),
         validation_note = p_note where id = p_entry;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- Totals count validated entries only; credits are 'claimed' until the claim is received.
create function gov.value_summary(p_tenant uuid, p_from date, p_to date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'finance']::gov.member_role[]) then
    raise exception 'Only finance, vendor leads and org admins see value' using errcode = 'insufficient_privilege';
  end if;
  return (
    select jsonb_build_object(
      'leakage_recovered', coalesce(sum(gov.fx_to(v.amount, v.currency, 'GBP', v.entry_date)) filter (where v.kind = 'leakage_recovered'), 0),
      'credits_claimed', coalesce(sum(gov.fx_to(v.amount, v.currency, 'GBP', v.entry_date)) filter (where v.kind = 'credit' and coalesce(c.status, '') <> 'received'), 0),
      'credits_received', coalesce(sum(gov.fx_to(v.amount, v.currency, 'GBP', v.entry_date)) filter (where v.kind = 'credit' and c.status = 'received'), 0),
      'cost_avoided', coalesce(sum(gov.fx_to(v.amount, v.currency, 'GBP', v.entry_date)) filter (where v.kind = 'cost_avoided'), 0),
      'hard_savings', coalesce(sum(gov.fx_to(v.amount, v.currency, 'GBP', v.entry_date)) filter (where v.kind = 'hard_saving'), 0),
      'total', coalesce(sum(gov.fx_to(v.amount, v.currency, 'GBP', v.entry_date)), 0),
      'pending_validation', (select count(*) from gov.value_entries p where p.tenant_id = p_tenant and p.status = 'pending_validation'))
    from gov.value_entries v left join gov.credit_claims c on v.source_entity = 'credit_claim' and c.id = v.source_id
    where v.tenant_id = p_tenant and v.status = 'validated' and v.entry_date between p_from and p_to);
end;
$$;

-- A received credit claim is recorded on the claim (credit note or deduction matched).
create function gov.mark_credit_received(p_claim uuid, p_amount numeric, p_on date default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('gov.deciding', 'on', true);
  update gov.credit_claims set status = 'received', received_amount = p_amount, received_at = coalesce(p_on, gov.today())
   where id = p_claim and status = 'sent' and gov.has_role(tenant_id, array['finance']::gov.member_role[]);
  if not found then raise exception 'Only finance records a sent claim as received' using errcode = 'check_violation'; end if;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- =============================================================================
-- P2.6 Disputes
-- =============================================================================

alter table gov.agreements add column notice_address text;

create sequence gov.dispute_seq;
create table gov.disputes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  title text not null check (length(btrim(title)) between 3 and 200),
  statement text not null default '',
  statement_ai_drafted boolean not null default false,
  statement_confirmed_by uuid references auth.users (id),
  stage text not null default 'issue' check (stage in ('issue', 'allegation', 'potential_breach', 'evidenced_breach', 'dispute')),
  status text not null default 'open' check (status in ('open', 'negotiation', 'adr', 'resolved', 'settled', 'withdrawn')),
  clause_item_id uuid references gov.extracted_items (id) on delete set null,
  clause_ref text,
  evidence_ids uuid[] not null default '{}',
  amount_in_question numeric(14, 2),
  pending_stage_request_id uuid references gov.approval_requests (id) on delete set null,
  settlement_terms text,
  settlement_credit numeric(14, 2),
  settlement_document_id uuid references gov.documents (id) on delete set null,
  owner_user uuid default auth.uid() references auth.users (id),
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create table gov.dispute_steps (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  dispute_id uuid not null references gov.disputes (id) on delete cascade,
  kind text not null check (kind in ('stage', 'status', 'hold', 'release', 'notice', 'settlement', 'credit_note_requested')),
  from_value text,
  to_value text,
  reason text not null,
  actor uuid references auth.users (id),
  occurred_at timestamptz not null default now()
);

create table gov.dispute_chronology (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  dispute_id uuid not null references gov.disputes (id) on delete cascade,
  event_date date not null,
  summary text not null,
  clause_ref text,
  source_entity text,
  source_id uuid,
  ai_drafted boolean not null default false,
  confirmed_by uuid references auth.users (id),
  confirmed_at timestamptz,
  unique (dispute_id, source_entity, source_id)
);

create table gov.dispute_bundles (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  dispute_id uuid not null references gov.disputes (id) on delete cascade,
  content jsonb not null,
  sha256 text not null,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create table gov.dispute_notices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  dispute_id uuid not null references gov.disputes (id) on delete cascade,
  body text not null,
  notice_address text not null,
  notice_method text not null,
  status text not null default 'pending_approval' check (status in ('pending_approval', 'approved', 'refused', 'sent')),
  approval_request_id uuid references gov.approval_requests (id) on delete set null,
  sent_at timestamptz,
  sent_by uuid references auth.users (id),
  proof_document_id uuid references gov.documents (id) on delete set null,
  proof_note text,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

alter table gov.invoice_lines add constraint invoice_lines_hold_dispute foreign key (hold_dispute_id) references gov.disputes (id) on delete set null;

create function gov.dispute_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
begin
  if tg_op = 'INSERT' then
    select * into e from gov.engagements where id = new.engagement_id;
    if e.tenant_id is distinct from new.tenant_id then
      raise exception 'Engagement not found' using errcode = 'foreign_key_violation';
    end if;
    new.ref := coalesce(new.ref, 'DS-' || lpad(nextval('gov.dispute_seq')::text, 4, '0'));
    if coalesce(current_setting('gov.deciding', true), '') <> 'on' then
      new.stage := 'issue'; new.status := 'open'; new.pending_stage_request_id := null;
      new.settlement_terms := null; new.settlement_credit := null; new.closed_at := null;
    end if;
    new.created_by := coalesce(auth.uid(), new.created_by);
  elsif coalesce(current_setting('gov.deciding', true), '') <> 'on'
        and (new.stage, new.status, new.pending_stage_request_id, new.settlement_credit, new.tenant_id, new.engagement_id, new.statement_confirmed_by)
            is distinct from (old.stage, old.status, old.pending_stage_request_id, old.settlement_credit, old.tenant_id, old.engagement_id, old.statement_confirmed_by) then
    raise exception 'Use the dispute actions' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger disputes_rules before insert or update on gov.disputes for each row execute function gov.dispute_rules();

-- Steps, bundles and chronology are append-only records.
create function gov.append_only()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('gov.deciding', true), '') = 'on' and tg_op = 'UPDATE' then return new; end if;
  raise exception 'This record cannot be changed' using errcode = 'insufficient_privilege';
end;
$$;
create trigger dispute_steps_fixed before update or delete on gov.dispute_steps for each row execute function gov.append_only();
create trigger dispute_bundles_fixed before update or delete on gov.dispute_bundles for each row execute function gov.append_only();

create function gov.dispute_step(p_dispute uuid, p_kind text, p_from text, p_to text, p_reason text)
returns void language sql security definer set search_path = '' as $$
  insert into gov.dispute_steps (tenant_id, dispute_id, kind, from_value, to_value, reason, actor)
  select tenant_id, id, p_kind, p_from, p_to, p_reason, auth.uid() from gov.disputes where id = p_dispute;
$$;

create function gov.can_manage_dispute(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'legal', 'contract_manager', 'engagement_owner', 'finance']::gov.member_role[]);
$$;

-- M21-R01: issue → allegation → potential breach (clause) → evidenced breach
-- (evidence) → dispute (VL + LG approve). Each step records who, when and why.
create function gov.advance_dispute(p_dispute uuid, p_stage text, p_reason text, p_clause uuid default null,
                                    p_clause_ref text default null, p_evidence uuid[] default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  d gov.disputes;
  order_ text[] := array['issue', 'allegation', 'potential_breach', 'evidenced_breach', 'dispute'];
  req uuid;
  clause_ok boolean;
  ev uuid[];
begin
  select * into d from gov.disputes where id = p_dispute for update;
  if d.id is null or not gov.can_manage_dispute(d.tenant_id) then
    raise exception 'Dispute not found' using errcode = 'no_data_found';
  end if;
  if d.status in ('resolved', 'settled', 'withdrawn') then
    raise exception 'This dispute is closed' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Say why' using errcode = 'check_violation';
  end if;
  if array_position(order_, p_stage) is null or array_position(order_, p_stage) <> array_position(order_, d.stage) + 1 then
    raise exception 'The next step after % is %', replace(d.stage, '_', ' '), replace(order_[array_position(order_, d.stage) + 1], '_', ' ')
      using errcode = 'check_violation';
  end if;
  clause_ok := coalesce(p_clause, d.clause_item_id) is not null or coalesce(btrim(coalesce(p_clause_ref, d.clause_ref)), '') <> '';
  if p_stage = 'potential_breach' and not clause_ok then
    raise exception 'A potential breach needs the clause it breaches' using errcode = 'check_violation';
  end if;
  if p_clause is not null and not exists (select 1 from gov.extracted_items where id = p_clause and tenant_id = d.tenant_id) then
    raise exception 'Clause not found' using errcode = 'foreign_key_violation';
  end if;
  ev := coalesce(p_evidence, '{}') || d.evidence_ids;
  if p_stage = 'evidenced_breach' and not exists (select 1 from gov.evidence x where x.id = any (ev) and x.engagement_id = d.engagement_id) then
    raise exception 'An evidenced breach needs linked evidence' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.disputes set clause_item_id = coalesce(p_clause, clause_item_id), clause_ref = coalesce(nullif(btrim(p_clause_ref), ''), clause_ref),
         evidence_ids = (select coalesce(array_agg(distinct x.id), '{}') from gov.evidence x where x.id = any (ev) and x.engagement_id = d.engagement_id)
   where id = d.id;
  if p_stage = 'dispute' then
    if d.pending_stage_request_id is not null and exists (select 1 from gov.approval_requests where id = d.pending_stage_request_id and status = 'pending') then
      raise exception 'Moving to dispute is already awaiting approval' using errcode = 'check_violation';
    end if;
    insert into gov.approval_requests (tenant_id, action_type, title, payload, requested_by, entity, entity_id, levels)
    values (d.tenant_id, 'dispute_step', 'Move ' || d.ref || ' to formal dispute', jsonb_build_object('reason', p_reason, 'clause', coalesce(p_clause_ref, d.clause_ref)),
            auth.uid(), 'dispute_step', d.id, array['vendor_lead', 'legal']::gov.member_role[])
    returning id into req;
    update gov.disputes set pending_stage_request_id = req where id = d.id;
    perform set_config('gov.deciding', 'off', true);
    return 'pending_approval';
  end if;
  update gov.disputes set stage = p_stage where id = d.id;
  perform set_config('gov.deciding', 'off', true);
  perform gov.dispute_step(d.id, 'stage', d.stage, p_stage, p_reason);
  return p_stage;
end;
$$;

create function gov.release_dispute_holds(p_dispute uuid, p_note text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  invs uuid[];
  i uuid;
  n integer;
begin
  invs := array(select distinct invoice_id from gov.invoice_lines where hold_dispute_id = p_dispute);
  perform set_config('gov.deciding', 'on', true);
  update gov.invoice_lines set decision = 'pending', hold_dispute_id = null, decision_note = p_note where hold_dispute_id = p_dispute;
  get diagnostics n = row_count;
  foreach i in array invs loop perform gov.refresh_invoice_status(i); end loop;
  perform set_config('gov.deciding', 'on', true);
  return n;
end;
$$;

create function gov.set_dispute_status(p_dispute uuid, p_status text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d gov.disputes;
begin
  select * into d from gov.disputes where id = p_dispute for update;
  if d.id is null or not gov.can_manage_dispute(d.tenant_id) then
    raise exception 'Dispute not found' using errcode = 'no_data_found';
  end if;
  if p_status not in ('open', 'negotiation', 'adr', 'resolved', 'withdrawn') then
    raise exception 'Record a settlement with the settlement action' using errcode = 'check_violation';
  end if;
  if d.status in ('resolved', 'settled', 'withdrawn') then
    raise exception 'This dispute is closed' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Say why' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.disputes set status = p_status, closed_at = case when p_status in ('resolved', 'withdrawn') then now() end where id = d.id;
  -- Withdrawal releases holds; a resolution without settlement leaves them for finance.
  if p_status = 'withdrawn' then
    perform gov.release_dispute_holds(d.id, 'Hold released: dispute ' || d.ref || ' withdrawn');
  end if;
  perform set_config('gov.deciding', 'off', true);
  perform gov.dispute_step(d.id, 'status', d.status, p_status, p_reason);
  if p_status = 'resolved' and exists (select 1 from gov.invoice_lines where hold_dispute_id = d.id) then
    perform gov.notify(d.tenant_id, array['finance']::gov.member_role[], null, 'dispute_holds',
      'Release or reject held lines for ' || d.ref, 'The dispute ended without settlement. Held invoice lines need a decision.',
      '/app/disputes/' || d.id, true, null);
  end if;
end;
$$;

-- M21-R03: holds on named lines; lines already exported cannot be held
-- retroactively — a credit note is requested instead.
create function gov.hold_invoice_lines(p_dispute uuid, p_lines uuid[], p_reason text)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  d gov.disputes;
  n integer;
begin
  select * into d from gov.disputes where id = p_dispute;
  if d.id is null or not gov.has_role(d.tenant_id, array['org_admin', 'vendor_lead', 'finance', 'legal']::gov.member_role[]) then
    raise exception 'Dispute not found' using errcode = 'no_data_found';
  end if;
  if d.status in ('resolved', 'settled', 'withdrawn') then
    raise exception 'This dispute is closed' using errcode = 'check_violation';
  end if;
  if exists (select 1 from gov.invoice_lines where id = any (p_lines) and tenant_id = d.tenant_id and exported_at is not null) then
    raise exception 'A line has already been exported; it cannot be held. Request a credit note instead' using errcode = 'check_violation';
  end if;
  if exists (select 1 from gov.invoice_lines where id = any (p_lines) and tenant_id = d.tenant_id and hold_dispute_id is not null and hold_dispute_id <> d.id) then
    raise exception 'A line is already held by another dispute' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.invoice_lines set decision = 'held', hold_dispute_id = d.id, decided_by = auth.uid(), decided_at = now(),
         decision_note = 'Held by dispute ' || d.ref || ': ' || coalesce(p_reason, '')
   where id = any (p_lines) and tenant_id = d.tenant_id;
  get diagnostics n = row_count;
  perform gov.refresh_invoice_status(i) from (select distinct invoice_id i from gov.invoice_lines where id = any (p_lines)) x;
  update gov.disputes set amount_in_question = (select sum(amount) from gov.invoice_lines where hold_dispute_id = d.id) where id = d.id;
  perform set_config('gov.deciding', 'off', true);
  perform gov.dispute_step(d.id, 'hold', null, n || ' lines', coalesce(p_reason, 'Held'));
  return n;
end;
$$;

-- Finance releases a hold back to a decision, or converts it to a rejection.
create function gov.release_hold(p_line uuid, p_reject boolean, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ln gov.invoice_lines;
  d gov.disputes;
begin
  select * into ln from gov.invoice_lines where id = p_line for update;
  if ln.id is null or not gov.has_role(ln.tenant_id, array['finance']::gov.member_role[]) then
    raise exception 'Only finance releases a held line' using errcode = 'insufficient_privilege';
  end if;
  if ln.hold_dispute_id is null then
    raise exception 'This line is not held' using errcode = 'check_violation';
  end if;
  select * into d from gov.disputes where id = ln.hold_dispute_id;
  if d.status not in ('resolved', 'settled', 'withdrawn') then
    raise exception 'The dispute is still open' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'Give a reason' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.invoice_lines set hold_dispute_id = null, decision = case when p_reject then 'rejected' else 'pending' end,
         decided_by = auth.uid(), decided_at = now(), decision_note = p_note where id = p_line;
  perform set_config('gov.deciding', 'off', true);
  perform gov.refresh_invoice_status(ln.invoice_id);
  perform gov.dispute_step(d.id, 'release', 'held', case when p_reject then 'rejected' else 'released' end, p_note);
end;
$$;

create function gov.request_credit_note(p_dispute uuid, p_line uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d gov.disputes;
  ln gov.invoice_lines;
begin
  select * into d from gov.disputes where id = p_dispute;
  select * into ln from gov.invoice_lines where id = p_line and tenant_id = d.tenant_id;
  if d.id is null or ln.id is null or not gov.can_manage_dispute(d.tenant_id) then
    raise exception 'Dispute not found' using errcode = 'no_data_found';
  end if;
  perform gov.dispute_step(d.id, 'credit_note_requested', null, ln.amount::text, coalesce(p_note, 'Credit note requested for an exported line'));
  perform gov.notify_supplier(d.engagement_id, 'credit_note_requested', 'Credit note requested (' || d.ref || ')',
    format('The customer asks for a credit note of %s against line %s. %s', ln.amount, ln.line_no, coalesce(p_note, '')),
    '/app/customers/engagements/' || d.engagement_id, true);
end;
$$;

-- M21-R02: chronology drafted from records and messages; a person confirms.
create function gov.draft_chronology(p_dispute uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  d gov.disputes;
  n integer;
begin
  select * into d from gov.disputes where id = p_dispute;
  if d.id is null or not gov.can_manage_dispute(d.tenant_id) then
    raise exception 'Dispute not found' using errcode = 'no_data_found';
  end if;
  insert into gov.dispute_chronology (tenant_id, dispute_id, event_date, summary, clause_ref, source_entity, source_id, ai_drafted)
  select d.tenant_id, d.id, x.dt, x.summary, x.clause, x.ent, x.sid, true from (
    select e.created_at::date dt, 'Exception ' || e.ref || ' raised: ' || e.title summary, null::text clause, 'exception' ent, e.id sid
      from gov.exceptions e where e.engagement_id = d.engagement_id and e.tenant_id = d.tenant_id
    union all
    select ev.captured_at::date, 'Evidence submitted: ' || ev.title, null, 'evidence', ev.id
      from gov.evidence ev where ev.id = any (d.evidence_ids)
    union all
    select m.created_at::date, 'Message: ' || left(m.body, 160), null, 'message', m.id
      from gov.messages m join gov.threads t on t.id = m.thread_id where t.entity = 'dispute' and t.entity_id = d.id
    union all
    select s.occurred_at::date, initcap(replace(s.kind, '_', ' ')) || ': ' || coalesce(s.from_value || ' → ', '') || coalesce(s.to_value, '') || ' — ' || s.reason,
           case when s.kind = 'stage' and s.to_value in ('potential_breach', 'evidenced_breach', 'dispute') then d.clause_ref end, 'step', s.id
      from gov.dispute_steps s where s.dispute_id = d.id
  ) x
  on conflict (dispute_id, source_entity, source_id) do nothing;
  get diagnostics n = row_count;
  return n;
end;
$$;

create function gov.confirm_chronology(p_dispute uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  update gov.dispute_chronology set confirmed_by = auth.uid(), confirmed_at = now()
   where dispute_id = p_dispute and confirmed_by is null and gov.can_manage_dispute(tenant_id);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Immutable evidence bundle with a SHA-256 of its content.
create function gov.build_evidence_bundle(p_dispute uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d gov.disputes;
  c jsonb;
  h text;
  bid uuid;
begin
  select * into d from gov.disputes where id = p_dispute;
  if d.id is null or not gov.can_manage_dispute(d.tenant_id) then
    raise exception 'Dispute not found' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from gov.dispute_chronology where dispute_id = d.id and confirmed_by is null) then
    raise exception 'Confirm the chronology before producing the bundle' using errcode = 'check_violation';
  end if;
  c := jsonb_build_object(
    'dispute', jsonb_build_object('ref', d.ref, 'title', d.title, 'statement', d.statement, 'stage', d.stage, 'status', d.status,
                                  'clause', d.clause_ref, 'amount_in_question', d.amount_in_question),
    'chronology', (select coalesce(jsonb_agg(jsonb_build_object('date', event_date, 'summary', summary, 'clause', clause_ref) order by event_date, summary), '[]')
                   from gov.dispute_chronology where dispute_id = d.id),
    'steps', (select coalesce(jsonb_agg(jsonb_build_object('at', occurred_at, 'kind', kind, 'from', from_value, 'to', to_value, 'reason', reason,
                                                           'by', gov.user_label(actor)) order by occurred_at), '[]')
              from gov.dispute_steps where dispute_id = d.id),
    'evidence', (select coalesce(jsonb_agg(jsonb_build_object('title', title, 'type', evidence_type, 'file_hash', file_hash, 'submitted', captured_at) order by captured_at), '[]')
                 from gov.evidence where id = any (d.evidence_ids)),
    'held_lines', (select coalesce(jsonb_agg(jsonb_build_object('invoice', i.invoice_number, 'line', l.line_no, 'amount', l.amount) order by i.invoice_number, l.line_no), '[]')
                   from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id where l.hold_dispute_id = d.id),
    'produced_at', now());
  h := encode(sha256(convert_to(c::text, 'UTF8')), 'hex');
  insert into gov.dispute_bundles (tenant_id, dispute_id, content, sha256) values (d.tenant_id, d.id, c, h) returning id into bid;
  return jsonb_build_object('id', bid, 'sha256', h, 'content', c);
end;
$$;

-- M21-R04: notice to the contract's notice address by its notice method, after approval.
create function gov.request_dispute_notice(p_dispute uuid, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  d gov.disputes;
  a gov.agreements;
  addr text;
  nid uuid;
  req uuid;
begin
  select * into d from gov.disputes where id = p_dispute;
  if d.id is null or not gov.has_role(d.tenant_id, array['org_admin', 'vendor_lead', 'legal', 'contract_manager']::gov.member_role[]) then
    raise exception 'Dispute not found' using errcode = 'no_data_found';
  end if;
  select ag.* into a from gov.agreements ag join gov.engagements e on e.agreement_id = ag.id where e.id = d.engagement_id;
  addr := coalesce(nullif(btrim(a.notice_address), ''),
                   (select coalesce(i.value ->> 'address', i.value_text) from gov.extracted_items i join gov.documents doc on doc.id = i.document_id
                     where doc.agreement_id = a.id and i.clause_type = 'notice' and i.status in ('active', 'confirmed')
                       and coalesce(i.value ->> 'address', i.value_text) is not null limit 1));
  if a.id is null or addr is null then
    raise exception 'The contract has no notice address; add it to the agreement first' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_body), '') = '' then
    raise exception 'Write the notice' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  insert into gov.dispute_notices (tenant_id, dispute_id, body, notice_address, notice_method)
  values (d.tenant_id, d.id, p_body, addr, coalesce(a.notice_method, 'as stated in the contract')) returning id into nid;
  insert into gov.approval_requests (tenant_id, action_type, title, payload, requested_by, entity, entity_id, levels)
  values (d.tenant_id, 'notice', 'Send formal notice for ' || d.ref, jsonb_build_object('to', addr, 'method', a.notice_method, 'body', p_body),
          auth.uid(), 'dispute_notice', nid, array['legal']::gov.member_role[])
  returning id into req;
  update gov.dispute_notices set approval_request_id = req where id = nid;
  perform set_config('gov.deciding', 'off', true);
  return nid;
end;
$$;

-- Collabov never sends a notice itself: a person sends it by the contract method and stores proof.
create function gov.record_notice_sent(p_notice uuid, p_proof_document uuid, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  n gov.dispute_notices;
begin
  select * into n from gov.dispute_notices where id = p_notice for update;
  if n.id is null or not gov.has_role(n.tenant_id, array['org_admin', 'vendor_lead', 'legal', 'contract_manager']::gov.member_role[]) then
    raise exception 'Notice not found' using errcode = 'no_data_found';
  end if;
  if n.status <> 'approved' then
    raise exception 'A notice is sent only after approval' using errcode = 'check_violation';
  end if;
  if p_proof_document is null and coalesce(btrim(p_note), '') = '' then
    raise exception 'Store proof of delivery' using errcode = 'check_violation';
  end if;
  update gov.dispute_notices set status = 'sent', sent_at = now(), sent_by = auth.uid(), proof_document_id = p_proof_document, proof_note = p_note where id = n.id;
  perform gov.dispute_step(n.dispute_id, 'notice', null, 'sent', coalesce(p_note, 'Notice sent to ' || n.notice_address));
end;
$$;

-- M21-R05: settlement; holds released; a value entry where money is recovered.
create function gov.settle_dispute(p_dispute uuid, p_terms text, p_credit numeric default null, p_document uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  d gov.disputes;
  vid uuid;
begin
  select * into d from gov.disputes where id = p_dispute for update;
  if d.id is null or not gov.has_role(d.tenant_id, array['org_admin', 'vendor_lead', 'legal']::gov.member_role[]) then
    raise exception 'Dispute not found' using errcode = 'no_data_found';
  end if;
  if d.status in ('resolved', 'settled', 'withdrawn') then
    raise exception 'This dispute is closed' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_terms), '') = '' then
    raise exception 'Record the settlement terms' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.disputes set status = 'settled', settlement_terms = p_terms, settlement_credit = p_credit, settlement_document_id = p_document, closed_at = now()
   where id = d.id;
  perform gov.release_dispute_holds(d.id, 'Hold released: dispute ' || d.ref || ' settled');
  perform set_config('gov.deciding', 'on', true);
  if coalesce(p_credit, 0) > 0 then
    insert into gov.value_entries (tenant_id, kind, amount, description, engagement_id, supplier_id, source_entity, source_id, status, created_by)
    select d.tenant_id, 'leakage_recovered', p_credit, 'Settlement of ' || d.ref || ': ' || p_terms, d.engagement_id, e.supplier_id, 'dispute', d.id,
           'pending_validation', auth.uid()
    from gov.engagements e where e.id = d.engagement_id
    returning id into vid;
  end if;
  perform set_config('gov.deciding', 'off', true);
  perform gov.dispute_step(d.id, 'settlement', d.status, 'settled', p_terms);
  return vid;
end;
$$;

-- =============================================================================
-- Shared: approval outcomes, daily job, audit, RLS and grants
-- =============================================================================

create or replace function gov.approval_outcome()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  a gov.assignments;
  d gov.demands;
  ds gov.disputes;
  fx gov.finance_exports;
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
  elsif new.entity = 'credit_claim' then
    if new.status = 'approved' then
      update gov.credit_claims set status = 'approved' where id = new.entity_id and status = 'pending_approval';
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.credit_claims set status = 'draft', approval_request_id = null where id = new.entity_id and status = 'pending_approval';
    end if;
  elsif new.entity = 'change_request' then
    if new.status = 'approved' then
      update gov.change_requests set status = 'approved' where id = new.entity_id and status = 'awaiting_approval';
    elsif new.status = 'rejected' then
      update gov.change_requests set status = 'rejected' where id = new.entity_id and status = 'awaiting_approval';
    elsif new.status in ('changes_requested', 'withdrawn', 'invalidated') then
      update gov.change_requests set status = 'impact_assessment', approval_request_id = null where id = new.entity_id and status = 'awaiting_approval';
    end if;
  elsif new.entity = 'change_signature' then
    if new.status = 'approved' then
      update gov.change_requests set status = 'sent_for_signature' where id = new.entity_id and status = 'approved';
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.change_requests set signature_request_id = null where id = new.entity_id and signature_request_id = new.id;
    end if;
  elsif new.entity = 'finance_export' and new.status <> 'pending' then
    select * into fx from gov.finance_exports where id = new.entity_id;
    update gov.finance_exports set status = case when new.status = 'approved' then 'approved' else 'refused' end
     where id = new.entity_id and status = 'pending_approval';
    perform gov.notify(new.tenant_id, null, array[new.requested_by], 'finance_export_' || new.status::text,
      case when new.status = 'approved' then 'Your finance export was approved' else 'Your finance export was not approved' end,
      coalesce(new.decision_note, ''), '/app/finance/exports');
  elsif new.entity = 'dispute_step' then
    select * into ds from gov.disputes where id = new.entity_id;
    if new.status = 'approved' then
      update gov.disputes set stage = 'dispute', pending_stage_request_id = null where id = ds.id and pending_stage_request_id = new.id;
      insert into gov.dispute_steps (tenant_id, dispute_id, kind, from_value, to_value, reason, actor)
      values (ds.tenant_id, ds.id, 'stage', ds.stage, 'dispute', coalesce(new.payload ->> 'reason', 'Approved'), new.requested_by);
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.disputes set pending_stage_request_id = null where id = ds.id and pending_stage_request_id = new.id;
    end if;
  elsif new.entity = 'dispute_notice' and new.status <> 'pending' then
    update gov.dispute_notices set status = case when new.status = 'approved' then 'approved' else 'refused' end
     where id = new.entity_id and status = 'pending_approval';
  end if;
  perform set_config('gov.deciding', 'off', true);
  return new;
end;
$$;

create function gov.run_daily_stage8(p_today date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  changes integer;
  snaps integer := 0;
begin
  changes := gov.detect_changes(p_today);
  -- Monthly performance snapshots for the month just ended.
  if extract(day from p_today) = 1 then
    snaps := gov.build_snapshots((p_today - 1) - (extract(day from p_today - 1)::int - 1));
  end if;
  return jsonb_build_object('changes_detected', changes, 'snapshots_built', snaps);
end;
$$;

create or replace function gov.run_daily_all(p_today date default current_date)
returns jsonb language sql security definer set search_path = '' as $$
  select gov.run_daily(p_today) || gov.run_daily_suppliers(p_today) || gov.run_daily_invitations(p_today)
         || gov.run_daily_delivery(p_today) || gov.run_daily_stage7(p_today) || gov.run_daily_reports(p_today)
         || gov.run_daily_billing(p_today) || gov.run_daily_privacy(p_today) || gov.run_daily_stage8(p_today);
$$;

-- Read-only tenants cannot add money or change records.
create trigger invoices_zz_read_only before insert or update on gov.invoices for each row execute function gov.block_when_read_only();
create trigger change_requests_zz_read_only before insert or update on gov.change_requests for each row execute function gov.block_when_read_only();
create trigger disputes_zz_read_only before insert or update on gov.disputes for each row execute function gov.block_when_read_only();

create trigger commitment_updates_audit after insert or update on gov.commitment_updates for each row execute function gov.audit_row();
create trigger slippage_flags_audit after insert or update on gov.slippage_flags for each row execute function gov.audit_row();
create trigger credit_claims_audit after insert or update on gov.credit_claims for each row execute function gov.audit_row();
create trigger change_requests_audit after insert or update on gov.change_requests for each row execute function gov.audit_row();
create trigger change_lines_audit after insert or update on gov.change_lines for each row execute function gov.audit_row();
create trigger invoices_audit after insert or update on gov.invoices for each row execute function gov.audit_row();
create trigger invoice_lines_audit after insert or update on gov.invoice_lines for each row execute function gov.audit_row();
create trigger finance_exports_audit after insert or update on gov.finance_exports for each row execute function gov.audit_row();
create trigger payment_records_audit after insert on gov.payment_records for each row execute function gov.audit_row();
create trigger budgets_audit after insert or update on gov.budgets for each row execute function gov.audit_row();
create trigger value_entries_audit after insert or update on gov.value_entries for each row execute function gov.audit_row();
create trigger disputes_audit after insert or update on gov.disputes for each row execute function gov.audit_row();
create trigger dispute_notices_audit after insert or update on gov.dispute_notices for each row execute function gov.audit_row();
create trigger dispute_bundles_audit after insert on gov.dispute_bundles for each row execute function gov.audit_row();

alter table gov.commitment_updates enable row level security;
alter table gov.commitment_baselines enable row level security;
alter table gov.slippage_flags enable row level security;
alter table gov.receipts enable row level security;
alter table gov.credit_claims enable row level security;
alter table gov.performance_snapshots enable row level security;
alter table gov.change_requests enable row level security;
alter table gov.change_lines enable row level security;
alter table gov.fx_rates enable row level security;
alter table gov.invoices enable row level security;
alter table gov.invoice_lines enable row level security;
alter table gov.finance_exports enable row level security;
alter table gov.payment_records enable row level security;
alter table gov.budgets enable row level security;
alter table gov.value_entries enable row level security;
alter table gov.disputes enable row level security;
alter table gov.dispute_steps enable row level security;
alter table gov.dispute_chronology enable row level security;
alter table gov.dispute_bundles enable row level security;
alter table gov.dispute_notices enable row level security;

create function gov.sow_line_engagement(p_line uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select v.engagement_id from gov.sow_lines l join gov.sow_versions v on v.id = l.sow_version_id where l.id = p_line;
$$;

-- Commitments, receipts: customer members, and the supplier on a shared engagement.
create policy commitment_updates_read on gov.commitment_updates for select to authenticated
  using (gov.is_member(tenant_id) or gov.is_supplier_party(gov.sow_line_engagement(sow_line_id)));
create policy commitment_baselines_read on gov.commitment_baselines for select to authenticated
  using (gov.is_member(tenant_id) or gov.is_supplier_party(gov.sow_line_engagement(sow_line_id)));
create policy slippage_flags_read on gov.slippage_flags for select to authenticated using (gov.is_member(tenant_id));
create policy receipts_read on gov.receipts for select to authenticated using (gov.is_member(tenant_id) or gov.is_supplier_party(engagement_id));
create policy credit_claims_read on gov.credit_claims for select to authenticated
  using (gov.is_member(tenant_id) or (status in ('sent', 'received') and gov.is_supplier_party(engagement_id)));
create policy credit_claims_update on gov.credit_claims for update to authenticated
  using (status = 'draft' and gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'finance', 'engagement_owner', 'contract_manager']::gov.member_role[]))
  with check (gov.is_member(tenant_id));
create policy performance_snapshots_read on gov.performance_snapshots for select to authenticated
  using (gov.is_member(tenant_id) or (supplier_tenant_id is not null and gov.is_member(supplier_tenant_id)));

-- Changes: either side may raise; the supplier sees changes once submitted or its own.
create policy change_requests_read on gov.change_requests for select to authenticated
  using (gov.is_member(tenant_id) or (gov.is_supplier_party(engagement_id) and (status <> 'draft' or raised_side = 'supplier')));
create policy change_requests_insert on gov.change_requests for insert to authenticated
  with check (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'engagement_owner', 'contract_manager']::gov.member_role[])
              or (raised_side = 'supplier' and gov.is_supplier_party(engagement_id)
                  and gov.is_supplier_editor(gov.engagement_supplier_tenant(engagement_id))));
create policy change_requests_update on gov.change_requests for update to authenticated
  using (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'engagement_owner', 'contract_manager']::gov.member_role[])
         or (raised_side = 'supplier' and status = 'draft' and gov.is_supplier_party(engagement_id)))
  with check (true);
create policy change_lines_read on gov.change_lines for select to authenticated
  using (exists (select 1 from gov.change_requests c where c.id = change_id));
create function gov.can_edit_change_lines(p_change uuid, p_version integer)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from gov.change_requests c where c.id = p_change and (
    gov.has_role(c.tenant_id, array['org_admin', 'vendor_lead', 'engagement_owner', 'contract_manager']::gov.member_role[])
    or (gov.is_supplier_party(c.engagement_id)
        and (c.raised_side = 'supplier' or (c.supplier_response = 'counter_proposed' and p_version = c.counter_version)))));
$$;
create policy change_lines_write on gov.change_lines for all to authenticated
  using (gov.can_edit_change_lines(change_id, counter_version)) with check (gov.can_edit_change_lines(change_id, counter_version));

create policy fx_rates_read on gov.fx_rates for select to authenticated using (true);

-- Invoices: customer members; the supplier sees invoices on its shared engagements.
create policy invoices_read on gov.invoices for select to authenticated
  using (gov.is_member(tenant_id) or (engagement_id is not null and gov.is_supplier_party(engagement_id)));
create policy invoices_insert on gov.invoices for insert to authenticated
  with check (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'finance']::gov.member_role[])
              or (engagement_id is not null and gov.is_supplier_party(engagement_id)));
create policy invoices_update on gov.invoices for update to authenticated
  using (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'finance']::gov.member_role[])) with check (gov.is_member(tenant_id));
create policy invoice_lines_read on gov.invoice_lines for select to authenticated
  using (exists (select 1 from gov.invoices i where i.id = invoice_id));
create policy invoice_lines_write on gov.invoice_lines for all to authenticated
  using (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'finance']::gov.member_role[])
         or exists (select 1 from gov.invoices i where i.id = invoice_id and i.submitted_side = 'supplier' and i.status = 'received'
                    and gov.is_supplier_party(i.engagement_id)))
  with check (exists (select 1 from gov.invoices i where i.id = invoice_id and i.status in ('received', 'checking')
                      and (gov.has_role(i.tenant_id, array['org_admin', 'vendor_lead', 'finance']::gov.member_role[])
                           or (i.submitted_side = 'supplier' and gov.is_supplier_party(i.engagement_id)))));

create policy finance_exports_read on gov.finance_exports for select to authenticated
  using (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'finance']::gov.member_role[]));
create policy payment_records_read on gov.payment_records for select to authenticated
  using (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'finance']::gov.member_role[]));
create policy budgets_read on gov.budgets for select to authenticated
  using (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'finance']::gov.member_role[]));
create policy budgets_write on gov.budgets for all to authenticated
  using (gov.has_role(tenant_id, array['org_admin', 'finance']::gov.member_role[]))
  with check (gov.has_role(tenant_id, array['org_admin', 'finance']::gov.member_role[]));
create policy value_entries_read on gov.value_entries for select to authenticated
  using (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'finance']::gov.member_role[]));
create policy value_entries_insert on gov.value_entries for insert to authenticated
  with check (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'finance', 'legal', 'contract_manager']::gov.member_role[]));

-- Disputes are internal to the customer.
create policy disputes_read on gov.disputes for select to authenticated using (gov.can_manage_dispute(tenant_id));
create policy disputes_insert on gov.disputes for insert to authenticated with check (gov.can_manage_dispute(tenant_id));
create policy disputes_update on gov.disputes for update to authenticated using (gov.can_manage_dispute(tenant_id)) with check (gov.can_manage_dispute(tenant_id));
create policy dispute_steps_read on gov.dispute_steps for select to authenticated using (gov.can_manage_dispute(tenant_id));
create policy dispute_chronology_read on gov.dispute_chronology for select to authenticated using (gov.can_manage_dispute(tenant_id));
create policy dispute_chronology_write on gov.dispute_chronology for all to authenticated
  using (gov.can_manage_dispute(tenant_id)) with check (gov.can_manage_dispute(tenant_id));
create policy dispute_bundles_read on gov.dispute_bundles for select to authenticated using (gov.can_manage_dispute(tenant_id));
create policy dispute_notices_read on gov.dispute_notices for select to authenticated using (gov.can_manage_dispute(tenant_id));

grant select on gov.commitment_updates, gov.commitment_baselines, gov.slippage_flags, gov.receipts, gov.credit_claims, gov.performance_snapshots,
  gov.change_requests, gov.change_lines, gov.fx_rates, gov.invoices, gov.invoice_lines, gov.finance_exports, gov.payment_records, gov.budgets,
  gov.value_entries, gov.disputes, gov.dispute_steps, gov.dispute_chronology, gov.dispute_bundles, gov.dispute_notices to authenticated;
grant update (letter) on gov.credit_claims to authenticated;
grant insert (engagement_id, title, description, reason, retrospective) on gov.change_requests to authenticated;
grant update (title, description, reason, retrospective) on gov.change_requests to authenticated;
grant insert, update, delete on gov.change_lines to authenticated;
grant insert (tenant_id, supplier_id, engagement_id, invoice_number, invoice_date, due_date, currency, net_total, tax_total, gross_total,
  po_number, credit_note, credits_invoice_id, supersedes_id, file_hash, document_id, source, business_unit) on gov.invoices to authenticated;
grant update (engagement_id, due_date, po_number, business_unit, net_total, tax_total, gross_total) on gov.invoices to authenticated;
grant insert, update, delete on gov.invoice_lines to authenticated;
grant insert, update, delete on gov.budgets to authenticated;
grant insert (tenant_id, kind, amount, currency, description, engagement_id, supplier_id, source_entity, source_id, baseline) on gov.value_entries to authenticated;
grant insert (tenant_id, engagement_id, title, statement, statement_ai_drafted, amount_in_question, owner_user) on gov.disputes to authenticated;
grant update (title, statement, owner_user) on gov.disputes to authenticated;
grant insert, update, delete on gov.dispute_chronology to authenticated;
grant update (notice_address) on gov.agreements to authenticated;

revoke execute on function gov.acceptance_receipt(), gov.credit_claim_rules(), gov.draft_credit_claim(), gov.build_snapshots(date),
  gov.change_rules(), gov.change_line_rules(), gov.detect_changes(date), gov.invoice_rules(), gov.invoice_line_rules(),
  gov.check_invoice_line(uuid), gov.refresh_invoice_status(uuid), gov.value_entry_rules(), gov.dispute_rules(), gov.append_only(),
  gov.dispute_step(uuid, text, text, text, text), gov.release_dispute_holds(uuid, text), gov.run_daily_stage8(date)
  from public, anon, authenticated;
grant execute on function
  gov.variance_rag(integer), gov.commitments(uuid), gov.update_commitment(uuid, date, uuid, text, text, date, date),
  gov.flag_slippage(uuid, text, jsonb, text), gov.dismiss_slippage_flag(uuid), gov.calc_credit(jsonb, numeric, numeric, text),
  gov.submit_credit_claim(uuid), gov.mark_credit_sent(uuid), gov.mark_credit_received(uuid, numeric, date), gov.cohort_benchmark(uuid, date),
  gov.change_line_cost(gov.change_lines), gov.assess_change(uuid, text), gov.submit_change(uuid), gov.respond_change(uuid, text, text),
  gov.request_change_approval(uuid, text), gov.send_change_for_signature(uuid), gov.execute_change(uuid, date, uuid), gov.withdraw_change(uuid, text),
  gov.fx_to(numeric, char, char, date), gov.expected_vat(uuid), gov.check_invoice(uuid), gov.decide_invoice_line(uuid, text, text),
  gov.supersede_invoice(uuid, text), gov.request_finance_export(uuid, text, text, uuid[]), gov.confirm_duplicate_export(uuid),
  gov.finance_export_rows(uuid), gov.import_payments(uuid, jsonb), gov.set_payment_status(uuid, text, date), gov.line_gbp(uuid),
  gov.can_see_spend(uuid, uuid), gov.budget_variance(uuid, date, date), gov.money_at_risk(uuid), gov.spend_view(uuid, date, date, text),
  gov.spend_lines(uuid, date, date), gov.spend_coverage(uuid, date, date), gov.suggest_line_category(uuid, text, numeric),
  gov.set_line_category(uuid, text), gov.validate_value_entry(uuid, boolean, text), gov.value_summary(uuid, date, date),
  gov.can_manage_dispute(uuid), gov.advance_dispute(uuid, text, text, uuid, text, uuid[]), gov.set_dispute_status(uuid, text, text),
  gov.hold_invoice_lines(uuid, uuid[], text), gov.release_hold(uuid, boolean, text), gov.request_credit_note(uuid, uuid, text),
  gov.draft_chronology(uuid), gov.confirm_chronology(uuid), gov.build_evidence_bundle(uuid), gov.request_dispute_notice(uuid, text),
  gov.record_notice_sent(uuid, uuid, text), gov.settle_dispute(uuid, text, numeric, uuid), gov.sow_line_engagement(uuid), gov.can_edit_change_lines(uuid, integer)
  to authenticated;
grant execute on all functions in schema gov to service_role;
grant select, insert, update, delete on all tables in schema gov to service_role;
grant usage on sequence gov.change_seq to authenticated;
