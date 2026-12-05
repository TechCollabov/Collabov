-- =============================================================================
-- Governance backend · Stage 1: organisations, roles, permission checks,
-- approvals and a tamper-evident audit trail.
--
-- Spec: two-phase MVP, build order Phase 1 step 1 ("tenancy, identity, policy
-- engine, audit, approvals"), P1.1, P1.24, cross-phase rules.
--
-- Everything lives in the `gov` schema so it can sit beside the old
-- marketplace tables in `public` until they are retired.
--
-- Rules enforced here (database, not only app code):
--   * Organisation isolation: row-level security keyed on tenant_id.
--   * Roles per organisation; only an org admin manages members and bands.
--     An organisation always keeps at least one org admin.
--   * Approvals bind to a SHA-256 hash of the exact payload. Approving needs
--     that hash ("you are approving this version"); changing the payload of a
--     pending or approved request invalidates it.
--   * Segregation of duties: nobody decides their own request.
--   * Authority bands (DoA) route each amount to an approver role; a flagged
--     request (e.g. a retrospective change) routes one band higher.
--   * Audit events are append-only and hash-chained per organisation.
-- =============================================================================

create schema if not exists gov;
create extension if not exists pgcrypto with schema extensions;

revoke all on schema gov from public;
grant usage on schema gov to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Types
-- -----------------------------------------------------------------------------

-- Spec role codes: OA org admin, VL vendor lead, CM contract manager, LG legal,
-- FA finance, RC risk & compliance, EO engagement owner, PR procurement.
create type gov.member_role as enum (
  'org_admin', 'vendor_lead', 'contract_manager', 'legal', 'finance',
  'risk_compliance', 'engagement_owner', 'procurement', 'viewer'
);

create type gov.approval_status as enum (
  'pending', 'approved', 'rejected', 'changes_requested', 'invalidated', 'withdrawn'
);

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------

create table gov.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(btrim(name)) between 2 and 120),
  kind text not null default 'customer' check (kind in ('customer', 'supplier')),
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);

create table gov.memberships (
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role gov.member_role not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, user_id, role)
);
create index memberships_user_idx on gov.memberships (user_id);

-- Delegation of authority (spec: "delegation shown if acting for someone").
create table gov.delegations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  from_user uuid not null references auth.users (id) on delete cascade,
  to_user uuid not null references auth.users (id) on delete cascade,
  role gov.member_role not null,
  starts_at timestamptz not null default now(),
  ends_at timestamptz not null,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at),
  check (from_user <> to_user)
);

-- Authority bands: which role approves which amount (in GBP pence-free numeric).
create table gov.doa_bands (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  code text not null check (code ~ '^[A-Z]$'),
  min_amount numeric(14, 2) not null check (min_amount >= 0),
  max_amount numeric(14, 2) check (max_amount is null or max_amount > min_amount),
  approver_role gov.member_role not null,
  currency char(3) not null default 'GBP',
  unique (tenant_id, code)
);

create table gov.approval_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  action_type text not null check (action_type in (
    'external_invitation', 'demand_budget', 'exception_waiver', 'risk_acceptance',
    'sow_version', 'change_request', 'send_for_signature', 'invoice_export',
    'credit_claim', 'dispute_step', 'notice', 'renewal_decision', 'shortlist',
    'award', 'supplier_status', 'other'
  )),
  title text not null check (char_length(btrim(title)) between 3 and 200),
  payload jsonb not null default '{}'::jsonb,
  payload_hash text generated always as (encode(extensions.digest(payload::text, 'sha256'), 'hex')) stored,
  amount numeric(14, 2) check (amount is null or amount >= 0),
  escalate_one_level boolean not null default false,
  band_code text,
  approver_role gov.member_role,
  requested_by uuid not null default auth.uid() references auth.users (id),
  status gov.approval_status not null default 'pending',
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index approval_requests_tenant_status_idx on gov.approval_requests (tenant_id, status);

-- Append-only, hash-chained per organisation.
create table gov.audit_events (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references gov.tenants (id) on delete restrict,
  occurred_at timestamptz not null default clock_timestamp(),
  actor uuid,
  action text not null,
  entity text not null,
  entity_id text,
  data jsonb not null default '{}'::jsonb,
  prev_hash text,
  hash text not null
);
create index audit_events_tenant_idx on gov.audit_events (tenant_id, id);

-- -----------------------------------------------------------------------------
-- Permission helpers (used by row-level security)
-- -----------------------------------------------------------------------------

create function gov.is_member(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from gov.memberships m
    where m.tenant_id = p_tenant and m.user_id = auth.uid()
  );
$$;

-- True when the caller holds one of the roles directly, or by an active delegation.
create function gov.has_role(p_tenant uuid, p_roles gov.member_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from gov.memberships m
    where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.role = any (p_roles)
  ) or exists (
    -- A delegation counts only while active and only if the delegator holds the role.
    select 1 from gov.delegations d
    join gov.memberships m on m.tenant_id = d.tenant_id and m.user_id = d.from_user and m.role = d.role
    where d.tenant_id = p_tenant and d.to_user = auth.uid() and d.role = any (p_roles)
      and now() between d.starts_at and d.ends_at
  );
$$;

-- -----------------------------------------------------------------------------
-- Audit trail
-- -----------------------------------------------------------------------------

create function gov.audit_hash(
  p_prev text, p_tenant uuid, p_at timestamptz, p_actor uuid,
  p_action text, p_entity text, p_entity_id text, p_data jsonb
) returns text language sql immutable set search_path = '' as $$
  select encode(extensions.digest(
    concat_ws('|', coalesce(p_prev, ''), p_tenant::text, to_char(p_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US'),
              coalesce(p_actor::text, ''), p_action, p_entity, coalesce(p_entity_id, ''), p_data::text),
    'sha256'), 'hex');
$$;

create function gov.audit_chain_before_insert()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Serialise writers per organisation so the chain has no forks.
  perform pg_advisory_xact_lock(hashtextextended(new.tenant_id::text, 0));
  select a.hash into new.prev_hash
    from gov.audit_events a where a.tenant_id = new.tenant_id
    order by a.id desc limit 1;
  new.hash := gov.audit_hash(new.prev_hash, new.tenant_id, new.occurred_at, new.actor,
                             new.action, new.entity, new.entity_id, new.data);
  return new;
end;
$$;
create trigger audit_events_chain before insert on gov.audit_events
  for each row execute function gov.audit_chain_before_insert();

create function gov.audit_events_append_only()
returns trigger language plpgsql as $$
begin
  raise exception 'Audit events are append-only' using errcode = 'insufficient_privilege';
end;
$$;
create trigger audit_events_no_update before update or delete on gov.audit_events
  for each row execute function gov.audit_events_append_only();
create trigger audit_events_no_truncate before truncate on gov.audit_events
  for each statement execute function gov.audit_events_append_only();

-- Returns null when the chain is intact, else the id of the first broken event.
create function gov.verify_audit_chain(p_tenant uuid)
returns bigint language plpgsql stable security definer set search_path = '' as $$
declare
  r record;
  expected_prev text := null;
begin
  if not gov.has_role(p_tenant, array['org_admin', 'risk_compliance']::gov.member_role[])
     and auth.uid() is not null then
    raise exception 'Only org admins and risk & compliance can verify the audit trail'
      using errcode = 'insufficient_privilege';
  end if;
  for r in select * from gov.audit_events where tenant_id = p_tenant order by id loop
    if r.prev_hash is distinct from expected_prev
       or r.hash <> gov.audit_hash(r.prev_hash, r.tenant_id, r.occurred_at, r.actor,
                                   r.action, r.entity, r.entity_id, r.data) then
      return r.id;
    end if;
    expected_prev := r.hash;
  end loop;
  return null;
end;
$$;

-- Generic row audit for gov tables that carry tenant_id (or are the tenant).
create function gov.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  rec jsonb := to_jsonb(coalesce(new, old));
  t uuid := coalesce((rec ->> 'tenant_id')::uuid, case when tg_table_name = 'tenants' then (rec ->> 'id')::uuid end);
begin
  insert into gov.audit_events (tenant_id, actor, action, entity, entity_id, data)
  values (
    t, auth.uid(), lower(tg_op), tg_table_name, coalesce(rec ->> 'id', rec ->> 'user_id'),
    case tg_op
      when 'UPDATE' then jsonb_build_object('before', to_jsonb(old), 'after', to_jsonb(new))
      else rec
    end
  );
  return coalesce(new, old);
end;
$$;

-- -----------------------------------------------------------------------------
-- Membership rules
-- -----------------------------------------------------------------------------

create function gov.keep_one_org_admin()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.role = 'org_admin'
     and (tg_op = 'DELETE' or new.role <> 'org_admin')
     and exists (select 1 from gov.tenants t where t.id = old.tenant_id) -- not a tenant delete cascade
     and not exists (
       select 1 from gov.memberships m
       where m.tenant_id = old.tenant_id and m.role = 'org_admin' and m.user_id <> old.user_id
     ) then
    raise exception 'An organisation must keep at least one org admin' using errcode = 'check_violation';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger memberships_keep_admin before update or delete on gov.memberships
  for each row execute function gov.keep_one_org_admin();

-- -----------------------------------------------------------------------------
-- Approval rules
-- -----------------------------------------------------------------------------

-- Pick the band for an amount; escalate one band when asked.
create function gov.route_approval()
returns trigger language plpgsql set search_path = '' as $$
declare
  b record;
begin
  if new.amount is not null then
    select * into b from gov.doa_bands d
      where d.tenant_id = new.tenant_id and d.min_amount <= new.amount
        and (d.max_amount is null or new.amount < d.max_amount)
      order by d.min_amount limit 1;
    if found and new.escalate_one_level then
      select * into b from gov.doa_bands d
        where d.tenant_id = new.tenant_id and d.min_amount > b.min_amount
        order by d.min_amount limit 1;
    end if;
    if found then
      new.band_code := b.code;
      new.approver_role := b.approver_role;
    end if;
  end if;
  if new.approver_role is null then
    new.approver_role := 'org_admin';
  end if;
  return new;
end;
$$;
-- Re-route when the amount changes (the change itself also voids the request).
create trigger approval_requests_route before insert or update of amount on gov.approval_requests
  for each row execute function gov.route_approval();

-- Decisions are made only through gov.decide_approval (which sets gov.deciding).
-- Otherwise a requester may edit the details, which voids a pending or approved
-- request, or withdraw a pending one. Nothing else may change.
create function gov.approval_change_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
begin
  new.updated_at := now();
  if not deciding then
    if new.tenant_id <> old.tenant_id or new.requested_by <> old.requested_by
       or new.action_type <> old.action_type or new.escalate_one_level <> old.escalate_one_level
       or new.decided_by is distinct from old.decided_by or new.decided_at is distinct from old.decided_at
       or new.decision_note is distinct from old.decision_note then
      raise exception 'Use gov.decide_approval to decide a request' using errcode = 'insufficient_privilege';
    end if;
    if new.status <> old.status and not (new.status = 'withdrawn' and old.status = 'pending') then
      raise exception 'Use gov.decide_approval to decide a request' using errcode = 'insufficient_privilege';
    end if;
  end if;
  if new.payload is distinct from old.payload or new.amount is distinct from old.amount then
    if old.status in ('pending', 'approved') then
      new.status := 'invalidated';
      new.decision_note := 'The request changed after it was raised or approved; it needs a new approval.';
    else
      raise exception 'A % request cannot be edited', old.status using errcode = 'check_violation';
    end if;
  end if;
  return new;
end;
$$;
create trigger approval_requests_change_rules before update on gov.approval_requests
  for each row execute function gov.approval_change_rules();

-- -----------------------------------------------------------------------------
-- Functions the app calls
-- -----------------------------------------------------------------------------

-- Create an organisation; the caller becomes its org admin. Customer
-- organisations get default authority bands they can edit later.
create function gov.create_tenant(p_name text, p_kind text default 'customer')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  t uuid;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  insert into gov.tenants (name, kind, created_by) values (btrim(p_name), p_kind, auth.uid())
    returning id into t;
  insert into gov.memberships (tenant_id, user_id, role) values (t, auth.uid(), 'org_admin');
  if p_kind = 'customer' then
    insert into gov.doa_bands (tenant_id, code, min_amount, max_amount, approver_role) values
      (t, 'A', 0, 25000, 'vendor_lead'),
      (t, 'B', 25000, 250000, 'finance'),
      (t, 'C', 250000, null, 'org_admin');
  end if;
  return t;
end;
$$;

-- Decide an approval. p_expected_hash must equal the payload hash the approver saw.
create function gov.decide_approval(
  p_request uuid, p_decision gov.approval_status, p_expected_hash text, p_note text default null
) returns gov.approval_requests language plpgsql security definer set search_path = '' as $$
declare
  r gov.approval_requests;
begin
  if p_decision not in ('approved', 'rejected', 'changes_requested') then
    raise exception 'Decision must be approved, rejected or changes_requested' using errcode = 'check_violation';
  end if;
  select * into r from gov.approval_requests where id = p_request for update;
  if not found or not gov.is_member(r.tenant_id) then
    raise exception 'Approval request not found' using errcode = 'no_data_found';
  end if;
  if r.status <> 'pending' then
    raise exception 'This request is % and can no longer be decided', r.status using errcode = 'check_violation';
  end if;
  if r.requested_by = auth.uid() then
    raise exception 'You cannot decide your own request' using errcode = 'insufficient_privilege';
  end if;
  if not gov.has_role(r.tenant_id, array[r.approver_role, 'org_admin']::gov.member_role[]) then
    raise exception 'This request needs a % to decide it', r.approver_role using errcode = 'insufficient_privilege';
  end if;
  if p_decision in ('rejected', 'changes_requested') and coalesce(btrim(p_note), '') = '' then
    raise exception 'Give a reason when rejecting or requesting changes' using errcode = 'check_violation';
  end if;
  if p_expected_hash is distinct from r.payload_hash then
    raise exception 'This request changed since you opened it. Reload and review it again.' using errcode = 'serialization_failure';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.approval_requests
     set status = p_decision, decided_by = auth.uid(), decided_at = now(), decision_note = p_note
   where id = p_request
  returning * into r;
  perform set_config('gov.deciding', 'off', true);
  return r;
end;
$$;

-- -----------------------------------------------------------------------------
-- Audit triggers
-- -----------------------------------------------------------------------------

create trigger tenants_audit after insert or update on gov.tenants
  for each row execute function gov.audit_row();
create trigger memberships_audit after insert or update or delete on gov.memberships
  for each row execute function gov.audit_row();
create trigger delegations_audit after insert or update or delete on gov.delegations
  for each row execute function gov.audit_row();
create trigger doa_bands_audit after insert or update or delete on gov.doa_bands
  for each row execute function gov.audit_row();
create trigger approval_requests_audit after insert or update on gov.approval_requests
  for each row execute function gov.audit_row();

-- -----------------------------------------------------------------------------
-- Row-level security
-- -----------------------------------------------------------------------------

alter table gov.tenants enable row level security;
alter table gov.memberships enable row level security;
alter table gov.delegations enable row level security;
alter table gov.doa_bands enable row level security;
alter table gov.approval_requests enable row level security;
alter table gov.audit_events enable row level security;

create policy tenants_read on gov.tenants for select to authenticated using (gov.is_member(id));
create policy tenants_admin_update on gov.tenants for update to authenticated
  using (gov.has_role(id, array['org_admin']::gov.member_role[]));

create policy memberships_read on gov.memberships for select to authenticated using (gov.is_member(tenant_id));
create policy memberships_admin_write on gov.memberships for all to authenticated
  using (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]))
  with check (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]));

create policy delegations_read on gov.delegations for select to authenticated using (gov.is_member(tenant_id));
create policy delegations_admin_write on gov.delegations for all to authenticated
  using (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]))
  with check (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]));

create policy doa_read on gov.doa_bands for select to authenticated using (gov.is_member(tenant_id));
create policy doa_admin_write on gov.doa_bands for all to authenticated
  using (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]))
  with check (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]));

create policy approvals_read on gov.approval_requests for select to authenticated using (gov.is_member(tenant_id));
create policy approvals_request on gov.approval_requests for insert to authenticated
  with check (gov.is_member(tenant_id) and requested_by = auth.uid() and status = 'pending'
              and decided_by is null and decided_at is null);
-- Requesters may edit or withdraw their own request; edits void it (trigger above).
create policy approvals_requester_edit on gov.approval_requests for update to authenticated
  using (requested_by = auth.uid())
  with check (requested_by = auth.uid());

create policy audit_read on gov.audit_events for select to authenticated
  using (gov.has_role(tenant_id, array['org_admin', 'risk_compliance']::gov.member_role[]));

-- -----------------------------------------------------------------------------
-- Grants (row-level security does the filtering)
-- -----------------------------------------------------------------------------

grant select, update on gov.tenants to authenticated;
grant select, insert, update, delete on gov.memberships, gov.delegations, gov.doa_bands to authenticated;
grant select, insert, update on gov.approval_requests to authenticated;
grant select on gov.audit_events to authenticated;

revoke execute on all functions in schema gov from public;
grant execute on function gov.create_tenant(text, text) to authenticated;
grant execute on function gov.decide_approval(uuid, gov.approval_status, text, text) to authenticated;
grant execute on function gov.verify_audit_chain(uuid) to authenticated;
grant execute on function gov.is_member(uuid) to authenticated;
grant execute on function gov.has_role(uuid, gov.member_role[]) to authenticated;

grant usage on schema gov to service_role;
grant all on all tables in schema gov to service_role;
grant execute on all functions in schema gov to service_role;
