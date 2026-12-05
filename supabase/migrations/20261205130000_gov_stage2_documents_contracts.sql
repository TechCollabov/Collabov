-- Governance backend, stage 2: documents and contract import with review.
--
-- Spec P1.7 (M09-R01..R07) and P1.22 (M26-R01, R02, R05):
--   * agreements group the documents a customer already signed (MSA,
--     schedules, SOWs, order forms, amendments, DPAs, SLA schedules, rate cards);
--   * documents are versioned, hashed, scanned before use, read-only once
--     executed, and cannot be deleted under legal hold;
--   * extracted items (clauses, obligations, key dates, notice terms, rate
--     lines, SLAs) carry page anchors and confidence, and move
--     extracted → under review → confirmed → active, never straight to active;
--   * payment, notice and liability items always go to review; bulk confirm
--     only covers items at or above 0.80 confidence that are none of those;
--   * missing schedules, unsigned or expired documents, conflicting values
--     across documents, orphan amendments and competing "latest" versions are
--     flagged, and block activation until resolved or acknowledged.
--
-- Files live in the private storage bucket gov-documents under
-- <tenant_id>/<document_id>/<file name>. Scanning and AI extraction run in the
-- gov-ingest Edge Function with the service role.

-- -----------------------------------------------------------------------------
-- Types and the clause taxonomy
-- -----------------------------------------------------------------------------

create type gov.document_type as enum (
  'msa', 'schedule', 'sow', 'order_form', 'ccn', 'dpa', 'sla_schedule', 'rate_card', 'other'
);
create type gov.scan_status as enum ('pending', 'clean', 'infected', 'rejected');
create type gov.extraction_status as enum (
  'not_started', 'queued', 'running', 'ready_for_review', 'manual', 'failed'
);
create type gov.item_kind as enum ('clause', 'obligation', 'key_date', 'notice_term', 'rate_line', 'sla');
create type gov.item_status as enum ('extracted', 'under_review', 'confirmed', 'rejected', 'active', 'superseded');
create type gov.flag_kind as enum (
  'missing_schedule', 'unsigned', 'expired', 'conflict', 'orphan_amendment',
  'competing_latest', 'no_renewal_date', 'non_english', 'default_precedence'
);
create type gov.flag_status as enum ('open', 'resolved', 'acknowledged');
create type gov.record_source as enum ('manual', 'extraction', 'connector', 'ai_draft');

-- M09-R05: 30-type clause taxonomy. sensitive = always confirmed one by one.
create table gov.clause_types (
  code text primary key,
  label text not null,
  sensitive boolean not null default false
);
insert into gov.clause_types (code, label, sensitive) values
  ('parties', 'Parties', false),
  ('term', 'Term and commencement', false),
  ('renewal', 'Renewal', false),
  ('termination_convenience', 'Termination for convenience', true),
  ('termination_cause', 'Termination for cause', true),
  ('notice', 'Notices and notice periods', true),
  ('payment', 'Charges and payment', true),
  ('price_review', 'Price review and indexation', true),
  ('rate_card', 'Rate card', true),
  ('invoicing', 'Invoicing', true),
  ('service_credits', 'Service credits', true),
  ('liability_cap', 'Limitation of liability', true),
  ('indemnity', 'Indemnity', true),
  ('insurance', 'Insurance', false),
  ('service_levels', 'Service levels', false),
  ('acceptance', 'Acceptance', false),
  ('change_control', 'Change control', false),
  ('subcontracting', 'Subcontracting and assignment', false),
  ('data_protection', 'Data protection', false),
  ('confidentiality', 'Confidentiality', false),
  ('security', 'Information security', false),
  ('ip', 'Intellectual property', false),
  ('step_in', 'Step-in rights', false),
  ('audit', 'Audit and records', false),
  ('exit', 'Exit and transition', false),
  ('key_personnel', 'Key personnel', false),
  ('non_solicitation', 'Non-solicitation', false),
  ('dispute_resolution', 'Dispute resolution', false),
  ('governing_law', 'Governing law and jurisdiction', false),
  ('force_majeure', 'Force majeure', false);

-- -----------------------------------------------------------------------------
-- Agreements, documents, extracted items, flags, AI runs
-- -----------------------------------------------------------------------------

create table gov.agreements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  supplier_name text,
  -- M09-R03: order of precedence, highest first. 'default' until the contract
  -- states one; the default needs a legal reviewer's confirmation.
  precedence gov.document_type[] not null
    default array['msa', 'schedule', 'sla_schedule', 'rate_card', 'dpa', 'order_form', 'ccn', 'sow', 'other']::gov.document_type[],
  precedence_source text not null default 'default' check (precedence_source in ('default', 'contract')),
  precedence_confirmed_by uuid references auth.users (id),
  precedence_confirmed_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  source gov.record_source not null default 'manual',
  source_ref text
);
create index agreements_tenant_idx on gov.agreements (tenant_id);

create table gov.documents (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  agreement_id uuid references gov.agreements (id) on delete restrict,   -- null = orphan
  supersedes_id uuid references gov.documents (id),                     -- previous version
  doc_type gov.document_type,                                           -- confirmed by a person
  proposed_type gov.document_type,                                      -- AI proposal (M09-R01)
  title text not null check (length(trim(title)) > 0),
  file_name text not null,
  storage_path text,
  mime_type text not null check (mime_type in (
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv', 'image/png', 'image/jpeg')),
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 52428800),  -- 50 MB
  file_hash text,                                                       -- sha-256 hex, set by the scan
  version integer not null default 1,
  signed boolean not null default false,
  executed boolean not null default false,                              -- read-only once true
  effective_from date,
  expires_on date,
  language text not null default 'en',
  ocr boolean not null default false,                                   -- text came from OCR
  scan_status gov.scan_status not null default 'pending',
  scan_detail text,
  extraction_status gov.extraction_status not null default 'not_started',
  legal_hold boolean not null default false,
  retention_until date,
  superseded_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  source gov.record_source not null default 'manual',
  source_ref text
);
create index documents_tenant_idx on gov.documents (tenant_id);
create index documents_agreement_idx on gov.documents (agreement_id);
create index documents_supersedes_idx on gov.documents (supersedes_id);

create table gov.extracted_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  document_id uuid not null references gov.documents (id) on delete cascade,
  kind gov.item_kind not null,
  clause_type text references gov.clause_types (code),
  label text not null check (length(trim(label)) > 0),
  value_text text not null default '',
  value jsonb not null default '{}'::jsonb,       -- structured value, e.g. {"rate":650,"unit":"day","role":"Senior engineer"}
  original_value jsonb,                           -- what extraction proposed, kept when edited
  page integer check (page is null or page > 0),
  anchor text,                                    -- the quoted source text
  confidence numeric(3, 2) check (confidence is null or confidence between 0 and 1),
  always_review boolean not null default false,   -- payment, notice or liability
  status gov.item_status not null default 'extracted',
  owner_user uuid references auth.users (id),
  key_date date,
  notice_days integer check (notice_days is null or notice_days >= 0),
  buffer_days integer not null default 30 check (buffer_days >= 0),
  -- M09-R06: action-by date = date − notice period − buffer.
  action_by date generated always as (key_date - coalesce(notice_days, 0) - buffer_days) stored,
  supersedes_item_id uuid references gov.extracted_items (id),          -- M09-R07 amendments
  edited boolean not null default false,
  review_note text,
  reviewed_by uuid references auth.users (id),
  reviewed_at timestamptz,
  activated_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  source gov.record_source not null default 'manual',
  source_ref text
);
create index extracted_items_document_idx on gov.extracted_items (document_id);
create index extracted_items_tenant_status_idx on gov.extracted_items (tenant_id, status);

create table gov.document_flags (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  agreement_id uuid references gov.agreements (id) on delete cascade,
  document_id uuid references gov.documents (id) on delete cascade,
  kind gov.flag_kind not null,
  detail text not null default '',
  data jsonb not null default '{}'::jsonb,
  status gov.flag_status not null default 'open',
  resolved_by uuid references auth.users (id),
  resolved_at timestamptz,
  resolution_note text,
  created_at timestamptz not null default now(),
  check (agreement_id is not null or document_id is not null)
);
create index document_flags_agreement_idx on gov.document_flags (agreement_id, status);
create index document_flags_document_idx on gov.document_flags (document_id, status);
-- One open flag of a kind per document and detail; re-checks never duplicate.
create unique index document_flags_one_open on gov.document_flags
  (coalesce(document_id, agreement_id), kind, detail) where status = 'open';

-- AIRun (spec data model): what ran, on what, with which skill version.
create table gov.ai_runs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  skill text not null,
  skill_version text not null,
  model text,
  document_id uuid references gov.documents (id) on delete set null,
  status text not null check (status in ('running', 'succeeded', 'failed', 'skipped')),
  items_proposed integer not null default 0,
  input_tokens integer,
  output_tokens integer,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);
create index ai_runs_tenant_idx on gov.ai_runs (tenant_id, started_at desc);

-- -----------------------------------------------------------------------------
-- Role groups
-- -----------------------------------------------------------------------------

-- Who may upload and review contract documents.
create function gov.can_manage_contracts(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.has_role(p_tenant, array['org_admin', 'contract_manager', 'legal', 'procurement', 'engagement_owner', 'vendor_lead']::gov.member_role[]);
$$;
-- Who decides conflicts and confirms the order of precedence (LG).
create function gov.is_legal(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.has_role(p_tenant, array['legal', 'org_admin']::gov.member_role[]);
$$;

-- -----------------------------------------------------------------------------
-- Document rules
-- -----------------------------------------------------------------------------

create function gov.document_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  prev gov.documents;
begin
  if tg_op = 'INSERT' then
    -- New version of an existing document: number it and inherit its agreement.
    if new.supersedes_id is not null then
      select * into prev from gov.documents where id = new.supersedes_id;
      if prev.id is null or prev.tenant_id <> new.tenant_id then
        raise exception 'The previous version was not found' using errcode = 'foreign_key_violation';
      end if;
      new.version := prev.version + 1;
      new.agreement_id := coalesce(new.agreement_id, prev.agreement_id);
    end if;
    if new.agreement_id is not null and not exists (
      select 1 from gov.agreements a where a.id = new.agreement_id and a.tenant_id = new.tenant_id) then
      raise exception 'Agreement belongs to another organisation' using errcode = 'foreign_key_violation';
    end if;
    -- Scan and extraction results are set by the ingest function, never on insert by a user.
    if auth.uid() is not null then
      new.scan_status := 'pending';
      new.scan_detail := null;
      new.file_hash := null;
      new.extraction_status := 'not_started';
    end if;
    return new;
  end if;

  -- UPDATE
  if new.tenant_id <> old.tenant_id then
    raise exception 'Documents cannot move between organisations' using errcode = 'insufficient_privilege';
  end if;
  if new.agreement_id is distinct from old.agreement_id and new.agreement_id is not null and not exists (
    select 1 from gov.agreements a where a.id = new.agreement_id and a.tenant_id = new.tenant_id) then
    raise exception 'Agreement belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;
  -- M26-R02: executed versions are read-only. Only holds, retention and
  -- supersession (by a newer version) may change afterwards.
  if old.executed and (
       new.file_name, new.storage_path, new.mime_type, new.size_bytes, new.file_hash, new.version,
       new.signed, new.executed, new.doc_type, new.title, new.effective_from, new.expires_on,
       new.supersedes_id, new.agreement_id
     ) is distinct from (
       old.file_name, old.storage_path, old.mime_type, old.size_bytes, old.file_hash, old.version,
       old.signed, old.executed, old.doc_type, old.title, old.effective_from, old.expires_on,
       old.supersedes_id, old.agreement_id
     ) then
    raise exception 'This is the executed version and is read-only. Upload a new version instead.'
      using errcode = 'insufficient_privilege';
  end if;
  -- Users cannot mark their own file as scanned, change its hash or fake extraction.
  if auth.uid() is not null and (
       new.scan_status, new.scan_detail, new.file_hash, new.extraction_status, new.size_bytes, new.storage_path
     ) is distinct from (
       old.scan_status, old.scan_detail, old.file_hash, old.extraction_status, old.size_bytes, old.storage_path
     ) then
    raise exception 'Scan and extraction results are set by Collabov, not edited directly'
      using errcode = 'insufficient_privilege';
  end if;
  -- Lifting or placing a legal hold is for legal, risk & compliance or an admin.
  if auth.uid() is not null and new.legal_hold is distinct from old.legal_hold
     and not gov.has_role(new.tenant_id, array['legal', 'risk_compliance', 'org_admin']::gov.member_role[]) then
    raise exception 'Only legal, risk & compliance or an org admin can change a legal hold'
      using errcode = 'insufficient_privilege';
  end if;
  if new.executed and not new.signed then
    raise exception 'A document must be signed before it is marked executed' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger documents_rules before insert or update on gov.documents
  for each row execute function gov.document_rules();

-- M26-R05: legal hold blocks deletion; executed versions are kept.
create function gov.document_delete_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.legal_hold then
    raise exception 'This file is under legal hold and cannot be deleted' using errcode = 'insufficient_privilege';
  end if;
  if old.executed then
    raise exception 'Executed versions are kept as the record and cannot be deleted' using errcode = 'insufficient_privilege';
  end if;
  return old;
end;
$$;
create trigger documents_delete_rules before delete on gov.documents
  for each row execute function gov.document_delete_rules();

-- Only legal confirms the order of precedence; changing it clears the confirmation.
create function gov.agreement_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.tenant_id <> old.tenant_id then
    raise exception 'Agreements cannot move between organisations' using errcode = 'insufficient_privilege';
  end if;
  if tg_op = 'UPDATE' and new.precedence is distinct from old.precedence then
    new.precedence_confirmed_by := null;
    new.precedence_confirmed_at := null;
  elsif auth.uid() is not null and coalesce(current_setting('gov.deciding', true), '') <> 'on'
        and (tg_op = 'INSERT' and new.precedence_confirmed_at is not null
             or tg_op = 'UPDATE' and (new.precedence_confirmed_by, new.precedence_confirmed_at)
                                     is distinct from (old.precedence_confirmed_by, old.precedence_confirmed_at)) then
    raise exception 'A legal reviewer confirms the order of precedence through its flag'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger agreements_rules before insert or update on gov.agreements
  for each row execute function gov.agreement_rules();

-- Open a flag if not already open (no-op otherwise).
create function gov.raise_flag(
  p_tenant uuid, p_agreement uuid, p_document uuid, p_kind gov.flag_kind, p_detail text, p_data jsonb default '{}'
) returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into gov.document_flags (tenant_id, agreement_id, document_id, kind, detail, data)
  values (p_tenant, p_agreement, p_document, p_kind, coalesce(p_detail, ''), coalesce(p_data, '{}'))
  on conflict (coalesce(document_id, agreement_id), kind, detail) where status = 'open' do nothing;
end;
$$;

-- Close open flags of a kind on a document when their cause is gone.
create function gov.clear_flag(p_document uuid, p_kind gov.flag_kind)
returns void language sql security definer set search_path = '' as $$
  update gov.document_flags
     set status = 'resolved', resolved_at = now(), resolution_note = 'No longer applies'
   where document_id = p_document and kind = p_kind and status = 'open';
$$;

-- Keep document flags in step with the document (M09-R04 and edge cases).
create function gov.document_flags_sync()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  effective_type gov.document_type := coalesce(new.doc_type, new.proposed_type);
  rival uuid;
begin
  -- Unsigned contract documents cannot activate obligations.
  -- Raised on insert or when the cause changes, so an acknowledged flag stays acknowledged.
  if not new.signed and effective_type in ('msa', 'sow', 'order_form', 'ccn', 'schedule', 'sla_schedule', 'dpa') then
    if tg_op = 'INSERT' or old.signed or coalesce(old.doc_type, old.proposed_type) is distinct from effective_type then
      perform gov.raise_flag(new.tenant_id, new.agreement_id, new.id, 'unsigned', 'Document is not signed');
    end if;
  else
    perform gov.clear_flag(new.id, 'unsigned');
  end if;

  if new.expires_on is not null and new.expires_on < current_date then
    if tg_op = 'INSERT' or old.expires_on is distinct from new.expires_on then
      perform gov.raise_flag(new.tenant_id, new.agreement_id, new.id, 'expired', 'Expired on ' || new.expires_on::text);
    end if;
  else
    perform gov.clear_flag(new.id, 'expired');
  end if;

  -- An amendment uploaded before its contract is held as an orphan until linked.
  if effective_type = 'ccn' and new.agreement_id is null then
    perform gov.raise_flag(new.tenant_id, null, new.id, 'orphan_amendment', 'Amendment is not linked to an agreement yet');
  else
    perform gov.clear_flag(new.id, 'orphan_amendment');
  end if;

  if new.language <> 'en' and (tg_op = 'INSERT' or old.language is distinct from new.language) then
    perform gov.raise_flag(new.tenant_id, new.agreement_id, new.id, 'non_english',
      'Document language is ' || new.language || '; every item goes to review');
  end if;

  -- Two documents claiming to be the next version of the same document.
  if tg_op = 'INSERT' and new.supersedes_id is not null then
    select d.id into rival from gov.documents d
     where d.supersedes_id = new.supersedes_id and d.id <> new.id and d.superseded_at is null
     limit 1;
    if rival is not null then
      perform gov.raise_flag(new.tenant_id, new.agreement_id, new.id, 'competing_latest',
        'Two documents claim to be the latest version; choose one',
        jsonb_build_object('candidates', jsonb_build_array(rival, new.id)));
    else
      update gov.documents set superseded_at = now() where id = new.supersedes_id and superseded_at is null;
    end if;
  end if;

  -- Keep flags pointing at the document's current agreement, and re-check the
  -- agreement when a document joins it (e.g. an orphan amendment is linked).
  update gov.document_flags set agreement_id = new.agreement_id
   where document_id = new.id and agreement_id is distinct from new.agreement_id;
  if new.agreement_id is not null and (tg_op = 'INSERT' or new.agreement_id is distinct from old.agreement_id) then
    perform gov.detect_conflicts(new.agreement_id);
  end if;
  return null;
end;
$$;
create trigger documents_flags_sync after insert or update on gov.documents
  for each row execute function gov.document_flags_sync();

-- -----------------------------------------------------------------------------
-- Extracted item rules
-- -----------------------------------------------------------------------------

create function gov.extracted_item_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  doc gov.documents;
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
begin
  select * into doc from gov.documents where id = new.document_id;
  if doc.id is null or doc.tenant_id <> new.tenant_id then
    raise exception 'Document belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;

  -- M09-R02: payment, notice and liability values always go to review.
  new.always_review := new.kind in ('notice_term', 'rate_line')
    or coalesce((select ct.sensitive from gov.clause_types ct where ct.code = new.clause_type), false);

  if tg_op = 'INSERT' then
    if new.status not in ('extracted', 'under_review') then
      raise exception 'New items start as extracted or under review' using errcode = 'check_violation';
    end if;
    -- Non-English or OCR text: lower confidence one band and send everything to review.
    if (doc.language <> 'en' or doc.ocr) and new.confidence is not null then
      new.confidence := case
        when new.confidence >= 0.80 then 0.79
        when new.confidence >= 0.50 then 0.49
        else new.confidence end;
      new.always_review := true;
    end if;
    if new.status = 'extracted' and (new.always_review or coalesce(new.confidence, 0) < 0.80) then
      new.status := 'under_review';
    end if;
    new.original_value := null;
    new.edited := false;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.activated_at := null;
    return new;
  end if;

  -- UPDATE: people change values and status only through the review functions,
  -- so every edit keeps what the document said. Owner and buffer are free to set.
  if not deciding and auth.uid() is not null and
     (to_jsonb(new) - array['owner_user', 'buffer_days', 'action_by', 'always_review'])
       is distinct from (to_jsonb(old) - array['owner_user', 'buffer_days', 'action_by', 'always_review']) then
    raise exception 'Use gov.review_item, gov.bulk_confirm or gov.activate_items to change an item'
      using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger extracted_items_rules before insert or update on gov.extracted_items
  for each row execute function gov.extracted_item_rules();

-- M09-R03/R04: values for the same thing that differ across documents.
-- Rate lines compare by role and unit; notice terms compare per agreement.
-- The prevailing document is the one highest in the agreement's precedence.
create function gov.detect_conflicts(p_agreement uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  ag gov.agreements;
  grp record;
  opened integer := 0;
begin
  select * into ag from gov.agreements where id = p_agreement;
  if ag.id is null or (auth.uid() is not null and not gov.is_member(ag.tenant_id)) then return 0; end if;

  for grp in
    with items as (
      select i.id, i.kind, d.id as document_id, coalesce(d.doc_type, d.proposed_type, 'other') as doc_type,
             case i.kind
               when 'rate_line' then 'rate:' || lower(trim(coalesce(i.value ->> 'role', i.label))) || ':' || coalesce(i.value ->> 'unit', 'day')
               else 'notice:' || coalesce(i.clause_type, 'notice')
             end as field,
             case i.kind
               when 'rate_line' then i.value ->> 'rate'
               else coalesce(i.notice_days::text, i.value ->> 'notice_days')
             end as v
        from gov.extracted_items i
        join gov.documents d on d.id = i.document_id
       where d.agreement_id = p_agreement and d.superseded_at is null
         and i.kind in ('rate_line', 'notice_term')
         and i.status not in ('rejected', 'superseded')
    )
    select field,
           jsonb_agg(jsonb_build_object('item_id', id, 'document_id', document_id, 'doc_type', doc_type, 'value', v)
                     order by array_position(ag.precedence, doc_type::gov.document_type)) as candidates,
           (array_agg(id order by array_position(ag.precedence, doc_type::gov.document_type)))[1] as prevailing_item
      from items
     where v is not null
     group by field
    having count(distinct v) > 1
  loop
    if not exists (
      select 1 from gov.document_flags f
       where f.agreement_id = p_agreement and f.kind = 'conflict' and f.detail = grp.field
         and f.status = 'resolved' and f.data -> 'candidates' = grp.candidates) then
      perform gov.raise_flag(ag.tenant_id, p_agreement, null, 'conflict', grp.field,
        jsonb_build_object('candidates', grp.candidates, 'prevailing_item', grp.prevailing_item,
                           'precedence_source', ag.precedence_source));
      opened := opened + 1;
    end if;
  end loop;

  -- Precedence still the default: legal must confirm it (M09-R03).
  if ag.precedence_source = 'default' and ag.precedence_confirmed_at is null and exists (
       select 1 from gov.documents d where d.agreement_id = p_agreement) then
    perform gov.raise_flag(ag.tenant_id, p_agreement, null, 'default_precedence',
      'Order of precedence not stated; default MSA > schedules > SOW needs legal confirmation');
  end if;
  return opened;
end;
$$;

create function gov.extracted_items_after()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  ag uuid;
begin
  select d.agreement_id into ag from gov.documents d where d.id = new.document_id;
  if ag is not null and new.kind in ('rate_line', 'notice_term') then
    perform gov.detect_conflicts(ag);
  end if;
  return null;
end;
$$;
create trigger extracted_items_conflicts after insert or update of value, notice_days, status on gov.extracted_items
  for each row execute function gov.extracted_items_after();

-- -----------------------------------------------------------------------------
-- Review, activation and flag resolution (the only ways to change status)
-- -----------------------------------------------------------------------------

-- Confirm, edit (and confirm) or reject one item.
create function gov.review_item(
  p_item uuid,
  p_decision text,                 -- 'confirm' | 'edit' | 'reject'
  p_note text default null,
  p_label text default null,
  p_value_text text default null,
  p_value jsonb default null,
  p_key_date date default null,
  p_notice_days integer default null,
  p_owner uuid default null
) returns gov.extracted_items
language plpgsql security definer set search_path = '' as $$
declare
  it gov.extracted_items;
begin
  select * into it from gov.extracted_items where id = p_item for update;
  if it.id is null or not gov.is_member(it.tenant_id) then
    raise exception 'Item not found' using errcode = 'no_data_found';
  end if;
  if not gov.can_manage_contracts(it.tenant_id) then
    raise exception 'Your role cannot review contract items' using errcode = 'insufficient_privilege';
  end if;
  if it.status not in ('extracted', 'under_review') then
    raise exception 'This item has already been reviewed (%)', it.status using errcode = 'check_violation';
  end if;
  if p_decision not in ('confirm', 'edit', 'reject') then
    raise exception 'Decision must be confirm, edit or reject' using errcode = 'invalid_parameter_value';
  end if;
  if p_decision = 'reject' and coalesce(trim(p_note), '') = '' then
    raise exception 'Give a reason when rejecting an item' using errcode = 'check_violation';
  end if;

  perform set_config('gov.deciding', 'on', true);
  if p_decision = 'edit' then
    update gov.extracted_items set
      original_value = coalesce(it.original_value, jsonb_build_object(
        'label', it.label, 'value_text', it.value_text, 'value', it.value,
        'key_date', it.key_date, 'notice_days', it.notice_days)),
      edited = true,
      label = coalesce(p_label, label),
      value_text = coalesce(p_value_text, value_text),
      value = coalesce(p_value, value),
      key_date = coalesce(p_key_date, key_date),
      notice_days = coalesce(p_notice_days, notice_days)
    where id = p_item;
  end if;
  if p_owner is not null then
    if not exists (select 1 from gov.memberships m where m.tenant_id = it.tenant_id and m.user_id = p_owner) then
      raise exception 'The owner must be a member of this organisation' using errcode = 'foreign_key_violation';
    end if;
    update gov.extracted_items set owner_user = p_owner where id = p_item;
  end if;

  select * into it from gov.extracted_items where id = p_item;
  -- M09-R06: a key date needs a date and an owner before it is confirmed.
  if p_decision <> 'reject' and it.kind = 'key_date' and (it.key_date is null or it.owner_user is null) then
    raise exception 'A key date needs a date and an owner before it is confirmed' using errcode = 'check_violation';
  end if;

  update gov.extracted_items set
    status = case when p_decision = 'reject' then 'rejected' else 'confirmed' end::gov.item_status,
    review_note = p_note,
    reviewed_by = auth.uid(),
    reviewed_at = now()
  where id = p_item
  returning * into it;
  perform set_config('gov.deciding', 'off', true);
  return it;
end;
$$;

-- Bulk confirm: only items at or above 0.80 that are not payment, notice or liability.
create function gov.bulk_confirm(p_items uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare
  t uuid;
  bad integer;
  n integer;
begin
  select min(tenant_id::text)::uuid, count(distinct tenant_id) into t, n
    from gov.extracted_items where id = any (p_items);
  if t is null or n <> 1 or not gov.is_member(t) then
    raise exception 'Items not found' using errcode = 'no_data_found';
  end if;
  if not gov.can_manage_contracts(t) then
    raise exception 'Your role cannot review contract items' using errcode = 'insufficient_privilege';
  end if;
  select count(*) into bad from gov.extracted_items
   where id = any (p_items)
     and (always_review or coalesce(confidence, 0) < 0.80 or status not in ('extracted', 'under_review')
          or kind = 'key_date');
  if bad > 0 then
    raise exception '% item(s) must be confirmed one by one (payment, notice, liability, key dates or below 0.80 confidence)', bad
      using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.extracted_items
     set status = 'confirmed', reviewed_by = auth.uid(), reviewed_at = now(), review_note = 'Bulk confirmed'
   where id = any (p_items);
  get diagnostics n = row_count;
  perform set_config('gov.deciding', 'off', true);
  return n;
end;
$$;

-- Confirmed → active. Blocked while the document is unsigned, unscanned, or
-- has open flags (on itself or its agreement). Returns the number activated.
create function gov.activate_items(p_document uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  doc gov.documents;
  blockers text;
  n integer;
begin
  select * into doc from gov.documents where id = p_document;
  if doc.id is null or not gov.is_member(doc.tenant_id) then
    raise exception 'Document not found' using errcode = 'no_data_found';
  end if;
  if not gov.can_manage_contracts(doc.tenant_id) then
    raise exception 'Your role cannot activate contract items' using errcode = 'insufficient_privilege';
  end if;
  if doc.agreement_id is null then
    raise exception 'Link this document to an agreement first' using errcode = 'check_violation';
  end if;
  if doc.scan_status <> 'clean' then
    raise exception 'The file has not passed the malware scan' using errcode = 'check_violation';
  end if;
  if not doc.signed then
    raise exception 'An unsigned document cannot activate obligations' using errcode = 'check_violation';
  end if;
  select string_agg(distinct f.kind::text, ', ') into blockers
    from gov.document_flags f
   where f.status = 'open'
     and (f.document_id = p_document or (f.agreement_id = doc.agreement_id and f.document_id is null));
  if blockers is not null then
    raise exception 'Resolve or acknowledge these first: %', blockers using errcode = 'check_violation';
  end if;

  perform set_config('gov.deciding', 'on', true);
  update gov.extracted_items set status = 'active', activated_at = now()
   where document_id = p_document and status = 'confirmed';
  get diagnostics n = row_count;
  -- M09-R07: an amendment's items replace the items they supersede; history is kept.
  update gov.extracted_items s set status = 'superseded'
    from gov.extracted_items a
   where a.document_id = p_document and a.status = 'active'
     and a.supersedes_item_id = s.id and s.status = 'active';
  perform set_config('gov.deciding', 'off', true);
  return n;
end;
$$;

-- Resolve or acknowledge a flag. Conflicts and default precedence need legal;
-- for a conflict, name the item that applies and the others are superseded.
create function gov.resolve_flag(
  p_flag uuid, p_status gov.flag_status, p_note text, p_winning_item uuid default null
) returns gov.document_flags
language plpgsql security definer set search_path = '' as $$
declare
  f gov.document_flags;
begin
  select * into f from gov.document_flags where id = p_flag for update;
  if f.id is null or not gov.is_member(f.tenant_id) then
    raise exception 'Flag not found' using errcode = 'no_data_found';
  end if;
  if f.status <> 'open' then
    raise exception 'This flag is already %', f.status using errcode = 'check_violation';
  end if;
  if p_status = 'open' then
    raise exception 'Choose resolved or acknowledged' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce(trim(p_note), '') = '' then
    raise exception 'Give a reason for the decision' using errcode = 'check_violation';
  end if;
  if f.kind in ('conflict', 'default_precedence') then
    if not gov.is_legal(f.tenant_id) then
      raise exception 'A legal reviewer decides this' using errcode = 'insufficient_privilege';
    end if;
  elsif not gov.can_manage_contracts(f.tenant_id) then
    raise exception 'Your role cannot resolve contract flags' using errcode = 'insufficient_privilege';
  end if;

  if f.kind = 'conflict' and p_status = 'resolved' then
    if p_winning_item is null or not exists (
         select 1 from jsonb_array_elements(f.data -> 'candidates') c where (c ->> 'item_id')::uuid = p_winning_item) then
      raise exception 'Choose which value applies' using errcode = 'invalid_parameter_value';
    end if;
    perform set_config('gov.deciding', 'on', true);
    update gov.extracted_items set status = 'superseded', review_note = 'Conflict decided by legal: ' || p_note,
           reviewed_by = auth.uid(), reviewed_at = now()
     where id in (select (c ->> 'item_id')::uuid from jsonb_array_elements(f.data -> 'candidates') c)
       and id <> p_winning_item and status <> 'superseded';
    perform set_config('gov.deciding', 'off', true);
  end if;

  if f.kind = 'default_precedence' then
    perform set_config('gov.deciding', 'on', true);
    update gov.agreements set precedence_confirmed_by = auth.uid(), precedence_confirmed_at = now()
     where id = f.agreement_id;
    perform set_config('gov.deciding', 'off', true);
  end if;

  update gov.document_flags set
    status = p_status, resolved_by = auth.uid(), resolved_at = now(), resolution_note = p_note,
    data = case when p_winning_item is not null then data || jsonb_build_object('applied_item', p_winning_item) else data end
  where id = p_flag
  returning * into f;
  return f;
end;
$$;

-- Choose between two documents claiming to be the latest version; the other is superseded.
create function gov.choose_latest(p_flag uuid, p_document uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  f gov.document_flags;
  loser uuid;
begin
  select * into f from gov.document_flags where id = p_flag and kind = 'competing_latest' and status = 'open';
  if f.id is null or not gov.is_member(f.tenant_id) then
    raise exception 'Flag not found' using errcode = 'no_data_found';
  end if;
  if not gov.can_manage_contracts(f.tenant_id) then
    raise exception 'Your role cannot choose document versions' using errcode = 'insufficient_privilege';
  end if;
  if not (f.data -> 'candidates') ? p_document::text then
    raise exception 'Choose one of the two candidate documents' using errcode = 'invalid_parameter_value';
  end if;
  for loser in select (c #>> '{}')::uuid from jsonb_array_elements(f.data -> 'candidates') c loop
    if loser <> p_document then
      update gov.documents set superseded_at = now() where id = loser;
    end if;
  end loop;
  update gov.documents set superseded_at = now()
   where id = (select supersedes_id from gov.documents where id = p_document) and superseded_at is null;
  update gov.document_flags set status = 'resolved', resolved_by = auth.uid(), resolved_at = now(),
         resolution_note = coalesce(nullif(trim(p_note), ''), 'Latest version chosen'),
         data = data || jsonb_build_object('chosen', p_document)
   where id = p_flag;
end;
$$;

-- -----------------------------------------------------------------------------
-- Audit
-- -----------------------------------------------------------------------------

create trigger agreements_audit after insert or update or delete on gov.agreements
  for each row execute function gov.audit_row();
create trigger documents_audit after insert or update or delete on gov.documents
  for each row execute function gov.audit_row();
create trigger extracted_items_audit after insert or update or delete on gov.extracted_items
  for each row execute function gov.audit_row();
create trigger document_flags_audit after insert or update on gov.document_flags
  for each row execute function gov.audit_row();
create trigger ai_runs_audit after insert or update on gov.ai_runs
  for each row execute function gov.audit_row();

-- -----------------------------------------------------------------------------
-- Row-level security
-- -----------------------------------------------------------------------------

alter table gov.clause_types enable row level security;
alter table gov.agreements enable row level security;
alter table gov.documents enable row level security;
alter table gov.extracted_items enable row level security;
alter table gov.document_flags enable row level security;
alter table gov.ai_runs enable row level security;

create policy clause_types_read on gov.clause_types for select to authenticated using (true);

create policy agreements_read on gov.agreements for select to authenticated using (gov.is_member(tenant_id));
create policy agreements_write on gov.agreements for insert to authenticated
  with check (gov.can_manage_contracts(tenant_id));
create policy agreements_update on gov.agreements for update to authenticated
  using (gov.can_manage_contracts(tenant_id)) with check (gov.can_manage_contracts(tenant_id));

create policy documents_read on gov.documents for select to authenticated using (gov.is_member(tenant_id));
create policy documents_insert on gov.documents for insert to authenticated
  with check (gov.can_manage_contracts(tenant_id));
create policy documents_update on gov.documents for update to authenticated
  using (gov.can_manage_contracts(tenant_id)) with check (gov.can_manage_contracts(tenant_id));
create policy documents_delete on gov.documents for delete to authenticated
  using (gov.can_manage_contracts(tenant_id));

create policy items_read on gov.extracted_items for select to authenticated using (gov.is_member(tenant_id));
-- Manual entry (degraded mode): reviewers can add items by hand.
create policy items_insert on gov.extracted_items for insert to authenticated
  with check (gov.can_manage_contracts(tenant_id) and source = 'manual');
create policy items_update on gov.extracted_items for update to authenticated
  using (gov.can_manage_contracts(tenant_id)) with check (gov.can_manage_contracts(tenant_id));

create policy flags_read on gov.document_flags for select to authenticated using (gov.is_member(tenant_id));
-- People can raise a missing-schedule or no-renewal flag by hand; others come from rules.
create policy flags_insert on gov.document_flags for insert to authenticated
  with check (gov.can_manage_contracts(tenant_id) and status = 'open'
              and kind in ('missing_schedule', 'no_renewal_date'));

create policy ai_runs_read on gov.ai_runs for select to authenticated using (gov.is_member(tenant_id));

grant select on gov.clause_types to authenticated;
grant select, insert, update on gov.agreements to authenticated;
grant select, insert, update, delete on gov.documents to authenticated;
grant select, insert, update on gov.extracted_items to authenticated;
grant select, insert on gov.document_flags to authenticated;
grant select on gov.ai_runs to authenticated;

revoke execute on all functions in schema gov from public;
grant execute on function gov.is_member(uuid) to authenticated;
grant execute on function gov.has_role(uuid, gov.member_role[]) to authenticated;
grant execute on function gov.can_manage_contracts(uuid) to authenticated;
grant execute on function gov.is_legal(uuid) to authenticated;
grant execute on function gov.create_tenant(text, text) to authenticated;
grant execute on function gov.decide_approval(uuid, gov.approval_status, text, text) to authenticated;
grant execute on function gov.verify_audit_chain(uuid) to authenticated;
grant execute on function gov.review_item(uuid, text, text, text, text, jsonb, date, integer, uuid) to authenticated;
grant execute on function gov.bulk_confirm(uuid[]) to authenticated;
grant execute on function gov.activate_items(uuid) to authenticated;
grant execute on function gov.resolve_flag(uuid, gov.flag_status, text, uuid) to authenticated;
grant execute on function gov.choose_latest(uuid, uuid, text) to authenticated;
grant execute on function gov.detect_conflicts(uuid) to authenticated;

grant all on all tables in schema gov to service_role;
grant execute on all functions in schema gov to service_role;

-- -----------------------------------------------------------------------------
-- Storage: private bucket, one folder per organisation. Skipped where the
-- storage schema does not exist (plain PostgreSQL test runs).
-- -----------------------------------------------------------------------------

do $storage$
begin
  if to_regclass('storage.buckets') is null then
    raise notice 'storage schema not present; skipping gov-documents bucket';
    return;
  end if;

  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('gov-documents', 'gov-documents', false, 52428800, array[
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/csv', 'image/png', 'image/jpeg'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

  -- Path: <tenant_id>/<document_id>/<file name>. Upload only into a document
  -- row you created that is still awaiting its scan; read if you are a member.
  execute $p$
    create policy gov_documents_read on storage.objects for select to authenticated
    using (bucket_id = 'gov-documents'
           and gov.is_member(((storage.foldername(name))[1])::uuid)
           and exists (
             select 1 from gov.documents d
              where d.id = ((storage.foldername(name))[2])::uuid
                and d.tenant_id = ((storage.foldername(name))[1])::uuid
                and d.scan_status = 'clean'))
  $p$;
  execute $p$
    create policy gov_documents_upload on storage.objects for insert to authenticated
    with check (bucket_id = 'gov-documents'
                and gov.can_manage_contracts(((storage.foldername(name))[1])::uuid)
                and exists (
                  select 1 from gov.documents d
                   where d.id = ((storage.foldername(name))[2])::uuid
                     and d.tenant_id = ((storage.foldername(name))[1])::uuid
                     and d.scan_status = 'pending'))
  $p$;
  -- No update or delete policies: files are replaced by uploading a new version.
end
$storage$;
