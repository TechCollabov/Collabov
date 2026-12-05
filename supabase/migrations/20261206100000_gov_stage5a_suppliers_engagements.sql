-- Governance backend, stage 5a: suppliers, onboarding and screening,
-- engagements, structured SOWs, work orders, mobilisation and access.
--
-- Spec P1.2 (BYOV fast-track M10-R07, duplicate detection, informal
-- arrangements), P1.8 (M12-R01 SOW lines, M12-R02 work orders, versions),
-- P1.9 (M10-R01..R05 checklist by type and risk tier, screening blocks
-- activation, decisions with dated conditions, missed condition → exception)
-- and P1.10 (M11-R01..R03 mobilisation actions with owners and due dates,
-- readiness, go-live approval by EO and VL, access grants with 90-day review).

-- -----------------------------------------------------------------------------
-- Suppliers (TenantSupplier)
-- -----------------------------------------------------------------------------

create table gov.suppliers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  name text not null check (length(btrim(name)) between 2 and 200),
  company_number text,
  vat_number text,
  domain text,
  supplier_type text not null default 'msp' check (supplier_type in (
    'msp', 'mssp', 'saas', 'ai_provider', 'consultancy', 'agency', 'contractor', 'hardware', 'telecoms', 'other')),
  services text[] not null default '{}',
  location text,
  country char(2) not null default 'GB',
  size_band text check (size_band is null or size_band in ('micro', 'small', 'medium', 'large')),
  risk_tier text not null default 'medium' check (risk_tier in ('low', 'medium', 'high', 'critical')),
  personal_data boolean not null default false,
  status text not null default 'onboarding' check (status in ('onboarding', 'active', 'conditional', 'rejected', 'offboarded')),
  participation text not null default 'non_participating' check (participation in ('non_participating', 'invited', 'full_account')),
  relationship_since date,
  fast_track boolean not null default false,
  screening_status text not null default 'not_run' check (screening_status in ('not_run', 'clear', 'possible_match', 'cleared', 'confirmed_match')),
  screening_note text,
  screened_at timestamptz,
  screened_by uuid references auth.users (id),
  decision_note text,
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  contact_name text,
  contact_email text,
  owner_user uuid references auth.users (id),
  supplier_tenant_id uuid references gov.tenants (id) on delete set null,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  source gov.record_source not null default 'manual'
);
create index suppliers_tenant on gov.suppliers (tenant_id, name);

-- Agreements may name their supplier record.
alter table gov.agreements add column supplier_id uuid references gov.suppliers (id) on delete set null;

-- The onboarding checklist (or, for fast-tracked suppliers, tracked conditions).
create table gov.onboarding_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  supplier_id uuid not null references gov.suppliers (id) on delete cascade,
  code text,
  title text not null,
  detail text not null default '',
  mandatory boolean not null default true,
  due_date date,
  status text not null default 'open' check (status in ('open', 'received', 'accepted', 'waived', 'expired')),
  expires_on date,
  document_id uuid references gov.documents (id) on delete set null,
  note text,
  updated_by uuid references auth.users (id),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index onboarding_items_supplier on gov.onboarding_items (supplier_id);

-- M10-R01: checklist by supplier type × inherent risk tier.
create function gov.default_checklist(p_type text, p_tier text, p_personal_data boolean)
returns table (code text, title text, detail text, mandatory boolean)
language sql immutable set search_path = '' as $$
  select * from (values
    ('company', 'Company details and registration', 'Registered name, number and address from the official registry document.', true),
    ('insurance', 'Insurance certificates', 'Professional indemnity and public liability, with expiry dates.', true),
    ('bank', 'Bank details confirmation', 'On supplier letterhead, checked by a call-back.', true),
    ('security_q', 'Security questionnaire', 'Information security controls, incident handling and access management.', p_tier in ('medium', 'high', 'critical'))
  ) v(code, title, detail, mandatory)
  where v.code <> 'security_q' or p_tier <> 'low'
  union all
  select 'dpa', 'Data processing agreement', 'Signed DPA covering the personal data processed.', true where p_personal_data
  union all
  select 'subprocessors', 'Sub-processor list', 'Every sub-processor with location.', true where p_personal_data
  union all
  select 'certs', 'Certifications', 'ISO 27001, Cyber Essentials Plus or equivalent, with expiry.', p_tier in ('high', 'critical')
  where p_tier in ('high', 'critical') or p_type in ('mssp', 'msp')
  union all
  select 'soc', 'SOC capability and incident notification', 'SOC coverage, escalation times and incident-notification terms.', true where p_type = 'mssp'
  union all
  select 'ai_terms', 'AI provider terms', 'Model hosting location, no training on customer data, output IP and retention.', true where p_type = 'ai_provider'
  union all
  select 'bc', 'Business continuity plan', 'Tested in the last 12 months.', true where p_tier in ('high', 'critical');
$$;

-- Possible duplicates by company number, VAT number or domain (P1.2 edge case).
create function gov.find_duplicate_suppliers(p_tenant uuid, p_company_number text, p_vat text, p_domain text, p_name text default null)
returns table (id uuid, name text, matched_on text)
language sql stable security definer set search_path = '' as $$
  select s.id, s.name,
         case when nullif(btrim(p_company_number), '') is not null and lower(s.company_number) = lower(btrim(p_company_number)) then 'company number'
              when nullif(btrim(p_vat), '') is not null and lower(regexp_replace(s.vat_number, '\s', '', 'g')) = lower(regexp_replace(p_vat, '\s', '', 'g')) then 'VAT number'
              when nullif(btrim(p_domain), '') is not null and lower(s.domain) = lower(regexp_replace(btrim(p_domain), '^(https?://)?(www\.)?', '')) then 'domain'
              else 'name' end
  from gov.suppliers s
  where s.tenant_id = p_tenant and gov.is_member(p_tenant) and (
    (nullif(btrim(p_company_number), '') is not null and lower(s.company_number) = lower(btrim(p_company_number)))
    or (nullif(btrim(p_vat), '') is not null and lower(regexp_replace(s.vat_number, '\s', '', 'g')) = lower(regexp_replace(p_vat, '\s', '', 'g')))
    or (nullif(btrim(p_domain), '') is not null and lower(s.domain) = lower(regexp_replace(btrim(p_domain), '^(https?://)?(www\.)?', '')))
    or (nullif(btrim(p_name), '') is not null and lower(s.name) = lower(btrim(p_name)))
  );
$$;

create function gov.can_manage_suppliers(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.has_role(p_tenant, array['org_admin', 'vendor_lead', 'procurement', 'contract_manager', 'engagement_owner']::gov.member_role[]);
$$;

-- Supplier rules: activation needs clear screening; domain normalised.
create function gov.supplier_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
begin
  new.domain := nullif(lower(regexp_replace(btrim(coalesce(new.domain, '')), '^(https?://)?(www\.)?', '')), '');
  new.contact_email := nullif(lower(btrim(coalesce(new.contact_email, ''))), '');
  if tg_op = 'INSERT' then
    new.screening_status := 'not_run';
    new.screened_at := null; new.screened_by := null;
    new.decided_at := null; new.decided_by := null;
    new.participation := 'non_participating';
    new.supplier_tenant_id := null;
    -- BYOV fast-track (M10-R07): an existing relationship goes straight to
    -- active; the checklist becomes dated conditions. Screening still runs.
    if new.relationship_since is not null then
      new.fast_track := true;
      new.status := 'active';
    else
      new.fast_track := false;
      new.status := 'onboarding';
    end if;
    return new;
  end if;
  if not deciding then
    if new.status is distinct from old.status or new.screening_status is distinct from old.screening_status
       or new.participation is distinct from old.participation or new.supplier_tenant_id is distinct from old.supplier_tenant_id
       or new.decided_by is distinct from old.decided_by or new.screened_by is distinct from old.screened_by then
      raise exception 'Use the onboarding and screening actions to change a supplier''s status' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end;
$$;
create trigger suppliers_rules before insert or update on gov.suppliers
  for each row execute function gov.supplier_rules();

-- Create the checklist or conditions once the supplier exists.
create function gov.supplier_after_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into gov.onboarding_items (tenant_id, supplier_id, code, title, detail, mandatory, due_date)
  select new.tenant_id, new.id, c.code, c.title, c.detail, c.mandatory,
         case when new.fast_track then current_date + 60 else current_date + 30 end
  from gov.default_checklist(new.supplier_type, new.risk_tier, new.personal_data) c;
  return new;
end;
$$;
create trigger suppliers_checklist after insert on gov.suppliers
  for each row execute function gov.supplier_after_insert();

-- M10-R04: record a screening result (RC or org admin). A possible match
-- blocks activation (and suspends a fast-track) until RC records a disposition.
create function gov.record_screening(p_supplier uuid, p_result text, p_note text default null)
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
  perform set_config('gov.deciding', 'off', true);
  if p_result = 'possible_match' then
    insert into gov.exceptions (tenant_id, kind, severity, title, detail, entity, entity_id, created_by)
    values (s.tenant_id, 'screening_match', 'high', 'Screening possible match: ' || s.name,
            coalesce(p_note, 'Risk and compliance must review the match before the supplier can be active.'), 'supplier', s.id, auth.uid())
    on conflict do nothing;
    perform gov.notify(s.tenant_id, array['risk_compliance']::gov.member_role[], null, 'screening_match',
      'Screening possible match: ' || s.name, 'Record a disposition to unblock this supplier.', '/app/suppliers/' || s.id, true);
  elsif p_result in ('clear', 'cleared') then
    update gov.exceptions set status = 'closed', close_note = 'Screening ' || p_result || coalesce(': ' || p_note, '')
     where entity_id = s.id and kind = 'screening_match' and status in ('open', 'in_progress');
  end if;
  return s;
end;
$$;

-- M10-R05: approve, approve with dated conditions, or reject.
create function gov.decide_onboarding(p_supplier uuid, p_decision text, p_note text default null)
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

create function gov.onboarding_item_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  -- Expired evidence (e.g. an old insurance certificate) is not accepted.
  if new.status = 'accepted' and new.expires_on is not null and new.expires_on < current_date then
    new.status := 'expired';
  end if;
  return new;
end;
$$;
create trigger onboarding_items_rules before insert or update on gov.onboarding_items
  for each row execute function gov.onboarding_item_rules();

-- -----------------------------------------------------------------------------
-- Engagements
-- -----------------------------------------------------------------------------

create sequence gov.engagement_seq;
create table gov.engagements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  title text not null check (length(btrim(title)) between 2 and 200),
  supplier_id uuid not null references gov.suppliers (id),
  agreement_id uuid references gov.agreements (id) on delete set null,
  engagement_type text not null default 'managed_service' check (engagement_type in (
    'managed_service', 'project', 'staff_augmentation', 'saas', 'consultancy', 'other')),
  owner_user uuid references auth.users (id),
  status text not null default 'draft' check (status in ('draft', 'mobilising', 'active', 'closed', 'cancelled')),
  readiness text not null default 'not_started' check (readiness in ('not_started', 'in_progress', 'ready', 'blocked')),
  readiness_reason text,
  existing boolean not null default false,
  no_contract_ack_by uuid references auth.users (id),
  no_contract_ack_at timestamptz,
  start_date date,
  end_date date,
  go_live_date date,
  currency char(3) not null default 'GBP',
  -- Engagement model and jurisdiction context (spec v1.4).
  delivery_countries text[] not null default '{GB}',
  data_countries text[] not null default '{GB}',
  shared_with_supplier boolean not null default false,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  source gov.record_source not null default 'manual',
  source_ref text,
  check (end_date is null or start_date is null or end_date >= start_date)
);
create index engagements_tenant on gov.engagements (tenant_id, status);

create function gov.engagement_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  sup gov.suppliers;
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
begin
  select * into sup from gov.suppliers where id = new.supplier_id;
  if sup.id is null or sup.tenant_id <> new.tenant_id then
    raise exception 'Supplier belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;
  if new.agreement_id is not null and not exists (select 1 from gov.agreements a where a.id = new.agreement_id and a.tenant_id = new.tenant_id) then
    raise exception 'Agreement belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;
  if tg_op = 'INSERT' then
    new.ref := coalesce(new.ref, 'EN-' || lpad(nextval('gov.engagement_seq')::text, 4, '0'));
    new.no_contract_ack_by := null; new.no_contract_ack_at := null;
    if sup.status = 'rejected' then
      raise exception 'This supplier was rejected in onboarding' using errcode = 'check_violation';
    end if;
    -- BYOV (P1.10): an engagement already in delivery skips mobilisation.
    if new.existing then
      new.status := 'active';
      new.readiness := 'ready';
      new.readiness_reason := 'Existing engagement';
    else
      new.status := 'draft';
      new.readiness := 'not_started';
      new.readiness_reason := null;
    end if;
    return new;
  end if;
  if not deciding and (new.readiness is distinct from old.readiness or new.existing is distinct from old.existing
       or new.no_contract_ack_by is distinct from old.no_contract_ack_by
       or (new.status is distinct from old.status and not (new.status in ('closed', 'cancelled') or (old.status = 'draft' and new.status = 'mobilising')))) then
    raise exception 'Use the engagement actions to change readiness or go live' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger engagements_rules before insert or update on gov.engagements
  for each row execute function gov.engagement_rules();

-- Informal arrangement: CM acknowledges there is no executed contract.
create function gov.acknowledge_no_contract(p_engagement uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
begin
  select * into e from gov.engagements where id = p_engagement;
  if e.id is null or not gov.is_member(e.tenant_id) then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  if not gov.has_role(e.tenant_id, array['contract_manager', 'legal', 'org_admin']::gov.member_role[]) then
    raise exception 'Only a contract manager can acknowledge this' using errcode = 'insufficient_privilege';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.engagements set no_contract_ack_by = auth.uid(), no_contract_ack_at = now() where id = p_engagement;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- Structured SOW (M12-R01) with versions
-- -----------------------------------------------------------------------------

create table gov.sow_versions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  version integer not null,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'superseded')),
  objective text not null default '',
  in_scope text not null default '',
  out_of_scope text not null default '',
  customer_responsibilities text not null default '',
  supplier_responsibilities text not null default '',
  acceptance_window_days integer not null default 10 check (acceptance_window_days between 1 and 90),
  invoicing_cadence text,
  cap_amount numeric(14, 2),
  document_id uuid references gov.documents (id) on delete set null,
  executed boolean not null default false,
  approval_request_id uuid references gov.approval_requests (id),
  approved_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  source gov.record_source not null default 'manual',
  unique (engagement_id, version)
);

create table gov.sow_lines (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  sow_version_id uuid not null references gov.sow_versions (id) on delete cascade,
  ref text not null,
  line_type text not null check (line_type in ('deliverable', 'milestone', 'service', 'role', 'capacity')),
  title text not null check (length(btrim(title)) > 0),
  description text not null default '',
  price_basis text not null default 'fixed' check (price_basis in ('fixed', 'rate_line', 'unit')),
  amount numeric(14, 2) check (amount is null or amount >= 0),
  rate numeric(14, 2) check (rate is null or rate >= 0),
  unit text,
  quantity numeric(12, 2) check (quantity is null or quantity >= 0),
  acceptance_criteria text,
  planned_start date,
  planned_end date,
  depends_on uuid[] not null default '{}',
  source gov.record_source not null default 'manual',
  ai_drafted boolean not null default false,
  created_at timestamptz not null default now(),
  -- M12-R01: deliverables and milestones need acceptance criteria.
  constraint sow_line_acceptance check (line_type not in ('deliverable', 'milestone') or length(btrim(coalesce(acceptance_criteria, ''))) > 0),
  unique (sow_version_id, ref)
);

-- Value of a line: fixed amount, or rate × quantity.
create function gov.sow_line_value(l gov.sow_lines)
returns numeric language sql immutable as $$
  select coalesce(l.amount, coalesce(l.rate, 0) * coalesce(l.quantity, 0));
$$;

create function gov.sow_line_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  v gov.sow_versions;
  cyc boolean;
begin
  select * into v from gov.sow_versions where id = new.sow_version_id;
  if v.tenant_id <> new.tenant_id then
    raise exception 'SOW belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;
  if v.status <> 'draft' and coalesce(current_setting('gov.deciding', true), '') <> 'on' then
    raise exception 'SOW version % is %; start a new version to change it', v.version, v.status using errcode = 'check_violation';
  end if;
  if new.id = any (new.depends_on) then
    raise exception 'A line cannot depend on itself' using errcode = 'check_violation';
  end if;
  if exists (select 1 from unnest(new.depends_on) d where not exists (select 1 from gov.sow_lines l where l.id = d and l.sow_version_id = new.sow_version_id)) then
    raise exception 'Dependencies must be lines of the same SOW version' using errcode = 'foreign_key_violation';
  end if;
  -- M12-R01: no dependency cycles.
  with recursive walk(id, path) as (
    select d, array[new.id, d] from unnest(new.depends_on) d
    union all
    select x, w.path || x from walk w join gov.sow_lines l on l.id = w.id
      cross join lateral unnest(case when l.id = new.id then new.depends_on else l.depends_on end) x
    where not x = any (w.path[2:]) and array_length(w.path, 1) < 200
  )
  select exists (select 1 from walk where id = new.id) into cyc;
  if cyc then
    raise exception 'This dependency would create a cycle' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger sow_lines_rules before insert or update on gov.sow_lines
  for each row execute function gov.sow_line_rules();

create function gov.sow_line_delete_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from gov.sow_versions v where v.id = old.sow_version_id and v.status <> 'draft') then
    raise exception 'Lines of an approved or submitted SOW cannot be deleted' using errcode = 'check_violation';
  end if;
  return old;
end;
$$;
create trigger sow_lines_delete_rules before delete on gov.sow_lines
  for each row execute function gov.sow_line_delete_rules();

create function gov.sow_version_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    if new.tenant_id <> (select e.tenant_id from gov.engagements e where e.id = new.engagement_id) then
      raise exception 'Engagement belongs to another organisation' using errcode = 'foreign_key_violation';
    end if;
    new.version := coalesce((select max(v.version) + 1 from gov.sow_versions v where v.engagement_id = new.engagement_id), 1);
    new.status := 'draft';
    new.approved_at := null; new.approval_request_id := null; new.executed := false;
    return new;
  end if;
  if not deciding then
    if new.status is distinct from old.status or new.approval_request_id is distinct from old.approval_request_id
       or new.approved_at is distinct from old.approved_at or new.version <> old.version then
      raise exception 'Submit the SOW for approval to change its status' using errcode = 'insufficient_privilege';
    end if;
    if old.status <> 'draft' and (to_jsonb(new) - array['document_id', 'executed']) is distinct from (to_jsonb(old) - array['document_id', 'executed']) then
      raise exception 'SOW version % is %; start a new version to change it', old.version, old.status using errcode = 'check_violation';
    end if;
    -- Never claim signed: only legal marks a version executed.
    if new.executed and not old.executed and not gov.is_legal(new.tenant_id) then
      raise exception 'Only legal can mark a SOW as executed' using errcode = 'insufficient_privilege';
    end if;
  end if;
  return new;
end;
$$;
create trigger sow_versions_rules before insert or update on gov.sow_versions
  for each row execute function gov.sow_version_rules();

-- Start a new draft version, copying the latest one's lines.
create function gov.new_sow_version(p_engagement uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
  prev gov.sow_versions;
  v uuid;
  m jsonb := '{}'::jsonb;
  l record;
  nid uuid;
begin
  select * into e from gov.engagements where id = p_engagement;
  if e.id is null or not gov.is_member(e.tenant_id) then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  if not gov.can_manage_suppliers(e.tenant_id) then
    raise exception 'Your role cannot edit SOWs' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from gov.sow_versions where engagement_id = p_engagement and status in ('draft', 'submitted')) then
    raise exception 'Finish the open draft or submitted version first' using errcode = 'check_violation';
  end if;
  select * into prev from gov.sow_versions where engagement_id = p_engagement order by version desc limit 1;
  insert into gov.sow_versions (tenant_id, engagement_id, version, objective, in_scope, out_of_scope, customer_responsibilities,
                                supplier_responsibilities, acceptance_window_days, invoicing_cadence, cap_amount, created_by)
  values (e.tenant_id, p_engagement, 0, coalesce(prev.objective, ''), coalesce(prev.in_scope, ''), coalesce(prev.out_of_scope, ''),
          coalesce(prev.customer_responsibilities, ''), coalesce(prev.supplier_responsibilities, ''),
          coalesce(prev.acceptance_window_days, 10), prev.invoicing_cadence, prev.cap_amount, auth.uid())
  returning id into v;
  if prev.id is not null then
    for l in select * from gov.sow_lines where sow_version_id = prev.id order by created_at loop
      nid := gen_random_uuid();
      m := m || jsonb_build_object(l.id::text, nid);
      insert into gov.sow_lines (id, tenant_id, sow_version_id, ref, line_type, title, description, price_basis, amount, rate, unit,
                                 quantity, acceptance_criteria, planned_start, planned_end, depends_on, source)
      values (nid, l.tenant_id, v, l.ref, l.line_type, l.title, l.description, l.price_basis, l.amount, l.rate, l.unit,
              l.quantity, l.acceptance_criteria, l.planned_start, l.planned_end, '{}', l.source);
    end loop;
    update gov.sow_lines nl set depends_on = coalesce((select array_agg((m ->> d::text)::uuid) from unnest(ol.depends_on) d), '{}')
      from gov.sow_lines ol where ol.sow_version_id = prev.id and nl.id = (m ->> ol.id::text)::uuid and cardinality(ol.depends_on) > 0;
  end if;
  return v;
end;
$$;

-- Submit a draft version for approval; the payload is the exact SOW content.
create function gov.submit_sow(p_version uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v gov.sow_versions;
  e gov.engagements;
  total numeric;
  req uuid;
  payload jsonb;
begin
  select * into v from gov.sow_versions where id = p_version for update;
  if v.id is null or not gov.is_member(v.tenant_id) then
    raise exception 'SOW not found' using errcode = 'no_data_found';
  end if;
  if not gov.can_manage_suppliers(v.tenant_id) then
    raise exception 'Your role cannot submit SOWs' using errcode = 'insufficient_privilege';
  end if;
  if v.status <> 'draft' then
    raise exception 'Only a draft can be submitted' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from gov.sow_lines where sow_version_id = v.id) then
    raise exception 'Add at least one SOW line first' using errcode = 'check_violation';
  end if;
  if coalesce(btrim(v.objective), '') = '' then
    raise exception 'Write the objective first' using errcode = 'check_violation';
  end if;
  select * into e from gov.engagements where id = v.engagement_id;
  select coalesce(sum(gov.sow_line_value(l)), 0) into total from gov.sow_lines l where l.sow_version_id = v.id;
  payload := jsonb_build_object(
    'engagement', e.ref || ' ' || e.title, 'version', v.version, 'objective', v.objective,
    'lines', (select jsonb_agg(jsonb_build_object('ref', l.ref, 'type', l.line_type, 'title', l.title, 'basis', l.price_basis,
                                                   'amount', l.amount, 'rate', l.rate, 'unit', l.unit, 'quantity', l.quantity,
                                                   'acceptance', l.acceptance_criteria) order by l.ref)
              from gov.sow_lines l where l.sow_version_id = v.id),
    'total', total);
  insert into gov.approval_requests (tenant_id, action_type, title, payload, amount, requested_by, entity, entity_id)
  values (v.tenant_id, 'sow_version', e.title || ' · SOW v' || v.version, payload, total, auth.uid(), 'sow_version', v.id)
  returning id into req;
  perform set_config('gov.deciding', 'on', true);
  update gov.sow_versions set status = 'submitted', approval_request_id = req where id = v.id;
  perform set_config('gov.deciding', 'off', true);
  return req;
end;
$$;

-- -----------------------------------------------------------------------------
-- Work orders (M12-R02)
-- -----------------------------------------------------------------------------

create table gov.work_orders (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  sow_version_id uuid not null references gov.sow_versions (id),
  ref text not null,
  title text not null,
  value numeric(14, 2) not null check (value >= 0),
  start_date date,
  status text not null default 'draft' check (status in ('draft', 'issued', 'accepted', 'started', 'completed', 'cancelled')),
  supplier_accepted_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  unique (engagement_id, ref)
);

create function gov.work_order_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  v gov.sow_versions;
  sow_total numeric;
  used numeric;
begin
  select * into v from gov.sow_versions where id = new.sow_version_id;
  if v.engagement_id <> new.engagement_id or v.tenant_id <> new.tenant_id then
    raise exception 'The SOW belongs to another engagement' using errcode = 'foreign_key_violation';
  end if;
  if v.status <> 'approved' then
    raise exception 'Work orders need an approved SOW version' using errcode = 'check_violation';
  end if;
  select coalesce(sum(gov.sow_line_value(l)), 0) into sow_total from gov.sow_lines l where l.sow_version_id = v.id;
  select coalesce(sum(w.value), 0) into used from gov.work_orders w
   where w.engagement_id = new.engagement_id and w.status <> 'cancelled' and w.id <> new.id;
  if new.status <> 'cancelled' and used + new.value > sow_total then
    raise exception 'This work order (£%) is more than the SOW value remaining (£%). Raise a change note to increase the SOW.',
      to_char(new.value, 'FM999,999,990.00'), to_char(greatest(sow_total - used, 0), 'FM999,999,990.00') using errcode = 'check_violation';
  end if;
  if new.status in ('started', 'completed') and new.supplier_accepted_at is null then
    raise exception 'A work order cannot start before the supplier accepts it' using errcode = 'check_violation';
  end if;
  if new.status = 'accepted' and (tg_op = 'INSERT' or old.status <> 'accepted') then
    new.supplier_accepted_at := coalesce(new.supplier_accepted_at, now());
  end if;
  return new;
end;
$$;
create trigger work_orders_rules before insert or update on gov.work_orders
  for each row execute function gov.work_order_rules();

-- -----------------------------------------------------------------------------
-- Mobilisation (M11-R01..R03)
-- -----------------------------------------------------------------------------

create table gov.mobilisation_actions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  title text not null check (length(btrim(title)) > 0),
  owner_user uuid not null references auth.users (id),
  due_date date not null,
  mandatory boolean not null default false,
  for_supplier boolean not null default false,
  status text not null default 'open' check (status in ('open', 'done', 'blocked')),
  depends_on uuid references gov.mobilisation_actions (id) on delete set null,
  sow_line_id uuid references gov.sow_lines (id) on delete set null,
  done_at timestamptz,
  done_by uuid references auth.users (id),
  source gov.record_source not null default 'manual',
  created_at timestamptz not null default now()
);
create index mobilisation_engagement on gov.mobilisation_actions (engagement_id);

create table gov.access_grants (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  engagement_id uuid not null references gov.engagements (id) on delete cascade,
  person_name text not null,
  person_email text,
  system_name text not null,
  system_owner uuid not null references auth.users (id),
  status text not null default 'requested' check (status in ('requested', 'approved', 'provisioned', 'rejected', 'revoked')),
  provisioned_on date,
  review_due date generated always as (provisioned_on + 90) stored,
  decided_by uuid references auth.users (id),
  note text,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

-- Readiness: not_started → in_progress → ready when every mandatory action is
-- done; blocked when a mandatory action is 5+ business days overdue.
create function gov.recompute_readiness(p_engagement uuid, p_today date default current_date)
returns text language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
  total integer;
  open_m integer;
  late integer;
  r text;
begin
  select * into e from gov.engagements where id = p_engagement;
  if e.id is null or e.existing or e.status in ('active', 'closed', 'cancelled') then
    return e.readiness;
  end if;
  select count(*), count(*) filter (where mandatory and status <> 'done'),
         count(*) filter (where mandatory and status <> 'done' and gov.business_days_between(due_date, p_today) >= 5)
    into total, open_m, late
  from gov.mobilisation_actions where engagement_id = p_engagement;
  r := case when total = 0 then 'not_started' when late > 0 then 'blocked' when open_m = 0 then 'ready' else 'in_progress' end;
  if r is distinct from e.readiness then
    perform set_config('gov.deciding', 'on', true);
    update gov.engagements set readiness = r,
           readiness_reason = case when r = 'blocked' then late || ' mandatory action(s) overdue by 5 business days or more' end,
           status = case when e.status = 'draft' and total > 0 then 'mobilising' else e.status end
     where id = p_engagement;
    perform set_config('gov.deciding', 'off', true);
    if r = 'blocked' then
      perform gov.notify(e.tenant_id, null, array[e.owner_user], 'mobilisation_blocked', 'Mobilisation blocked: ' || e.title,
        'A mandatory action is overdue by 5 business days.', '/app/engagements/' || e.id || '/mobilisation', true);
    end if;
  end if;
  return r;
end;
$$;

create function gov.mobilisation_after()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform gov.recompute_readiness(coalesce(new.engagement_id, old.engagement_id));
  return coalesce(new, old);
end;
$$;
create trigger mobilisation_readiness after insert or update or delete on gov.mobilisation_actions
  for each row execute function gov.mobilisation_after();

create function gov.mobilisation_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.tenant_id <> (select e.tenant_id from gov.engagements e where e.id = new.engagement_id) then
    raise exception 'Engagement belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;
  if not exists (select 1 from gov.memberships m where m.tenant_id = new.tenant_id and m.user_id = new.owner_user) then
    raise exception 'The owner must be a member of this organisation' using errcode = 'foreign_key_violation';
  end if;
  if new.status = 'done' and (tg_op = 'INSERT' or old.status <> 'done') then
    new.done_at := now(); new.done_by := auth.uid();
  elsif new.status <> 'done' then
    new.done_at := null; new.done_by := null;
  end if;
  return new;
end;
$$;
create trigger mobilisation_rules before insert or update on gov.mobilisation_actions
  for each row execute function gov.mobilisation_rules();

-- Go-live (M11-R02): refused while mandatory actions are open; otherwise an
-- approval by the engagement owner then a vendor lead.
create function gov.request_go_live(p_engagement uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
  open_list text;
  req uuid;
begin
  select * into e from gov.engagements where id = p_engagement;
  if e.id is null or not gov.is_member(e.tenant_id) then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  if not gov.can_manage_suppliers(e.tenant_id) then
    raise exception 'Your role cannot request go-live' using errcode = 'insufficient_privilege';
  end if;
  if e.status not in ('draft', 'mobilising') then
    raise exception 'This engagement is already %', e.status using errcode = 'check_violation';
  end if;
  if (select s.status from gov.suppliers s where s.id = e.supplier_id) not in ('active', 'conditional') then
    raise exception 'The supplier must pass onboarding before go-live' using errcode = 'check_violation';
  end if;
  select string_agg(title, '; ' order by due_date) into open_list from gov.mobilisation_actions
   where engagement_id = p_engagement and mandatory and status <> 'done';
  if open_list is not null then
    raise exception 'Go-live refused. Mandatory actions still open: %', open_list using errcode = 'check_violation';
  end if;
  if exists (select 1 from gov.approval_requests where entity = 'go_live' and entity_id = p_engagement and status = 'pending') then
    raise exception 'Go-live is already waiting for approval' using errcode = 'check_violation';
  end if;
  insert into gov.approval_requests (tenant_id, action_type, title, payload, requested_by, entity, entity_id, levels)
  values (e.tenant_id, 'go_live', 'Go-live: ' || e.title,
          jsonb_build_object('engagement', e.ref || ' ' || e.title, 'go_live_date', coalesce(e.go_live_date, current_date),
                             'mandatory_actions_done', (select count(*) from gov.mobilisation_actions where engagement_id = p_engagement and mandatory)),
          auth.uid(), 'go_live', p_engagement, array['engagement_owner', 'vendor_lead']::gov.member_role[])
  returning id into req;
  return req;
end;
$$;

-- Access grants: the named system owner approves and confirms provisioning.
create function gov.access_grant_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.tenant_id <> (select e.tenant_id from gov.engagements e where e.id = new.engagement_id) then
      raise exception 'Engagement belongs to another organisation' using errcode = 'foreign_key_violation';
    end if;
    -- Existing access recorded at setup (BYOV) may start as provisioned.
    if new.status not in ('requested', 'provisioned') or (new.status = 'provisioned' and new.provisioned_on is null) then
      new.status := 'requested';
    end if;
    return new;
  end if;
  if new.status is distinct from old.status then
    if auth.uid() is not null and auth.uid() <> old.system_owner then
      raise exception 'Only the system owner can approve or confirm access' using errcode = 'insufficient_privilege';
    end if;
    if not ((old.status = 'requested' and new.status in ('approved', 'rejected'))
         or (old.status = 'approved' and new.status in ('provisioned', 'rejected'))
         or (old.status = 'provisioned' and new.status = 'revoked')) then
      raise exception 'Access moves requested → approved → provisioned' using errcode = 'check_violation';
    end if;
    if new.status = 'provisioned' then new.provisioned_on := coalesce(new.provisioned_on, current_date); end if;
    new.decided_by := auth.uid();
  end if;
  return new;
end;
$$;
create trigger access_grants_rules before insert or update on gov.access_grants
  for each row execute function gov.access_grant_rules();

-- -----------------------------------------------------------------------------
-- Approval outcomes for SOW versions and go-live
-- -----------------------------------------------------------------------------

alter table gov.approval_requests drop constraint approval_requests_action_type_check;
alter table gov.approval_requests add constraint approval_requests_action_type_check check (action_type in (
  'external_invitation', 'demand_budget', 'exception_waiver', 'risk_acceptance', 'sow_version', 'change_request',
  'send_for_signature', 'invoice_export', 'credit_claim', 'dispute_step', 'notice', 'renewal_decision', 'shortlist',
  'award', 'supplier_status', 'go_live', 'byoc_invitation', 'other'));

create function gov.approval_outcome()
returns trigger language plpgsql security definer set search_path = '' as $$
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
  end if;
  perform set_config('gov.deciding', 'off', true);
  return new;
end;
$$;
-- On any update: status changes made inside triggers are not in the SET list.
create trigger approval_requests_outcome after update on gov.approval_requests
  for each row execute function gov.approval_outcome();

-- -----------------------------------------------------------------------------
-- Daily checks: overdue onboarding conditions, mobilisation readiness
-- -----------------------------------------------------------------------------

create function gov.run_daily_suppliers(p_today date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c record;
  raised integer := 0;
  e record;
begin
  -- P1.9: a condition still open on the next business day after its due date
  -- raises an obligation_overdue exception to vendor leads.
  for c in
    select i.*, s.name as supplier_name from gov.onboarding_items i join gov.suppliers s on s.id = i.supplier_id
    where i.mandatory and i.status in ('open', 'received', 'expired') and i.due_date is not null
      and s.status in ('active', 'conditional')
      and p_today >= gov.add_business_days(i.due_date, 1)
      and not exists (select 1 from gov.exceptions x where x.entity_id = i.id and x.kind = 'obligation_overdue')
  loop
    insert into gov.exceptions (tenant_id, kind, severity, title, detail, entity, entity_id, due_at, created_by)
    values (c.tenant_id, 'obligation_overdue', 'high', c.supplier_name || ': ' || c.title || ' overdue',
            'Onboarding condition due ' || to_char(c.due_date, 'FMDD Mon YYYY') || ' is still open.', 'onboarding_item', c.id,
            gov.add_business_days(p_today, 5), null);
    raised := raised + 1;
  end loop;
  for e in select id from gov.engagements where status in ('draft', 'mobilising') and not existing loop
    perform gov.recompute_readiness(e.id, p_today);
  end loop;
  return jsonb_build_object('conditions_overdue', raised);
end;
$$;

create or replace function gov.run_daily_all(p_today date default current_date)
returns jsonb language sql security definer set search_path = '' as $$
  select gov.run_daily(p_today) || gov.run_daily_suppliers(p_today);
$$;
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('gov-run-daily');
    perform cron.schedule('gov-run-daily', '15 6 * * *', 'select gov.run_daily_all()');
  end if;
exception when others then
  raise notice 'pg_cron not rescheduled: %', sqlerrm;
end $$;

-- -----------------------------------------------------------------------------
-- Audit, row-level security, grants
-- -----------------------------------------------------------------------------

create trigger suppliers_audit after insert or update or delete on gov.suppliers for each row execute function gov.audit_row();
create trigger onboarding_items_audit after insert or update or delete on gov.onboarding_items for each row execute function gov.audit_row();
create trigger engagements_audit after insert or update on gov.engagements for each row execute function gov.audit_row();
create trigger sow_versions_audit after insert or update on gov.sow_versions for each row execute function gov.audit_row();
create trigger sow_lines_audit after insert or update or delete on gov.sow_lines for each row execute function gov.audit_row();
create trigger work_orders_audit after insert or update on gov.work_orders for each row execute function gov.audit_row();
create trigger mobilisation_audit after insert or update or delete on gov.mobilisation_actions for each row execute function gov.audit_row();
create trigger access_grants_audit after insert or update on gov.access_grants for each row execute function gov.audit_row();

alter table gov.suppliers enable row level security;
alter table gov.onboarding_items enable row level security;
alter table gov.engagements enable row level security;
alter table gov.sow_versions enable row level security;
alter table gov.sow_lines enable row level security;
alter table gov.work_orders enable row level security;
alter table gov.mobilisation_actions enable row level security;
alter table gov.access_grants enable row level security;

create policy suppliers_read on gov.suppliers for select to authenticated using (gov.is_member(tenant_id));
create policy suppliers_insert on gov.suppliers for insert to authenticated with check (gov.can_manage_suppliers(tenant_id));
create policy suppliers_update on gov.suppliers for update to authenticated using (gov.can_manage_suppliers(tenant_id)) with check (gov.can_manage_suppliers(tenant_id));

create policy onboarding_read on gov.onboarding_items for select to authenticated using (gov.is_member(tenant_id));
create policy onboarding_write on gov.onboarding_items for all to authenticated
  using (gov.can_manage_suppliers(tenant_id) or gov.has_role(tenant_id, array['risk_compliance']::gov.member_role[]))
  with check (gov.can_manage_suppliers(tenant_id) or gov.has_role(tenant_id, array['risk_compliance']::gov.member_role[]));

create policy engagements_read on gov.engagements for select to authenticated using (gov.is_member(tenant_id));
create policy engagements_insert on gov.engagements for insert to authenticated with check (gov.can_manage_suppliers(tenant_id));
create policy engagements_update on gov.engagements for update to authenticated
  using (gov.can_manage_suppliers(tenant_id) or owner_user = auth.uid()) with check (gov.is_member(tenant_id));

create policy sow_versions_read on gov.sow_versions for select to authenticated using (gov.is_member(tenant_id));
create policy sow_versions_insert on gov.sow_versions for insert to authenticated with check (gov.can_manage_suppliers(tenant_id));
create policy sow_versions_update on gov.sow_versions for update to authenticated
  using (gov.can_manage_suppliers(tenant_id) or gov.is_legal(tenant_id)) with check (gov.is_member(tenant_id));
create policy sow_lines_read on gov.sow_lines for select to authenticated using (gov.is_member(tenant_id));
create policy sow_lines_write on gov.sow_lines for all to authenticated
  using (gov.can_manage_suppliers(tenant_id)) with check (gov.can_manage_suppliers(tenant_id));

create policy work_orders_read on gov.work_orders for select to authenticated using (gov.is_member(tenant_id));
create policy work_orders_write on gov.work_orders for all to authenticated
  using (gov.can_manage_suppliers(tenant_id) or gov.has_role(tenant_id, array['finance']::gov.member_role[]))
  with check (gov.can_manage_suppliers(tenant_id) or gov.has_role(tenant_id, array['finance']::gov.member_role[]));

create policy mobilisation_read on gov.mobilisation_actions for select to authenticated using (gov.is_member(tenant_id));
create policy mobilisation_write on gov.mobilisation_actions for all to authenticated
  using (gov.can_manage_suppliers(tenant_id) or owner_user = auth.uid())
  with check (gov.can_manage_suppliers(tenant_id) or owner_user = auth.uid());

create policy access_read on gov.access_grants for select to authenticated using (gov.is_member(tenant_id));
create policy access_insert on gov.access_grants for insert to authenticated with check (gov.can_manage_suppliers(tenant_id));
create policy access_update on gov.access_grants for update to authenticated
  using (system_owner = auth.uid() or gov.can_manage_suppliers(tenant_id)) with check (gov.is_member(tenant_id));

grant select, insert, update on gov.suppliers, gov.engagements, gov.sow_versions, gov.access_grants to authenticated;
grant select, insert, update, delete on gov.onboarding_items, gov.sow_lines, gov.work_orders, gov.mobilisation_actions to authenticated;
grant usage on sequence gov.engagement_seq to authenticated;

grant execute on function gov.default_checklist(text, text, boolean) to authenticated;
grant execute on function gov.find_duplicate_suppliers(uuid, text, text, text, text) to authenticated;
grant execute on function gov.can_manage_suppliers(uuid) to authenticated;
grant execute on function gov.record_screening(uuid, text, text) to authenticated;
grant execute on function gov.decide_onboarding(uuid, text, text) to authenticated;
grant execute on function gov.acknowledge_no_contract(uuid) to authenticated;
grant execute on function gov.new_sow_version(uuid) to authenticated;
grant execute on function gov.submit_sow(uuid) to authenticated;
grant execute on function gov.sow_line_value(gov.sow_lines) to authenticated;
grant execute on function gov.request_go_live(uuid) to authenticated;
grant execute on function gov.recompute_readiness(uuid, date) to authenticated;

grant all on all tables in schema gov to service_role;
grant all on all sequences in schema gov to service_role;
grant execute on all functions in schema gov to service_role;
