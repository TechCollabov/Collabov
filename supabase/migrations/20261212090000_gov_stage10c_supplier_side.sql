-- Supplier-side acceptance tests (spec: Supplier-side acceptance tests).
-- 1, 7  A supplier sees one customer at a time, with the home screen that
--       fits that customer's engagements (supplier_home).
-- 2     Row-level validation of a service report before it is submitted, so
--       the supplier sees problems before the customer sees any result.
-- 4     A customer's internal note on an acceptance decision is kept apart
--       from the reason and corrective date the supplier sees.
-- 5     DPA and sub-processor list are asked for when an engagement involves
--       personal data, and not otherwise.
-- 6     An AI provider whose training-use answer is "yes" is flagged to risk
--       and compliance, and cannot be activated until they review it.

-- -----------------------------------------------------------------------------
-- 4  Internal notes on acceptance decisions (customer only)
-- -----------------------------------------------------------------------------
create table gov.acceptance_internal_notes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  submission_id uuid not null references gov.acceptance_submissions (id) on delete cascade,
  note text not null check (length(btrim(note)) between 1 and 4000),
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
create index acceptance_internal_notes_submission on gov.acceptance_internal_notes (submission_id);
alter table gov.acceptance_internal_notes enable row level security;

create function gov.acceptance_internal_note_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  a gov.acceptance_submissions;
begin
  select * into a from gov.acceptance_submissions where id = new.submission_id;
  if a.id is null or not gov.is_member(a.tenant_id) then
    raise exception 'Acceptance not found' using errcode = 'no_data_found';
  end if;
  new.tenant_id := a.tenant_id;
  new.created_by := auth.uid();
  new.created_at := now();
  return new;
end;
$$;
create trigger acceptance_internal_notes_rules before insert on gov.acceptance_internal_notes
  for each row execute function gov.acceptance_internal_note_rules();
create trigger acceptance_internal_notes_audit after insert on gov.acceptance_internal_notes for each row execute function gov.audit_row();
-- Only the customer's members: a supplier is never a member of the customer tenant.
create policy acceptance_internal_notes_read on gov.acceptance_internal_notes for select to authenticated using (gov.is_member(tenant_id));
create policy acceptance_internal_notes_insert on gov.acceptance_internal_notes for insert to authenticated with check (gov.is_member(tenant_id));
grant select, insert on gov.acceptance_internal_notes to authenticated;

-- -----------------------------------------------------------------------------
-- 5  Personal data on an engagement brings the DPA and sub-processor list
-- -----------------------------------------------------------------------------
alter table gov.engagements add column personal_data boolean not null default false;

create function gov.engagement_personal_data()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  s gov.suppliers;
begin
  if not new.personal_data or (tg_op = 'UPDATE' and old.personal_data) then
    return new;
  end if;
  select * into s from gov.suppliers where id = new.supplier_id;
  if not s.personal_data then
    update gov.suppliers set personal_data = true where id = s.id;
  end if;
  insert into gov.onboarding_items (tenant_id, supplier_id, code, title, detail, mandatory, due_date)
  select s.tenant_id, s.id, c.code, c.title, c.detail, c.mandatory, current_date + 30
  from gov.default_checklist(s.supplier_type, s.risk_tier, true) c
  where c.code in ('dpa', 'subprocessors')
    and not exists (select 1 from gov.onboarding_items i where i.supplier_id = s.id and i.code = c.code);
  return new;
end;
$$;
create trigger engagements_personal_data after insert or update of personal_data on gov.engagements
  for each row execute function gov.engagement_personal_data();

-- -----------------------------------------------------------------------------
-- 6  AI providers' training use of customer data
-- -----------------------------------------------------------------------------
alter table gov.suppliers
  add column ai_training_use text check (ai_training_use is null or ai_training_use in ('yes', 'no', 'unknown')),
  add column ai_training_reviewed_by uuid references auth.users (id),
  add column ai_training_reviewed_at timestamptz,
  add column ai_training_review_note text;

create function gov.supplier_ai_training_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('gov.deciding', true), '') <> 'on' then
    if tg_op = 'INSERT' then
      new.ai_training_reviewed_by := null; new.ai_training_reviewed_at := null; new.ai_training_review_note := null;
    elsif (new.ai_training_reviewed_by, new.ai_training_reviewed_at, new.ai_training_review_note)
          is distinct from (old.ai_training_reviewed_by, old.ai_training_reviewed_at, old.ai_training_review_note) then
      raise exception 'Use the AI training review action' using errcode = 'insufficient_privilege';
    end if;
  end if;
  -- A changed answer needs a fresh review.
  if tg_op = 'UPDATE' and new.ai_training_use is distinct from old.ai_training_use then
    new.ai_training_reviewed_by := null; new.ai_training_reviewed_at := null; new.ai_training_review_note := null;
  end if;
  -- An existing AI provider that trains on customer data does not fast-track to active.
  if tg_op = 'INSERT' and new.supplier_type = 'ai_provider' and new.ai_training_use = 'yes' and new.status = 'active' then
    new.status := 'onboarding';
  end if;
  return new;
end;
$$;
-- Runs after suppliers_rules (triggers fire in name order).
create trigger suppliers_trules_ai before insert or update on gov.suppliers
  for each row execute function gov.supplier_ai_training_rules();

create function gov.supplier_ai_training_flag()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.supplier_type = 'ai_provider' and new.ai_training_use = 'yes'
     and (tg_op = 'INSERT' or old.ai_training_use is distinct from 'yes' or old.supplier_type <> 'ai_provider') then
    insert into gov.exceptions (tenant_id, kind, severity, title, detail, entity, entity_id, created_by)
    values (new.tenant_id, 'ai_training_review', 'high', 'AI provider trains on customer data: ' || new.name,
            'The supplier answered yes to using customer data for training. Risk and compliance must review this before the supplier can be active.',
            'supplier', new.id, auth.uid())
    on conflict do nothing;
    perform gov.notify(new.tenant_id, array['risk_compliance']::gov.member_role[], null, 'ai_training_use',
      'AI provider trains on customer data: ' || new.name, 'Review before activation.', '/app/suppliers/' || new.id, true);
  end if;
  return new;
end;
$$;
create trigger suppliers_ai_training_flag after insert or update of ai_training_use, supplier_type on gov.suppliers
  for each row execute function gov.supplier_ai_training_flag();

create function gov.review_ai_training(p_supplier uuid, p_note text)
returns gov.suppliers language plpgsql security definer set search_path = '' as $$
declare
  s gov.suppliers;
begin
  select * into s from gov.suppliers where id = p_supplier for update;
  if s.id is null or not gov.is_member(s.tenant_id) then
    raise exception 'Supplier not found' using errcode = 'no_data_found';
  end if;
  if not gov.has_role(s.tenant_id, array['risk_compliance']::gov.member_role[]) then
    raise exception 'Only risk and compliance can review AI training use' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(btrim(p_note), '') = '' then
    raise exception 'Record the outcome of the review' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.suppliers set ai_training_reviewed_by = auth.uid(), ai_training_reviewed_at = now(), ai_training_review_note = btrim(p_note)
   where id = p_supplier returning * into s;
  -- An existing relationship resumes its fast-track once screening is clear.
  if s.fast_track and s.status = 'onboarding' and s.screening_status in ('clear', 'cleared') then
    update gov.suppliers set status = 'active' where id = p_supplier returning * into s;
  end if;
  update gov.exceptions set status = 'closed', close_note = 'Reviewed by risk and compliance: ' || btrim(p_note)
   where entity_id = s.id and kind = 'ai_training_review' and status not in ('closed', 'waived');
  perform set_config('gov.deciding', 'off', true);
  return s;
end;
$$;
revoke all on function gov.review_ai_training(uuid, text) from public;
grant execute on function gov.review_ai_training(uuid, text) to authenticated;

create or replace function gov.decide_onboarding(p_supplier uuid, p_decision text, p_note text default null)
returns gov.suppliers language plpgsql security definer set search_path = '' as $$
declare
  s gov.suppliers;
  open_mandatory integer;
begin
  select * into s from gov.suppliers where id = p_supplier for update;
  if s.id is null or not gov.is_member(s.tenant_id) then
    raise exception 'Supplier not found' using errcode = 'no_data_found';
  end if;
  if not gov.has_role(s.tenant_id, array['vendor_lead', 'org_admin']::gov.member_role[]) then
    raise exception 'Only a vendor lead can decide onboarding' using errcode = 'insufficient_privilege';
  end if;
  if p_decision not in ('approved', 'conditional', 'rejected') then
    raise exception 'Decision must be approved, conditional or rejected' using errcode = 'invalid_parameter_value';
  end if;
  if p_decision <> 'rejected' and s.screening_status not in ('clear', 'cleared') then
    raise exception 'Screening must be clear (or cleared by risk and compliance) before the supplier can be active' using errcode = 'check_violation';
  end if;
  -- Supplier-side test 6: an AI provider that trains on customer data is
  -- reviewed by risk and compliance before it can be active.
  if p_decision <> 'rejected' and s.supplier_type = 'ai_provider' and s.ai_training_use = 'yes' and s.ai_training_reviewed_at is null then
    raise exception 'Risk and compliance must review this AI provider''s use of customer data for training before it can be active'
      using errcode = 'check_violation';
  end if;
  select count(*) into open_mandatory from gov.onboarding_items i
   where i.supplier_id = s.id and i.mandatory and i.status in ('open', 'received', 'expired');
  if p_decision = 'approved' and open_mandatory > 0 then
    raise exception '% mandatory checklist items are still open. Approve with conditions instead, or accept them first.', open_mandatory using errcode = 'check_violation';
  end if;
  if p_decision = 'conditional' and exists (select 1 from gov.onboarding_items i where i.supplier_id = s.id and i.mandatory
                                              and i.status in ('open', 'received', 'expired') and i.due_date is null) then
    raise exception 'Each open condition needs a due date' using errcode = 'check_violation';
  end if;
  if p_decision = 'rejected' and coalesce(btrim(p_note), '') = '' then
    raise exception 'Give a reason for rejecting the supplier' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.suppliers set
    status = case p_decision when 'approved' then 'active' when 'conditional' then 'conditional' else 'rejected' end,
    decision_note = p_note, decided_by = auth.uid(), decided_at = now()
  where id = p_supplier returning * into s;
  perform set_config('gov.deciding', 'off', true);
  if p_decision = 'rejected' then
    -- Draft engagements with this supplier are cancelled and their owners told.
    perform gov.notify(e.tenant_id, null, array[e.owner_user], 'supplier_rejected',
      'Supplier rejected: ' || s.name, 'The draft engagement "' || e.title || '" was cancelled.', '/app/engagements/' || e.id, true)
    from gov.engagements e where e.supplier_id = s.id and e.status = 'draft';
    update gov.engagements set status = 'cancelled' where supplier_id = s.id and status = 'draft';
  end if;
  return s;
end;
$$;

-- -----------------------------------------------------------------------------
-- 2  Row-level validation before a service report is submitted
-- -----------------------------------------------------------------------------
-- Errors block the upload (submit_service_report refuses them too). Warnings
-- are rows that would make a period not calculable: the supplier sees them per
-- row first and must choose to submit anyway.
create function gov.validate_service_report(p_engagement uuid, p_period date, p_rows jsonb)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  side text := gov.engagement_side(p_engagement);
  ps date := date_trunc('month', p_period)::date;
  pe date := (date_trunc('month', p_period) + interval '1 month - 1 day')::date;
  rw jsonb;
  i integer := 0;
  k text;
  d gov.sla_definitions;
  errs jsonb := '[]';
  warns jsonb := '[]';
  seen text[] := '{}';
begin
  if side is null then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    return jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('row', 0, 'message', 'The report has no rows')), 'warnings', '[]'::jsonb);
  end if;
  for rw in select * from jsonb_array_elements(p_rows) loop
    i := i + 1;
    k := rw ->> 'metric_key';
    select * into d from gov.sla_definitions x where x.engagement_id = p_engagement and x.metric_key = k and x.active;
    if d.id is null then
      errs := errs || jsonb_build_object('row', i, 'metric_key', k, 'message', 'Unknown metric ' || coalesce(k, '(blank)'));
      continue;
    end if;
    if k = any (seen) then
      errs := errs || jsonb_build_object('row', i, 'metric_key', k, 'message', k || ' appears twice');
    end if;
    seen := seen || k;
    if coalesce((rw ->> 'period_start')::date, ps) <> ps or coalesce((rw ->> 'period_end')::date, pe) <> pe then
      errs := errs || jsonb_build_object('row', i, 'metric_key', k, 'message', 'One period per row (' || to_char(ps, 'FMMon YYYY') || ')');
    end if;
    begin
      if (rw ->> 'numerator')::numeric < 0 or (rw ->> 'denominator')::numeric < 0 or (rw ->> 'value')::numeric < 0 then
        errs := errs || jsonb_build_object('row', i, 'metric_key', k, 'message', 'Figures cannot be negative');
      elsif (rw ->> 'numerator')::numeric > (rw ->> 'denominator')::numeric then
        errs := errs || jsonb_build_object('row', i, 'metric_key', k, 'message', 'The numerator is larger than the denominator');
      end if;
    exception when invalid_text_representation then
      errs := errs || jsonb_build_object('row', i, 'metric_key', k, 'message', 'Figures must be numbers');
      continue;
    end;
    if d.pattern = 'count' and nullif(rw ->> 'value', '') is null then
      warns := warns || jsonb_build_object('row', i, 'metric_key', k, 'field', 'value',
        'message', 'The value is missing, so ' || d.name || ' cannot be calculated for ' || to_char(ps, 'FMMon YYYY'));
    elsif d.pattern <> 'count' then
      if nullif(rw ->> 'numerator', '') is null then
        warns := warns || jsonb_build_object('row', i, 'metric_key', k, 'field', 'numerator',
          'message', 'The numerator is missing, so ' || d.name || ' cannot be calculated for ' || to_char(ps, 'FMMon YYYY'));
      end if;
      if nullif(rw ->> 'denominator', '') is null then
        warns := warns || jsonb_build_object('row', i, 'metric_key', k, 'field', 'denominator',
          'message', 'The denominator is missing, so ' || d.name || ' cannot be calculated for ' || to_char(ps, 'FMMon YYYY'));
      end if;
    end if;
  end loop;
  -- Active measures with no row at all.
  for d in select * from gov.sla_definitions x where x.engagement_id = p_engagement and x.active and not (x.metric_key = any (seen)) loop
    warns := warns || jsonb_build_object('row', null, 'metric_key', d.metric_key, 'message', d.name || ' has no row, so it cannot be calculated');
  end loop;
  return jsonb_build_object('errors', errs, 'warnings', warns);
end;
$$;
revoke all on function gov.validate_service_report(uuid, date, jsonb) from public;
grant execute on function gov.validate_service_report(uuid, date, jsonb) to authenticated;

-- -----------------------------------------------------------------------------
-- 1, 7  One customer at a time, with the home screen for its engagements
-- -----------------------------------------------------------------------------
create function gov.supplier_home(p_tenant uuid, p_customer uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  types text[];
  home text;
  last_ps date := (date_trunc('month', gov.today()) - interval '1 month')::date;
begin
  if not gov.is_member(p_tenant) then
    raise exception 'Not a member of this organisation' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from gov.suppliers s where s.supplier_tenant_id = p_tenant and s.tenant_id = p_customer and s.participation = 'full_account') then
    raise exception 'Customer not found' using errcode = 'no_data_found';
  end if;
  select array_agg(distinct e.engagement_type) into types
  from gov.engagements e join gov.suppliers s on s.id = e.supplier_id
  where s.supplier_tenant_id = p_tenant and e.tenant_id = p_customer and s.participation = 'full_account' and e.shared_with_supplier
    and e.status in ('mobilising', 'active');
  home := case
    when types && array['managed_service', 'saas'] then 'managed_services'
    when types && array['project', 'consultancy'] then 'project'
    when types && array['staff_augmentation'] then 'resource'
    else 'general' end;
  return (
    with engs as (
      select e.* from gov.engagements e join gov.suppliers s on s.id = e.supplier_id
       where s.supplier_tenant_id = p_tenant and e.tenant_id = p_customer and s.participation = 'full_account' and e.shared_with_supplier
    )
    select jsonb_build_object(
      'customer', jsonb_build_object('tenant', p_customer, 'name', (select name from gov.tenants where id = p_customer)),
      'home', home,
      'engagement_types', coalesce(to_jsonb(types), '[]'::jsonb),
      'engagements', coalesce((select jsonb_agg(jsonb_build_object('id', engs.id, 'ref', engs.ref, 'title', engs.title, 'type', engs.engagement_type,
                                                                   'status', engs.status) order by engs.title) from engs), '[]'::jsonb),
      'exceptions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'ref', x.ref, 'title', x.title, 'due', x.response_due,
                                                                  'engagement', x.engagement_id, 'severity', x.severity) order by x.response_due)
                                from gov.exceptions x join engs on engs.id = x.engagement_id
                               where x.shared_with_supplier and x.status = 'raised'), '[]'::jsonb),
      'evidence_due', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'description', r.description, 'due', r.due_date,
                                                                    'engagement', r.engagement_id) order by r.due_date)
                                  from gov.evidence_requests r join engs on engs.id = r.engagement_id where r.status = 'open'), '[]'::jsonb),
      'reports_due', coalesce((select jsonb_agg(jsonb_build_object('engagement', engs.id, 'title', engs.title, 'period', last_ps,
                                                                   'due', gov.add_business_days((last_ps + interval '1 month - 1 day')::date, 5)))
                                 from engs
                                where engs.engagement_type in ('managed_service', 'saas') and engs.status = 'active'
                                  and exists (select 1 from gov.sla_definitions d where d.engagement_id = engs.id and d.active)
                                  and not exists (select 1 from gov.service_reports r where r.engagement_id = engs.id and r.period_start = last_ps
                                                  and r.status in ('current', 'disputed'))), '[]'::jsonb),
      'milestones', coalesce((select jsonb_agg(jsonb_build_object('engagement', engs.id, 'ref', l.ref, 'title', l.title, 'due', l.planned_end,
                                                                  'status', coalesce((select a.status from gov.acceptance_submissions a where a.sow_line_id = l.id
                                                                                      order by a.cycle desc limit 1), 'not_submitted')) order by l.planned_end)
                                from engs join gov.sow_versions v on v.engagement_id = engs.id and v.status = 'approved'
                                join gov.sow_lines l on l.sow_version_id = v.id
                               where l.line_type in ('milestone', 'deliverable')), '[]'::jsonb),
      'rejections', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'engagement', a.engagement_id, 'reason', a.decision_note,
                                                                  'resubmit_by', a.condition_due, 'decided_at', a.decided_at) order by a.decided_at desc)
                                from gov.acceptance_submissions a join engs on engs.id = a.engagement_id
                               where a.status = 'rejected'
                                 and not exists (select 1 from gov.acceptance_submissions b where b.sow_line_id = a.sow_line_id and b.cycle > a.cycle)), '[]'::jsonb),
      'acceptance_pending', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'engagement', a.engagement_id, 'deemed_on', a.deemed_on))
                                        from gov.acceptance_submissions a join engs on engs.id = a.engagement_id
                                       where a.status = 'submitted'), '[]'::jsonb),
      'timesheets_due', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'period_start', t.period_start, 'status', t.status,
                                                                      'engagement', t.engagement_id))
                                    from gov.timesheets t join engs on engs.id = t.engagement_id
                                   where t.status in ('draft', 'rejected') and t.period_end <= gov.today()), '[]'::jsonb),
      'onboarding_requests', coalesce((select jsonb_agg(jsonb_build_object('code', i.code, 'title', i.title, 'detail', i.detail, 'due', i.due_date,
                                                                           'status', i.status) order by i.due_date)
                                         from gov.onboarding_items i join gov.suppliers s on s.id = i.supplier_id
                                        where s.supplier_tenant_id = p_tenant and s.tenant_id = p_customer and i.status in ('open', 'expired')), '[]'::jsonb)
    )
  );
end;
$$;
revoke all on function gov.supplier_home(uuid, uuid) from public;
grant execute on function gov.supplier_home(uuid, uuid) to authenticated;
