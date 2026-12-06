-- =============================================================================
-- Stage 9: Phase 2 risk, compliance, licences, lifecycle, sourcing and reviews
-- P2.7 risk acceptance, portfolio impact and supplier incidents
-- P2.8 compliance          P2.9 licences
-- P2.10 renewals, exit, re-sourcing and hypercare
-- P2.11 evaluation, RFx, proposals and award
-- P2.12 reviews, public grade and supplier reporting
-- Collabov drafts and checks; people decide, approve and send.
-- =============================================================================

-- "Now" for rules that depend on the time of day. Tests may pin it with gov.now.
create function gov.now()
returns timestamptz language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('gov.now', true), '')::timestamptz, now());
$$;

alter table gov.approval_requests drop constraint approval_requests_action_type_check;
alter table gov.approval_requests add constraint approval_requests_action_type_check check (action_type in (
  'external_invitation', 'demand_budget', 'exception_waiver', 'risk_acceptance', 'sow_version', 'change_request',
  'send_for_signature', 'invoice_export', 'credit_claim', 'dispute_step', 'notice', 'renewal_decision', 'shortlist',
  'award', 'supplier_status', 'go_live', 'byoc_invitation', 'rfx_publish', 'other'));

-- Suppliers: 'prospective' before an award, 'exited' once every exit item is done (M23-R06),
-- and a control status set by incident decisions (M19-R05).
alter table gov.suppliers drop constraint suppliers_status_check;
alter table gov.suppliers add constraint suppliers_status_check
  check (status in ('prospective', 'onboarding', 'active', 'conditional', 'rejected', 'offboarded', 'exited'));
alter table gov.suppliers
  add column control_status text not null default 'normal' check (control_status in ('normal', 'monitor', 'restricted', 'suspended')),
  add column control_incident_id uuid,
  add column parent_name text;

-- Risks may be accepted for a period (M19-R02).
alter table gov.risks drop constraint risks_status_check;
alter table gov.risks add constraint risks_status_check check (status in ('open', 'accepted', 'closed'));

-- =============================================================================
-- P2.7 Risk acceptance, portfolio impact and supplier incidents
-- =============================================================================

create table gov.risk_acceptances (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  risk_id uuid not null references gov.risks (id) on delete cascade,
  rationale text not null check (length(btrim(rationale)) >= 10),
  residual_band text not null check (residual_band in ('low', 'moderate', 'high', 'critical')),
  review_date date not null,
  status text not null default 'pending_approval' check (status in ('pending_approval', 'approved', 'refused', 'expired', 'withdrawn')),
  approval_request_id uuid references gov.approval_requests (id),
  requested_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  expired_at timestamptz
);
create unique index risk_acceptances_one_live on gov.risk_acceptances (risk_id) where status in ('pending_approval', 'approved');

create function gov.request_risk_acceptance(p_risk uuid, p_rationale text, p_residual_band text, p_review_date date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  r gov.risks;
  aid uuid;
  req uuid;
begin
  select * into r from gov.risks where id = p_risk for update;
  if r.id is null or not gov.has_role(r.tenant_id, array['org_admin', 'vendor_lead', 'risk_compliance', 'engagement_owner']::gov.member_role[]) then
    raise exception 'Risk not found' using errcode = 'no_data_found';
  end if;
  if r.status <> 'open' then
    raise exception 'Only an open risk can be accepted' using errcode = 'check_violation';
  end if;
  if p_review_date is null or p_review_date <= gov.today() then
    raise exception 'Set a review date in the future' using errcode = 'check_violation';
  end if;
  if p_review_date > (gov.today() + interval '12 months')::date then
    raise exception 'A risk acceptance must be reviewed within 12 months' using errcode = 'check_violation';
  end if;
  if coalesce(length(btrim(p_rationale)), 0) < 10 then
    raise exception 'Explain why the risk is accepted' using errcode = 'check_violation';
  end if;
  insert into gov.risk_acceptances (tenant_id, risk_id, rationale, residual_band, review_date)
  values (r.tenant_id, r.id, btrim(p_rationale), p_residual_band, p_review_date) returning id into aid;
  insert into gov.approval_requests (tenant_id, action_type, title, payload, requested_by, entity, entity_id, levels)
  values (r.tenant_id, 'risk_acceptance', 'Accept risk ' || coalesce(r.ref, '') || ': ' || left(r.title, 120),
          jsonb_build_object('rationale', btrim(p_rationale), 'residual_band', p_residual_band, 'review_date', p_review_date, 'band', r.band),
          auth.uid(), 'risk_acceptance', aid,
          case when r.band in ('high', 'critical') then array['risk_compliance', 'vendor_lead'] else array['risk_compliance'] end::gov.member_role[])
  returning id into req;
  update gov.risk_acceptances set approval_request_id = req where id = aid;
  return aid;
end;
$$;

-- Subcontractors a supplier relies on (for incident impact on a subcontractor).
create table gov.subcontractor_links (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  supplier_id uuid not null references gov.suppliers (id) on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 200),
  subcontractor_supplier_id uuid references gov.suppliers (id) on delete set null,
  services text not null default '',
  data_access boolean not null default false,
  engagement_ids uuid[] not null default '{}',
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

-- M19-R04: everything exposed to one supplier (or one subcontractor) in one view.
create function gov.supplier_impact(p_supplier uuid, p_subcontractor uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  s gov.suppliers;
  sc gov.subcontractor_links;
  engs uuid[];
begin
  if p_subcontractor is not null then
    select * into sc from gov.subcontractor_links where id = p_subcontractor;
    if sc.id is null or not gov.is_member(sc.tenant_id) then
      raise exception 'Subcontractor not found' using errcode = 'no_data_found';
    end if;
    -- An event about a subcontractor: every engagement that uses it, across suppliers.
    select coalesce(array_agg(distinct e.id), '{}') into engs from gov.engagements e
     where e.tenant_id = sc.tenant_id and e.status not in ('cancelled') and (
       e.id in (select unnest(l.engagement_ids) from gov.subcontractor_links l
                 where l.tenant_id = sc.tenant_id and (l.id = sc.id or lower(l.name) = lower(sc.name)
                       or (sc.subcontractor_supplier_id is not null and l.subcontractor_supplier_id = sc.subcontractor_supplier_id)))
       or (e.supplier_id in (select l.supplier_id from gov.subcontractor_links l
                              where l.tenant_id = sc.tenant_id and cardinality(l.engagement_ids) = 0
                                and (l.id = sc.id or lower(l.name) = lower(sc.name)))));
    select * into s from gov.suppliers where id = sc.supplier_id;
  else
    select * into s from gov.suppliers where id = p_supplier;
    if s.id is null or not gov.is_member(s.tenant_id) then
      raise exception 'Supplier not found' using errcode = 'no_data_found';
    end if;
    select coalesce(array_agg(e.id), '{}') into engs from gov.engagements e where e.supplier_id = s.id and e.status not in ('cancelled');
  end if;
  return jsonb_build_object(
    'supplier', jsonb_build_object('id', s.id, 'name', s.name, 'status', s.status, 'control_status', s.control_status,
                                   'risk_tier', s.risk_tier, 'personal_data', s.personal_data),
    'subcontractor', case when sc.id is not null then jsonb_build_object('id', sc.id, 'name', sc.name) end,
    'engagements', coalesce((select jsonb_agg(jsonb_build_object(
        'id', e.id, 'ref', e.ref, 'title', e.title, 'status', e.status, 'owner_user', e.owner_user, 'currency', e.currency,
        'supplier', (select x.name from gov.suppliers x where x.id = e.supplier_id),
        'contract_value', a.contract_value, 'agreement', a.title, 'end_date', e.end_date) order by e.ref)
      from gov.engagements e left join gov.agreements a on a.id = e.agreement_id where e.id = any (engs)), '[]'),
    'contract_value', (select coalesce(sum(a.contract_value), 0) from gov.engagements e join gov.agreements a on a.id = e.agreement_id where e.id = any (engs)),
    'open_invoice_value', (select coalesce(sum(coalesce(gov.line_gbp(l.id), l.amount)), 0) from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id
                            where i.engagement_id = any (engs) and i.status <> 'superseded' and l.decision in ('pending', 'held') and l.exported_at is null),
    'open_invoice_lines', (select count(*) from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id
                            where i.engagement_id = any (engs) and i.status <> 'superseded' and l.decision in ('pending', 'held') and l.exported_at is null),
    'unaccepted_milestones', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'ref', l.ref, 'title', l.title, 'engagement_id', v.engagement_id, 'planned_end', l.planned_end))
        from gov.sow_lines l join gov.sow_versions v on v.id = l.sow_version_id
       where v.engagement_id = any (engs) and v.status = 'approved' and l.line_type in ('milestone', 'deliverable')
         and not exists (select 1 from gov.acceptance_submissions x where x.sow_line_id = l.id and x.status in ('accepted', 'deemed'))), '[]'),
    'access', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'system', g.system_name, 'person', g.person_name, 'status', g.status, 'engagement_id', g.engagement_id))
        from gov.access_grants g where g.engagement_id = any (engs) and g.status in ('approved', 'provisioned')), '[]'),
    'data_access', case when s.personal_data or exists (select 1 from gov.subcontractor_links l where l.supplier_id = s.id and l.data_access)
                        then 'personal_data' when exists (select 1 from gov.access_grants g where g.engagement_id = any (engs) and g.status = 'provisioned')
                        then 'system_access' else 'none' end,
    'subcontractors', coalesce((select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'data_access', l.data_access, 'services', l.services))
        from gov.subcontractor_links l where l.supplier_id = s.id), '[]'),
    'key_dates', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'label', k.label, 'date_type', k.date_type, 'key_date', k.key_date, 'action_by', k.action_by) order by k.action_by)
        from gov.key_dates k where k.agreement_id in (select e.agreement_id from gov.engagements e where e.id = any (engs)) and k.key_date >= gov.today()), '[]'),
    'owners', coalesce((select jsonb_agg(distinct e.owner_user) from gov.engagements e where e.id = any (engs) and e.owner_user is not null), '[]')
  );
end;
$$;

-- M19-R05 incident workflow (WF-6).
create sequence gov.incident_seq;
create table gov.supplier_incidents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  supplier_id uuid not null references gov.suppliers (id) on delete cascade,
  subcontractor_link_id uuid references gov.subcontractor_links (id) on delete set null,
  event_id uuid references gov.supplier_events (id) on delete set null,
  source text not null default 'manual' check (source in ('manual', 'event', 'compliance')),
  title text not null check (length(btrim(title)) between 2 and 200),
  facts text not null default '',
  facts_confirmed_by uuid references auth.users (id),
  facts_confirmed_at timestamptz,
  impact jsonb,
  impact_note text,
  assessed_by uuid references auth.users (id),
  assessed_at timestamptz,
  proposed_decision text check (proposed_decision in ('monitor', 'restrict', 'suspend', 'step_in', 'exit')),
  decision text check (decision in ('monitor', 'restrict', 'suspend', 'step_in', 'exit')),
  decision_reason text,
  previous_control text,
  approval_request_id uuid references gov.approval_requests (id),
  status text not null default 'open' check (status in ('open', 'facts_confirmed', 'assessed', 'pending_approval', 'decided', 'reversal_pending', 'reversed', 'closed')),
  notified_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
alter table gov.suppliers add constraint suppliers_control_incident_fk foreign key (control_incident_id) references gov.supplier_incidents (id) on delete set null;

create table gov.incident_steps (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  incident_id uuid not null references gov.supplier_incidents (id) on delete cascade,
  step text not null,
  note text not null default '',
  actor uuid references auth.users (id),
  occurred_at timestamptz not null default now()
);

create function gov.can_manage_incident(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'risk_compliance']::gov.member_role[]);
$$;

create function gov.incident_step(p_incident uuid, p_step text, p_note text)
returns void language sql security definer set search_path = '' as $$
  insert into gov.incident_steps (tenant_id, incident_id, step, note, actor)
  select i.tenant_id, i.id, p_step, coalesce(p_note, ''), auth.uid() from gov.supplier_incidents i where i.id = p_incident;
$$;

create function gov.open_incident(p_supplier uuid, p_title text, p_facts text, p_event uuid default null, p_subcontractor uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  s gov.suppliers;
  iid uuid;
begin
  select * into s from gov.suppliers where id = p_supplier;
  if s.id is null or not gov.can_manage_incident(s.tenant_id) then
    raise exception 'Supplier not found' using errcode = 'no_data_found';
  end if;
  insert into gov.supplier_incidents (tenant_id, ref, supplier_id, subcontractor_link_id, event_id, source, title, facts)
  values (s.tenant_id, 'SI-' || lpad(nextval('gov.incident_seq')::text, 4, '0'), s.id, p_subcontractor, p_event,
          case when p_event is not null then 'event' else 'manual' end, btrim(p_title), coalesce(p_facts, ''))
  returning id into iid;
  perform gov.incident_step(iid, 'opened', coalesce(p_facts, ''));
  return iid;
end;
$$;

create function gov.confirm_incident_facts(p_incident uuid, p_facts text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  i gov.supplier_incidents;
begin
  select * into i from gov.supplier_incidents where id = p_incident for update;
  if i.id is null or not gov.has_role(i.tenant_id, array['org_admin', 'risk_compliance']::gov.member_role[]) then
    raise exception 'Risk and compliance confirm the facts' using errcode = 'insufficient_privilege';
  end if;
  if i.status not in ('open', 'facts_confirmed') then
    raise exception 'The facts are already confirmed' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_facts), '') = '' then
    raise exception 'Write down the confirmed facts' using errcode = 'check_violation';
  end if;
  update gov.supplier_incidents set facts = btrim(p_facts), facts_confirmed_by = auth.uid(), facts_confirmed_at = now(), status = 'facts_confirmed'
   where id = i.id;
  perform gov.incident_step(i.id, 'facts_confirmed', btrim(p_facts));
end;
$$;

create function gov.assess_incident(p_incident uuid, p_note text, p_proposed text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  i gov.supplier_incidents;
  imp jsonb;
begin
  select * into i from gov.supplier_incidents where id = p_incident for update;
  if i.id is null or not gov.can_manage_incident(i.tenant_id) then
    raise exception 'Incident not found' using errcode = 'no_data_found';
  end if;
  if i.status not in ('facts_confirmed', 'assessed') then
    raise exception 'Confirm the facts before assessing the impact' using errcode = 'check_violation';
  end if;
  imp := gov.supplier_impact(i.supplier_id, i.subcontractor_link_id);
  update gov.supplier_incidents set impact = imp, impact_note = coalesce(btrim(p_note), ''), assessed_by = auth.uid(), assessed_at = now(),
         proposed_decision = coalesce(p_proposed, proposed_decision), status = 'assessed'
   where id = i.id;
  perform gov.incident_step(i.id, 'assessed', coalesce(p_note, ''));
  return imp;
end;
$$;

-- Restricted and Suspended need RC + VL approval; the others are recorded at once.
create function gov.decide_incident(p_incident uuid, p_decision text, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  i gov.supplier_incidents;
  req uuid;
begin
  select * into i from gov.supplier_incidents where id = p_incident for update;
  if i.id is null or not gov.can_manage_incident(i.tenant_id) then
    raise exception 'Incident not found' using errcode = 'no_data_found';
  end if;
  if i.status <> 'assessed' then
    raise exception 'Assess the impact before deciding' using errcode = 'check_violation';
  end if;
  if p_decision not in ('monitor', 'restrict', 'suspend', 'step_in', 'exit') then
    raise exception 'Unknown decision' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Give the reason for the decision' using errcode = 'check_violation';
  end if;
  update gov.supplier_incidents set decision = p_decision, decision_reason = btrim(p_reason) where id = i.id;
  if p_decision in ('restrict', 'suspend') then
    insert into gov.approval_requests (tenant_id, action_type, title, payload, requested_by, entity, entity_id, levels)
    values (i.tenant_id, 'supplier_status', initcap(p_decision) || ' ' || (select name from gov.suppliers where id = i.supplier_id) || ' (' || i.ref || ')',
            jsonb_build_object('decision', p_decision, 'reason', btrim(p_reason), 'incident', i.ref),
            auth.uid(), 'incident_decision', i.id, array['risk_compliance', 'vendor_lead']::gov.member_role[])
    returning id into req;
    update gov.supplier_incidents set status = 'pending_approval', approval_request_id = req where id = i.id;
    perform gov.incident_step(i.id, 'decision_requested', p_decision || ': ' || btrim(p_reason));
    return 'pending_approval';
  end if;
  perform gov.apply_incident_decision(i.id);
  return 'decided';
end;
$$;

create function gov.apply_incident_decision(p_incident uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  i gov.supplier_incidents;
  s gov.suppliers;
  owners uuid[];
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
  select coalesce(array_agg(distinct (x ->> 'owner_user')::uuid), '{}') into owners
    from jsonb_array_elements(coalesce(i.impact -> 'engagements', '[]')) x where x ->> 'owner_user' is not null;
  perform gov.notify(i.tenant_id, array['vendor_lead', 'risk_compliance']::gov.member_role[], owners, 'supplier_incident',
    s.name || ': ' || replace(i.decision, '_', ' ') || ' decided (' || i.ref || ')', coalesce(i.decision_reason, ''), '/app/incidents/' || i.id, true);
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- An event shown to be wrong: reversed by the same approvers; every step kept.
create function gov.reverse_incident(p_incident uuid, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  i gov.supplier_incidents;
  req uuid;
begin
  select * into i from gov.supplier_incidents where id = p_incident for update;
  if i.id is null or not gov.can_manage_incident(i.tenant_id) then
    raise exception 'Incident not found' using errcode = 'no_data_found';
  end if;
  if i.status <> 'decided' then
    raise exception 'Only a decided incident can be reversed' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Say why the decision is reversed' using errcode = 'check_violation';
  end if;
  if i.decision in ('restrict', 'suspend') then
    insert into gov.approval_requests (tenant_id, action_type, title, payload, requested_by, entity, entity_id, levels)
    values (i.tenant_id, 'supplier_status', 'Reverse ' || i.decision || ' for ' || i.ref, jsonb_build_object('reverse', i.decision, 'reason', btrim(p_reason)),
            auth.uid(), 'incident_reversal', i.id, array['risk_compliance', 'vendor_lead']::gov.member_role[])
    returning id into req;
    update gov.supplier_incidents set status = 'reversal_pending', approval_request_id = req where id = i.id;
    perform gov.incident_step(i.id, 'reversal_requested', btrim(p_reason));
    return 'pending_approval';
  end if;
  perform gov.apply_incident_reversal(i.id, btrim(p_reason));
  return 'reversed';
end;
$$;

create function gov.apply_incident_reversal(p_incident uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  i gov.supplier_incidents;
begin
  select * into i from gov.supplier_incidents where id = p_incident for update;
  perform set_config('gov.deciding', 'on', true);
  update gov.supplier_incidents set status = 'reversed' where id = i.id;
  update gov.suppliers set control_status = coalesce(i.previous_control, 'normal'), control_incident_id = null
   where id = i.supplier_id and control_incident_id = i.id;
  update gov.invoices set risk_review = 'cleared' where supplier_id = i.supplier_id and risk_review = 'pending';
  perform gov.incident_step(i.id, 'reversed', p_reason);
  perform set_config('gov.deciding', 'off', true);
end;
$$;

create function gov.close_incident(p_incident uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  i gov.supplier_incidents;
begin
  select * into i from gov.supplier_incidents where id = p_incident for update;
  if i.id is null or not gov.can_manage_incident(i.tenant_id) then
    raise exception 'Incident not found' using errcode = 'no_data_found';
  end if;
  if i.status not in ('decided', 'reversed', 'open', 'facts_confirmed', 'assessed') then
    raise exception 'Wait for the pending approval first' using errcode = 'check_violation';
  end if;
  update gov.supplier_incidents set status = 'closed' where id = i.id;
  perform gov.incident_step(i.id, 'closed', coalesce(p_note, ''));
end;
$$;

-- Restricted or suspended: no new work orders; suspended: no awards; new invoices held for RC review.
create function gov.block_controlled_supplier()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  ctl text;
begin
  select s.control_status into ctl from gov.suppliers s join gov.engagements e on e.supplier_id = s.id where e.id = new.engagement_id;
  if ctl in ('restricted', 'suspended') and (tg_op = 'INSERT' or (new.status = 'issued' and old.status = 'draft')) then
    raise exception 'The supplier is % after an incident; new work orders are blocked', ctl using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger work_orders_0_control before insert or update of status on gov.work_orders for each row execute function gov.block_controlled_supplier();

alter table gov.invoices add column risk_review text check (risk_review in ('pending', 'cleared'));
create function gov.invoice_risk_hold()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from gov.suppliers s where s.id = new.supplier_id and s.control_status in ('restricted', 'suspended')) then
    new.risk_review := 'pending';
  end if;
  return new;
end;
$$;
create trigger invoices_zz_risk_hold before insert on gov.invoices for each row execute function gov.invoice_risk_hold();

create function gov.invoice_line_risk_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.decision = 'approved' and old.decision <> 'approved'
     and exists (select 1 from gov.invoices i where i.id = new.invoice_id and i.risk_review = 'pending') then
    raise exception 'This invoice is held for risk and compliance review after a supplier incident' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger invoice_lines_zz_risk_guard before update of decision on gov.invoice_lines for each row execute function gov.invoice_line_risk_guard();

create function gov.clear_invoice_risk_review(p_invoice uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  inv gov.invoices;
begin
  select * into inv from gov.invoices where id = p_invoice for update;
  if inv.id is null or not gov.has_role(inv.tenant_id, array['risk_compliance']::gov.member_role[]) then
    raise exception 'Risk and compliance review held invoices' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'Record the review' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.invoices set risk_review = 'cleared' where id = inv.id;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- =============================================================================
-- P2.8 Compliance
-- =============================================================================

alter table gov.tenants add column small_company boolean;   -- off-payroll: a small client is outside the rules

create table gov.compliance_requirements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references gov.tenants (id) on delete cascade,   -- null: the Collabov UK pack
  code text not null,
  name text not null check (length(btrim(name)) between 2 and 200),
  description text not null default '',
  rule text not null default 'always' check (rule in ('always', 'personal_data', 'transfer', 'off_payroll', 'system_access', 'high_risk_data')),
  level text not null default 'supplier' check (level in ('supplier', 'engagement')),
  needs_expiry boolean not null default false,
  pack_version text not null default 'uk-core-1',
  reviewed_on date,
  solicitor_reviewed_on date,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index compliance_requirements_code on gov.compliance_requirements (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), code);

insert into gov.compliance_requirements (code, name, description, rule, level, needs_expiry, reviewed_on) values
  ('uk_gdpr_dpa', 'UK GDPR: data processing agreement', 'A data processing agreement meeting UK GDPR Article 28.', 'personal_data', 'supplier', false, current_date),
  ('uk_gdpr_subprocessors', 'UK GDPR: sub-processor list', 'The current list of sub-processors and the right to object to changes.', 'personal_data', 'supplier', false, current_date),
  ('uk_gdpr_transfer', 'UK GDPR: international transfer mechanism',
   'Where personal data is processed outside the UK: adequacy, appropriate safeguards with a transfer risk assessment, or an exception.', 'transfer', 'engagement', false, current_date),
  ('off_payroll', 'Off-payroll working (IR35)', 'A status determination for each individual working through an intermediary, where the rules apply.', 'off_payroll', 'engagement', false, current_date),
  ('cyber_essentials', 'Cyber Essentials or Cyber Essentials Plus', 'A current certificate.', 'system_access', 'supplier', true, current_date),
  ('iso27001', 'ISO 27001 certificate', 'A current certificate with its scope.', 'high_risk_data', 'supplier', true, current_date),
  ('insurance', 'Insurance', 'Professional indemnity, public liability and employer''s liability cover at the agreed levels.', 'always', 'supplier', true, current_date);

-- M20-R02: applies / does not apply / unknown, with the reason.
create function gov.compliance_applies(p_rule text, p_supplier uuid, p_engagement uuid)
returns table (result text, reason text) language plpgsql stable security definer set search_path = '' as $$
declare
  s gov.suppliers;
  e gov.engagements;
  t gov.tenants;
  abroad text[];
  away text;
begin
  select * into s from gov.suppliers where id = p_supplier;
  select * into e from gov.engagements where id = p_engagement;
  select * into t from gov.tenants where id = s.tenant_id;
  if p_rule = 'always' then
    return query select 'applies', 'Applies to every supplier';
  elsif p_rule = 'personal_data' then
    if s.personal_data then return query select 'applies', 'The supplier processes personal data for you';
    else return query select 'not_applies', 'No personal data access is recorded for this supplier'; end if;
  elsif p_rule = 'transfer' then
    abroad := array(select c from unnest(coalesce(e.data_countries, '{GB}')) c where c <> 'GB');
    if not s.personal_data then return query select 'not_applies', 'No personal data access is recorded';
    elsif cardinality(abroad) > 0 then return query select 'applies', 'Personal data is processed outside the UK (' || array_to_string(abroad, ', ') || ')';
    else return query select 'not_applies', 'Personal data stays in the UK'; end if;
  elsif p_rule = 'off_payroll' then
    -- Client size and the contractual chain are checked first.
    if t.small_company then
      return query select 'not_applies', 'Your organisation is a small company, so the off-payroll rules do not apply to it';
    elsif not (e.engagement_type = 'staff_augmentation' or s.supplier_type in ('contractor', 'agency')) then
      return query select 'not_applies', 'An outcome-based service, not individuals supplied through an intermediary';
    elsif t.small_company is null then
      return query select 'unknown', 'Record whether your organisation is small for off-payroll purposes';
    else
      select a.location into away from gov.assignments a
       where a.engagement_id = e.id and a.status = 'active' and a.location is not null
         and lower(a.location) not in ('uk', 'gb', 'united kingdom', 'england', 'scotland', 'wales', 'northern ireland', 'london') limit 1;
      if away is not null then
        return query select 'unknown', 'A worker is based outside the UK (' || away || '); check whether the UK rules apply';
      else
        return query select 'applies', 'Individuals work for you through an intermediary';
      end if;
    end if;
  elsif p_rule = 'system_access' then
    if s.supplier_type in ('msp', 'mssp', 'saas', 'ai_provider') or s.personal_data
       or exists (select 1 from gov.access_grants g join gov.engagements x on x.id = g.engagement_id where x.supplier_id = s.id and g.status = 'provisioned') then
      return query select 'applies', 'The supplier has access to your systems or data';
    else return query select 'not_applies', 'No system or data access is recorded'; end if;
  elsif p_rule = 'high_risk_data' then
    if s.personal_data and s.risk_tier in ('high', 'critical') then return query select 'applies', 'A ' || s.risk_tier || '-risk supplier that processes personal data';
    else return query select 'not_applies', 'Required only for high-risk suppliers that process personal data'; end if;
  else
    return query select 'unknown', 'Unknown rule';
  end if;
end;
$$;

create table gov.compliance_records (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  requirement_id uuid not null references gov.compliance_requirements (id) on delete cascade,
  supplier_id uuid not null references gov.suppliers (id) on delete cascade,
  engagement_id uuid references gov.engagements (id) on delete cascade,
  applicability text not null check (applicability in ('applies', 'not_applies', 'unknown')),
  reason text not null default '',
  status text not null default 'missing' check (status in ('missing', 'submitted', 'meets', 'partial', 'not_meets', 'expired', 'not_applicable', 'unknown')),
  document_id uuid references gov.documents (id) on delete set null,
  assessment jsonb,
  assessment_note text,
  assessed_by uuid references auth.users (id),
  assessed_at timestamptz,
  expiry_date date,
  no_expiry boolean not null default false,
  alerts_sent integer[] not null default '{}',
  checked_at timestamptz not null default now(),
  recheck_reason text
);
create unique index compliance_records_one on gov.compliance_records
  (requirement_id, supplier_id, coalesce(engagement_id, '00000000-0000-0000-0000-000000000000'::uuid));

create table gov.compliance_rechecks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  supplier_id uuid references gov.suppliers (id) on delete cascade,
  engagement_id uuid references gov.engagements (id) on delete cascade,
  reason text not null,
  source_entity text,
  source_id uuid,
  created_at timestamptz not null default now()
);

-- Internal: called from triggers that may fire for a supplier-side user, so no caller check here.
create function gov.refresh_compliance_records(p_supplier uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  s gov.suppliers;
  r record;
  n integer := 0;
begin
  select * into s from gov.suppliers where id = p_supplier;
  if s.id is null then return 0; end if;
  for r in
    select q.id req, q.rule, x.id eng
      from gov.compliance_requirements q
      left join gov.engagements x on q.level = 'engagement' and x.supplier_id = s.id and x.status not in ('cancelled', 'closed')
     where q.active and (q.tenant_id is null or q.tenant_id = s.tenant_id) and (q.level = 'supplier' or x.id is not null)
  loop
    insert into gov.compliance_records as c (tenant_id, requirement_id, supplier_id, engagement_id, applicability, reason, status)
    select s.tenant_id, r.req, s.id, r.eng, a.result, a.reason,
           case a.result when 'applies' then 'missing' when 'unknown' then 'unknown' else 'not_applicable' end
      from gov.compliance_applies(r.rule, s.id, r.eng) a
    on conflict (requirement_id, supplier_id, coalesce(engagement_id, '00000000-0000-0000-0000-000000000000'::uuid)) do update
       set applicability = excluded.applicability, reason = excluded.reason, checked_at = now(),
           status = case
             when excluded.applicability = 'applies' and c.status in ('not_applicable', 'unknown') then 'missing'
             when excluded.applicability <> 'applies' and c.status in ('missing', 'not_applicable', 'unknown') then excluded.status
             else c.status end;
    n := n + 1;
  end loop;
  return n;
end;
$$;

create function gov.refresh_compliance(p_supplier uuid)
returns integer language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not gov.is_member((select tenant_id from gov.suppliers where id = p_supplier)) then
    raise exception 'Supplier not found' using errcode = 'no_data_found';
  end if;
  return gov.refresh_compliance_records(p_supplier);
end;
$$;

-- Re-check after a change (M12-R06, P2.9 AI terms): recorded, refreshed, and a task for risk and compliance.
create function gov.compliance_recheck(p_supplier uuid, p_engagement uuid, p_reason text, p_entity text, p_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  s gov.suppliers;
  rid uuid;
  u uuid;
begin
  select * into s from gov.suppliers where id = p_supplier;
  insert into gov.compliance_rechecks (tenant_id, supplier_id, engagement_id, reason, source_entity, source_id)
  values (s.tenant_id, s.id, p_engagement, p_reason, p_entity, p_id) returning id into rid;
  perform gov.refresh_compliance_records(s.id);
  update gov.compliance_records set recheck_reason = p_reason, checked_at = now()
   where supplier_id = s.id and (p_engagement is null or engagement_id is null or engagement_id = p_engagement);
  for u in select distinct m.user_id from gov.memberships m where m.tenant_id = s.tenant_id
            and m.role = (case when exists (select 1 from gov.memberships z where z.tenant_id = s.tenant_id and z.role = 'risk_compliance')
                               then 'risk_compliance' else 'org_admin' end)::gov.member_role
  loop
    insert into gov.tasks (tenant_id, user_id, title, link, source, source_id, due_date, created_by)
    values (s.tenant_id, u, left('Compliance re-check for ' || s.name || ': ' || p_reason, 300), '/app/compliance?supplier=' || s.id, 'system', rid,
            gov.add_business_days(gov.today(), 5), null);
  end loop;
  return rid;
end;
$$;

create function gov.can_manage_compliance(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.has_role(p_tenant, array['org_admin', 'risk_compliance']::gov.member_role[]);
$$;

-- Evidence goes in; the first assessment is drafted for a person to confirm (M20-R03).
create function gov.submit_compliance_evidence(p_record uuid, p_document uuid, p_expiry date default null, p_no_expiry boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c gov.compliance_records;
  q gov.compliance_requirements;
  doc gov.documents;
  draft jsonb;
begin
  select * into c from gov.compliance_records where id = p_record for update;
  if c.id is null or not gov.has_role(c.tenant_id, array['org_admin', 'risk_compliance', 'vendor_lead', 'contract_manager', 'legal']::gov.member_role[]) then
    raise exception 'Compliance record not found' using errcode = 'no_data_found';
  end if;
  select * into q from gov.compliance_requirements where id = c.requirement_id;
  select * into doc from gov.documents where id = p_document and tenant_id = c.tenant_id;
  if doc.id is null then
    raise exception 'Upload the evidence first' using errcode = 'foreign_key_violation';
  end if;
  draft := jsonb_build_object(
    'suggested', case when not q.needs_expiry or p_no_expiry or p_expiry > gov.today() then 'meets' when p_expiry is null then 'partial' else 'not_meets' end,
    'anchors', jsonb_build_array(jsonb_build_object('document', doc.title)),
    'note', case when q.needs_expiry and p_expiry is null and not p_no_expiry
                 then 'No expiry date found: enter one or mark the certificate as having no expiry.'
                 else 'Drafted from the document details; confirm against the document.' end,
    'drafted', 'rules');
  update gov.compliance_records set document_id = doc.id, status = 'submitted', assessment = draft,
         expiry_date = coalesce(p_expiry, expiry_date), no_expiry = coalesce(p_no_expiry, false), alerts_sent = '{}'
   where id = c.id;
  return draft;
end;
$$;

create function gov.assess_compliance(p_record uuid, p_result text, p_note text, p_expiry date default null, p_no_expiry boolean default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c gov.compliance_records;
  q gov.compliance_requirements;
  ex date;
  ne boolean;
begin
  select * into c from gov.compliance_records where id = p_record for update;
  if c.id is null or not gov.can_manage_compliance(c.tenant_id) then
    raise exception 'Risk and compliance assess evidence' using errcode = 'insufficient_privilege';
  end if;
  select * into q from gov.compliance_requirements where id = c.requirement_id;
  if p_result not in ('meets', 'partial', 'not_meets') then
    raise exception 'Unknown result' using errcode = 'check_violation';
  end if;
  ex := coalesce(p_expiry, c.expiry_date);
  ne := coalesce(p_no_expiry, c.no_expiry);
  if p_result <> 'not_meets' and c.document_id is null then
    raise exception 'Attach the evidence first' using errcode = 'check_violation';
  end if;
  if p_result <> 'not_meets' and q.needs_expiry and ex is null and not ne then
    raise exception 'Enter the expiry date or mark it as having no expiry' using errcode = 'check_violation';
  end if;
  if p_result = 'meets' and ex is not null and ex < gov.today() then
    raise exception 'The evidence has already expired' using errcode = 'check_violation';
  end if;
  update gov.compliance_records set status = p_result, assessment_note = coalesce(btrim(p_note), ''), assessed_by = auth.uid(), assessed_at = now(),
         expiry_date = ex, no_expiry = ne, alerts_sent = '{}', recheck_reason = null
   where id = c.id;
  if p_result = 'meets' then
    update gov.exceptions set status = 'closed', close_note = 'Current evidence accepted'
     where entity_id = c.id and kind = 'compliance_expired' and status not in ('closed', 'waived');
  end if;
end;
$$;

-- M20-R05: remediation when a requirement fails mid-delivery.
create table gov.remediation_plans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  record_id uuid not null references gov.compliance_records (id) on delete cascade,
  actions jsonb not null default '[]'::jsonb,
  due_date date not null,
  owner_user uuid references auth.users (id),
  status text not null default 'open' check (status in ('open', 'done', 'failed')),
  incident_id uuid references gov.supplier_incidents (id) on delete set null,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create function gov.create_remediation(p_record uuid, p_actions jsonb, p_due date, p_owner uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c gov.compliance_records;
  pid uuid;
begin
  select * into c from gov.compliance_records where id = p_record;
  if c.id is null or not gov.can_manage_compliance(c.tenant_id) then
    raise exception 'Risk and compliance plan remediation' using errcode = 'insufficient_privilege';
  end if;
  if c.status not in ('not_meets', 'partial', 'expired', 'missing') then
    raise exception 'Remediation is for a requirement that is not met' using errcode = 'check_violation';
  end if;
  if jsonb_typeof(p_actions) <> 'array' or jsonb_array_length(p_actions) = 0 then
    raise exception 'List at least one action' using errcode = 'check_violation';
  end if;
  if p_due is null or p_due <= gov.today() then
    raise exception 'Set a due date in the future' using errcode = 'check_violation';
  end if;
  insert into gov.remediation_plans (tenant_id, record_id, actions, due_date, owner_user)
  values (c.tenant_id, c.id, p_actions, p_due, coalesce(p_owner, auth.uid())) returning id into pid;
  return pid;
end;
$$;

create function gov.complete_remediation(p_plan uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p gov.remediation_plans;
begin
  select * into p from gov.remediation_plans where id = p_plan for update;
  if p.id is null or not (gov.can_manage_compliance(p.tenant_id) or p.owner_user = auth.uid()) then
    raise exception 'Remediation plan not found' using errcode = 'no_data_found';
  end if;
  update gov.remediation_plans set status = 'done',
         actions = actions || jsonb_build_array(jsonb_build_object('text', 'Completed: ' || coalesce(p_note, ''), 'done', true))
   where id = p.id and status = 'open';
end;
$$;

-- M20-R06: off-payroll status determinations, by a person, only where the rules apply.
create table gov.opw_determinations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  assignment_id uuid not null references gov.assignments (id) on delete cascade,
  status text not null default 'required' check (status in ('required', 'determined', 'superseded')),
  outcome text check (outcome in ('inside', 'outside')),
  reasons text,
  trigger_reason text not null default 'New assignment',
  determined_by uuid references auth.users (id),
  determined_at timestamptz,
  disagreement_received_on date,
  response_due date generated always as (disagreement_received_on + 45) stored,
  responded_on date,
  response text,
  created_at timestamptz not null default now()
);

create function gov.record_opw_determination(p_det uuid, p_outcome text, p_reasons text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d gov.opw_determinations;
begin
  select * into d from gov.opw_determinations where id = p_det for update;
  if d.id is null or not gov.has_role(d.tenant_id, array['org_admin', 'risk_compliance', 'vendor_lead', 'engagement_owner']::gov.member_role[]) then
    raise exception 'Determination not found' using errcode = 'no_data_found';
  end if;
  if d.status <> 'required' then
    raise exception 'This determination is already %', d.status using errcode = 'check_violation';
  end if;
  if p_outcome not in ('inside', 'outside') or coalesce(length(btrim(p_reasons)), 0) < 10 then
    raise exception 'Record the outcome and the reasons for it' using errcode = 'check_violation';
  end if;
  update gov.opw_determinations set status = 'determined', outcome = p_outcome, reasons = btrim(p_reasons), determined_by = auth.uid(), determined_at = now()
   where id = d.id;
end;
$$;

-- A worker disagrees: the response is due within 45 calendar days of receipt.
create function gov.record_opw_disagreement(p_det uuid, p_received date)
returns date language plpgsql security definer set search_path = '' as $$
declare
  d gov.opw_determinations;
begin
  select * into d from gov.opw_determinations where id = p_det for update;
  if d.id is null or not gov.has_role(d.tenant_id, array['org_admin', 'risk_compliance', 'vendor_lead', 'engagement_owner']::gov.member_role[]) then
    raise exception 'Determination not found' using errcode = 'no_data_found';
  end if;
  if d.status <> 'determined' then
    raise exception 'Only a determined status can be disagreed with' using errcode = 'check_violation';
  end if;
  update gov.opw_determinations set disagreement_received_on = p_received, responded_on = null, response = null where id = d.id
  returning response_due into d.response_due;
  return d.response_due;
end;
$$;

create function gov.respond_opw_disagreement(p_det uuid, p_response text, p_outcome text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d gov.opw_determinations;
begin
  select * into d from gov.opw_determinations where id = p_det for update;
  if d.id is null or not gov.has_role(d.tenant_id, array['org_admin', 'risk_compliance', 'vendor_lead', 'engagement_owner']::gov.member_role[]) then
    raise exception 'Determination not found' using errcode = 'no_data_found';
  end if;
  if d.disagreement_received_on is null then
    raise exception 'No disagreement is recorded' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_response), '') = '' then
    raise exception 'Write the response' using errcode = 'check_violation';
  end if;
  update gov.opw_determinations set response = btrim(p_response), responded_on = gov.today(),
         outcome = coalesce(p_outcome, outcome) where id = d.id;
end;
$$;

-- M12-R06: a change of role or work location triggers a re-check and, where the rules apply, a new determination.
create function gov.assignment_compliance()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
  reason text;
  app record;
begin
  if new.status <> 'active' then return new; end if;
  if tg_op = 'UPDATE' and new.role is not distinct from old.role and new.location is not distinct from old.location and old.status = 'active' then
    return new;
  end if;
  select * into e from gov.engagements where id = new.engagement_id;
  reason := case
    when tg_op = 'INSERT' or old.status <> 'active' then 'New assignment: ' || new.person_name
    when new.location is distinct from old.location then new.person_name || ' moved from ' || coalesce(old.location, 'unknown') || ' to ' || coalesce(new.location, 'unknown')
    else new.person_name || ' changed role from ' || old.role || ' to ' || new.role end;
  if tg_op = 'UPDATE' and old.status = 'active' then
    perform gov.compliance_recheck(e.supplier_id, e.id, reason, 'assignment', new.id);
  else
    perform gov.refresh_compliance_records(e.supplier_id);
  end if;
  select * into app from gov.compliance_applies('off_payroll', e.supplier_id, e.id);
  if app.result = 'applies' then
    update gov.opw_determinations set status = 'superseded' where assignment_id = new.id and status in ('required', 'determined');
    insert into gov.opw_determinations (tenant_id, engagement_id, assignment_id, trigger_reason)
    values (new.tenant_id, e.id, new.id, reason);
  end if;
  return new;
end;
$$;
create trigger assignments_zz_compliance after insert or update of role, location, status on gov.assignments
  for each row execute function gov.assignment_compliance();

create function gov.run_daily_compliance(p_today date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c record;
  d integer;
  alerts integer := 0;
  expired integer := 0;
  failed integer := 0;
  p record;
  iid uuid;
  owners uuid[];
begin
  -- Expiry alerts at 60, 30 and 7 days.
  for c in
    select r.*, q.name qname, s.name sname from gov.compliance_records r
      join gov.compliance_requirements q on q.id = r.requirement_id join gov.suppliers s on s.id = r.supplier_id
     where r.status in ('meets', 'partial') and r.expiry_date is not null and r.expiry_date >= p_today
  loop
    select min(x) into d from unnest(array[60, 30, 7]) x where p_today >= c.expiry_date - x and not (x = any (c.alerts_sent));
    if d is not null then
      update gov.compliance_records set alerts_sent = array(select distinct y from unnest(alerts_sent || array(select x from unnest(array[60, 30, 7]) x where x >= d)) y)
       where id = c.id;
      select coalesce(array_agg(distinct e.owner_user), '{}') into owners from gov.engagements e
       where e.supplier_id = c.supplier_id and e.owner_user is not null and (c.engagement_id is null or e.id = c.engagement_id);
      perform gov.notify(c.tenant_id, array['risk_compliance']::gov.member_role[], owners, 'compliance_expiring',
        c.qname || ' for ' || c.sname || ' expires on ' || to_char(c.expiry_date, 'DD Mon YYYY'),
        (c.expiry_date - p_today) || ' days left. Ask the supplier for current evidence.', '/app/compliance?supplier=' || c.supplier_id, true);
      alerts := alerts + 1;
    end if;
  end loop;
  -- Expiry raises compliance_expired to RC and the engagement owner.
  for c in
    select r.*, q.name qname, s.name sname from gov.compliance_records r
      join gov.compliance_requirements q on q.id = r.requirement_id join gov.suppliers s on s.id = r.supplier_id
     where r.status in ('meets', 'partial') and r.expiry_date is not null and r.expiry_date < p_today
  loop
    update gov.compliance_records set status = 'expired' where id = c.id;
    insert into gov.exceptions (tenant_id, kind, severity, title, detail, entity, entity_id, supplier_id, engagement_id, owner_user)
    values (c.tenant_id, 'compliance_expired', 'high', c.qname || ' expired for ' || c.sname,
            'The evidence expired on ' || to_char(c.expiry_date, 'DD Mon YYYY') || '.', 'compliance_record', c.id, c.supplier_id, c.engagement_id,
            (select e.owner_user from gov.engagements e where e.supplier_id = c.supplier_id and (c.engagement_id is null or e.id = c.engagement_id)
              and e.owner_user is not null order by e.status = 'active' desc limit 1))
    on conflict do nothing;
    perform gov.notify(c.tenant_id, array['risk_compliance']::gov.member_role[], null, 'compliance_expired',
      c.qname || ' expired for ' || c.sname, '', '/app/compliance?supplier=' || c.supplier_id, true);
    expired := expired + 1;
  end loop;
  -- Failure to remediate proposes restrict or suspend to VL + RC.
  for p in
    select pl.*, r.supplier_id, r.status rstatus, q.name qname from gov.remediation_plans pl
      join gov.compliance_records r on r.id = pl.record_id join gov.compliance_requirements q on q.id = r.requirement_id
     where pl.status = 'open' and pl.due_date < p_today and r.status not in ('meets', 'not_applicable')
  loop
    insert into gov.supplier_incidents (tenant_id, ref, supplier_id, source, title, facts, impact, status, proposed_decision)
    values (p.tenant_id, 'SI-' || lpad(nextval('gov.incident_seq')::text, 4, '0'), p.supplier_id, 'compliance',
            'Remediation not completed: ' || p.qname, 'The remediation plan was due on ' || to_char(p.due_date, 'DD Mon YYYY') || ' and the requirement is still not met.',
            gov.supplier_impact(p.supplier_id), 'assessed', 'restrict')
    returning id into iid;
    update gov.remediation_plans set status = 'failed', incident_id = iid where id = p.id;
    perform gov.notify(p.tenant_id, array['vendor_lead', 'risk_compliance']::gov.member_role[], null, 'remediation_failed',
      'Remediation not completed: ' || p.qname, 'Collabov proposes restricting or suspending the supplier. Decide on the incident.', '/app/incidents/' || iid, true);
    failed := failed + 1;
  end loop;
  -- Off-payroll disagreement responses due.
  perform gov.notify(o.tenant_id, array['risk_compliance']::gov.member_role[], null, 'opw_response_due',
    'Off-payroll disagreement response due ' || to_char(o.response_due, 'DD Mon YYYY'), '', '/app/compliance', true)
    from gov.opw_determinations o where o.response_due in (p_today + 7, p_today) and o.responded_on is null;
  return jsonb_build_object('compliance_alerts', alerts, 'compliance_expired', expired, 'remediation_failed', failed);
end;
$$;

-- =============================================================================
-- P2.9 Licences for SaaS and AI providers
-- =============================================================================

create table gov.licences (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  supplier_id uuid not null references gov.suppliers (id) on delete cascade,
  engagement_id uuid references gov.engagements (id) on delete set null,
  product text not null check (length(btrim(product)) between 2 and 200),
  unit text not null default 'seat' check (unit in ('user', 'seat', 'api_call', 'credit', 'token', 'other')),
  entitled_quantity numeric(16, 2) not null check (entitled_quantity > 0),
  unit_price numeric(14, 4) not null default 0 check (unit_price >= 0),
  currency char(3) not null default 'GBP',
  term_start date,
  term_end date,
  true_up_date date,
  true_up_owner uuid references auth.users (id),
  usage_unit text,
  conversion_factor numeric(16, 6) check (conversion_factor is null or conversion_factor > 0),
  is_ai boolean not null default false,
  model_tier text,
  retention_terms text,
  training_terms text,
  overlicensing_flagged_on date,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create table gov.licence_usage (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  licence_id uuid not null references gov.licences (id) on delete cascade,
  month date not null,
  quantity numeric(16, 2) not null check (quantity >= 0),
  unit text,
  converted numeric(16, 2),
  source text not null default 'manual' check (source in ('manual', 'file')),
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  unique (licence_id, month)
);

create function gov.licence_usage_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  l gov.licences;
begin
  select * into l from gov.licences where id = new.licence_id;
  new.tenant_id := l.tenant_id;
  new.month := date_trunc('month', new.month)::date;
  new.unit := coalesce(nullif(btrim(new.unit), ''), l.usage_unit, l.unit);
  if new.unit <> l.unit and l.conversion_factor is null then
    raise exception 'Usage is in % but the entitlement is in %: set a conversion factor first', new.unit, l.unit using errcode = 'check_violation';
  end if;
  new.converted := round(new.quantity * case when new.unit = l.unit then 1 else l.conversion_factor end, 2);
  return new;
end;
$$;
create trigger licence_usage_rules before insert or update on gov.licence_usage for each row execute function gov.licence_usage_rules();

-- Over entitlement → exception (impact = extra units × unit price); three months under 70% → over-licensing flag.
create function gov.licence_usage_check()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  l gov.licences;
  low integer;
begin
  select * into l from gov.licences where id = new.licence_id;
  if new.converted > l.entitled_quantity then
    insert into gov.exceptions (tenant_id, kind, severity, title, detail, entity, entity_id, supplier_id, engagement_id, impact_amount, owner_user)
    values (l.tenant_id, 'licence_overuse', 'medium', 'Licence over-use: ' || l.product || ' ' || to_char(new.month, 'Mon YYYY'),
            new.converted || ' ' || l.unit || 's used against ' || l.entitled_quantity || ' entitled; ' || (new.converted - l.entitled_quantity) || ' extra × '
              || l.unit_price || ' ' || l.currency || '.',
            'licence_usage', new.id, l.supplier_id, l.engagement_id, round((new.converted - l.entitled_quantity) * l.unit_price, 2), l.true_up_owner)
    on conflict do nothing;
  end if;
  select count(*) into low from gov.licence_usage u
   where u.licence_id = l.id and u.month between (new.month - interval '2 months')::date and new.month and u.converted < 0.7 * l.entitled_quantity;
  if low >= 3 and l.overlicensing_flagged_on is null then
    update gov.licences set overlicensing_flagged_on = gov.today() where id = l.id;
    perform gov.notify(l.tenant_id, array['vendor_lead', 'finance']::gov.member_role[], array[l.true_up_owner], 'licence_overlicensed',
      'Possible over-licensing: ' || l.product, 'Usage has been below 70% of the entitlement for three months.', '/app/licences');
  elsif low < 3 and new.converted >= 0.7 * l.entitled_quantity then
    update gov.licences set overlicensing_flagged_on = null where id = l.id and overlicensing_flagged_on is not null;
  end if;
  return new;
end;
$$;
create trigger licence_usage_check after insert or update on gov.licence_usage for each row execute function gov.licence_usage_check();

-- A true-up date is a key date with an owner; AI terms changes trigger a compliance re-check.
create function gov.licence_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.true_up_date is not null and new.true_up_owner is null then
    raise exception 'A true-up date needs an owner' using errcode = 'check_violation';
  end if;
  if new.true_up_owner is not null and not exists (select 1 from gov.memberships m where m.tenant_id = new.tenant_id and m.user_id = new.true_up_owner) then
    raise exception 'The owner must be a member of this organisation' using errcode = 'foreign_key_violation';
  end if;
  if (select tenant_id from gov.suppliers where id = new.supplier_id) is distinct from new.tenant_id then
    raise exception 'Supplier not found' using errcode = 'foreign_key_violation';
  end if;
  return new;
end;
$$;
create trigger licences_rules before insert or update on gov.licences for each row execute function gov.licence_rules();

create function gov.licence_after()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.true_up_date is not null and (tg_op = 'INSERT' or new.true_up_date is distinct from old.true_up_date or new.true_up_owner is distinct from old.true_up_owner) then
    insert into gov.tasks (tenant_id, user_id, title, link, source, source_id, due_date, created_by)
    values (new.tenant_id, new.true_up_owner, left('True-up for ' || new.product || ' due', 300), '/app/licences', 'system', new.id, new.true_up_date, null);
  end if;
  if tg_op = 'UPDATE' and new.is_ai and (new.model_tier, new.retention_terms, new.training_terms) is distinct from (old.model_tier, old.retention_terms, old.training_terms) then
    perform gov.compliance_recheck(new.supplier_id, new.engagement_id,
      'AI provider terms changed for ' || new.product || ': ' || concat_ws(', ',
        case when new.model_tier is distinct from old.model_tier then 'model or tier' end,
        case when new.retention_terms is distinct from old.retention_terms then 'data retention' end,
        case when new.training_terms is distinct from old.training_terms then 'training use' end),
      'licence', new.id);
  end if;
  return new;
end;
$$;
create trigger licences_after after insert or update on gov.licences for each row execute function gov.licence_after();

create function gov.import_licence_usage(p_tenant uuid, p_rows jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  lid uuid;
  n integer := 0;
begin
  if not gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'finance', 'contract_manager']::gov.member_role[]) then
    raise exception 'Organisation not found' using errcode = 'insufficient_privilege';
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    select l.id into lid from gov.licences l where l.tenant_id = p_tenant
       and (l.id::text = r ->> 'licence_id' or lower(l.product) = lower(btrim(r ->> 'product'))) limit 1;
    if lid is null then
      raise exception 'No licence matches "%"', coalesce(r ->> 'product', r ->> 'licence_id') using errcode = 'no_data_found';
    end if;
    insert into gov.licence_usage (tenant_id, licence_id, month, quantity, unit, source)
    values (p_tenant, lid, (r ->> 'month')::date, (r ->> 'quantity')::numeric, nullif(r ->> 'unit', ''), 'file')
    on conflict (licence_id, month) do update set quantity = excluded.quantity, unit = excluded.unit, source = 'file';
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- The renewal pipeline also lists licence true-up dates.
create or replace view gov.key_dates with (security_invoker = true) as
  select i.id, i.tenant_id, i.document_id, d.agreement_id, a.title as agreement_title, a.supplier_name,
         a.contract_value, a.auto_renew, a.notice_method, i.label, i.date_type, i.key_date,
         i.notice_days, i.notice_months, i.buffer_days, i.action_by, i.owner_user, i.status,
         i.decision_note, i.decided_by, i.decided_at, i.page, i.anchor, 'contract'::text as source
  from gov.extracted_items i
  join gov.documents d on d.id = i.document_id
  left join gov.agreements a on a.id = d.agreement_id
  where i.kind = 'key_date' and i.status in ('confirmed', 'active')
  union all
  select l.id, l.tenant_id, null::uuid, null::uuid, l.product, s.name, null::numeric(14, 2), false, null::text, 'True-up: ' || l.product, 'true_up'::text,
         l.true_up_date, null::integer, null::integer, 0, l.true_up_date, l.true_up_owner, 'active'::gov.item_status, null::text, null::uuid,
         null::timestamptz, null::integer, null::text, 'licence'
  from gov.licences l join gov.suppliers s on s.id = l.supplier_id
  where l.true_up_date is not null;

-- =============================================================================
-- P2.10 Renewals, exit, re-sourcing and hypercare
-- =============================================================================

create sequence gov.renewal_seq;
create table gov.renewals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  key_date_id uuid not null unique references gov.extracted_items (id) on delete cascade,
  agreement_id uuid references gov.agreements (id) on delete set null,
  engagement_id uuid references gov.engagements (id) on delete set null,
  supplier_id uuid references gov.suppliers (id) on delete set null,
  title text not null,
  key_date date not null,
  action_by date not null,
  owner_user uuid references auth.users (id),
  brief jsonb,
  brief_drafted_at timestamptz,
  brief_confirmed_by uuid references auth.users (id),
  brief_confirmed_at timestamptz,
  decision text check (decision in ('renew', 'renegotiate', 'resource', 'exit')),
  next_term_value numeric(14, 2) check (next_term_value is null or next_term_value >= 0),
  decision_reason text,
  late boolean not null default false,
  approval_request_id uuid references gov.approval_requests (id),
  status text not null default 'open' check (status in ('open', 'pending_approval', 'decided', 'closed')),
  decided_at timestamptz,
  negotiation_done boolean not null default false,
  protective_requested_at timestamptz,
  protective_choice text check (protective_choice in ('protective_notice', 'accept_auto_renewal')),
  protective_note text,
  created_at timestamptz not null default now()
);

create function gov.can_manage_renewals(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'contract_manager', 'procurement']::gov.member_role[]);
$$;

-- M22-R02: the brief draws on performance, spend, exceptions, disputes and compliance, and sets out the options.
create function gov.draft_renewal_brief(p_renewal uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r gov.renewals;
  b jsonb;
begin
  select * into r from gov.renewals where id = p_renewal for update;
  if r.id is null or (auth.uid() is not null and not gov.is_member(r.tenant_id)) then
    raise exception 'Renewal not found' using errcode = 'no_data_found';
  end if;
  b := jsonb_build_object(
    'performance', (select jsonb_build_object(
        'months', count(*),
        'sla_met', coalesce(sum((p.metrics ->> 'sla_met')::numeric), 0),
        'sla_breached', coalesce(sum((p.metrics ->> 'sla_breached')::numeric), 0),
        'first_time_acceptances', coalesce(sum((p.metrics ->> 'first_time_acceptances')::numeric), 0),
        'acceptances', coalesce(sum((p.metrics ->> 'acceptances')::numeric), 0))
      from gov.performance_snapshots p where p.supplier_id = r.supplier_id and p.month >= (gov.today() - interval '12 months')::date),
    'spend_12m', (select coalesce(sum(coalesce(gov.line_gbp(l.id), l.amount)), 0) from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id
                   where i.supplier_id = r.supplier_id and l.decision = 'approved' and i.invoice_date >= (gov.today() - interval '12 months')::date),
    'contract_value', (select a.contract_value from gov.agreements a where a.id = r.agreement_id),
    'exceptions', jsonb_build_object(
        'open', (select count(*) from gov.exceptions x where x.supplier_id = r.supplier_id and x.status not in ('closed', 'waived', 'resolved')),
        'last_12m', (select count(*) from gov.exceptions x where x.supplier_id = r.supplier_id and x.created_at >= gov.today() - interval '12 months')),
    'disputes', jsonb_build_object(
        'open', (select count(*) from gov.disputes d join gov.engagements e on e.id = d.engagement_id
                  where e.supplier_id = r.supplier_id and d.status in ('open', 'negotiation', 'adr'))),
    'compliance', (select coalesce(jsonb_object_agg(st, n), '{}') from (select c.status st, count(*) n from gov.compliance_records c
                    where c.supplier_id = r.supplier_id and c.applicability = 'applies' group by c.status) z),
    'options', jsonb_build_array(
        jsonb_build_object('option', 'renew', 'note', 'Continue on the current terms.'),
        jsonb_build_object('option', 'renegotiate', 'note', 'Agree new terms before the action-by date, or decide on a protective notice.'),
        jsonb_build_object('option', 'resource', 'note', 'Run a new competition; the incumbent may be invited or excluded.'),
        jsonb_build_object('option', 'exit', 'note', 'Give notice and plan the exit.')),
    'action_by', r.action_by,
    'drafted', 'rules');
  update gov.renewals set brief = b, brief_drafted_at = now(), brief_confirmed_by = null, brief_confirmed_at = null where id = r.id;
  return b;
end;
$$;

create function gov.confirm_renewal_brief(p_renewal uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r gov.renewals;
begin
  select * into r from gov.renewals where id = p_renewal;
  if r.id is null or not (gov.can_manage_renewals(r.tenant_id) or r.owner_user = auth.uid()) then
    raise exception 'Renewal not found' using errcode = 'no_data_found';
  end if;
  if r.brief is null then
    raise exception 'Draft the brief first' using errcode = 'check_violation';
  end if;
  update gov.renewals set brief_confirmed_by = auth.uid(), brief_confirmed_at = now() where id = r.id;
end;
$$;

-- M22-R03: the decision is approved by DoA on next-term value and recorded before the action-by date.
create function gov.record_renewal_decision(p_renewal uuid, p_decision text, p_next_term_value numeric, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  r gov.renewals;
  req uuid;
  is_late boolean;
begin
  select * into r from gov.renewals where id = p_renewal for update;
  if r.id is null or not (gov.can_manage_renewals(r.tenant_id) or r.owner_user = auth.uid()) then
    raise exception 'Renewal not found' using errcode = 'no_data_found';
  end if;
  if r.status not in ('open') then
    raise exception 'A decision is already %', replace(r.status, '_', ' ') using errcode = 'check_violation';
  end if;
  if p_decision not in ('renew', 'renegotiate', 'resource', 'exit') then
    raise exception 'Unknown decision' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Give the reason for the decision' using errcode = 'check_violation';
  end if;
  if p_decision in ('renew', 'renegotiate') and p_next_term_value is null then
    raise exception 'Enter the next-term value; it sets who approves' using errcode = 'check_violation';
  end if;
  is_late := gov.today() > r.action_by;
  insert into gov.approval_requests (tenant_id, action_type, title, payload, amount, requested_by, entity, entity_id)
  values (r.tenant_id, 'renewal_decision', initcap(p_decision) || ': ' || left(r.title, 150),
          jsonb_build_object('decision', p_decision, 'reason', btrim(p_reason), 'action_by', r.action_by, 'late', is_late),
          coalesce(p_next_term_value, 0), auth.uid(), 'renewal', r.id)
  returning id into req;
  update gov.renewals set decision = p_decision, next_term_value = p_next_term_value, decision_reason = btrim(p_reason), late = is_late,
         approval_request_id = req, status = 'pending_approval' where id = r.id;
  if is_late then
    insert into gov.exceptions (tenant_id, kind, severity, title, detail, entity, entity_id, supplier_id, engagement_id, owner_user)
    values (r.tenant_id, 'renewal_late_decision', 'high', 'Late renewal decision: ' || r.title,
            'The decision was recorded after the action-by date (' || to_char(r.action_by, 'DD Mon YYYY') || '). Check the contract position.',
            'renewal', r.id, r.supplier_id, r.engagement_id, r.owner_user)
    on conflict do nothing;
  end if;
  return req;
end;
$$;

create function gov.mark_negotiation_done(p_renewal uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r gov.renewals;
begin
  select * into r from gov.renewals where id = p_renewal;
  if r.id is null or not gov.can_manage_renewals(r.tenant_id) then
    raise exception 'Renewal not found' using errcode = 'no_data_found';
  end if;
  update gov.renewals set negotiation_done = true, protective_note = coalesce(protective_note, btrim(p_note)) where id = r.id;
end;
$$;

-- Negotiation unfinished at the action-by date: VL chooses a protective notice or accepts auto-renewal.
create function gov.record_protective_choice(p_renewal uuid, p_choice text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r gov.renewals;
begin
  select * into r from gov.renewals where id = p_renewal for update;
  if r.id is null or not gov.has_role(r.tenant_id, array['vendor_lead']::gov.member_role[]) then
    raise exception 'The vendor lead makes this choice' using errcode = 'insufficient_privilege';
  end if;
  if r.decision <> 'renegotiate' or r.negotiation_done then
    raise exception 'Only an unfinished renegotiation needs this choice' using errcode = 'check_violation';
  end if;
  if p_choice not in ('protective_notice', 'accept_auto_renewal') or coalesce(btrim(p_note), '') = '' then
    raise exception 'Choose and say why' using errcode = 'check_violation';
  end if;
  update gov.renewals set protective_choice = p_choice, protective_note = btrim(p_note) where id = r.id;
end;
$$;

-- M22-R04, M23-R02: notices to the contract's method and address; approval before sending; proof stored.
create table gov.contract_notices (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  agreement_id uuid not null references gov.agreements (id) on delete cascade,
  renewal_id uuid references gov.renewals (id) on delete set null,
  exit_plan_id uuid,
  kind text not null check (kind in ('renewal', 'non_renewal', 'protective_non_renewal', 'termination')),
  body text not null,
  notice_address text not null,
  notice_method text not null,
  status text not null default 'pending_approval' check (status in ('pending_approval', 'approved', 'refused', 'sent')),
  approval_request_id uuid references gov.approval_requests (id),
  sent_at timestamptz,
  sent_by uuid references auth.users (id),
  proof_document_id uuid references gov.documents (id) on delete set null,
  proof_note text,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create function gov.agreement_notice_address(p_agreement uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(btrim(a.notice_address), ''),
         (select coalesce(i.value ->> 'address', i.value_text) from gov.extracted_items i join gov.documents doc on doc.id = i.document_id
           where doc.agreement_id = a.id and i.clause_type = 'notice' and i.status in ('active', 'confirmed')
             and coalesce(i.value ->> 'address', i.value_text) is not null limit 1))
  from gov.agreements a where a.id = p_agreement;
$$;

create function gov.request_contract_notice(p_agreement uuid, p_kind text, p_body text, p_renewal uuid default null, p_exit uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  a gov.agreements;
  addr text;
  nid uuid;
  req uuid;
begin
  select * into a from gov.agreements where id = p_agreement;
  if a.id is null or not gov.has_role(a.tenant_id, array['org_admin', 'vendor_lead', 'contract_manager', 'legal']::gov.member_role[]) then
    raise exception 'Agreement not found' using errcode = 'no_data_found';
  end if;
  if p_kind not in ('renewal', 'non_renewal', 'protective_non_renewal', 'termination') then
    raise exception 'Unknown notice' using errcode = 'check_violation';
  end if;
  addr := gov.agreement_notice_address(a.id);
  if addr is null then
    raise exception 'The contract has no notice address; add it to the agreement first' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_body), '') = '' then
    raise exception 'Write the notice' using errcode = 'check_violation';
  end if;
  insert into gov.contract_notices (tenant_id, agreement_id, renewal_id, exit_plan_id, kind, body, notice_address, notice_method)
  values (a.tenant_id, a.id, p_renewal, p_exit, p_kind, btrim(p_body), addr, coalesce(a.notice_method, 'as stated in the contract')) returning id into nid;
  insert into gov.approval_requests (tenant_id, action_type, title, payload, requested_by, entity, entity_id, levels)
  values (a.tenant_id, 'notice', initcap(replace(p_kind, '_', ' ')) || ' notice: ' || left(a.title, 150),
          jsonb_build_object('to', addr, 'method', a.notice_method, 'body', btrim(p_body)), auth.uid(), 'contract_notice', nid,
          case when p_kind = 'termination' then array['legal'] else array['vendor_lead'] end::gov.member_role[])
  returning id into req;
  update gov.contract_notices set approval_request_id = req where id = nid;
  return nid;
end;
$$;

create function gov.record_contract_notice_sent(p_notice uuid, p_proof_document uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  n gov.contract_notices;
begin
  select * into n from gov.contract_notices where id = p_notice for update;
  if n.id is null or not gov.has_role(n.tenant_id, array['org_admin', 'vendor_lead', 'contract_manager', 'legal']::gov.member_role[]) then
    raise exception 'Notice not found' using errcode = 'no_data_found';
  end if;
  if n.status <> 'approved' then
    raise exception 'A notice is sent only after approval' using errcode = 'check_violation';
  end if;
  if p_proof_document is null and coalesce(btrim(p_note), '') = '' then
    raise exception 'Store proof of delivery' using errcode = 'check_violation';
  end if;
  update gov.contract_notices set status = 'sent', sent_at = now(), sent_by = auth.uid(), proof_document_id = p_proof_document, proof_note = btrim(p_note)
   where id = n.id;
end;
$$;

-- M23 exit plans.
create sequence gov.exit_seq;
create table gov.exit_plans (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  supplier_id uuid not null references gov.suppliers (id) on delete cascade,
  renewal_id uuid references gov.renewals (id) on delete set null,
  kind text not null default 'planned' check (kind in ('planned', 'early_termination', 'replacement')),
  reason text not null default '',
  cutover_date date,
  replacement_demand_id uuid references gov.demands (id) on delete set null,
  replacement_engagement_id uuid references gov.engagements (id) on delete set null,
  sourcing_event_id uuid,
  status text not null default 'open' check (status in ('open', 'completed')),
  completed_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
create unique index exit_plans_one_open on gov.exit_plans (engagement_id) where status = 'open';
alter table gov.contract_notices add constraint contract_notices_exit_fk foreign key (exit_plan_id) references gov.exit_plans (id) on delete set null;

create table gov.exit_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  plan_id uuid not null references gov.exit_plans (id) on delete cascade,
  kind text not null check (kind in ('knowledge_transfer', 'data_return', 'deletion_certificate', 'asset_return', 'access_revocation', 'final_invoice', 'other')),
  title text not null,
  owner_user uuid references auth.users (id),
  due_date date,
  status text not null default 'open' check (status in ('open', 'done', 'issue', 'not_needed')),
  document_id uuid references gov.documents (id) on delete set null,
  accepted_by uuid references auth.users (id),
  accepted_at timestamptz,
  note text,
  ai_drafted boolean not null default false,
  created_at timestamptz not null default now()
);

create function gov.can_manage_exit(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'contract_manager', 'engagement_owner', 'risk_compliance']::gov.member_role[]);
$$;

-- M23-R01: the plan is drafted with an owner and a due date for each item; people edit it.
create function gov.draft_exit_plan(p_engagement uuid, p_kind text, p_reason text, p_renewal uuid default null, p_cutover date default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
  pid uuid;
  endd date;
  own uuid;
  grants integer;
begin
  select * into e from gov.engagements where id = p_engagement;
  if e.id is null or (auth.uid() is not null and not gov.can_manage_exit(e.tenant_id)) then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from gov.exit_plans x where x.engagement_id = e.id and x.status = 'open') then
    raise exception 'This engagement already has an open exit plan' using errcode = 'unique_violation';
  end if;
  endd := coalesce(p_cutover, case when e.end_date >= gov.today() then e.end_date end, gov.add_business_days(gov.today(), 30));
  own := coalesce(e.owner_user, auth.uid());
  select count(*) into grants from gov.access_grants g where g.engagement_id = e.id and g.status in ('requested', 'approved', 'provisioned');
  insert into gov.exit_plans (tenant_id, ref, engagement_id, supplier_id, renewal_id, kind, reason, cutover_date)
  values (e.tenant_id, 'XP-' || lpad(nextval('gov.exit_seq')::text, 4, '0'), e.id, e.supplier_id, p_renewal, coalesce(p_kind, 'planned'),
          coalesce(btrim(p_reason), ''), p_cutover)
  returning id into pid;
  insert into gov.exit_items (tenant_id, plan_id, kind, title, owner_user, due_date, ai_drafted) values
    (e.tenant_id, pid, 'knowledge_transfer', 'Knowledge transfer: runbooks, open issues and contacts handed over', own, gov.sub_business_days(endd, 10), true),
    (e.tenant_id, pid, 'data_return', 'Data return: all customer data returned in an agreed format', own, endd, true),
    (e.tenant_id, pid, 'deletion_certificate', 'Deletion certificate from the supplier, accepted by risk and compliance', own, gov.add_business_days(endd, 10), true),
    (e.tenant_id, pid, 'asset_return', 'Asset return: equipment, licences and documents returned', own, endd, true),
    (e.tenant_id, pid, 'access_revocation', 'Access revocation: ' || grants || ' access grant' || case when grants = 1 then '' else 's' end || ' revoked by system owners', own, endd, true),
    (e.tenant_id, pid, 'final_invoice', 'Final invoice reconciled against accepted work', own, gov.add_business_days(endd, 20), true);
  return pid;
end;
$$;

create function gov.update_exit_item(p_item uuid, p_owner uuid, p_due date, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  it gov.exit_items;
begin
  select * into it from gov.exit_items where id = p_item;
  if it.id is null or not gov.can_manage_exit(it.tenant_id) then
    raise exception 'Exit item not found' using errcode = 'no_data_found';
  end if;
  if p_owner is not null and not exists (select 1 from gov.memberships m where m.tenant_id = it.tenant_id and m.user_id = p_owner) then
    raise exception 'The owner must be a member of this organisation' using errcode = 'foreign_key_violation';
  end if;
  update gov.exit_items set owner_user = coalesce(p_owner, owner_user), due_date = coalesce(p_due, due_date), note = coalesce(p_note, note), ai_drafted = false
   where id = it.id;
end;
$$;

create function gov.complete_exit_item(p_item uuid, p_note text, p_not_needed boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  it gov.exit_items;
  p gov.exit_plans;
begin
  select * into it from gov.exit_items where id = p_item for update;
  select * into p from gov.exit_plans where id = it.plan_id;
  if it.id is null or not (gov.can_manage_exit(it.tenant_id) or it.owner_user = auth.uid()) then
    raise exception 'Exit item not found' using errcode = 'no_data_found';
  end if;
  if p.status <> 'open' then
    raise exception 'This exit plan is complete' using errcode = 'check_violation';
  end if;
  if it.kind in ('data_return', 'deletion_certificate') and not p_not_needed then
    raise exception 'Upload the certificate; risk and compliance accept it' using errcode = 'check_violation';
  end if;
  if it.kind = 'access_revocation' and exists (select 1 from gov.access_grants g where g.engagement_id = p.engagement_id and g.status in ('requested', 'approved', 'provisioned')) then
    raise exception 'Every access grant must be revoked by its system owner first' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'Record what was done' using errcode = 'check_violation';
  end if;
  update gov.exit_items set status = case when p_not_needed then 'not_needed' else 'done' end, note = btrim(p_note) where id = it.id;
end;
$$;

-- M23-R04: data return and deletion certificates are accepted by risk and compliance.
create function gov.accept_exit_certificate(p_item uuid, p_document uuid, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  it gov.exit_items;
begin
  select * into it from gov.exit_items where id = p_item for update;
  if it.id is null or not gov.has_role(it.tenant_id, array['risk_compliance']::gov.member_role[]) then
    raise exception 'Risk and compliance accept exit certificates' using errcode = 'insufficient_privilege';
  end if;
  if it.kind not in ('data_return', 'deletion_certificate') then
    raise exception 'Only data return and deletion items take a certificate' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from gov.documents d where d.id = p_document and d.tenant_id = it.tenant_id) then
    raise exception 'Upload the certificate first' using errcode = 'foreign_key_violation';
  end if;
  update gov.exit_items set document_id = p_document, accepted_by = auth.uid(), accepted_at = now(), status = 'done',
         note = coalesce(btrim(p_note), note) where id = it.id;
  update gov.exceptions set status = 'closed', close_note = 'Certificate received and accepted'
   where entity_id = it.id and kind = 'issue' and status not in ('closed', 'waived');
end;
$$;

-- The supplier refuses a certificate: an Issue is raised and the exit cannot complete.
create function gov.mark_exit_item_issue(p_item uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  it gov.exit_items;
  p gov.exit_plans;
begin
  select * into it from gov.exit_items where id = p_item for update;
  select * into p from gov.exit_plans where id = it.plan_id;
  if it.id is null or not gov.can_manage_exit(it.tenant_id) then
    raise exception 'Exit item not found' using errcode = 'no_data_found';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'Describe the issue' using errcode = 'check_violation';
  end if;
  update gov.exit_items set status = 'issue', note = btrim(p_note) where id = it.id;
  insert into gov.exceptions (tenant_id, kind, severity, title, detail, entity, entity_id, engagement_id, supplier_id, owner_user)
  values (it.tenant_id, 'issue', 'high', 'Exit blocked: ' || it.title, btrim(p_note), 'exit_item', it.id, p.engagement_id, p.supplier_id, it.owner_user)
  on conflict do nothing;
end;
$$;

-- M23-R03: each access grant is revoked and confirmed by its system owner.
create function gov.revoke_access_grant(p_grant uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  g gov.access_grants;
begin
  select * into g from gov.access_grants where id = p_grant for update;
  if g.id is null or g.system_owner <> auth.uid() then
    raise exception 'Only the system owner confirms a revocation' using errcode = 'insufficient_privilege';
  end if;
  if g.status in ('revoked', 'rejected') then
    raise exception 'This access is already %', g.status using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.access_grants set status = 'revoked', decided_by = auth.uid(), note = coalesce(nullif(btrim(p_note), ''), note) where id = g.id;
  perform set_config('gov.deciding', 'off', true);
  if not exists (select 1 from gov.access_grants x where x.engagement_id = g.engagement_id and x.status in ('requested', 'approved', 'provisioned')) then
    update gov.exit_items i set status = 'done', note = 'All access revoked and confirmed by the system owners'
      from gov.exit_plans p where p.id = i.plan_id and p.engagement_id = g.engagement_id and p.status = 'open'
       and i.kind = 'access_revocation' and i.status = 'open';
  end if;
end;
$$;

-- M23-R06: Exited only when every exit item is done.
create function gov.supplier_exit_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  open_items text;
begin
  if new.status = 'exited' and old.status <> 'exited' then
    select string_agg(replace(i.kind, '_', ' '), ', ') into open_items from gov.exit_items i join gov.exit_plans p on p.id = i.plan_id
     where p.supplier_id = new.id and i.status not in ('done', 'not_needed');
    if open_items is not null then
      raise exception 'Every exit item must be done before the supplier is exited (open: %)', open_items using errcode = 'check_violation';
    end if;
    if exists (select 1 from gov.engagements e where e.supplier_id = new.id and e.status in ('draft', 'mobilising', 'active')) then
      raise exception 'The supplier still has live engagements' using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
create trigger suppliers_zz_exit_guard before update of status on gov.suppliers for each row execute function gov.supplier_exit_guard();

create function gov.mark_supplier_exited(p_supplier uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  s gov.suppliers;
begin
  select * into s from gov.suppliers where id = p_supplier for update;
  if s.id is null or not gov.has_role(s.tenant_id, array['org_admin', 'vendor_lead']::gov.member_role[]) then
    raise exception 'Supplier not found' using errcode = 'no_data_found';
  end if;
  if not exists (select 1 from gov.exit_plans p where p.supplier_id = s.id) then
    raise exception 'Plan the exit first' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.suppliers set status = 'exited' where id = s.id;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

create function gov.complete_exit(p_plan uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p gov.exit_plans;
  open_items text;
begin
  select * into p from gov.exit_plans where id = p_plan for update;
  if p.id is null or not gov.has_role(p.tenant_id, array['org_admin', 'vendor_lead']::gov.member_role[]) then
    raise exception 'Exit plan not found' using errcode = 'no_data_found';
  end if;
  select string_agg(replace(i.kind, '_', ' '), ', ') into open_items from gov.exit_items i where i.plan_id = p.id and i.status not in ('done', 'not_needed');
  if open_items is not null then
    raise exception 'Every exit item must be done first (open: %)', open_items using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.exit_plans set status = 'completed', completed_at = now() where id = p.id;
  update gov.engagements set status = 'closed' where id = p.engagement_id and status in ('draft', 'mobilising', 'active');
  if not exists (select 1 from gov.engagements e where e.supplier_id = p.supplier_id and e.status in ('draft', 'mobilising', 'active')) then
    update gov.suppliers set status = 'exited' where id = p.supplier_id and status <> 'exited';
  end if;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- M23-R02: early termination — notice, wind-down, open work orders closed.
create function gov.start_early_termination(p_engagement uuid, p_reason text, p_notice text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
  pid uuid;
begin
  select * into e from gov.engagements where id = p_engagement for update;
  if e.id is null or not gov.has_role(e.tenant_id, array['org_admin', 'vendor_lead', 'legal']::gov.member_role[]) then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Give the reason for termination' using errcode = 'check_violation';
  end if;
  pid := gov.draft_exit_plan(e.id, 'early_termination', p_reason);
  if e.agreement_id is not null and coalesce(btrim(p_notice), '') <> '' then
    perform gov.request_contract_notice(e.agreement_id, 'termination', p_notice, null, pid);
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.work_orders set status = 'cancelled' where engagement_id = e.id and status in ('draft', 'issued');
  update gov.work_orders set status = 'completed' where engagement_id = e.id and status in ('accepted', 'started');
  perform set_config('gov.deciding', 'off', true);
  return pid;
end;
$$;

create function gov.final_invoice_reconciliation(p_engagement uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  e gov.engagements;
begin
  select * into e from gov.engagements where id = p_engagement;
  if e.id is null or not gov.has_role(e.tenant_id, array['org_admin', 'vendor_lead', 'finance', 'contract_manager', 'engagement_owner']::gov.member_role[]) then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  return (select jsonb_build_object(
    'accepted_value', (select coalesce(sum(l.amount), 0) from gov.sow_lines l join gov.sow_versions v on v.id = l.sow_version_id
                        where v.engagement_id = e.id and v.status = 'approved'
                          and exists (select 1 from gov.acceptance_submissions x where x.sow_line_id = l.id and x.status in ('accepted', 'deemed'))),
    'approved_timesheet_value', (select coalesce(sum(te.hours / 8.0 * coalesce(a.rate, 0)), 0) from gov.timesheet_entries te
                                   join gov.timesheets t on t.id = te.timesheet_id join gov.assignments a on a.id = t.assignment_id
                                  where a.engagement_id = e.id and t.status = 'approved'),
    'invoiced_approved', (select coalesce(sum(l.amount), 0) from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id
                           where i.engagement_id = e.id and l.decision = 'approved' and not i.credit_note),
    'credited', (select coalesce(sum(l.amount), 0) from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id
                  where i.engagement_id = e.id and l.decision = 'approved' and i.credit_note),
    'invoiced_pending', (select coalesce(sum(l.amount), 0) from gov.invoice_lines l join gov.invoices i on i.id = l.invoice_id
                          where i.engagement_id = e.id and l.decision in ('pending', 'held') and i.status <> 'superseded'),
    'currency', e.currency));
end;
$$;

-- M23-R05: the replacement's sourcing, award and mobilisation share a cut-over date with the exit.
create function gov.link_exit_replacement(p_plan uuid, p_demand uuid, p_engagement uuid, p_cutover date)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p gov.exit_plans;
begin
  select * into p from gov.exit_plans where id = p_plan for update;
  if p.id is null or not gov.can_manage_exit(p.tenant_id) then
    raise exception 'Exit plan not found' using errcode = 'no_data_found';
  end if;
  update gov.exit_plans set replacement_demand_id = coalesce(p_demand, replacement_demand_id),
         replacement_engagement_id = coalesce(p_engagement, replacement_engagement_id),
         cutover_date = coalesce(p_cutover, cutover_date),
         kind = case when kind = 'planned' then 'replacement' else kind end where id = p.id;
  if p_cutover is not null then
    update gov.exit_items set due_date = least(due_date, p_cutover) where plan_id = p.id and kind in ('knowledge_transfer', 'data_return', 'access_revocation') and status = 'open';
    update gov.engagements set go_live_date = p_cutover where id = p_engagement and status in ('draft', 'mobilising');
  end if;
end;
$$;

-- M24: re-sourcing demand pre-filled from the engagement; the incumbent invited or excluded, with the reason.
alter table gov.demands
  add column source_engagement_id uuid references gov.engagements (id) on delete set null,
  add column source_renewal_id uuid references gov.renewals (id) on delete set null,
  add column source_exit_plan_id uuid references gov.exit_plans (id) on delete set null,
  add column incumbent_supplier_id uuid references gov.suppliers (id) on delete set null,
  add column incumbent_invited boolean,
  add column incumbent_reason text;

create function gov.create_resourcing_demand(p_engagement uuid, p_renewal uuid, p_exit uuid, p_incumbent_invited boolean, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
  v uuid;
  did uuid;
  lessons text;
begin
  select * into e from gov.engagements where id = p_engagement;
  if e.id is null or not gov.has_role(e.tenant_id, array['org_admin', 'vendor_lead', 'procurement', 'engagement_owner', 'contract_manager']::gov.member_role[]) then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  if p_incumbent_invited is null or coalesce(btrim(p_reason), '') = '' then
    raise exception 'Say whether the incumbent is invited, and why' using errcode = 'check_violation';
  end if;
  select string_agg('- ' || x.title || coalesce(': ' || nullif(x.resolution, ''), ''), E'\n') into lessons
    from (select title, resolution from gov.exceptions where engagement_id = e.id and severity in ('high', 'critical')
           order by created_at desc limit 5) x;
  insert into gov.demands (tenant_id, title, description, currency, source_engagement_id, source_renewal_id, source_exit_plan_id,
                           incumbent_supplier_id, incumbent_invited, incumbent_reason, budget_mode)
  values (e.tenant_id, left('Re-source: ' || e.title, 200),
          'Re-sourcing ' || coalesce(e.ref || ' ', '') || e.title || '.' || coalesce(E'\n\nLessons recorded:\n' || lessons, ''),
          e.currency, e.id, p_renewal, p_exit, e.supplier_id, p_incumbent_invited, btrim(p_reason), 'unknown')
  returning id into did;
  select id into v from gov.sow_versions where engagement_id = e.id and status = 'approved' order by version desc limit 1;
  insert into gov.demand_requirements (tenant_id, demand_id, kind, text, source, confirmed)
  select e.tenant_id, did, 'functional', left(l.ref || ' ' || l.title || coalesce(': ' || nullif(l.description, ''), '')
           || coalesce(' Acceptance: ' || l.acceptance_criteria, ''), 1000), 'ai_inferred', false
    from gov.sow_lines l where l.sow_version_id = v order by l.ref;
  insert into gov.demand_requirements (tenant_id, demand_id, kind, text, source, confirmed)
  select e.tenant_id, did, 'service_level', left(s.name || ': ' || case s.direction when 'at_least' then 'at least ' else 'at most ' end
           || trim(to_char(s.target, 'FM999999990.####')) || s.unit || ' (' || s.measurement_window || ')', 1000), 'ai_inferred', false
    from gov.sla_definitions s where s.engagement_id = e.id and s.active order by s.name;
  insert into gov.demand_requirements (tenant_id, demand_id, kind, text, source, confirmed)
  select e.tenant_id, did, 'commercial', left('Current rate: ' || coalesce(i.label, '') || ' ' || coalesce(i.value_text, i.value::text), 1000), 'ai_inferred', false
    from gov.extracted_items i join gov.documents d on d.id = i.document_id
   where d.agreement_id = e.agreement_id and i.kind = 'rate_line' and i.status = 'active';
  if p_renewal is not null then
    update gov.renewals set status = 'closed' where id = p_renewal and status = 'decided' and decision = 'resource';
  end if;
  if p_exit is not null then
    update gov.exit_plans set replacement_demand_id = did where id = p_exit;
  end if;
  return did;
end;
$$;

-- M11-R04: optional hypercare after go-live, with exit criteria.
alter table gov.engagements
  add column hypercare_business_days integer check (hypercare_business_days is null or hypercare_business_days between 1 and 120),
  add column hypercare_started_on date,
  add column hypercare_status text not null default 'none' check (hypercare_status in ('none', 'active', 'met'));

create function gov.set_hypercare(p_engagement uuid, p_business_days integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
begin
  select * into e from gov.engagements where id = p_engagement for update;
  if e.id is null or not gov.has_role(e.tenant_id, array['org_admin', 'vendor_lead', 'engagement_owner']::gov.member_role[]) then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  perform set_config('gov.deciding', 'on', true);
  if p_business_days is null then
    update gov.engagements set hypercare_business_days = null, hypercare_started_on = null, hypercare_status = 'none' where id = e.id;
  else
    update gov.engagements set hypercare_business_days = p_business_days,
           hypercare_started_on = coalesce(go_live_date, gov.today()), hypercare_status = 'active' where id = e.id;
  end if;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

create function gov.run_daily_lifecycle(p_today date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  k record;
  rid uuid;
  briefs integer := 0;
  prot integer := 0;
  hc integer := 0;
  expired integer := 0;
  ra record;
begin
  -- Renewal briefs within 90 business days of the action-by date.
  for k in
    select kd.*, (select e.id from gov.engagements e where e.agreement_id = kd.agreement_id order by e.status = 'active' desc limit 1) eng
      from gov.key_dates kd
     where kd.source = 'contract' and kd.date_type in ('renewal', 'expiry', 'notice_deadline') and kd.action_by is not null
       and kd.decided_at is null and kd.action_by >= p_today and gov.business_days_between(p_today, kd.action_by) <= 90
       and not exists (select 1 from gov.renewals r where r.key_date_id = kd.id)
  loop
    insert into gov.renewals (tenant_id, ref, key_date_id, agreement_id, engagement_id, supplier_id, title, key_date, action_by, owner_user)
    values (k.tenant_id, 'RN-' || lpad(nextval('gov.renewal_seq')::text, 4, '0'), k.id, k.agreement_id, k.eng,
            (select e.supplier_id from gov.engagements e where e.id = k.eng), coalesce(k.agreement_title, k.label), k.key_date, k.action_by, k.owner_user)
    returning id into rid;
    perform gov.draft_renewal_brief(rid);
    perform gov.notify(k.tenant_id, array['vendor_lead']::gov.member_role[], array[k.owner_user], 'renewal_brief',
      'Renewal brief ready: ' || coalesce(k.agreement_title, k.label), 'Decide before ' || to_char(k.action_by, 'DD Mon YYYY') || '.', '/app/renewals/' || rid);
    briefs := briefs + 1;
  end loop;
  -- Renegotiation unfinished at the action-by date.
  for k in select * from gov.renewals r where r.decision = 'renegotiate' and r.status = 'decided' and not r.negotiation_done
             and r.protective_choice is null and r.protective_requested_at is null and r.action_by <= p_today
  loop
    update gov.renewals set protective_requested_at = now() where id = k.id;
    perform gov.notify(k.tenant_id, array['vendor_lead']::gov.member_role[], null, 'renewal_protective_choice',
      'Negotiation unfinished: ' || k.title, 'Send a protective non-renewal notice or accept auto-renewal, and record why.', '/app/renewals/' || k.id, true);
    prot := prot + 1;
  end loop;
  -- Hypercare exit criteria: no critical exceptions for the set number of business days.
  for k in select * from gov.engagements e where e.hypercare_status = 'active' loop
    if not exists (select 1 from gov.exceptions x where x.engagement_id = k.id and x.severity = 'critical' and x.status not in ('closed', 'waived', 'resolved'))
       and gov.business_days_between(greatest(k.hypercare_started_on,
             coalesce((select max(x.created_at)::date from gov.exceptions x where x.engagement_id = k.id and x.severity = 'critical'), k.hypercare_started_on)),
           p_today) >= k.hypercare_business_days then
      perform set_config('gov.deciding', 'on', true);
      update gov.engagements set hypercare_status = 'met' where id = k.id;
      perform set_config('gov.deciding', 'off', true);
      perform gov.notify(k.tenant_id, null, array[k.owner_user], 'hypercare_met', 'Hypercare exit criteria met: ' || k.title, '', '/app/engagements/' || k.id);
      hc := hc + 1;
    end if;
  end loop;
  -- Expired risk acceptances return the risk to Open and tell the owner.
  for ra in select a.*, r.owner_user, r.title from gov.risk_acceptances a join gov.risks r on r.id = a.risk_id
             where a.status = 'approved' and a.review_date < p_today
  loop
    update gov.risk_acceptances set status = 'expired', expired_at = now() where id = ra.id;
    update gov.risks set status = 'open' where id = ra.risk_id and status = 'accepted';
    perform gov.notify(ra.tenant_id, array['risk_compliance']::gov.member_role[], array[ra.owner_user], 'risk_acceptance_expired',
      'Risk acceptance expired: ' || ra.title, 'The risk is open again. Review it, or ask for a new acceptance.', '/app/risks', true);
    expired := expired + 1;
  end loop;
  return jsonb_build_object('renewal_briefs', briefs, 'protective_choices', prot, 'hypercare_met', hc, 'risk_acceptances_expired', expired);
end;
$$;

-- Start a renewal from a key date now, rather than waiting for the 90-business-day job.
create function gov.start_renewal(p_key_date uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  k record;
  rid uuid;
begin
  select kd.*, (select e.id from gov.engagements e where e.agreement_id = kd.agreement_id order by e.status = 'active' desc limit 1) eng
    into k from gov.key_dates kd where kd.id = p_key_date and kd.source = 'contract';
  if k.id is null or not gov.is_member(k.tenant_id) then
    raise exception 'Key date not found' using errcode = 'no_data_found';
  end if;
  if not gov.can_manage_renewals(k.tenant_id) then
    raise exception 'Only an org admin, vendor lead, contract manager or procurement can start a renewal' using errcode = 'insufficient_privilege';
  end if;
  select id into rid from gov.renewals where key_date_id = k.id;
  if rid is not null then return rid; end if;
  insert into gov.renewals (tenant_id, ref, key_date_id, agreement_id, engagement_id, supplier_id, title, key_date, action_by, owner_user)
  values (k.tenant_id, 'RN-' || lpad(nextval('gov.renewal_seq')::text, 4, '0'), k.id, k.agreement_id, k.eng,
          (select e.supplier_id from gov.engagements e where e.id = k.eng), coalesce(k.agreement_title, k.label), k.key_date,
          coalesce(k.action_by, k.key_date), coalesce(k.owner_user, auth.uid()))
  returning id into rid;
  perform gov.draft_renewal_brief(rid);
  return rid;
end;
$$;

-- =============================================================================
-- P2.11 Full sourcing: evaluation, RFx, proposals and award
-- AI never selects, ranks for decision or awards; figures come from people's scores.
-- =============================================================================

create sequence gov.sourcing_seq;
create table gov.sourcing_events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  demand_id uuid references gov.demands (id) on delete set null,
  renewal_id uuid references gov.renewals (id) on delete set null,
  exit_plan_id uuid references gov.exit_plans (id) on delete set null,
  title text not null check (length(btrim(title)) between 3 and 200),
  kind text not null default 'rfp' check (kind in ('rfi', 'rfp', 'rfq')),
  status text not null default 'draft' check (status in ('draft', 'pending_publish', 'published', 'closed', 'evaluating', 'shortlist_pending',
    'shortlisted', 'award_pending', 'awarded', 'award_failed', 'cancelled')),
  response_state text check (response_state in ('none', 'single', 'single_approved', 'competitive')),
  deadline timestamptz,
  time_zone text not null default 'Europe/London',
  document jsonb not null default '{"sections": [], "questions": [], "pricing_schedule": []}'::jsonb,
  doc_version integer not null default 1,
  ai_drafted boolean not null default false,
  term_months integer not null default 12 check (term_months between 1 and 120),
  hours_per_day numeric(4, 2) not null default 8 check (hours_per_day > 0),
  owner_user uuid references auth.users (id),
  plan_locked boolean not null default false,
  approval_request_id uuid references gov.approval_requests (id),
  cancel_reason text,
  award_participant_id uuid,
  award_value numeric(14, 2),
  award_proposal_version integer,
  award_reason text,
  award_agreement_id uuid references gov.agreements (id) on delete set null,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
alter table gov.exit_plans add constraint exit_plans_sourcing_fk foreign key (sourcing_event_id) references gov.sourcing_events (id) on delete set null;

create table gov.evaluation_criteria (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  event_id uuid not null references gov.sourcing_events (id) on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 200),
  weight numeric(6, 2) not null default 0 check (weight between 0 and 100),
  pass_fail boolean not null default false,
  sort integer not null default 0
);

create table gov.evaluators (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  event_id uuid not null references gov.sourcing_events (id) on delete cascade,
  user_id uuid not null references auth.users (id),
  coi_declared_at timestamptz,
  coi_conflict boolean,
  coi_note text,
  removed boolean not null default false,
  removed_reason text,
  submitted_at timestamptz,
  unique (event_id, user_id)
);

create table gov.sourcing_participants (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  event_id uuid not null references gov.sourcing_events (id) on delete cascade,
  supplier_id uuid not null references gov.suppliers (id) on delete cascade,
  status text not null default 'invited' check (status in ('invited', 'excluded', 'withdrawn', 'responded', 'shortlisted', 'unsuccessful', 'awarded')),
  incumbent boolean not null default false,
  reason text,
  invited_at timestamptz not null default now(),
  unique (event_id, supplier_id)
);
alter table gov.sourcing_events add constraint sourcing_events_award_fk foreign key (award_participant_id) references gov.sourcing_participants (id) on delete set null;

create table gov.rfx_amendments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  event_id uuid not null references gov.sourcing_events (id) on delete cascade,
  version integer not null,
  summary text not null,
  old_deadline timestamptz,
  new_deadline timestamptz,
  forced boolean not null default false,
  issued_by uuid default auth.uid() references auth.users (id),
  issued_at timestamptz not null default now()
);

create table gov.rfx_questions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  event_id uuid not null references gov.sourcing_events (id) on delete cascade,
  participant_id uuid not null references gov.sourcing_participants (id) on delete cascade,
  question text not null check (length(btrim(question)) between 3 and 4000),
  answer_draft text,
  answer text,
  status text not null default 'asked' check (status in ('asked', 'approved')),
  approved_by uuid references auth.users (id),
  approved_at timestamptz,
  created_at timestamptz not null default now()
);

create table gov.proposals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  event_id uuid not null references gov.sourcing_events (id) on delete cascade,
  participant_id uuid not null references gov.sourcing_participants (id) on delete cascade,
  version integer not null default 1,
  submitted_at timestamptz not null default now(),
  submitted_side text not null default 'supplier' check (submitted_side in ('supplier', 'customer')),
  document_id uuid references gov.documents (id) on delete set null,
  answers jsonb not null default '{}'::jsonb,
  pricing jsonb not null default '[]'::jsonb,
  currency char(3) not null default 'GBP',
  term_months integer,
  commitments jsonb not null default '[]'::jsonb,
  assumptions jsonb not null default '[]'::jsonb,
  deviations jsonb not null default '[]'::jsonb,
  unique (participant_id, version)
);

create table gov.proposal_clarifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  proposal_id uuid not null references gov.proposals (id) on delete cascade,
  question text not null,
  due_date date not null,
  answer text,
  answered_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create table gov.evaluation_scores (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  event_id uuid not null references gov.sourcing_events (id) on delete cascade,
  evaluator_id uuid not null references gov.evaluators (id) on delete cascade,
  participant_id uuid not null references gov.sourcing_participants (id) on delete cascade,
  criterion_id uuid not null references gov.evaluation_criteria (id) on delete cascade,
  score integer not null check (score between 0 and 5),
  rationale text not null check (length(btrim(rationale)) >= 3),
  submitted boolean not null default false,
  created_at timestamptz not null default now(),
  unique (evaluator_id, participant_id, criterion_id)
);

create table gov.score_moderations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  event_id uuid not null references gov.sourcing_events (id) on delete cascade,
  participant_id uuid not null references gov.sourcing_participants (id) on delete cascade,
  criterion_id uuid not null references gov.evaluation_criteria (id) on delete cascade,
  score numeric(4, 2) not null check (score between 0 and 5),
  reason text not null check (length(btrim(reason)) >= 3),
  moderated_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  unique (participant_id, criterion_id)
);

create table gov.award_letters (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  event_id uuid not null references gov.sourcing_events (id) on delete cascade,
  participant_id uuid not null references gov.sourcing_participants (id) on delete cascade,
  kind text not null check (kind in ('successful', 'unsuccessful')),
  body text not null,
  status text not null default 'draft' check (status in ('draft', 'sent')),
  sent_at timestamptz,
  unique (event_id, participant_id)
);

create table gov.negotiation_rounds (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  event_id uuid not null references gov.sourcing_events (id) on delete cascade,
  participant_id uuid not null references gov.sourcing_participants (id) on delete cascade,
  round integer not null default 1,
  kind text not null check (kind in ('concession', 'bafo', 'playbook', 'note')),
  summary text not null check (length(btrim(summary)) >= 3),
  value numeric(14, 2),
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create function gov.can_run_sourcing(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'procurement']::gov.member_role[]);
$$;

-- The participant row for the caller's supplier organisation.
create function gov.my_participant(p_event uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select p.id from gov.sourcing_participants p join gov.suppliers s on s.id = p.supplier_id
   where p.event_id = p_event and s.supplier_tenant_id is not null and gov.is_member(s.supplier_tenant_id) and p.status <> 'excluded'
   limit 1;
$$;

create function gov.notify_participants(p_event uuid, p_kind text, p_title text, p_body text, p_only uuid default null)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  r record;
  n integer := 0;
begin
  for r in select distinct s.supplier_tenant_id t from gov.sourcing_participants p join gov.suppliers s on s.id = p.supplier_id
            where p.event_id = p_event and s.supplier_tenant_id is not null and p.status not in ('excluded', 'withdrawn')
              and (p_only is null or p.id = p_only)
  loop
    n := n + gov.notify(r.t, array['org_admin', 'vendor_lead']::gov.member_role[], null, p_kind, p_title, p_body, '/app/rfx/' || p_event, true);
  end loop;
  return n;
end;
$$;

-- M06-R01: the document is drafted from the approved requirements; people edit it.
create function gov.create_sourcing_event(p_tenant uuid, p_demand uuid, p_kind text, p_title text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  d gov.demands;
  eid uuid;
  doc jsonb;
begin
  if not gov.can_run_sourcing(p_tenant) then
    raise exception 'Only procurement or a vendor lead runs sourcing' using errcode = 'insufficient_privilege';
  end if;
  if p_demand is not null then
    select * into d from gov.demands where id = p_demand and tenant_id = p_tenant;
    if d.id is null then
      raise exception 'Demand not found' using errcode = 'no_data_found';
    end if;
  end if;
  doc := jsonb_build_object(
    'sections', jsonb_build_array(
      jsonb_build_object('title', 'Background', 'body', coalesce(nullif(d.description, ''), 'Describe the need.')),
      jsonb_build_object('title', 'Requirements', 'body', coalesce((select string_agg('- ' || r.text || case when r.hard then ' (mandatory)' else '' end, E'\n' order by r.kind, r.created_at)
                                                                     from gov.demand_requirements r where r.demand_id = d.id and r.confirmed), 'List the requirements.')),
      jsonb_build_object('title', 'How to respond', 'body', 'Answer every question, complete the pricing schedule and state any assumptions or deviations.')),
    'questions', coalesce((select jsonb_agg(jsonb_build_object('id', 'q' || row_number, 'text', 'How will you meet this requirement: ' || text, 'mandatory', hard))
                            from (select r.text, r.hard, row_number() over (order by r.kind, r.created_at) from gov.demand_requirements r
                                   where r.demand_id = d.id and r.confirmed and r.kind <> 'commercial') q), '[]'::jsonb),
    'pricing_schedule', jsonb_build_array(jsonb_build_object('item', 'Total price for the term', 'basis', 'fixed')));
  insert into gov.sourcing_events (tenant_id, ref, demand_id, renewal_id, exit_plan_id, title, kind, document, ai_drafted, owner_user)
  values (p_tenant, 'SE-' || lpad(nextval('gov.sourcing_seq')::text, 4, '0'), d.id, d.source_renewal_id, d.source_exit_plan_id,
          coalesce(nullif(btrim(p_title), ''), d.title), coalesce(p_kind, 'rfp'), doc, d.id is not null, auth.uid())
  returning id into eid;
  -- M24-R02: the incumbent invited or excluded, with the reason (from the re-sourcing demand).
  if d.incumbent_supplier_id is not null then
    insert into gov.sourcing_participants (tenant_id, event_id, supplier_id, status, incumbent, reason)
    values (p_tenant, eid, d.incumbent_supplier_id, case when d.incumbent_invited then 'invited' else 'excluded' end, true, d.incumbent_reason);
  end if;
  if d.source_exit_plan_id is not null then
    update gov.exit_plans set sourcing_event_id = eid where id = d.source_exit_plan_id;
  end if;
  return eid;
end;
$$;

create function gov.update_sourcing_event(p_event uuid, p_title text, p_kind text, p_document jsonb, p_deadline timestamptz,
  p_time_zone text default null, p_term_months integer default null, p_hours_per_day numeric default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  if ev.id is null or not gov.can_run_sourcing(ev.tenant_id) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if ev.status <> 'draft' then
    raise exception 'After publication, change the document with an amendment' using errcode = 'check_violation';
  end if;
  if p_time_zone is not null and not exists (select 1 from pg_catalog.pg_timezone_names where name = p_time_zone) then
    raise exception 'Unknown time zone' using errcode = 'check_violation';
  end if;
  update gov.sourcing_events set title = coalesce(nullif(btrim(p_title), ''), title), kind = coalesce(p_kind, kind),
         document = coalesce(p_document, document), deadline = coalesce(p_deadline, deadline), time_zone = coalesce(p_time_zone, time_zone),
         term_months = coalesce(p_term_months, term_months), hours_per_day = coalesce(p_hours_per_day, hours_per_day),
         ai_drafted = ai_drafted and p_document is null
   where id = ev.id;
end;
$$;

-- M05-R01: weights total exactly 100; pass/fail criteria allowed; locked once scoring starts.
create function gov.set_evaluation_plan(p_event uuid, p_criteria jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
  total numeric;
  c jsonb;
  i integer := 0;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  if ev.id is null or not gov.can_run_sourcing(ev.tenant_id) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if ev.plan_locked then
    raise exception 'The evaluation plan is locked once the first score is submitted' using errcode = 'check_violation';
  end if;
  if jsonb_typeof(p_criteria) <> 'array' or jsonb_array_length(p_criteria) = 0 then
    raise exception 'Add at least one criterion' using errcode = 'check_violation';
  end if;
  select coalesce(sum((x ->> 'weight')::numeric), 0) into total from jsonb_array_elements(p_criteria) x where not coalesce((x ->> 'pass_fail')::boolean, false);
  if total <> 100 then
    raise exception 'Weights must total exactly 100 (they total %)', trim(to_char(total, 'FM99990.##')) using errcode = 'check_violation';
  end if;
  delete from gov.evaluation_criteria where event_id = ev.id;
  for c in select * from jsonb_array_elements(p_criteria) loop
    insert into gov.evaluation_criteria (tenant_id, event_id, name, weight, pass_fail, sort)
    values (ev.tenant_id, ev.id, btrim(c ->> 'name'), case when coalesce((c ->> 'pass_fail')::boolean, false) then 0 else (c ->> 'weight')::numeric end,
            coalesce((c ->> 'pass_fail')::boolean, false), i);
    i := i + 1;
  end loop;
  return i;
end;
$$;

create function gov.set_evaluators(p_event uuid, p_users uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  if ev.id is null or not gov.can_run_sourcing(ev.tenant_id) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if exists (select 1 from unnest(p_users) u where not exists (select 1 from gov.memberships m where m.tenant_id = ev.tenant_id and m.user_id = u)) then
    raise exception 'Evaluators must be members of this organisation' using errcode = 'foreign_key_violation';
  end if;
  if exists (select 1 from gov.evaluators v where v.event_id = ev.id and v.submitted_at is not null and not (v.user_id = any (p_users)) and not v.removed) then
    raise exception 'An evaluator who has submitted scores cannot be dropped' using errcode = 'check_violation';
  end if;
  delete from gov.evaluators v where v.event_id = ev.id and not (v.user_id = any (p_users)) and v.submitted_at is null;
  insert into gov.evaluators (tenant_id, event_id, user_id) select ev.tenant_id, ev.id, u from unnest(p_users) u on conflict (event_id, user_id) do nothing;
  perform gov.notify(ev.tenant_id, null, p_users, 'evaluator_named', 'You are an evaluator on ' || ev.ref || ' ' || ev.title,
    'Declare any conflict of interest before you score.', '/app/sourcing/' || ev.id);
end;
$$;

-- An evaluator with a conflict is removed before scoring and replaced.
create function gov.declare_coi(p_event uuid, p_conflict boolean, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v gov.evaluators;
  ev gov.sourcing_events;
begin
  select * into v from gov.evaluators where event_id = p_event and user_id = auth.uid() for update;
  select * into ev from gov.sourcing_events where id = p_event;
  if v.id is null then
    raise exception 'You are not an evaluator on this event' using errcode = 'insufficient_privilege';
  end if;
  if p_conflict and coalesce(btrim(p_note), '') = '' then
    raise exception 'Describe the conflict' using errcode = 'check_violation';
  end if;
  if p_conflict and v.submitted_at is not null then
    raise exception 'You have already submitted scores; tell the event owner' using errcode = 'check_violation';
  end if;
  update gov.evaluators set coi_declared_at = now(), coi_conflict = p_conflict, coi_note = nullif(btrim(p_note), ''),
         removed = p_conflict, removed_reason = case when p_conflict then 'Conflict of interest: ' || btrim(p_note) end
   where id = v.id;
  if p_conflict then
    delete from gov.evaluation_scores where evaluator_id = v.id;
    perform gov.notify(ev.tenant_id, null, array[ev.owner_user], 'evaluator_conflict', 'An evaluator declared a conflict on ' || ev.ref,
      'They were removed before scoring. Name a replacement.', '/app/sourcing/' || ev.id, true);
  end if;
end;
$$;

create function gov.invite_participant(p_event uuid, p_supplier uuid, p_invite boolean default true, p_reason text default null, p_incumbent boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
  s gov.suppliers;
  pid uuid;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  select * into s from gov.suppliers where id = p_supplier;
  if ev.id is null or not gov.can_run_sourcing(ev.tenant_id) or s.tenant_id is distinct from ev.tenant_id then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if ev.status not in ('draft', 'pending_publish', 'published') then
    raise exception 'Invitations close when submissions close' using errcode = 'check_violation';
  end if;
  if s.control_status = 'suspended' then
    raise exception 'The supplier is suspended after an incident' using errcode = 'check_violation';
  end if;
  if not p_invite and coalesce(btrim(p_reason), '') = '' then
    raise exception 'Record why the supplier is excluded' using errcode = 'check_violation';
  end if;
  insert into gov.sourcing_participants (tenant_id, event_id, supplier_id, status, incumbent, reason)
  values (ev.tenant_id, ev.id, s.id, case when p_invite then 'invited' else 'excluded' end, p_incumbent, nullif(btrim(p_reason), ''))
  on conflict (event_id, supplier_id) do update set status = excluded.status, reason = coalesce(excluded.reason, gov.sourcing_participants.reason),
     incumbent = gov.sourcing_participants.incumbent or excluded.incumbent
  returning id into pid;
  if p_invite and ev.status = 'published' then
    perform gov.notify_participants(ev.id, 'rfx_invited', 'You are invited to respond: ' || ev.title, 'Responses close ' ||
      to_char(ev.deadline at time zone ev.time_zone, 'DD Mon YYYY HH24:MI') || ' (' || ev.time_zone || ').', pid);
  end if;
  return pid;
end;
$$;

-- M06-R02: invited suppliers only; publishing is external and needs approval.
create function gov.request_rfx_publish(p_event uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
  req uuid;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  if ev.id is null or not gov.can_run_sourcing(ev.tenant_id) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if ev.status <> 'draft' then
    raise exception 'This event is already %', replace(ev.status, '_', ' ') using errcode = 'check_violation';
  end if;
  if ev.deadline is null or ev.deadline <= gov.now() + interval '1 day' then
    raise exception 'Set a deadline at least a day away' using errcode = 'check_violation';
  end if;
  if (select coalesce(sum(weight), 0) from gov.evaluation_criteria where event_id = ev.id and not pass_fail) <> 100 then
    raise exception 'Set the evaluation plan first (weights totalling 100)' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from gov.evaluators where event_id = ev.id and not removed) then
    raise exception 'Name at least one evaluator' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from gov.sourcing_participants where event_id = ev.id and status = 'invited') then
    raise exception 'Invite at least one supplier' using errcode = 'check_violation';
  end if;
  insert into gov.approval_requests (tenant_id, action_type, title, payload, requested_by, entity, entity_id, levels)
  values (ev.tenant_id, 'rfx_publish', 'Publish ' || upper(ev.kind) || ' ' || ev.ref || ': ' || left(ev.title, 120),
          jsonb_build_object('deadline', ev.deadline, 'time_zone', ev.time_zone, 'invited',
            (select jsonb_agg(s.name) from gov.sourcing_participants p join gov.suppliers s on s.id = p.supplier_id where p.event_id = ev.id and p.status = 'invited')),
          auth.uid(), 'rfx_publish', ev.id, array['vendor_lead']::gov.member_role[])
  returning id into req;
  update gov.sourcing_events set status = 'pending_publish', approval_request_id = req where id = ev.id;
  return req;
end;
$$;

-- M06-R04: amendments versioned; within 3 business days of the deadline a new deadline is forced.
create function gov.issue_amendment(p_event uuid, p_summary text, p_document jsonb default null, p_new_deadline timestamptz default null)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
  today_local date;
  min_deadline timestamptz;
  nd timestamptz;
  forced boolean := false;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  if ev.id is null or not gov.can_run_sourcing(ev.tenant_id) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if ev.status <> 'published' then
    raise exception 'Amendments are issued while the event is open' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_summary), '') = '' then
    raise exception 'Summarise the amendment' using errcode = 'check_violation';
  end if;
  today_local := (gov.now() at time zone ev.time_zone)::date;
  nd := coalesce(p_new_deadline, ev.deadline);
  if gov.business_days_between(today_local, (ev.deadline at time zone ev.time_zone)::date) < 3 then
    min_deadline := (gov.add_business_days(today_local, 3) + (ev.deadline at time zone ev.time_zone)::time) at time zone ev.time_zone;
    if nd < min_deadline then
      nd := min_deadline;
      forced := true;
    end if;
  end if;
  insert into gov.rfx_amendments (tenant_id, event_id, version, summary, old_deadline, new_deadline, forced)
  values (ev.tenant_id, ev.id, ev.doc_version + 1, btrim(p_summary), ev.deadline, nd, forced);
  update gov.sourcing_events set doc_version = doc_version + 1, document = coalesce(p_document, document), deadline = nd where id = ev.id;
  perform gov.notify_participants(ev.id, 'rfx_amended', 'Amendment ' || (ev.doc_version + 1) || ' to ' || ev.title,
    btrim(p_summary) || case when nd <> ev.deadline then ' Responses now close ' || to_char(nd at time zone ev.time_zone, 'DD Mon YYYY HH24:MI') || ' (' || ev.time_zone || ').' else '' end);
  return nd;
end;
$$;

-- M06-R03: supplier questions are anonymised; answers approved and sent to every participant.
create function gov.ask_rfx_question(p_event uuid, p_question text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
  pid uuid := gov.my_participant(p_event);
  qid uuid;
begin
  select * into ev from gov.sourcing_events where id = p_event;
  if pid is null or ev.status <> 'published' then
    raise exception 'Questions are open while the event is published' using errcode = 'insufficient_privilege';
  end if;
  insert into gov.rfx_questions (tenant_id, event_id, participant_id, question, answer_draft)
  values (ev.tenant_id, ev.id, pid, btrim(p_question),
          'Thank you for your question. ' || coalesce((select 'Please see section "' || (s ->> 'title') || '". ' from jsonb_array_elements(ev.document -> 'sections') s
                                                       where position(lower(split_part(btrim(p_question), ' ', 1)) in lower(s ->> 'body')) > 0 limit 1), ''))
  returning id into qid;
  perform gov.notify(ev.tenant_id, null, array[ev.owner_user], 'rfx_question', 'New clarification question on ' || ev.ref, left(btrim(p_question), 200), '/app/sourcing/' || ev.id);
  return qid;
end;
$$;

create function gov.approve_rfx_answer(p_question uuid, p_answer text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  q gov.rfx_questions;
begin
  select * into q from gov.rfx_questions where id = p_question for update;
  if q.id is null or not gov.can_run_sourcing(q.tenant_id) then
    raise exception 'Question not found' using errcode = 'no_data_found';
  end if;
  if coalesce(btrim(p_answer), '') = '' then
    raise exception 'Write the answer' using errcode = 'check_violation';
  end if;
  update gov.rfx_questions set answer = btrim(p_answer), status = 'approved', approved_by = auth.uid(), approved_at = now() where id = q.id;
  perform gov.notify_participants(q.event_id, 'rfx_answer', 'Clarification answered', 'Q: ' || left(q.question, 300) || E'\nA: ' || left(btrim(p_answer), 600));
end;
$$;

-- Every participant sees all approved answers, never who asked.
create function gov.rfx_questions_for(p_event uuid)
returns table (id uuid, question text, answer text, status text, mine boolean, created_at timestamptz, approved_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select q.id, q.question, q.answer, q.status, q.participant_id = gov.my_participant(p_event), q.created_at, q.approved_at
    from gov.rfx_questions q
   where q.event_id = p_event and gov.my_participant(p_event) is not null
     and (q.status = 'approved' or q.participant_id = gov.my_participant(p_event))
   order by q.created_at;
$$;

-- M07-R04: the supplier sees missing mandatory answers before submitting.
create function gov.proposal_precheck(p_event uuid, p_answers jsonb, p_pricing jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'missing_answers', coalesce((select jsonb_agg(jsonb_build_object('id', q ->> 'id', 'text', q ->> 'text'))
        from gov.sourcing_events ev, jsonb_array_elements(ev.document -> 'questions') q
       where ev.id = p_event and coalesce((q ->> 'mandatory')::boolean, false)
         and coalesce(btrim(p_answers ->> (q ->> 'id')), '') = ''), '[]'::jsonb),
    'pricing_missing', coalesce(jsonb_array_length(p_pricing), 0) = 0);
$$;

-- M06-R05: submissions lock at the deadline.
create function gov.submit_proposal(p_event uuid, p_answers jsonb, p_pricing jsonb, p_currency text default 'GBP', p_term_months integer default null,
  p_document uuid default null, p_assumptions jsonb default '[]', p_deviations jsonb default '[]', p_commitments jsonb default '[]')
returns integer language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
  pid uuid := gov.my_participant(p_event);
  pre jsonb;
  v integer;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  if pid is null then
    raise exception 'You are not invited to this event' using errcode = 'insufficient_privilege';
  end if;
  if ev.status <> 'published' or gov.now() > ev.deadline then
    raise exception 'Submissions closed at % (%)', to_char(ev.deadline at time zone ev.time_zone, 'DD Mon YYYY HH24:MI'), ev.time_zone using errcode = 'check_violation';
  end if;
  if (select status from gov.sourcing_participants where id = pid) = 'withdrawn' then
    raise exception 'You withdrew from this event' using errcode = 'check_violation';
  end if;
  pre := gov.proposal_precheck(p_event, p_answers, p_pricing);
  if jsonb_array_length(pre -> 'missing_answers') > 0 or (pre ->> 'pricing_missing')::boolean then
    raise exception 'Answer every mandatory question and complete the pricing before submitting' using errcode = 'check_violation';
  end if;
  select coalesce(max(version), 0) + 1 into v from gov.proposals where participant_id = pid;
  insert into gov.proposals (tenant_id, event_id, participant_id, version, submitted_side, document_id, answers, pricing, currency, term_months,
                             assumptions, deviations, commitments)
  values (ev.tenant_id, ev.id, pid, v, 'supplier', p_document, coalesce(p_answers, '{}'),
          (select jsonb_agg(x || jsonb_build_object('confidence', 1, 'confirmed', true)) from jsonb_array_elements(p_pricing) x),
          upper(coalesce(p_currency, 'GBP')), coalesce(p_term_months, ev.term_months), coalesce(p_assumptions, '[]'), coalesce(p_deviations, '[]'), coalesce(p_commitments, '[]'));
  update gov.sourcing_participants set status = 'responded' where id = pid and status = 'invited';
  return v;
end;
$$;

-- M07-R01/R02: a proposal received outside the portal, extracted with confidence; prices below 0.80 must be confirmed.
create function gov.record_proposal(p_participant uuid, p_document uuid, p_pricing jsonb, p_currency text, p_term_months integer,
  p_assumptions jsonb default '[]', p_deviations jsonb default '[]', p_commitments jsonb default '[]')
returns integer language plpgsql security definer set search_path = '' as $$
declare
  p gov.sourcing_participants;
  ev gov.sourcing_events;
  v integer;
begin
  select * into p from gov.sourcing_participants where id = p_participant;
  select * into ev from gov.sourcing_events where id = p.event_id;
  if p.id is null or not gov.can_run_sourcing(p.tenant_id) then
    raise exception 'Participant not found' using errcode = 'no_data_found';
  end if;
  if ev.status not in ('published', 'closed', 'evaluating') or (ev.status = 'published' and gov.now() > ev.deadline) then
    raise exception 'Submissions are closed' using errcode = 'check_violation';
  end if;
  select coalesce(max(version), 0) + 1 into v from gov.proposals where participant_id = p.id;
  insert into gov.proposals (tenant_id, event_id, participant_id, version, submitted_side, document_id, pricing, currency, term_months, assumptions, deviations, commitments)
  values (p.tenant_id, p.event_id, p.id, v, 'customer', p_document,
          (select coalesce(jsonb_agg(x || jsonb_build_object('confirmed', coalesce((x ->> 'confidence')::numeric, 0) >= 0.80)), '[]') from jsonb_array_elements(p_pricing) x),
          upper(coalesce(p_currency, 'GBP')), coalesce(p_term_months, ev.term_months), coalesce(p_assumptions, '[]'), coalesce(p_deviations, '[]'), coalesce(p_commitments, '[]'));
  update gov.sourcing_participants set status = 'responded' where id = p.id and status = 'invited';
  return v;
end;
$$;

create function gov.confirm_proposal_price(p_proposal uuid, p_index integer, p_amount numeric)
returns void language plpgsql security definer set search_path = '' as $$
declare
  pr gov.proposals;
begin
  select * into pr from gov.proposals where id = p_proposal for update;
  if pr.id is null or not gov.can_run_sourcing(pr.tenant_id) then
    raise exception 'Proposal not found' using errcode = 'no_data_found';
  end if;
  if p_index < 0 or p_index >= jsonb_array_length(pr.pricing) then
    raise exception 'No such price' using errcode = 'check_violation';
  end if;
  update gov.proposals set pricing = jsonb_set(pricing, array[p_index::text],
         (pricing -> p_index) || jsonb_build_object('amount', coalesce(p_amount, (pricing -> p_index ->> 'amount')::numeric), 'confirmed', true, 'confirmed_by', auth.uid()))
   where id = pr.id;
end;
$$;

create function gov.request_proposal_clarification(p_proposal uuid, p_question text, p_due date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  pr gov.proposals;
  cid uuid;
begin
  select * into pr from gov.proposals where id = p_proposal;
  if pr.id is null or not gov.can_run_sourcing(pr.tenant_id) then
    raise exception 'Proposal not found' using errcode = 'no_data_found';
  end if;
  if coalesce(btrim(p_question), '') = '' or p_due is null or p_due < gov.today() then
    raise exception 'Ask the question and set a deadline' using errcode = 'check_violation';
  end if;
  insert into gov.proposal_clarifications (tenant_id, proposal_id, question, due_date) values (pr.tenant_id, pr.id, btrim(p_question), p_due) returning id into cid;
  perform gov.notify_participants(pr.event_id, 'proposal_clarification', 'Clarification requested on your proposal',
    left(btrim(p_question), 400) || ' Reply by ' || to_char(p_due, 'DD Mon YYYY') || '.', pr.participant_id);
  return cid;
end;
$$;

create function gov.answer_proposal_clarification(p_clarification uuid, p_answer text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c gov.proposal_clarifications;
  pr gov.proposals;
begin
  select * into c from gov.proposal_clarifications where id = p_clarification for update;
  select * into pr from gov.proposals where id = c.proposal_id;
  if c.id is null or gov.my_participant(pr.event_id) is distinct from pr.participant_id then
    raise exception 'Clarification not found' using errcode = 'no_data_found';
  end if;
  update gov.proposal_clarifications set answer = btrim(p_answer), answered_at = now() where id = c.id;
end;
$$;

-- Late submissions refused unless the owner reopens for every participant.
create function gov.reopen_submissions(p_event uuid, p_deadline timestamptz, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  if ev.id is null or not gov.can_run_sourcing(ev.tenant_id) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if ev.status not in ('published', 'closed') then
    raise exception 'Only an open or closed event can be reopened' using errcode = 'check_violation';
  end if;
  if p_deadline is null or p_deadline <= gov.now() or coalesce(btrim(p_reason), '') = '' then
    raise exception 'Set a new deadline in the future and give the reason' using errcode = 'check_violation';
  end if;
  insert into gov.rfx_amendments (tenant_id, event_id, version, summary, old_deadline, new_deadline)
  values (ev.tenant_id, ev.id, ev.doc_version, 'Submissions reopened for every participant: ' || btrim(p_reason), ev.deadline, p_deadline);
  update gov.sourcing_events set status = 'published', response_state = null, deadline = p_deadline where id = ev.id;
  perform gov.notify_participants(ev.id, 'rfx_reopened', 'Submissions reopened: ' || ev.title,
    btrim(p_reason) || ' Responses now close ' || to_char(p_deadline at time zone ev.time_zone, 'DD Mon YYYY HH24:MI') || ' (' || ev.time_zone || ').');
end;
$$;

-- M06-R06: zero responses → extend, re-invite or cancel; one response → approval to continue.
create function gov.close_submissions(p_event uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
  n integer;
  st text;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  if ev.id is null or (auth.uid() is not null and not gov.can_run_sourcing(ev.tenant_id)) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if ev.status <> 'published' then
    raise exception 'The event is not open' using errcode = 'check_violation';
  end if;
  if gov.now() < ev.deadline then
    raise exception 'Submissions close at the deadline' using errcode = 'check_violation';
  end if;
  select count(*) into n from gov.sourcing_participants where event_id = ev.id and status = 'responded';
  st := case when n = 0 then 'none' when n = 1 then 'single' else 'competitive' end;
  update gov.sourcing_events set status = case when n >= 2 then 'evaluating' else 'closed' end, response_state = st where id = ev.id;
  if n = 1 then
    insert into gov.approval_requests (tenant_id, action_type, title, payload, requested_by, entity, entity_id, levels)
    values (ev.tenant_id, 'other', 'Continue ' || ev.ref || ' with a single response', jsonb_build_object('warning', 'Competition is not shown: only one supplier responded.'),
            coalesce(auth.uid(), ev.owner_user), 'single_response', ev.id, array['vendor_lead']::gov.member_role[]);
  end if;
  perform gov.notify(ev.tenant_id, null, array[ev.owner_user], 'rfx_closed', ev.ref || ' closed with ' || n || ' response' || case when n = 1 then '' else 's' end,
    case n when 0 then 'Extend the deadline, invite more suppliers, or cancel.' when 1 then 'Competition is not shown; continuing needs approval.' else 'Evaluation can start.' end,
    '/app/sourcing/' || ev.id);
  return st;
end;
$$;

create function gov.cancel_sourcing(p_event uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  if ev.id is null or not gov.can_run_sourcing(ev.tenant_id) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if ev.status in ('awarded', 'cancelled') then
    raise exception 'This event is %', ev.status using errcode = 'check_violation';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Participants are told the reason; write it' using errcode = 'check_violation';
  end if;
  perform gov.notify_participants(ev.id, 'rfx_cancelled', ev.title || ' has been cancelled', btrim(p_reason));
  update gov.sourcing_events set status = 'cancelled', cancel_reason = btrim(p_reason) where id = ev.id;
end;
$$;

-- A supplier withdraws; after the shortlist, the remaining shortlist is approved again.
create function gov.withdraw_participant(p_participant uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  p gov.sourcing_participants;
  ev gov.sourcing_events;
begin
  select * into p from gov.sourcing_participants where id = p_participant for update;
  select * into ev from gov.sourcing_events where id = p.event_id for update;
  if p.id is null or not (gov.can_run_sourcing(p.tenant_id) or gov.my_participant(p.event_id) = p.id) then
    raise exception 'Participant not found' using errcode = 'no_data_found';
  end if;
  update gov.sourcing_participants set status = 'withdrawn', reason = coalesce(nullif(btrim(p_reason), ''), reason) where id = p.id;
  if p.status = 'shortlisted' and ev.status in ('shortlisted', 'shortlist_pending') then
    update gov.sourcing_events set status = 'evaluating' where id = ev.id;
    perform gov.notify(ev.tenant_id, array['procurement', 'vendor_lead']::gov.member_role[], array[ev.owner_user], 'shortlist_reapproval',
      'A shortlisted supplier withdrew from ' || ev.ref, 'Approve the remaining shortlist again.', '/app/sourcing/' || ev.id, true);
  end if;
end;
$$;

-- M05-R02: each evaluator scores 0–5 per criterion with a rationale.
create function gov.submit_scores(p_event uuid, p_scores jsonb, p_final boolean default true)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
  v gov.evaluators;
  s jsonb;
  n integer := 0;
begin
  select * into ev from gov.sourcing_events where id = p_event;
  select * into v from gov.evaluators where event_id = p_event and user_id = auth.uid() for update;
  if v.id is null or v.removed then
    raise exception 'You are not an evaluator on this event' using errcode = 'insufficient_privilege';
  end if;
  if v.coi_declared_at is null then
    raise exception 'Declare any conflict of interest before scoring' using errcode = 'check_violation';
  end if;
  if ev.status not in ('evaluating', 'closed') or (ev.status = 'closed' and ev.response_state <> 'single_approved') then
    raise exception 'Scoring opens when submissions close' using errcode = 'check_violation';
  end if;
  if v.submitted_at is not null then
    raise exception 'Your scores are submitted' using errcode = 'check_violation';
  end if;
  for s in select * from jsonb_array_elements(p_scores) loop
    if not exists (select 1 from gov.sourcing_participants p where p.id = (s ->> 'participant')::uuid and p.event_id = ev.id and p.status in ('responded', 'shortlisted'))
       or not exists (select 1 from gov.evaluation_criteria c where c.id = (s ->> 'criterion')::uuid and c.event_id = ev.id) then
      raise exception 'Unknown participant or criterion' using errcode = 'foreign_key_violation';
    end if;
    insert into gov.evaluation_scores (tenant_id, event_id, evaluator_id, participant_id, criterion_id, score, rationale)
    values (ev.tenant_id, ev.id, v.id, (s ->> 'participant')::uuid, (s ->> 'criterion')::uuid, (s ->> 'score')::integer, btrim(s ->> 'rationale'))
    on conflict (evaluator_id, participant_id, criterion_id) do update set score = excluded.score, rationale = excluded.rationale;
    n := n + 1;
  end loop;
  if p_final then
    if exists (select 1 from gov.sourcing_participants p cross join gov.evaluation_criteria c
                where p.event_id = ev.id and c.event_id = ev.id and p.status in ('responded', 'shortlisted')
                  and not exists (select 1 from gov.evaluation_scores x where x.evaluator_id = v.id and x.participant_id = p.id and x.criterion_id = c.id)) then
      raise exception 'Score every supplier on every criterion before submitting' using errcode = 'check_violation';
    end if;
    update gov.evaluation_scores set submitted = true where evaluator_id = v.id;
    update gov.evaluators set submitted_at = now() where id = v.id;
    update gov.sourcing_events set plan_locked = true where id = ev.id;
  end if;
  return n;
end;
$$;

create function gov.scores_released(p_event uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from gov.evaluators v where v.event_id = p_event and not v.removed)
     and not exists (select 1 from gov.evaluators v where v.event_id = p_event and not v.removed and v.submitted_at is null);
$$;

-- M05-R03: moderation where evaluators differ by more than 2 points.
create function gov.moderation_needed(p_event uuid)
returns table (participant_id uuid, criterion_id uuid, low integer, high integer, scores integer[], moderated boolean)
language sql stable security definer set search_path = '' as $$
  select s.participant_id, s.criterion_id, min(s.score), max(s.score), array_agg(s.score order by s.score),
         exists (select 1 from gov.score_moderations m where m.participant_id = s.participant_id and m.criterion_id = s.criterion_id)
    from gov.evaluation_scores s join gov.evaluators v on v.id = s.evaluator_id
   where s.event_id = p_event and s.submitted and not v.removed
     and exists (select 1 from gov.sourcing_events ev where ev.id = p_event and gov.is_member(ev.tenant_id))
   group by s.participant_id, s.criterion_id
  having max(s.score) - min(s.score) > 2;
$$;

create function gov.moderate_score(p_event uuid, p_participant uuid, p_criterion uuid, p_score numeric, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
begin
  select * into ev from gov.sourcing_events where id = p_event;
  if ev.id is null or not gov.has_role(ev.tenant_id, array['procurement', 'org_admin']::gov.member_role[]) then
    raise exception 'Procurement moderates scores' using errcode = 'insufficient_privilege';
  end if;
  if not gov.scores_released(ev.id) then
    raise exception 'Every evaluator must submit before moderation' using errcode = 'check_violation';
  end if;
  if coalesce(length(btrim(p_reason)), 0) < 3 then
    raise exception 'Record the reason for the moderated score' using errcode = 'check_violation';
  end if;
  insert into gov.score_moderations (tenant_id, event_id, participant_id, criterion_id, score, reason)
  values (ev.tenant_id, ev.id, p_participant, p_criterion, p_score, btrim(p_reason))
  on conflict (participant_id, criterion_id) do update set score = excluded.score, reason = excluded.reason, moderated_by = auth.uid(), created_at = now();
end;
$$;

-- Weighted results from people's scores (moderated score where there is one, else the mean).
create function gov.evaluation_results(p_event uuid)
returns table (participant_id uuid, supplier text, status text, weighted_score numeric, passed boolean, moderation_outstanding integer,
               pricing_confirmed boolean, latest_version integer)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
declare
  ev gov.sourcing_events;
begin
  select * into ev from gov.sourcing_events where id = p_event;
  if ev.id is null or not gov.is_member(ev.tenant_id) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  return query
  with per as (
    select s.participant_id, s.criterion_id,
           coalesce((select m.score from gov.score_moderations m where m.participant_id = s.participant_id and m.criterion_id = s.criterion_id), avg(s.score)) sc
      from gov.evaluation_scores s join gov.evaluators v on v.id = s.evaluator_id
     where s.event_id = ev.id and s.submitted and not v.removed
     group by s.participant_id, s.criterion_id
  )
  select p.id, sup.name, p.status,
         case when gov.scores_released(ev.id) then round(sum(case when not c.pass_fail then c.weight * per.sc / 5 else 0 end), 1) end,
         case when gov.scores_released(ev.id) then bool_and(case when c.pass_fail then per.sc >= 3 else true end) end,
         (select count(*)::integer from gov.moderation_needed(ev.id) mn where mn.participant_id = p.id and not mn.moderated),
         coalesce((select bool_and(coalesce((x ->> 'confirmed')::boolean, false)) from gov.proposals pr, jsonb_array_elements(pr.pricing) x
                    where pr.participant_id = p.id and pr.version = (select max(version) from gov.proposals z where z.participant_id = p.id)), false),
         (select max(version) from gov.proposals z where z.participant_id = p.id)
    from gov.sourcing_participants p
    join gov.suppliers sup on sup.id = p.supplier_id
    left join per on per.participant_id = p.id
    left join gov.evaluation_criteria c on c.id = per.criterion_id
   where p.event_id = ev.id and p.status in ('responded', 'shortlisted', 'awarded', 'unsuccessful', 'withdrawn')
   group by p.id, sup.name, p.status
   order by sup.name;
end;
$$;

-- M05-R04: commercial comparison on one basis, with every assumption stated; unconfirmed prices flagged.
create function gov.commercial_comparison(p_event uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
begin
  select * into ev from gov.sourcing_events where id = p_event;
  if ev.id is null or not gov.is_member(ev.tenant_id) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  return jsonb_build_object(
    'assumptions', jsonb_build_array(
      'Figures are converted to GBP at the Bank of England rate (ECB as fallback) on ' || to_char(gov.today(), 'DD Mon YYYY') || '.',
      'Monthly prices are multiplied by the ' || ev.term_months || '-month term.',
      'Hourly rates are converted to day rates at ' || trim(to_char(ev.hours_per_day, 'FM90.##')) || ' hours per day.',
      'Volumes are those stated in each proposal''s pricing lines.',
      'Proposals quoting a different term are scaled to the ' || ev.term_months || '-month term.'),
    'suppliers', coalesce((select jsonb_agg(row_to_json(z)::jsonb order by z.supplier) from (
      select p.id participant_id, s.name supplier, pr.version, pr.currency, pr.term_months,
             round(sum(gov.fx_to(
               (x ->> 'amount')::numeric * coalesce((x ->> 'quantity')::numeric, 1) *
               case coalesce(x ->> 'basis', 'fixed')
                 when 'monthly' then ev.term_months
                 when 'hourly' then ev.hours_per_day
                 when 'fixed' then ev.term_months::numeric / nullif(coalesce(pr.term_months, ev.term_months), 0)
                 else 1 end,
               pr.currency, 'GBP', gov.today())), 2) as term_value_gbp,
             bool_and(coalesce((x ->> 'confirmed')::boolean, false)) as pricing_confirmed,
             case when bool_and(coalesce((x ->> 'confirmed')::boolean, false)) then null else 'pricing not confirmed' end as flag,
             jsonb_array_length(pr.assumptions) assumptions, jsonb_array_length(pr.deviations) deviations
        from gov.sourcing_participants p join gov.suppliers s on s.id = p.supplier_id
        join gov.proposals pr on pr.participant_id = p.id and pr.version = (select max(version) from gov.proposals q where q.participant_id = p.id)
        cross join lateral jsonb_array_elements(pr.pricing) x
       where p.event_id = ev.id and p.status not in ('excluded', 'withdrawn')
       group by p.id, s.name, pr.version, pr.currency, pr.term_months, pr.assumptions, pr.deviations) z), '[]'::jsonb));
end;
$$;

-- M05-R05: shortlist approval with a conflict-of-interest declaration from every evaluator.
create function gov.request_shortlist(p_event uuid, p_participants uuid[], p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
  req uuid;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  if ev.id is null or not gov.can_run_sourcing(ev.tenant_id) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if ev.status not in ('evaluating', 'shortlisted') and not (ev.status = 'closed' and ev.response_state = 'single_approved') then
    raise exception 'Shortlist after submissions close' using errcode = 'check_violation';
  end if;
  if exists (select 1 from gov.evaluators v where v.event_id = ev.id and not v.removed and v.coi_declared_at is null) then
    raise exception 'Every evaluator must declare any conflict of interest first' using errcode = 'check_violation';
  end if;
  if cardinality(p_participants) = 0 or exists (select 1 from unnest(p_participants) u
      where not exists (select 1 from gov.sourcing_participants p where p.id = u and p.event_id = ev.id and p.status in ('responded', 'shortlisted'))) then
    raise exception 'Choose suppliers that responded' using errcode = 'check_violation';
  end if;
  insert into gov.approval_requests (tenant_id, action_type, title, payload, requested_by, entity, entity_id, levels)
  values (ev.tenant_id, 'shortlist', 'Shortlist for ' || ev.ref || ': ' || left(ev.title, 120),
          jsonb_build_object('participants', to_jsonb(p_participants), 'reason', btrim(coalesce(p_reason, '')),
            'suppliers', (select jsonb_agg(s.name) from gov.sourcing_participants p join gov.suppliers s on s.id = p.supplier_id where p.id = any (p_participants)),
            'coi', (select jsonb_agg(jsonb_build_object('evaluator', v.user_id, 'conflict', v.coi_conflict)) from gov.evaluators v where v.event_id = ev.id)),
          auth.uid(), 'shortlist', ev.id, array['vendor_lead']::gov.member_role[])
  returning id into req;
  update gov.sourcing_events set status = 'shortlist_pending', approval_request_id = req where id = ev.id;
  return req;
end;
$$;

-- M08-R01/R02: the recommendation needs a moderated evaluation, the full-term value and the proposal version; DoA on full-term value.
create function gov.recommend_award(p_event uuid, p_participant uuid, p_full_term_value numeric, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
  p gov.sourcing_participants;
  ver integer;
  req uuid;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  select * into p from gov.sourcing_participants where id = p_participant;
  if ev.id is null or not gov.can_run_sourcing(ev.tenant_id) or p.event_id is distinct from ev.id then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if ev.status not in ('evaluating', 'shortlisted', 'award_failed') and not (ev.status = 'closed' and ev.response_state = 'single_approved') then
    raise exception 'Evaluate the proposals before recommending an award' using errcode = 'check_violation';
  end if;
  if not gov.scores_released(ev.id) then
    raise exception 'Every evaluator must submit scores first' using errcode = 'check_violation';
  end if;
  if exists (select 1 from gov.moderation_needed(ev.id) m where not m.moderated) then
    raise exception 'Moderate the scores that differ by more than 2 points first' using errcode = 'check_violation';
  end if;
  if p.status not in ('responded', 'shortlisted') then
    raise exception 'Recommend a supplier that responded' using errcode = 'check_violation';
  end if;
  if ev.status = 'shortlisted' and p.status <> 'shortlisted' then
    raise exception 'Recommend a shortlisted supplier' using errcode = 'check_violation';
  end if;
  if (select control_status from gov.suppliers where id = p.supplier_id) = 'suspended' then
    raise exception 'The supplier is suspended after an incident; it cannot be awarded' using errcode = 'check_violation';
  end if;
  select max(version) into ver from gov.proposals where participant_id = p.id;
  if ver is null then
    raise exception 'There is no proposal from this supplier' using errcode = 'check_violation';
  end if;
  if exists (select 1 from gov.proposals pr, jsonb_array_elements(pr.pricing) x where pr.participant_id = p.id and pr.version = ver
              and not coalesce((x ->> 'confirmed')::boolean, false)) then
    raise exception 'Confirm the supplier''s low-confidence prices first' using errcode = 'check_violation';
  end if;
  if p_full_term_value is null or p_full_term_value <= 0 or coalesce(btrim(p_reason), '') = '' then
    raise exception 'Give the full-term value and the reason' using errcode = 'check_violation';
  end if;
  insert into gov.approval_requests (tenant_id, action_type, title, payload, amount, requested_by, entity, entity_id)
  values (ev.tenant_id, 'award', 'Award ' || ev.ref || ' to ' || (select name from gov.suppliers where id = p.supplier_id),
          jsonb_build_object('participant', p.id, 'proposal_version', ver, 'full_term_value', p_full_term_value, 'term_months', ev.term_months, 'reason', btrim(p_reason)),
          p_full_term_value, auth.uid(), 'award', ev.id)
  returning id into req;
  update gov.sourcing_events set status = 'award_pending', approval_request_id = req, award_participant_id = p.id, award_value = p_full_term_value,
         award_proposal_version = ver, award_reason = btrim(p_reason) where id = ev.id;
  return req;
end;
$$;

-- M08-R05: an approved award creates a draft agreement and moves the supplier into onboarding.
create function gov.apply_award(p_event uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
  s gov.suppliers;
  aid uuid;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  select sup.* into s from gov.suppliers sup join gov.sourcing_participants p on p.supplier_id = sup.id where p.id = ev.award_participant_id;
  insert into gov.agreements (tenant_id, title, supplier_name, contract_value, created_by, source, source_ref)
  values (ev.tenant_id, left(ev.title || ' — ' || s.name, 200), s.name, ev.award_value, ev.owner_user, 'manual', ev.ref)
  returning id into aid;
  update gov.sourcing_events set status = 'awarded', award_agreement_id = aid where id = ev.id;
  update gov.sourcing_participants set status = 'awarded' where id = ev.award_participant_id;
  update gov.sourcing_participants set status = 'unsuccessful' where event_id = ev.id and id <> ev.award_participant_id and status in ('responded', 'shortlisted');
  update gov.suppliers set status = 'onboarding' where id = s.id and status in ('prospective', 'rejected');
  if ev.demand_id is not null then
    update gov.demands set status = 'closed' where id = ev.demand_id and status in ('open', 'submitted');
  end if;
  perform gov.notify(ev.tenant_id, array['procurement', 'vendor_lead']::gov.member_role[], array[ev.owner_user], 'award_approved',
    ev.ref || ' awarded to ' || s.name, 'A draft agreement was created; onboarding and the contract follow.', '/app/sourcing/' || ev.id);
end;
$$;

create function gov.mark_award_failed(p_event uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
begin
  select * into ev from gov.sourcing_events where id = p_event for update;
  if ev.id is null or not gov.can_run_sourcing(ev.tenant_id) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if ev.status <> 'awarded' or coalesce(btrim(p_reason), '') = '' then
    raise exception 'Only an approved award can fail, with a reason' using errcode = 'check_violation';
  end if;
  update gov.sourcing_participants set status = 'unsuccessful', reason = 'Award failed: ' || btrim(p_reason) where id = ev.award_participant_id;
  update gov.sourcing_participants set status = 'shortlisted' where event_id = ev.id and status = 'unsuccessful' and id <> ev.award_participant_id
     and exists (select 1 from gov.approval_requests a where a.entity = 'shortlist' and a.entity_id = ev.id and a.status = 'approved'
                  and a.payload -> 'participants' ? gov.sourcing_participants.id::text);
  update gov.sourcing_participants set status = 'responded' where event_id = ev.id and status = 'unsuccessful' and id <> ev.award_participant_id;
  update gov.sourcing_events set status = 'award_failed', award_reason = 'Failed: ' || btrim(p_reason) where id = ev.id;
end;
$$;

-- M08-R03: letters drafted; sent only after approval; unsuccessful bidders see only their own score summary.
create function gov.draft_award_letters(p_event uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
  r record;
  n integer := 0;
  summary text;
begin
  select * into ev from gov.sourcing_events where id = p_event;
  if ev.id is null or not gov.can_run_sourcing(ev.tenant_id) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if ev.award_participant_id is null then
    raise exception 'Recommend an award first' using errcode = 'check_violation';
  end if;
  for r in select p.id, s.name, p.id = ev.award_participant_id winner from gov.sourcing_participants p join gov.suppliers s on s.id = p.supplier_id
            where p.event_id = ev.id and p.status in ('responded', 'shortlisted', 'awarded', 'unsuccessful')
  loop
    select string_agg(c.name || ': ' || trim(to_char(coalesce(m.score, x.sc), 'FM0.0')) || ' / 5', E'\n' order by c.sort) into summary
      from gov.evaluation_criteria c
      left join (select s.criterion_id, avg(s.score) sc from gov.evaluation_scores s join gov.evaluators v on v.id = s.evaluator_id
                  where s.participant_id = r.id and s.submitted and not v.removed group by s.criterion_id) x on x.criterion_id = c.id
      left join gov.score_moderations m on m.participant_id = r.id and m.criterion_id = c.id
     where c.event_id = ev.id;
    insert into gov.award_letters (tenant_id, event_id, participant_id, kind, body)
    values (ev.tenant_id, ev.id, r.id, case when r.winner then 'successful' else 'unsuccessful' end,
            case when r.winner
              then 'Dear ' || r.name || E',\n\nWe are pleased to tell you that your proposal for ' || ev.title || ' (' || ev.ref || ') has been successful, subject to contract. '
                   || E'We will be in touch about the agreement and onboarding.\n\nYour evaluation summary:\n' || coalesce(summary, '')
              else 'Dear ' || r.name || E',\n\nThank you for responding to ' || ev.title || ' (' || ev.ref || '). On this occasion your proposal has not been successful. '
                   || E'Your own evaluation summary is below.\n\n' || coalesce(summary, '') end)
    on conflict (event_id, participant_id) do update set kind = excluded.kind, body = excluded.body where gov.award_letters.status = 'draft';
    n := n + 1;
  end loop;
  return n;
end;
$$;

create function gov.send_award_letters(p_event uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  ev gov.sourcing_events;
  l record;
  n integer := 0;
begin
  select * into ev from gov.sourcing_events where id = p_event;
  if ev.id is null or not gov.can_run_sourcing(ev.tenant_id) then
    raise exception 'Sourcing event not found' using errcode = 'no_data_found';
  end if;
  if ev.status <> 'awarded' then
    raise exception 'Letters are sent only after the award is approved' using errcode = 'check_violation';
  end if;
  for l in select * from gov.award_letters where event_id = ev.id and status = 'draft' loop
    update gov.award_letters set status = 'sent', sent_at = now() where id = l.id;
    perform gov.notify_participants(ev.id, 'award_letter', case when l.kind = 'successful' then 'Your proposal was successful' else 'Outcome of ' || ev.title end,
      left(l.body, 1000), l.participant_id);
    n := n + 1;
  end loop;
  if n = 0 then
    raise exception 'Draft the letters first' using errcode = 'check_violation';
  end if;
  return n;
end;
$$;

-- M08-R04: the negotiation record; the playbook is visible only to procurement, legal and the vendor lead.
create function gov.add_negotiation_round(p_participant uuid, p_kind text, p_summary text, p_value numeric default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  p gov.sourcing_participants;
  rid uuid;
begin
  select * into p from gov.sourcing_participants where id = p_participant;
  if p.id is null or not gov.has_role(p.tenant_id, array['procurement', 'legal', 'vendor_lead']::gov.member_role[]) then
    raise exception 'Procurement, legal or the vendor lead record negotiations' using errcode = 'insufficient_privilege';
  end if;
  insert into gov.negotiation_rounds (tenant_id, event_id, participant_id, round, kind, summary, value)
  values (p.tenant_id, p.event_id, p.id, coalesce((select max(round) from gov.negotiation_rounds where participant_id = p.id), 0) + case when p_kind = 'bafo' then 1 else 0 end,
          p_kind, btrim(p_summary), p_value)
  returning id into rid;
  return rid;
end;
$$;

-- The supplier's view of its invitations.
create function gov.my_rfx()
returns table (event_id uuid, ref text, title text, kind text, status text, deadline timestamptz, time_zone text, customer text,
               participant_id uuid, participant_status text, latest_version integer, doc_version integer)
language sql stable security definer set search_path = '' as $$
  select ev.id, ev.ref, ev.title, ev.kind, ev.status, ev.deadline, ev.time_zone, t.name, p.id, p.status,
         (select max(version) from gov.proposals z where z.participant_id = p.id), ev.doc_version
    from gov.sourcing_participants p
    join gov.suppliers s on s.id = p.supplier_id
    join gov.sourcing_events ev on ev.id = p.event_id
    join gov.tenants t on t.id = ev.tenant_id
   where s.supplier_tenant_id is not null and gov.is_member(s.supplier_tenant_id) and p.status <> 'excluded'
     and ev.status not in ('draft', 'pending_publish')
   order by ev.deadline desc nulls last;
$$;

-- =============================================================================
-- P2.12 Reviews, public grade and supplier reporting
-- =============================================================================

alter table gov.supplier_profiles
  add column review_consent boolean not null default false,
  add column consent_changed_at timestamptz;

create table gov.supplier_reviews (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  supplier_id uuid not null references gov.suppliers (id) on delete cascade,
  supplier_tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  author_user uuid not null references auth.users (id),
  author_first_name text not null,
  rating integer not null check (rating between 1 and 5),
  title text not null check (length(btrim(title)) between 3 and 120),
  body text not null check (length(btrim(body)) between 20 and 4000),
  status text not null default 'pending' check (status in ('pending', 'published', 'rejected')),
  moderation_due date not null,
  moderated_by uuid references auth.users (id),
  moderated_at timestamptz,
  moderation_note text,
  redacted boolean not null default false,
  response text,
  response_status text not null default 'none' check (response_status in ('none', 'pending', 'published', 'rejected')),
  response_at timestamptz,
  response_moderated_at timestamptz,
  response_note text,
  created_at timestamptz not null default now(),
  unique (engagement_id, author_user)
);

-- M04-R05: from customers with a completed engagement, or one active for more than 90 days.
create function gov.write_review(p_engagement uuid, p_rating integer, p_title text, p_body text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
  s gov.suppliers;
  first text;
  rid uuid;
begin
  select * into e from gov.engagements where id = p_engagement;
  if e.id is null or not gov.has_role(e.tenant_id, array['org_admin', 'vendor_lead', 'engagement_owner', 'contract_manager', 'procurement']::gov.member_role[]) then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  select * into s from gov.suppliers where id = e.supplier_id;
  if s.supplier_tenant_id is null then
    raise exception 'Reviews are for suppliers with a Collabov account' using errcode = 'check_violation';
  end if;
  if not (e.status = 'closed' or (e.status = 'active' and coalesce(e.go_live_date, e.start_date) <= gov.today() - 90)) then
    raise exception 'You can review once the engagement is complete or has been active for more than 90 days' using errcode = 'check_violation';
  end if;
  select coalesce(nullif(split_part(btrim(coalesce(to_jsonb(u) -> 'raw_user_meta_data' ->> 'full_name', '')), ' ', 1), ''), initcap(split_part(split_part(u.email::text, '@', 1), '.', 1)))
    into first from auth.users u where u.id = auth.uid();
  insert into gov.supplier_reviews (tenant_id, supplier_id, supplier_tenant_id, engagement_id, author_user, author_first_name, rating, title, body, moderation_due)
  values (e.tenant_id, s.id, s.supplier_tenant_id, e.id, auth.uid(), coalesce(first, 'A customer'), p_rating, btrim(p_title), btrim(p_body),
          gov.add_business_days(gov.today(), 5))
  returning id into rid;
  return rid;
end;
$$;

-- Moderated by Collabov within 5 business days; personal data or defamatory wording redacted or rejected with a reason.
create function gov.moderate_review(p_review uuid, p_publish boolean, p_note text, p_redacted_body text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r gov.supplier_reviews;
begin
  if not gov.is_platform_admin() then
    raise exception 'Collabov moderators decide reviews' using errcode = 'insufficient_privilege';
  end if;
  select * into r from gov.supplier_reviews where id = p_review for update;
  if r.id is null then
    raise exception 'Review not found' using errcode = 'no_data_found';
  end if;
  if not p_publish and coalesce(btrim(p_note), '') = '' then
    raise exception 'The author is told the reason; write it' using errcode = 'check_violation';
  end if;
  update gov.supplier_reviews set status = case when p_publish then 'published' else 'rejected' end, moderated_by = auth.uid(), moderated_at = now(),
         moderation_note = nullif(btrim(p_note), ''), body = coalesce(nullif(btrim(p_redacted_body), ''), body),
         redacted = redacted or (nullif(btrim(p_redacted_body), '') is not null and btrim(p_redacted_body) <> r.body)
   where id = r.id;
  perform gov.notify(r.tenant_id, null, array[r.author_user], 'review_' || case when p_publish then 'approved' else 'rejected' end,
    case when p_publish then 'Your review was approved' else 'Your review was not published' end, coalesce(btrim(p_note), ''), '/app/engagements/' || r.engagement_id);
  if p_publish then
    perform gov.notify(r.supplier_tenant_id, array['org_admin']::gov.member_role[], null, 'review_received', 'A customer reviewed your work',
      'You may respond once.', '/app/profile');
  end if;
end;
$$;

-- M04-R06: the supplier may respond once; the response is moderated.
create function gov.respond_to_review(p_review uuid, p_response text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  r gov.supplier_reviews;
begin
  select * into r from gov.supplier_reviews where id = p_review for update;
  if r.id is null or not gov.is_supplier_editor(r.supplier_tenant_id) or r.status <> 'published' then
    raise exception 'Review not found' using errcode = 'no_data_found';
  end if;
  if r.response_status <> 'none' then
    raise exception 'You can respond to a review once' using errcode = 'check_violation';
  end if;
  if coalesce(length(btrim(p_response)), 0) < 3 then
    raise exception 'Write the response' using errcode = 'check_violation';
  end if;
  update gov.supplier_reviews set response = btrim(p_response), response_status = 'pending', response_at = now() where id = r.id;
end;
$$;

create function gov.moderate_review_response(p_review uuid, p_publish boolean, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not gov.is_platform_admin() then
    raise exception 'Collabov moderators decide responses' using errcode = 'insufficient_privilege';
  end if;
  update gov.supplier_reviews set response_status = case when p_publish then 'published' else 'rejected' end,
         response_moderated_at = now(), response_note = nullif(btrim(p_note), '')
   where id = p_review and response_status = 'pending';
  if not found then
    raise exception 'No response waiting' using errcode = 'no_data_found';
  end if;
end;
$$;

create function gov.set_review_consent(p_supplier_tenant uuid, p_consent boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not gov.has_role(p_supplier_tenant, array['org_admin']::gov.member_role[]) or gov.tenant_kind(p_supplier_tenant) <> 'supplier' then
    raise exception 'Your organisation''s admin sets review consent' using errcode = 'insufficient_privilege';
  end if;
  update gov.supplier_profiles set review_consent = p_consent, consent_changed_at = now() where tenant_id = p_supplier_tenant;
  if not found then
    raise exception 'Set up your profile first' using errcode = 'no_data_found';
  end if;
end;
$$;

-- Published method (grade-v1): weighted 0–100 from monthly snapshots; customers count equally;
-- a customer with no calculable figure does not count; 3+ contributing customers in the last 12 months.
create function gov.supplier_grade_internal(p_supplier_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  contributors integer;
  score numeric;
begin
  with snap as (
    select p.tenant_id cust, p.metrics m from gov.performance_snapshots p join gov.tenants t on t.id = p.tenant_id
     where p.supplier_tenant_id = p_supplier_tenant and p.month >= (gov.today() - interval '12 months')::date
  ), comp as (
    select cust,
           case when sum((m ->> 'sla_met')::numeric + (m ->> 'sla_breached')::numeric) > 0
                then sum((m ->> 'sla_met')::numeric) / sum((m ->> 'sla_met')::numeric + (m ->> 'sla_breached')::numeric) end sla,
           case when sum((m ->> 'acceptances')::numeric) > 0 then sum((m ->> 'first_time_acceptances')::numeric) / sum((m ->> 'acceptances')::numeric) end fta,
           avg((m ->> 'evidence_on_time_pct')::numeric) / 100 ev,
           greatest(0, 1 - avg((m ->> 'exceptions_opened')::numeric) / 10) ex
      from snap group by cust
  ), per as (
    select cust, (0.4 * coalesce(sla, 0) + 0.3 * coalesce(fta, 0) + 0.2 * coalesce(ev, 0) + 0.1 * ex)
                 / (0.4 * (sla is not null)::int + 0.3 * (fta is not null)::int + 0.2 * (ev is not null)::int + 0.1) * 100 s
      from comp where sla is not null or fta is not null or ev is not null
  )
  select count(*), round(avg(s)) into contributors, score from per;
  return jsonb_build_object('method_version', 'grade-v1', 'contributors', contributors,
    'graded', contributors >= 3, 'score', case when contributors >= 3 then score end,
    'grade', case when contributors < 3 then null when score >= 85 then 'A' when score >= 70 then 'B' when score >= 55 then 'C' when score >= 40 then 'D' else 'E' end);
end;
$$;

-- The supplier sees its own grade; prospects see only the published profile below.
create function gov.my_grade(p_supplier_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not gov.is_member(p_supplier_tenant) and not gov.is_platform_admin() then
    raise exception 'Organisation not found' using errcode = 'insufficient_privilege';
  end if;
  return gov.supplier_grade_internal(p_supplier_tenant)
    || jsonb_build_object('consent', coalesce((select review_consent from gov.supplier_profiles where tenant_id = p_supplier_tenant), false));
end;
$$;

-- What a prospect sees: grade and reviews, never delivery or ticket metrics.
create function gov.public_supplier_profile(p_supplier_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  pr gov.supplier_profiles;
  g jsonb;
  reviewers integer;
  visible boolean;
begin
  select * into pr from gov.supplier_profiles where tenant_id = p_supplier_tenant;
  if pr.tenant_id is null or not (pr.discoverable or gov.is_member(p_supplier_tenant)
      or exists (select 1 from gov.suppliers s where s.supplier_tenant_id = p_supplier_tenant and gov.is_member(s.tenant_id))) then
    raise exception 'Supplier not found' using errcode = 'no_data_found';
  end if;
  g := gov.supplier_grade_internal(p_supplier_tenant);
  select count(distinct tenant_id) into reviewers from gov.supplier_reviews where supplier_tenant_id = p_supplier_tenant and status = 'published';
  visible := pr.review_consent and reviewers >= 3;
  return jsonb_build_object(
    'display_name', pr.display_name, 'supplier_type', pr.supplier_type, 'services', pr.services, 'location', pr.location,
    'certifications', pr.certifications, 'summary', pr.summary, 'website', pr.website,
    'grade', case when not pr.review_consent then null when (g ->> 'graded')::boolean then g ->> 'grade' end,
    'grade_label', case when not pr.review_consent then 'Not published' when (g ->> 'graded')::boolean then 'Grade ' || (g ->> 'grade') else 'Not yet graded' end,
    'method_version', g ->> 'method_version',
    'reviews', case when visible then coalesce((select jsonb_agg(jsonb_build_object('first_name', r.author_first_name, 'rating', r.rating, 'title', r.title,
                       'body', r.body, 'created_at', r.created_at, 'response', case when r.response_status = 'published' then r.response end) order by r.created_at desc)
                     from gov.supplier_reviews r where r.supplier_tenant_id = p_supplier_tenant and r.status = 'published'), '[]'::jsonb) else '[]'::jsonb end,
    'reviews_note', case when not pr.review_consent then 'The supplier has not consented to publishing reviews.'
                         when reviewers < 3 then 'Reviews are published once three or more customers contribute.' end);
end;
$$;

-- A supplier challenges its grade: method version and input coverage re-checked within 10 business days.
create table gov.grade_challenges (
  id uuid primary key default gen_random_uuid(),
  supplier_tenant_id uuid not null references gov.tenants (id) on delete cascade,
  reason text not null check (length(btrim(reason)) >= 10),
  due_date date not null,
  status text not null default 'open' check (status in ('open', 'resolved')),
  resolution text,
  resolved_by uuid references auth.users (id),
  resolved_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create function gov.challenge_grade(p_supplier_tenant uuid, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  cid uuid;
begin
  if not gov.has_role(p_supplier_tenant, array['org_admin']::gov.member_role[]) then
    raise exception 'Your organisation''s admin can challenge the grade' using errcode = 'insufficient_privilege';
  end if;
  insert into gov.grade_challenges (supplier_tenant_id, reason, due_date) values (p_supplier_tenant, btrim(p_reason), gov.add_business_days(gov.today(), 10))
  returning id into cid;
  return cid;
end;
$$;

create function gov.resolve_grade_challenge(p_challenge uuid, p_resolution text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not gov.is_platform_admin() then
    raise exception 'Collabov resolves grade challenges' using errcode = 'insufficient_privilege';
  end if;
  update gov.grade_challenges set status = 'resolved', resolution = btrim(p_resolution), resolved_by = auth.uid(), resolved_at = now()
   where id = p_challenge and status = 'open';
end;
$$;

-- Moderation queue for Collabov staff.
create function gov.review_queue()
returns table (id uuid, kind text, supplier text, customer text, first_name text, rating integer, title text, body text, response text,
               due date, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not gov.is_platform_admin() then
    raise exception 'Collabov staff only' using errcode = 'insufficient_privilege';
  end if;
  return query
    select r.id, 'review'::text, sp.display_name, t.name, r.author_first_name, r.rating, r.title, r.body, null::text, r.moderation_due, r.created_at
      from gov.supplier_reviews r join gov.tenants t on t.id = r.tenant_id left join gov.supplier_profiles sp on sp.tenant_id = r.supplier_tenant_id
     where r.status = 'pending'
    union all
    select r.id, 'response', sp.display_name, t.name, r.author_first_name, r.rating, r.title, r.body, r.response, gov.add_business_days(r.response_at::date, 5), r.response_at
      from gov.supplier_reviews r join gov.tenants t on t.id = r.tenant_id left join gov.supplier_profiles sp on sp.tenant_id = r.supplier_tenant_id
     where r.response_status = 'pending'
    order by 10;
end;
$$;

-- =============================================================================
-- Approval outcomes, the daily run, read-only, audit, access and grants
-- =============================================================================

create or replace function gov.approval_outcome_stage9()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  ra gov.risk_acceptances;
  rn gov.renewals;
  ev gov.sourcing_events;
begin
  if new.status = old.status or new.entity is null then
    return new;
  end if;
  perform set_config('gov.deciding', 'on', true);
  if new.entity = 'risk_acceptance' then
    select * into ra from gov.risk_acceptances where id = new.entity_id;
    if new.status = 'approved' then
      update gov.risk_acceptances set status = 'approved' where id = ra.id and status = 'pending_approval';
      update gov.risks set status = 'accepted', review_date = ra.review_date where id = ra.risk_id and status = 'open';
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.risk_acceptances set status = case when new.status = 'withdrawn' then 'withdrawn' else 'refused' end where id = ra.id and status = 'pending_approval';
    end if;
  elsif new.entity = 'incident_decision' then
    if new.status = 'approved' then
      perform gov.apply_incident_decision(new.entity_id);
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.supplier_incidents set status = 'assessed', decision = null, approval_request_id = null where id = new.entity_id and status = 'pending_approval';
      perform gov.incident_step(new.entity_id, 'decision_refused', coalesce(new.decision_note, ''));
    end if;
  elsif new.entity = 'incident_reversal' then
    if new.status = 'approved' then
      perform gov.apply_incident_reversal(new.entity_id, coalesce(new.payload ->> 'reason', 'Reversed after approval'));
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.supplier_incidents set status = 'decided', approval_request_id = null where id = new.entity_id and status = 'reversal_pending';
    end if;
  elsif new.entity = 'renewal' then
    select * into rn from gov.renewals where id = new.entity_id;
    if new.status = 'approved' then
      update gov.renewals set status = 'decided', decided_at = now() where id = rn.id and status = 'pending_approval';
      update gov.extracted_items set decision_note = initcap(rn.decision) || ': ' || coalesce(rn.decision_reason, ''), decided_by = new.requested_by, decided_at = now()
       where id = rn.key_date_id and decided_at is null;
      if not rn.late then
        update gov.exceptions set status = 'closed', close_note = 'Renewal decision approved: ' || rn.decision
         where entity_id = rn.key_date_id and kind = 'key_date_unactioned' and status not in ('closed', 'waived');
      end if;
      if rn.decision = 'exit' and rn.engagement_id is not null and not exists (select 1 from gov.exit_plans x where x.engagement_id = rn.engagement_id and x.status = 'open') then
        perform gov.draft_exit_plan(rn.engagement_id, 'planned', 'Renewal decision: exit. ' || coalesce(rn.decision_reason, ''), rn.id);
      end if;
      perform gov.notify(rn.tenant_id, array['vendor_lead']::gov.member_role[], array[rn.owner_user], 'renewal_decided',
        'Renewal decision approved: ' || rn.decision || ' — ' || rn.title, '', '/app/renewals/' || rn.id);
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.renewals set status = 'open', approval_request_id = null where id = rn.id and status = 'pending_approval';
    end if;
  elsif new.entity = 'contract_notice' and new.status <> 'pending' then
    update gov.contract_notices set status = case when new.status = 'approved' then 'approved' else 'refused' end
     where id = new.entity_id and status = 'pending_approval';
  elsif new.entity = 'rfx_publish' then
    select * into ev from gov.sourcing_events where id = new.entity_id;
    if new.status = 'approved' then
      update gov.sourcing_events set status = 'published' where id = ev.id and status = 'pending_publish';
      perform gov.notify_participants(ev.id, 'rfx_invited', 'You are invited to respond: ' || ev.title,
        'Responses close ' || to_char(ev.deadline at time zone ev.time_zone, 'DD Mon YYYY HH24:MI') || ' (' || ev.time_zone || ').');
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.sourcing_events set status = 'draft', approval_request_id = null where id = ev.id and status = 'pending_publish';
    end if;
  elsif new.entity = 'single_response' then
    if new.status = 'approved' then
      update gov.sourcing_events set response_state = 'single_approved' where id = new.entity_id and response_state = 'single';
    end if;
  elsif new.entity = 'shortlist' then
    if new.status = 'approved' then
      update gov.sourcing_participants set status = 'shortlisted'
       where event_id = new.entity_id and id in (select (x #>> '{}')::uuid from jsonb_array_elements(new.payload -> 'participants') x) and status in ('responded', 'shortlisted');
      update gov.sourcing_participants set status = 'responded'
       where event_id = new.entity_id and status = 'shortlisted' and id not in (select (x #>> '{}')::uuid from jsonb_array_elements(new.payload -> 'participants') x);
      update gov.sourcing_events set status = 'shortlisted' where id = new.entity_id and status = 'shortlist_pending';
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.sourcing_events set status = 'evaluating' where id = new.entity_id and status = 'shortlist_pending';
    end if;
  elsif new.entity = 'award' then
    select * into ev from gov.sourcing_events where id = new.entity_id;
    if new.status = 'approved' then
      perform gov.apply_award(ev.id);
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.sourcing_events set status = case when exists (select 1 from gov.sourcing_participants p where p.event_id = ev.id and p.status = 'shortlisted')
                                                    then 'shortlisted' else 'evaluating' end,
             award_participant_id = null, award_value = null, award_proposal_version = null
       where id = ev.id and status = 'award_pending';
    end if;
  end if;
  perform set_config('gov.deciding', 'off', true);
  return new;
end;
$$;
create trigger approval_requests_outcome_stage9 after update of status on gov.approval_requests
  for each row execute function gov.approval_outcome_stage9();

create function gov.run_daily_stage9(p_today date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  ev record;
  closed integer := 0;
begin
  -- Submissions lock at the deadline.
  for ev in select id from gov.sourcing_events where status = 'published' and deadline < gov.now() loop
    perform gov.close_submissions(ev.id);
    closed := closed + 1;
  end loop;
  return gov.run_daily_compliance(p_today) || gov.run_daily_lifecycle(p_today) || jsonb_build_object('rfx_closed', closed);
end;
$$;

create or replace function gov.run_daily_all(p_today date default current_date)
returns jsonb language sql security definer set search_path = '' as $$
  select gov.run_daily(p_today) || gov.run_daily_suppliers(p_today) || gov.run_daily_invitations(p_today)
         || gov.run_daily_delivery(p_today) || gov.run_daily_stage7(p_today) || gov.run_daily_reports(p_today)
         || gov.run_daily_billing(p_today) || gov.run_daily_privacy(p_today) || gov.run_daily_stage8(p_today)
         || gov.run_daily_stage9(p_today);
$$;

-- Read-only tenants cannot start new work.
create trigger supplier_incidents_zz_read_only before insert or update on gov.supplier_incidents for each row execute function gov.block_when_read_only();
create trigger licences_zz_read_only before insert or update on gov.licences for each row execute function gov.block_when_read_only();
create trigger sourcing_events_zz_read_only before insert or update on gov.sourcing_events for each row execute function gov.block_when_read_only();
create trigger exit_plans_zz_read_only before insert on gov.exit_plans for each row execute function gov.block_when_read_only();

create trigger risk_acceptances_audit after insert or update on gov.risk_acceptances for each row execute function gov.audit_row();
create trigger supplier_incidents_audit after insert or update on gov.supplier_incidents for each row execute function gov.audit_row();
create trigger subcontractor_links_audit after insert or update or delete on gov.subcontractor_links for each row execute function gov.audit_row();
create trigger compliance_records_audit after insert or update on gov.compliance_records for each row execute function gov.audit_row();
create trigger compliance_requirements_audit after insert or update on gov.compliance_requirements for each row execute function gov.audit_row();
create trigger remediation_plans_audit after insert or update on gov.remediation_plans for each row execute function gov.audit_row();
create trigger opw_determinations_audit after insert or update on gov.opw_determinations for each row execute function gov.audit_row();
create trigger licences_audit after insert or update or delete on gov.licences for each row execute function gov.audit_row();
create trigger licence_usage_audit after insert or update on gov.licence_usage for each row execute function gov.audit_row();
create trigger renewals_audit after insert or update on gov.renewals for each row execute function gov.audit_row();
create trigger contract_notices_audit after insert or update on gov.contract_notices for each row execute function gov.audit_row();
create trigger exit_plans_audit after insert or update on gov.exit_plans for each row execute function gov.audit_row();
create trigger exit_items_audit after insert or update on gov.exit_items for each row execute function gov.audit_row();
create trigger sourcing_events_audit after insert or update on gov.sourcing_events for each row execute function gov.audit_row();
create trigger evaluation_criteria_audit after insert or update or delete on gov.evaluation_criteria for each row execute function gov.audit_row();
create trigger evaluators_audit after insert or update on gov.evaluators for each row execute function gov.audit_row();
create trigger sourcing_participants_audit after insert or update on gov.sourcing_participants for each row execute function gov.audit_row();
create trigger proposals_audit after insert or update on gov.proposals for each row execute function gov.audit_row();
create trigger evaluation_scores_audit after insert or update on gov.evaluation_scores for each row execute function gov.audit_row();
create trigger score_moderations_audit after insert or update on gov.score_moderations for each row execute function gov.audit_row();
create trigger award_letters_audit after insert or update on gov.award_letters for each row execute function gov.audit_row();
create trigger negotiation_rounds_audit after insert on gov.negotiation_rounds for each row execute function gov.audit_row();
create trigger supplier_reviews_audit after insert or update on gov.supplier_reviews for each row execute function gov.audit_row();

alter table gov.risk_acceptances enable row level security;
alter table gov.subcontractor_links enable row level security;
alter table gov.supplier_incidents enable row level security;
alter table gov.incident_steps enable row level security;
alter table gov.compliance_requirements enable row level security;
alter table gov.compliance_records enable row level security;
alter table gov.compliance_rechecks enable row level security;
alter table gov.remediation_plans enable row level security;
alter table gov.opw_determinations enable row level security;
alter table gov.licences enable row level security;
alter table gov.licence_usage enable row level security;
alter table gov.renewals enable row level security;
alter table gov.contract_notices enable row level security;
alter table gov.exit_plans enable row level security;
alter table gov.exit_items enable row level security;
alter table gov.sourcing_events enable row level security;
alter table gov.evaluation_criteria enable row level security;
alter table gov.evaluators enable row level security;
alter table gov.sourcing_participants enable row level security;
alter table gov.rfx_amendments enable row level security;
alter table gov.rfx_questions enable row level security;
alter table gov.proposals enable row level security;
alter table gov.proposal_clarifications enable row level security;
alter table gov.evaluation_scores enable row level security;
alter table gov.score_moderations enable row level security;
alter table gov.award_letters enable row level security;
alter table gov.negotiation_rounds enable row level security;
alter table gov.supplier_reviews enable row level security;
alter table gov.grade_challenges enable row level security;

create policy risk_acceptances_read on gov.risk_acceptances for select to authenticated using (gov.is_member(tenant_id));
create policy subcontractor_links_read on gov.subcontractor_links for select to authenticated using (gov.is_member(tenant_id));
create policy subcontractor_links_write on gov.subcontractor_links for all to authenticated
  using (gov.can_manage_incident(tenant_id) or gov.has_role(tenant_id, array['contract_manager']::gov.member_role[]))
  with check (gov.can_manage_incident(tenant_id) or gov.has_role(tenant_id, array['contract_manager']::gov.member_role[]));
create policy supplier_incidents_read on gov.supplier_incidents for select to authenticated using (gov.is_member(tenant_id));
create policy incident_steps_read on gov.incident_steps for select to authenticated using (gov.is_member(tenant_id));
create policy compliance_requirements_read on gov.compliance_requirements for select to authenticated using (tenant_id is null or gov.is_member(tenant_id));
create policy compliance_requirements_write on gov.compliance_requirements for all to authenticated
  using (tenant_id is not null and gov.can_manage_compliance(tenant_id)) with check (tenant_id is not null and gov.can_manage_compliance(tenant_id));
create policy compliance_records_read on gov.compliance_records for select to authenticated using (gov.is_member(tenant_id));
create policy compliance_rechecks_read on gov.compliance_rechecks for select to authenticated using (gov.is_member(tenant_id));
create policy remediation_plans_read on gov.remediation_plans for select to authenticated using (gov.is_member(tenant_id));
create policy opw_determinations_read on gov.opw_determinations for select to authenticated using (gov.is_member(tenant_id));
create policy licences_read on gov.licences for select to authenticated using (gov.is_member(tenant_id));
create policy licences_write on gov.licences for all to authenticated
  using (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'finance', 'contract_manager']::gov.member_role[]))
  with check (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'finance', 'contract_manager']::gov.member_role[]));
create policy licence_usage_read on gov.licence_usage for select to authenticated using (gov.is_member(tenant_id));
create policy licence_usage_write on gov.licence_usage for all to authenticated
  using (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'finance', 'contract_manager']::gov.member_role[]))
  with check (exists (select 1 from gov.licences l where l.id = licence_id
                       and gov.has_role(l.tenant_id, array['org_admin', 'vendor_lead', 'finance', 'contract_manager']::gov.member_role[])));
create policy renewals_read on gov.renewals for select to authenticated using (gov.is_member(tenant_id));
create policy contract_notices_read on gov.contract_notices for select to authenticated using (gov.is_member(tenant_id));
create policy exit_plans_read on gov.exit_plans for select to authenticated using (gov.is_member(tenant_id));
create policy exit_items_read on gov.exit_items for select to authenticated using (gov.is_member(tenant_id));

-- Sourcing: the customer sees everything except other evaluators' scores before release; a supplier sees only its own part.
create function gov.is_participant_of(p_event uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.my_participant(p_event) is not null
     and exists (select 1 from gov.sourcing_events ev where ev.id = p_event and ev.status not in ('draft', 'pending_publish'));
$$;
create policy sourcing_events_read on gov.sourcing_events for select to authenticated using (gov.is_member(tenant_id) or gov.is_participant_of(id));
create policy evaluation_criteria_read on gov.evaluation_criteria for select to authenticated using (gov.is_member(tenant_id) or gov.is_participant_of(event_id));
create policy evaluators_read on gov.evaluators for select to authenticated using (gov.is_member(tenant_id));
create policy sourcing_participants_read on gov.sourcing_participants for select to authenticated
  using (gov.is_member(tenant_id) or id = gov.my_participant(event_id));
create policy rfx_amendments_read on gov.rfx_amendments for select to authenticated using (gov.is_member(tenant_id) or gov.is_participant_of(event_id));
create policy rfx_questions_read on gov.rfx_questions for select to authenticated using (gov.is_member(tenant_id) or participant_id = gov.my_participant(event_id));
create policy proposals_read on gov.proposals for select to authenticated using (gov.is_member(tenant_id) or participant_id = gov.my_participant(event_id));
create policy proposal_clarifications_read on gov.proposal_clarifications for select to authenticated
  using (gov.is_member(tenant_id) or exists (select 1 from gov.proposals p where p.id = proposal_id and p.participant_id = gov.my_participant(p.event_id)));
create policy evaluation_scores_read on gov.evaluation_scores for select to authenticated
  using (gov.is_member(tenant_id) and (exists (select 1 from gov.evaluators v where v.id = evaluator_id and v.user_id = auth.uid()) or gov.scores_released(event_id)));
create policy score_moderations_read on gov.score_moderations for select to authenticated using (gov.is_member(tenant_id));
create policy award_letters_read on gov.award_letters for select to authenticated
  using (gov.is_member(tenant_id) or (status = 'sent' and participant_id = gov.my_participant(event_id)));
create policy negotiation_rounds_read on gov.negotiation_rounds for select to authenticated
  using (gov.has_role(tenant_id, array['procurement', 'legal', 'vendor_lead']::gov.member_role[]));

create policy supplier_reviews_read on gov.supplier_reviews for select to authenticated
  using (gov.is_member(tenant_id) or (status = 'published' and gov.is_member(supplier_tenant_id)));
create policy grade_challenges_read on gov.grade_challenges for select to authenticated using (gov.is_member(supplier_tenant_id) or gov.is_platform_admin());

grant select on gov.risk_acceptances, gov.subcontractor_links, gov.supplier_incidents, gov.incident_steps, gov.compliance_requirements,
  gov.compliance_records, gov.compliance_rechecks, gov.remediation_plans, gov.opw_determinations, gov.licences, gov.licence_usage, gov.renewals,
  gov.contract_notices, gov.exit_plans, gov.exit_items, gov.sourcing_events, gov.evaluation_criteria, gov.evaluators, gov.sourcing_participants,
  gov.rfx_amendments, gov.rfx_questions, gov.proposals, gov.proposal_clarifications, gov.evaluation_scores, gov.score_moderations, gov.award_letters,
  gov.negotiation_rounds, gov.supplier_reviews, gov.grade_challenges to authenticated;
grant insert, update, delete on gov.subcontractor_links to authenticated;
grant insert (tenant_id, code, name, description, rule, level, needs_expiry), update (name, description, rule, level, needs_expiry, active)
  on gov.compliance_requirements to authenticated;
grant insert (tenant_id, supplier_id, engagement_id, product, unit, entitled_quantity, unit_price, currency, term_start, term_end, true_up_date, true_up_owner,
  usage_unit, conversion_factor, is_ai, model_tier, retention_terms, training_terms),
  update (engagement_id, product, unit, entitled_quantity, unit_price, currency, term_start, term_end, true_up_date, true_up_owner,
  usage_unit, conversion_factor, is_ai, model_tier, retention_terms, training_terms) on gov.licences to authenticated;
grant delete on gov.licences to authenticated;
grant insert (tenant_id, licence_id, month, quantity, unit), update (quantity, unit) on gov.licence_usage to authenticated;
grant update (small_company) on gov.tenants to authenticated;
grant usage on sequence gov.incident_seq, gov.renewal_seq, gov.exit_seq, gov.sourcing_seq to authenticated;

revoke execute on function gov.incident_step(uuid, text, text), gov.apply_incident_decision(uuid), gov.apply_incident_reversal(uuid, text),
  gov.block_controlled_supplier(), gov.invoice_risk_hold(), gov.invoice_line_risk_guard(), gov.compliance_recheck(uuid, uuid, text, text, uuid), gov.refresh_compliance_records(uuid),
  gov.assignment_compliance(), gov.run_daily_compliance(date), gov.licence_usage_rules(), gov.licence_usage_check(), gov.licence_rules(), gov.licence_after(),
  gov.supplier_exit_guard(), gov.run_daily_lifecycle(date), gov.notify_participants(uuid, text, text, text, uuid), gov.apply_award(uuid),
  gov.supplier_grade_internal(uuid), gov.approval_outcome_stage9(), gov.run_daily_stage9(date)
  from public, anon, authenticated;
grant execute on function
  gov.now(), gov.start_renewal(uuid), gov.request_risk_acceptance(uuid, text, text, date), gov.supplier_impact(uuid, uuid), gov.can_manage_incident(uuid),
  gov.open_incident(uuid, text, text, uuid, uuid), gov.confirm_incident_facts(uuid, text), gov.assess_incident(uuid, text, text),
  gov.decide_incident(uuid, text, text), gov.reverse_incident(uuid, text), gov.close_incident(uuid, text), gov.clear_invoice_risk_review(uuid, text),
  gov.compliance_applies(text, uuid, uuid), gov.refresh_compliance(uuid), gov.can_manage_compliance(uuid),
  gov.submit_compliance_evidence(uuid, uuid, date, boolean), gov.assess_compliance(uuid, text, text, date, boolean),
  gov.create_remediation(uuid, jsonb, date, uuid), gov.complete_remediation(uuid, text), gov.record_opw_determination(uuid, text, text),
  gov.record_opw_disagreement(uuid, date), gov.respond_opw_disagreement(uuid, text, text), gov.import_licence_usage(uuid, jsonb),
  gov.can_manage_renewals(uuid), gov.draft_renewal_brief(uuid), gov.confirm_renewal_brief(uuid), gov.record_renewal_decision(uuid, text, numeric, text),
  gov.mark_negotiation_done(uuid, text), gov.record_protective_choice(uuid, text, text), gov.agreement_notice_address(uuid),
  gov.request_contract_notice(uuid, text, text, uuid, uuid), gov.record_contract_notice_sent(uuid, uuid, text), gov.can_manage_exit(uuid),
  gov.draft_exit_plan(uuid, text, text, uuid, date), gov.update_exit_item(uuid, uuid, date, text), gov.complete_exit_item(uuid, text, boolean),
  gov.accept_exit_certificate(uuid, uuid, text), gov.mark_exit_item_issue(uuid, text), gov.revoke_access_grant(uuid, text),
  gov.mark_supplier_exited(uuid), gov.complete_exit(uuid), gov.start_early_termination(uuid, text, text), gov.final_invoice_reconciliation(uuid),
  gov.link_exit_replacement(uuid, uuid, uuid, date), gov.create_resourcing_demand(uuid, uuid, uuid, boolean, text), gov.set_hypercare(uuid, integer),
  gov.can_run_sourcing(uuid), gov.my_participant(uuid), gov.create_sourcing_event(uuid, uuid, text, text),
  gov.update_sourcing_event(uuid, text, text, jsonb, timestamptz, text, integer, numeric), gov.set_evaluation_plan(uuid, jsonb),
  gov.set_evaluators(uuid, uuid[]), gov.declare_coi(uuid, boolean, text), gov.invite_participant(uuid, uuid, boolean, text, boolean),
  gov.request_rfx_publish(uuid), gov.issue_amendment(uuid, text, jsonb, timestamptz), gov.ask_rfx_question(uuid, text),
  gov.approve_rfx_answer(uuid, text), gov.rfx_questions_for(uuid), gov.proposal_precheck(uuid, jsonb, jsonb),
  gov.submit_proposal(uuid, jsonb, jsonb, text, integer, uuid, jsonb, jsonb, jsonb),
  gov.record_proposal(uuid, uuid, jsonb, text, integer, jsonb, jsonb, jsonb), gov.confirm_proposal_price(uuid, integer, numeric),
  gov.request_proposal_clarification(uuid, text, date), gov.answer_proposal_clarification(uuid, text), gov.reopen_submissions(uuid, timestamptz, text),
  gov.close_submissions(uuid), gov.cancel_sourcing(uuid, text), gov.withdraw_participant(uuid, text), gov.submit_scores(uuid, jsonb, boolean),
  gov.scores_released(uuid), gov.moderation_needed(uuid), gov.moderate_score(uuid, uuid, uuid, numeric, text), gov.evaluation_results(uuid),
  gov.commercial_comparison(uuid), gov.request_shortlist(uuid, uuid[], text), gov.recommend_award(uuid, uuid, numeric, text),
  gov.mark_award_failed(uuid, text), gov.draft_award_letters(uuid), gov.send_award_letters(uuid), gov.add_negotiation_round(uuid, text, text, numeric),
  gov.my_rfx(), gov.is_participant_of(uuid), gov.write_review(uuid, integer, text, text), gov.moderate_review(uuid, boolean, text, text),
  gov.respond_to_review(uuid, text), gov.moderate_review_response(uuid, boolean, text), gov.set_review_consent(uuid, boolean),
  gov.my_grade(uuid), gov.public_supplier_profile(uuid), gov.challenge_grade(uuid, text), gov.resolve_grade_challenge(uuid, text), gov.review_queue()
  to authenticated;
grant execute on all functions in schema gov to service_role;
grant select, insert, update, delete on all tables in schema gov to service_role;
grant usage, select on all sequences in schema gov to service_role;
