-- Governance backend, stage 4: people, approvals, notifications and key dates.
--
-- Spec P1.1 (M01-R04 invitations, role ceiling, tenant switcher), P1.24
-- (M28-R01..R06: multi-level routing by authority band, segregation of duties
-- at every level, material-change invalidation, escalation of overdue
-- requests, delegation of at most 60 days, one inbox with "changed since you
-- last looked", notification catalogue) and P1.17 (M09-R06, M22-R01: key
-- dates with owners, notice in days or calendar months, editable buffer,
-- renewal pipeline, warnings at 60/30/10/5 business days, critical exception
-- when an auto-renewing agreement passes its action-by date undecided).

-- -----------------------------------------------------------------------------
-- Organisation settings
-- -----------------------------------------------------------------------------

alter table gov.tenants
  add column data_residency text not null default 'uk' check (data_residency in ('uk', 'eu')),
  add column currency char(3) not null default 'GBP',
  add column key_date_buffer_days integer not null default 30 check (key_date_buffer_days between 0 and 365),
  add column approval_sla_days integer not null default 3 check (approval_sla_days between 1 and 30);

-- M01-R02: residency cannot change once chosen.
create function gov.tenant_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.data_residency <> old.data_residency then
    raise exception 'Data residency cannot change after the organisation is set up' using errcode = 'check_violation';
  end if;
  if new.kind <> old.kind or new.created_by <> old.created_by then
    raise exception 'Organisation type cannot change' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;
create trigger tenants_rules before update on gov.tenants
  for each row execute function gov.tenant_rules();

-- The signed-in user's email, for matching invitations.
create function gov.my_email()
returns text language sql stable security definer set search_path = '' as $$
  select lower(u.email) from auth.users u where u.id = auth.uid();
$$;

-- People in an organisation, with the email and name only fellow members see.
create function gov.member_directory(p_tenant uuid)
returns table (user_id uuid, email text, full_name text, roles gov.member_role[], joined_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select m.user_id, u.email::text,
         coalesce(nullif(to_jsonb(u) -> 'raw_user_meta_data' ->> 'full_name', ''), split_part(u.email::text, '@', 1)),
         array_agg(m.role order by m.role), min(m.created_at)
  from gov.memberships m
  join auth.users u on u.id = m.user_id
  where m.tenant_id = p_tenant and gov.is_member(p_tenant)
  group by m.user_id, u.email, to_jsonb(u) -> 'raw_user_meta_data' ->> 'full_name'
  order by 3;
$$;

-- -----------------------------------------------------------------------------
-- Notifications (M28-R06): in-app for everyone, email copies queued in an
-- outbox that the gov-notify Edge Function sends.
-- -----------------------------------------------------------------------------

create table gov.notifications (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  link text,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index notifications_user on gov.notifications (user_id, read_at, created_at desc);

create table gov.email_outbox (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references gov.tenants (id) on delete cascade,
  to_email text not null,
  subject text not null,
  body text not null,
  link text,
  created_at timestamptz not null default now(),
  attempts integer not null default 0,
  sent_at timestamptz,
  last_error text
);
create index email_outbox_unsent on gov.email_outbox (created_at) where sent_at is null;

-- Send a notification to everyone holding one of p_roles (directly or by
-- delegation) plus p_users, except p_skip. Returns how many were notified.
create function gov.notify(
  p_tenant uuid, p_roles gov.member_role[], p_users uuid[], p_kind text, p_title text,
  p_body text default '', p_link text default null, p_email boolean default false, p_skip uuid default null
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
  loop
    insert into gov.notifications (tenant_id, user_id, kind, title, body, link)
    values (p_tenant, r.user_id, p_kind, p_title, coalesce(p_body, ''), p_link);
    if p_email then
      insert into gov.email_outbox (tenant_id, to_email, subject, body, link)
      select p_tenant, u.email, p_title, coalesce(p_body, ''), p_link from auth.users u where u.id = r.user_id and u.email is not null;
    end if;
    n := n + 1;
  end loop;
  return n;
end;
$$;

create function gov.mark_notifications_read(p_ids uuid[] default null)
returns integer language sql security definer set search_path = '' as $$
  with u as (
    update gov.notifications set read_at = now()
    where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids))
    returning 1
  ) select count(*)::integer from u;
$$;

-- -----------------------------------------------------------------------------
-- Invitations (M01-R04): single-use link, 7-day expiry, role no higher than
-- the inviter's, bound to the invitee's email, audited, no approval step.
-- -----------------------------------------------------------------------------

create table gov.invitations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role gov.member_role not null,
  token_hash text not null unique,
  invited_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id),
  revoked_at timestamptz
);
create index invitations_tenant on gov.invitations (tenant_id, created_at desc);

-- Role ceiling: an org admin may invite any role; anyone else only a role they
-- hold themselves, or viewer.
create function gov.can_grant(p_tenant uuid, p_role gov.member_role)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.has_role(p_tenant, array['org_admin']::gov.member_role[])
      or (p_role <> 'org_admin' and gov.is_member(p_tenant)
          and (p_role = 'viewer' or exists (
            select 1 from gov.memberships m where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.role = p_role)));
$$;

-- Returns the token once; only its hash is stored.
create function gov.create_invitation(p_tenant uuid, p_email text, p_role gov.member_role, p_link_base text default null)
returns table (id uuid, token text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  tok text := encode(extensions.gen_random_bytes(24), 'hex');
  inv gov.invitations;
  em text := lower(btrim(p_email));
  tname text;
begin
  if not gov.is_member(p_tenant) then
    raise exception 'Organisation not found' using errcode = 'no_data_found';
  end if;
  if not gov.can_grant(p_tenant, p_role) then
    raise exception 'You can only invite people with a role you hold yourself (or viewer)' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from gov.memberships m join auth.users u on u.id = m.user_id
             where m.tenant_id = p_tenant and lower(u.email) = em) then
    raise exception '% is already a member', em using errcode = 'unique_violation';
  end if;
  -- A new invitation replaces any earlier open one for the same email.
  update gov.invitations i set revoked_at = now()
   where i.tenant_id = p_tenant and lower(i.email) = em and i.accepted_at is null and i.revoked_at is null;
  insert into gov.invitations (tenant_id, email, role, token_hash)
  values (p_tenant, em, p_role, encode(extensions.digest(tok, 'sha256'), 'hex'))
  returning * into inv;
  select t.name into tname from gov.tenants t where t.id = p_tenant;
  insert into gov.email_outbox (tenant_id, to_email, subject, body, link)
  values (p_tenant, em, 'You are invited to ' || tname || ' on Collabov',
          'You have been invited to join ' || tname || ' on Collabov. The link works once and expires in 7 days.',
          case when p_link_base is not null then p_link_base || '/join/' || tok end);
  return query select inv.id, tok, inv.expires_at;
end;
$$;

-- What the join page shows before the invitee accepts.
create function gov.invitation_preview(p_token text)
returns table (organisation text, role gov.member_role, email text, status text)
language sql stable security definer set search_path = '' as $$
  select t.name, i.role, i.email,
         case when i.accepted_at is not null then 'used'
              when i.revoked_at is not null then 'revoked'
              when i.expires_at < now() then 'expired'
              else 'open' end
  from gov.invitations i join gov.tenants t on t.id = i.tenant_id
  where i.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
$$;

create function gov.accept_invitation(p_token text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  inv gov.invitations;
begin
  if auth.uid() is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  select * into inv from gov.invitations
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') for update;
  if inv.id is null then
    raise exception 'This invitation link is not valid' using errcode = 'no_data_found';
  end if;
  if inv.accepted_at is not null then
    raise exception 'This invitation has already been used. Ask for a new link.' using errcode = 'check_violation';
  end if;
  if inv.revoked_at is not null then
    raise exception 'This invitation was withdrawn. Ask for a new link.' using errcode = 'check_violation';
  end if;
  if inv.expires_at < now() then
    raise exception 'This invitation has expired. Ask for a new link.' using errcode = 'check_violation';
  end if;
  if lower(inv.email) is distinct from gov.my_email() then
    raise exception 'This invitation is for %. Sign in with that email to accept it.', inv.email using errcode = 'insufficient_privilege';
  end if;
  insert into gov.memberships (tenant_id, user_id, role) values (inv.tenant_id, auth.uid(), inv.role)
    on conflict do nothing;
  update gov.invitations set accepted_at = now(), accepted_by = auth.uid() where id = inv.id;
  perform gov.notify(inv.tenant_id, null, array[inv.invited_by], 'invitation_accepted',
    gov.my_email() || ' joined your organisation', 'They joined as ' || replace(inv.role::text, '_', ' ') || '.', '/app/settings/people');
  return inv.tenant_id;
end;
$$;

create function gov.revoke_invitation(p_invitation uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  inv gov.invitations;
begin
  select * into inv from gov.invitations where id = p_invitation for update;
  if inv.id is null or not gov.is_member(inv.tenant_id) then
    raise exception 'Invitation not found' using errcode = 'no_data_found';
  end if;
  if not (gov.has_role(inv.tenant_id, array['org_admin']::gov.member_role[]) or inv.invited_by = auth.uid()) then
    raise exception 'Only an org admin or the person who sent it can withdraw an invitation' using errcode = 'insufficient_privilege';
  end if;
  if inv.accepted_at is not null then
    raise exception 'This invitation has already been used' using errcode = 'check_violation';
  end if;
  update gov.invitations set revoked_at = now() where id = p_invitation;
end;
$$;

-- Org admins set a member's roles in one step (the keep-one-admin rule still applies).
create function gov.set_member_roles(p_tenant uuid, p_user uuid, p_roles gov.member_role[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not gov.has_role(p_tenant, array['org_admin']::gov.member_role[]) then
    raise exception 'Only an org admin can change roles' using errcode = 'insufficient_privilege';
  end if;
  if not exists (select 1 from gov.memberships where tenant_id = p_tenant and user_id = p_user) then
    raise exception 'Member not found' using errcode = 'no_data_found';
  end if;
  if coalesce(array_length(p_roles, 1), 0) = 0 then
    raise exception 'Give the member at least one role, or remove them' using errcode = 'check_violation';
  end if;
  insert into gov.memberships (tenant_id, user_id, role)
    select p_tenant, p_user, r from unnest(p_roles) r on conflict do nothing;
  delete from gov.memberships where tenant_id = p_tenant and user_id = p_user and role <> all (p_roles);
end;
$$;

create function gov.remove_member(p_tenant uuid, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not gov.has_role(p_tenant, array['org_admin']::gov.member_role[]) then
    raise exception 'Only an org admin can remove members' using errcode = 'insufficient_privilege';
  end if;
  delete from gov.delegations where tenant_id = p_tenant and (from_user = p_user or to_user = p_user);
  delete from gov.memberships where tenant_id = p_tenant and user_id = p_user;
end;
$$;

-- -----------------------------------------------------------------------------
-- Approvals: levels, steps, views, due dates, escalation (M28-R01..R05)
-- -----------------------------------------------------------------------------

-- M28-R04: delegation at most 60 days, never to yourself.
alter table gov.delegations
  add constraint delegations_max_60_days check (ends_at <= starts_at + interval '60 days'),
  add constraint delegations_not_self check (from_user <> to_user);

-- Each band lists the roles that approve, in order (one to three levels).
alter table gov.doa_bands add column levels gov.member_role[];
update gov.doa_bands set levels = case code
  when 'A' then array['vendor_lead']::gov.member_role[]
  when 'B' then array['vendor_lead', 'finance']::gov.member_role[]
  when 'C' then array['vendor_lead', 'finance', 'org_admin']::gov.member_role[]
  else array[approver_role] end;
update gov.doa_bands set approver_role = levels[1];
alter table gov.doa_bands
  alter column levels set not null,
  add constraint doa_levels_1_to_3 check (array_length(levels, 1) between 1 and 3);

create function gov.doa_band_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.levels is null then new.levels := array[new.approver_role]; end if;
  new.approver_role := new.levels[1];
  return new;
end;
$$;
create trigger doa_bands_rules before insert or update on gov.doa_bands
  for each row execute function gov.doa_band_rules();

alter table gov.approval_requests
  add column levels gov.member_role[],
  add column level integer not null default 1,
  add column entity text,
  add column entity_id uuid,
  add column due_at timestamptz,
  add column escalated boolean not null default false,
  add column routed_to_admin boolean not null default false;

create table gov.approval_steps (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  request_id uuid not null references gov.approval_requests (id) on delete cascade,
  level integer not null,
  role gov.member_role not null,
  decided_by uuid not null references auth.users (id),
  decision gov.approval_status not null,
  note text,
  payload_hash text not null,
  decided_at timestamptz not null default now()
);
create index approval_steps_request on gov.approval_steps (request_id, level);

-- What each person last saw, for "changed since you last looked".
create table gov.approval_views (
  request_id uuid not null references gov.approval_requests (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  payload_hash text not null,
  viewed_at timestamptz not null default now(),
  primary key (request_id, user_id)
);

-- Someone other than the requester holds the role (directly or by delegation)?
create function gov.role_filled(p_tenant uuid, p_role gov.member_role, p_except uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from gov.memberships m where m.tenant_id = p_tenant and m.role = p_role and m.user_id <> coalesce(p_except, '00000000-0000-0000-0000-000000000000'))
      or exists (select 1 from gov.delegations d
                 join gov.memberships m on m.tenant_id = d.tenant_id and m.user_id = d.from_user and m.role = d.role
                 where d.tenant_id = p_tenant and d.role = p_role and now() between d.starts_at and d.ends_at
                   and d.to_user <> coalesce(p_except, '00000000-0000-0000-0000-000000000000'));
$$;

-- Add business days (Monday to Friday).
create function gov.add_business_days(p_from date, p_days integer)
returns date language plpgsql immutable set search_path = '' as $$
declare
  d date := p_from;
  n integer := 0;
begin
  while n < p_days loop
    d := d + 1;
    if extract(isodow from d) < 6 then n := n + 1; end if;
  end loop;
  return d;
end;
$$;

-- Business days from p_from up to p_to (negative when p_to is earlier).
create function gov.business_days_between(p_from date, p_to date)
returns integer language sql immutable set search_path = '' as $$
  select case when p_to >= p_from
    then (select count(*)::integer from generate_series(p_from + 1, p_to, interval '1 day') g where extract(isodow from g) < 6)
    else -(select count(*)::integer from generate_series(p_to + 1, p_from, interval '1 day') g where extract(isodow from g) < 6) end;
$$;

-- Routing: band by amount, its levels in order; a vacant role routes to the
-- org admin with an audit flag; due date from the organisation's SLA.
create or replace function gov.route_approval()
returns trigger language plpgsql set search_path = '' as $$
declare
  b record;
  sla integer;
begin
  new.level := 1;
  new.escalated := false;
  new.routed_to_admin := false;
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
      new.levels := b.levels;
    end if;
  end if;
  if new.levels is null then
    new.levels := array[coalesce(new.approver_role, 'org_admin')]::gov.member_role[];
  end if;
  new.approver_role := new.levels[1];
  if not gov.role_filled(new.tenant_id, new.approver_role, new.requested_by) then
    new.approver_role := 'org_admin';
    new.routed_to_admin := true;
  end if;
  if tg_op = 'INSERT' or new.due_at is null then
    select approval_sla_days into sla from gov.tenants where id = new.tenant_id;
    new.due_at := least(coalesce(new.due_at, 'infinity'), gov.add_business_days(current_date, coalesce(sla, 3))::timestamptz + interval '17 hours');
  end if;
  return new;
end;
$$;

-- Decide one level of a request. Approving the last level approves the request.
create or replace function gov.decide_approval(
  p_request uuid, p_decision gov.approval_status, p_expected_hash text, p_note text default null
) returns gov.approval_requests language plpgsql security definer set search_path = '' as $$
declare
  r gov.approval_requests;
  total integer;
  next_role gov.member_role;
  flagged boolean := false;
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
    raise exception 'This request needs a decision from %', case r.approver_role when 'org_admin' then 'an org admin' else 'a ' || replace(r.approver_role::text, '_', ' ') end using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from gov.approval_steps s where s.request_id = r.id and s.decided_by = auth.uid() and s.payload_hash = r.payload_hash) then
    raise exception 'You already approved an earlier level of this request; someone else must decide this one' using errcode = 'insufficient_privilege';
  end if;
  if p_decision in ('rejected', 'changes_requested') and coalesce(btrim(p_note), '') = '' then
    raise exception 'Give a reason when rejecting or requesting changes' using errcode = 'check_violation';
  end if;
  if p_expected_hash is distinct from r.payload_hash then
    raise exception 'This request changed since you opened it. Reload and review it again.' using errcode = 'serialization_failure';
  end if;

  insert into gov.approval_steps (tenant_id, request_id, level, role, decided_by, decision, note, payload_hash)
  values (r.tenant_id, r.id, r.level, r.approver_role, auth.uid(), p_decision, p_note, r.payload_hash);

  total := coalesce(array_length(r.levels, 1), 1);
  perform set_config('gov.deciding', 'on', true);
  if p_decision = 'approved' and r.level < total then
    next_role := r.levels[r.level + 1];
    if not gov.role_filled(r.tenant_id, next_role, r.requested_by) then
      next_role := 'org_admin';
      flagged := true;
    end if;
    update gov.approval_requests
       set level = r.level + 1, approver_role = next_role, routed_to_admin = r.routed_to_admin or flagged
     where id = p_request
    returning * into r;
  else
    update gov.approval_requests
       set status = p_decision, decided_by = auth.uid(), decided_at = now(), decision_note = p_note
     where id = p_request
    returning * into r;
  end if;
  perform set_config('gov.deciding', 'off', true);
  return r;
end;
$$;

-- The change rules also let the routing columns move while deciding, and a
-- material change sends the request back to the first level.
create or replace function gov.approval_change_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
begin
  new.updated_at := now();
  if not deciding then
    if new.tenant_id <> old.tenant_id or new.requested_by <> old.requested_by
       or new.action_type <> old.action_type or new.escalate_one_level <> old.escalate_one_level
       or new.decided_by is distinct from old.decided_by or new.decided_at is distinct from old.decided_at
       or new.decision_note is distinct from old.decision_note
       or new.level <> old.level or new.escalated <> old.escalated
       or new.entity is distinct from old.entity or new.entity_id is distinct from old.entity_id then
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

-- M28-R02: an invalidated request is raised again automatically with the new details.
create function gov.reraise_invalidated()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'invalidated' and old.status <> 'invalidated' then
    insert into gov.approval_requests (tenant_id, action_type, title, payload, amount, escalate_one_level, requested_by, entity, entity_id)
    values (new.tenant_id, new.action_type, new.title, new.payload, new.amount, new.escalate_one_level, new.requested_by, new.entity, new.entity_id);
  end if;
  return new;
end;
$$;
create trigger approval_requests_reraise after update on gov.approval_requests
  for each row execute function gov.reraise_invalidated();

-- Tell approvers about new work and requesters about decisions.
create function gov.approval_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'pending' and (tg_op = 'INSERT' or new.level <> old.level or new.approver_role <> old.approver_role) then
    perform gov.notify(new.tenant_id, array[new.approver_role], null, 'approval_waiting',
      'Approval waiting: ' || new.title,
      case when new.amount is not null then 'Amount £' || to_char(new.amount, 'FM999,999,990.00') || '. ' else '' end
        || 'Level ' || new.level || ' of ' || coalesce(array_length(new.levels, 1), 1) || '.',
      '/app/approvals/' || new.id, true, new.requested_by);
  elsif tg_op = 'UPDATE' and new.status <> old.status and new.status in ('approved', 'rejected', 'changes_requested', 'invalidated') then
    perform gov.notify(new.tenant_id, null, array[new.requested_by],
      'approval_' || new.status, initcap(replace(new.status::text, '_', ' ')) || ': ' || new.title,
      coalesce(new.decision_note, ''), '/app/approvals/' || new.id, new.status <> 'approved');
  end if;
  return new;
end;
$$;
create trigger approval_requests_notify after insert or update on gov.approval_requests
  for each row execute function gov.approval_notify();

create function gov.mark_approval_viewed(p_request uuid)
returns void language sql security definer set search_path = '' as $$
  insert into gov.approval_views (request_id, user_id, payload_hash)
  select r.id, auth.uid(), r.payload_hash from gov.approval_requests r where r.id = p_request and gov.is_member(r.tenant_id)
  on conflict (request_id, user_id) do update set payload_hash = excluded.payload_hash, viewed_at = now();
$$;

-- -----------------------------------------------------------------------------
-- Exceptions (P1.15 core; stage 6 adds the governance cadence around them)
-- -----------------------------------------------------------------------------

create table gov.exceptions (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  kind text not null,
  severity text not null default 'medium' check (severity in ('low', 'medium', 'high', 'critical')),
  title text not null check (length(btrim(title)) > 0),
  detail text not null default '',
  owner_user uuid references auth.users (id),
  entity text,
  entity_id uuid,
  status text not null default 'open' check (status in ('open', 'in_progress', 'closed', 'waived')),
  due_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references auth.users (id),
  close_note text
);
create index exceptions_tenant_open on gov.exceptions (tenant_id, status, severity);
create unique index exceptions_one_open_per_entity on gov.exceptions (tenant_id, kind, entity_id) where status in ('open', 'in_progress') and entity_id is not null;

create sequence gov.exception_seq;
create function gov.exception_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.ref := coalesce(new.ref, 'EX-' || lpad(nextval('gov.exception_seq')::text, 4, '0'));
    new.status := 'open';
    new.closed_at := null;
    new.closed_by := null;
  elsif new.status in ('closed', 'waived') and old.status not in ('closed', 'waived') then
    if coalesce(btrim(new.close_note), '') = '' then
      raise exception 'Say how the exception was resolved' using errcode = 'check_violation';
    end if;
    new.closed_at := now();
    new.closed_by := auth.uid();
  elsif new.status in ('open', 'in_progress') then
    new.closed_at := null;
    new.closed_by := null;
  end if;
  return new;
end;
$$;
create trigger exceptions_rules before insert or update on gov.exceptions
  for each row execute function gov.exception_rules();

create function gov.exception_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform gov.notify(new.tenant_id,
    case when new.severity = 'critical' then array['vendor_lead']::gov.member_role[] else null end,
    array[new.owner_user], 'exception_raised',
    initcap(new.severity) || ' exception: ' || new.title, new.detail, '/app/exceptions/' || new.id,
    new.severity in ('high', 'critical'), new.created_by);
  return new;
end;
$$;
create trigger exceptions_notify after insert on gov.exceptions
  for each row execute function gov.exception_notify();

-- -----------------------------------------------------------------------------
-- Key dates and the renewal pipeline (M09-R06, M22-R01)
-- -----------------------------------------------------------------------------

alter table gov.agreements
  add column contract_value numeric(14, 2) check (contract_value is null or contract_value >= 0),
  add column auto_renew boolean not null default false,
  add column notice_method text,
  add column owner_user uuid references auth.users (id);

-- Notice stated in calendar months is converted with calendar months, not 30-day blocks.
alter table gov.extracted_items
  add column notice_months integer check (notice_months is null or notice_months between 0 and 120),
  add column date_type text check (date_type is null or date_type in ('renewal', 'notice_deadline', 'expiry', 'price_review', 'review', 'termination', 'other')),
  add column decision_note text,
  add column decided_by uuid references auth.users (id),
  add column decided_at timestamptz;
alter table gov.extracted_items drop column action_by;
alter table gov.extracted_items add column action_by date generated always as (
  ((key_date - make_interval(months => coalesce(notice_months, 0)))::date) - coalesce(notice_days, 0) - buffer_days
) stored;

-- Months and the date type come from the structured value; the buffer from the organisation.
create function gov.key_date_fields()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.kind in ('key_date', 'notice_term') then
    if new.value ? 'notice_months' then
      new.notice_months := nullif(new.value ->> 'notice_months', '')::integer;
    end if;
    if new.kind = 'key_date' then
      new.date_type := coalesce(nullif(new.value ->> 'date_type', ''), new.date_type, 'renewal');
    end if;
  end if;
  if tg_op = 'INSERT' then
    new.buffer_days := coalesce((select t.key_date_buffer_days from gov.tenants t where t.id = new.tenant_id), new.buffer_days);
  end if;
  return new;
end;
$$;
create trigger extracted_items_zkeydate before insert or update on gov.extracted_items
  for each row execute function gov.key_date_fields();

-- The item rules allow owner, buffer and the decision fields to change outside review.
create or replace function gov.extracted_item_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  doc gov.documents;
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
  free text[] := array['owner_user', 'buffer_days', 'action_by', 'always_review', 'notice_months', 'date_type',
                       'decision_note', 'decided_by', 'decided_at'];
begin
  select * into doc from gov.documents where id = new.document_id;
  if doc.id is null or doc.tenant_id <> new.tenant_id then
    raise exception 'Document belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;

  new.always_review := new.kind in ('notice_term', 'rate_line')
    or coalesce((select ct.sensitive from gov.clause_types ct where ct.code = new.clause_type), false);

  if tg_op = 'INSERT' then
    if new.status not in ('extracted', 'under_review') then
      raise exception 'New items start as extracted or under review' using errcode = 'check_violation';
    end if;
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
    new.decision_note := null;
    new.decided_by := null;
    new.decided_at := null;
    return new;
  end if;

  if not deciding and auth.uid() is not null and
     (to_jsonb(new) - free) is distinct from (to_jsonb(old) - free) then
    raise exception 'Use gov.review_item, gov.bulk_confirm or gov.activate_items to change an item'
      using errcode = 'insufficient_privilege';
  end if;
  -- An active key date keeps an owner (M09-R06).
  if new.kind = 'key_date' and new.status in ('confirmed', 'active') and new.owner_user is null then
    raise exception 'A key date must keep an owner' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

-- Owners and contract managers change a key date's owner or buffer.
create function gov.set_key_date(p_item uuid, p_owner uuid default null, p_buffer_days integer default null)
returns gov.extracted_items language plpgsql security definer set search_path = '' as $$
declare
  it gov.extracted_items;
begin
  select * into it from gov.extracted_items where id = p_item and kind = 'key_date' for update;
  if it.id is null or not gov.is_member(it.tenant_id) then
    raise exception 'Key date not found' using errcode = 'no_data_found';
  end if;
  if not (gov.can_manage_contracts(it.tenant_id) or it.owner_user = auth.uid()) then
    raise exception 'Only the owner or a contract manager can change this key date' using errcode = 'insufficient_privilege';
  end if;
  if p_owner is not null and not exists (select 1 from gov.memberships m where m.tenant_id = it.tenant_id and m.user_id = p_owner) then
    raise exception 'The owner must be a member of this organisation' using errcode = 'foreign_key_violation';
  end if;
  update gov.extracted_items
     set owner_user = coalesce(p_owner, owner_user), buffer_days = coalesce(p_buffer_days, buffer_days)
   where id = p_item returning * into it;
  return it;
end;
$$;

-- Phase 1: the owner records the decision as a note and closes the key date.
create function gov.decide_key_date(p_item uuid, p_note text)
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
  update gov.exceptions set status = 'closed', close_note = 'Decision recorded: ' || btrim(p_note)
   where entity_id = p_item and kind = 'key_date_unactioned' and status in ('open', 'in_progress');
  return it;
end;
$$;

-- The renewal pipeline: confirmed or live key dates with their agreement.
create view gov.key_dates with (security_invoker = true) as
  select i.id, i.tenant_id, i.document_id, d.agreement_id, a.title as agreement_title, a.supplier_name,
         a.contract_value, a.auto_renew, a.notice_method, i.label, i.date_type, i.key_date,
         i.notice_days, i.notice_months, i.buffer_days, i.action_by, i.owner_user, i.status,
         i.decision_note, i.decided_by, i.decided_at, i.page, i.anchor
  from gov.extracted_items i
  join gov.documents d on d.id = i.document_id
  left join gov.agreements a on a.id = d.agreement_id
  where i.kind = 'key_date' and i.status in ('confirmed', 'active');

-- -----------------------------------------------------------------------------
-- Daily run: key-date warnings, unactioned renewals, overdue approvals
-- -----------------------------------------------------------------------------

create function gov.run_daily(p_today date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  k record;
  r record;
  bd integer;
  warned integer := 0;
  raised integer := 0;
  n_escalated integer := 0;
begin
  for k in select * from gov.key_dates where decided_at is null and status = 'active' and action_by is not null loop
    bd := gov.business_days_between(p_today, k.action_by);
    if bd in (60, 30, 10, 5) then
      perform gov.notify(k.tenant_id, case when bd = 10 then array['vendor_lead']::gov.member_role[] end, array[k.owner_user],
        'key_date_warning', 'Act by ' || to_char(k.action_by, 'FMDD Mon YYYY') || ': ' || coalesce(k.supplier_name, k.agreement_title, k.label),
        k.label || ' on ' || to_char(k.key_date, 'FMDD Mon YYYY') || '. ' || bd || ' business days left to decide.',
        '/app/key-dates', bd <= 10);
      warned := warned + 1;
    end if;
    if k.action_by < p_today and k.auto_renew
       and not exists (select 1 from gov.exceptions e where e.entity_id = k.id and e.kind = 'key_date_unactioned') then
      insert into gov.exceptions (tenant_id, kind, severity, title, detail, owner_user, entity, entity_id, created_by)
      values (k.tenant_id, 'key_date_unactioned', 'critical',
              coalesce(k.supplier_name, k.agreement_title, 'Agreement') || ' will auto-renew without a decision',
              'The action-by date ' || to_char(k.action_by, 'FMDD Mon YYYY') || ' passed with no recorded decision for ' || k.label || '.',
              k.owner_user, 'key_date', k.id, null);
      raised := raised + 1;
    end if;
  end loop;

  perform set_config('gov.deciding', 'on', true);
  for r in select * from gov.approval_requests a where a.status = 'pending' and not a.escalated and a.due_at < now() for update loop
    update gov.approval_requests set approver_role = 'org_admin', escalated = true,
           routed_to_admin = routed_to_admin or requested_by in (select m.user_id from gov.memberships m where m.tenant_id = r.tenant_id and m.role = 'org_admin')
     where id = r.id;
    n_escalated := n_escalated + 1;
  end loop;
  perform set_config('gov.deciding', 'off', true);

  return jsonb_build_object('warnings', warned, 'exceptions', raised, 'escalated', n_escalated);
end;
$$;

-- New organisations get three-level default bands.
create or replace function gov.create_tenant(p_name text, p_kind text default 'customer')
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
    insert into gov.doa_bands (tenant_id, code, min_amount, max_amount, approver_role, levels) values
      (t, 'A', 0, 25000, 'vendor_lead', array['vendor_lead']::gov.member_role[]),
      (t, 'B', 25000, 250000, 'vendor_lead', array['vendor_lead', 'finance']::gov.member_role[]),
      (t, 'C', 250000, null, 'vendor_lead', array['vendor_lead', 'finance', 'org_admin']::gov.member_role[]);
  end if;
  return t;
end;
$$;

-- Notify on extraction ready and on new conflicts (catalogue rows for P1.7).
create function gov.document_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.extraction_status in ('ready_for_review', 'manual') and old.extraction_status is distinct from new.extraction_status then
    perform gov.notify(new.tenant_id, null, array[new.created_by], 'extraction_ready',
      case when new.extraction_status = 'manual' then 'Ready for manual entry: ' else 'Ready for review: ' end || new.title,
      '', '/app/contracts/review/' || new.id, false);
  end if;
  return new;
end;
$$;
create trigger documents_notify after update of extraction_status on gov.documents
  for each row execute function gov.document_notify();

create function gov.flag_notify()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.kind in ('conflict', 'missing_schedule', 'competing_latest') then
    perform gov.notify(new.tenant_id, array['contract_manager', 'legal']::gov.member_role[], null, 'contract_flag',
      'Contract needs a decision: ' || replace(new.kind::text, '_', ' '), coalesce(new.detail, ''),
      case when new.document_id is not null then '/app/contracts/review/' || new.document_id else '/app/contracts/review' end, false);
  end if;
  return new;
end;
$$;
create trigger document_flags_notify after insert on gov.document_flags
  for each row execute function gov.flag_notify();

-- -----------------------------------------------------------------------------
-- Audit, row-level security, grants
-- -----------------------------------------------------------------------------

create trigger invitations_audit after insert or update on gov.invitations
  for each row execute function gov.audit_row();
create trigger approval_steps_audit after insert on gov.approval_steps
  for each row execute function gov.audit_row();
create trigger exceptions_audit after insert or update on gov.exceptions
  for each row execute function gov.audit_row();

alter table gov.notifications enable row level security;
alter table gov.email_outbox enable row level security;
alter table gov.invitations enable row level security;
alter table gov.approval_steps enable row level security;
alter table gov.approval_views enable row level security;
alter table gov.exceptions enable row level security;

create policy notifications_own on gov.notifications for select to authenticated using (user_id = auth.uid());
create policy invitations_read on gov.invitations for select to authenticated
  using (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]) or invited_by = auth.uid());
create policy approval_steps_read on gov.approval_steps for select to authenticated using (gov.is_member(tenant_id));
create policy approval_views_own on gov.approval_views for select to authenticated using (user_id = auth.uid());
create policy exceptions_read on gov.exceptions for select to authenticated using (gov.is_member(tenant_id));
create policy exceptions_insert on gov.exceptions for insert to authenticated
  with check (gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'contract_manager', 'legal', 'finance',
    'risk_compliance', 'engagement_owner', 'procurement']::gov.member_role[]));
create policy exceptions_update on gov.exceptions for update to authenticated
  using (gov.can_manage_contracts(tenant_id) or owner_user = auth.uid() or gov.has_role(tenant_id, array['risk_compliance', 'finance']::gov.member_role[]))
  with check (gov.is_member(tenant_id));

-- Agreement details (value, auto-renew, notice method, owner) are editable by contract managers.
grant select on gov.notifications, gov.invitations, gov.approval_steps, gov.approval_views, gov.exceptions, gov.key_dates to authenticated;
grant insert, update on gov.exceptions to authenticated;
grant usage on sequence gov.exception_seq to authenticated;

grant execute on function gov.member_directory(uuid) to authenticated;
grant execute on function gov.mark_notifications_read(uuid[]) to authenticated;
grant execute on function gov.create_invitation(uuid, text, gov.member_role, text) to authenticated;
grant execute on function gov.invitation_preview(text) to authenticated, anon;
grant execute on function gov.accept_invitation(text) to authenticated;
grant execute on function gov.revoke_invitation(uuid) to authenticated;
grant execute on function gov.set_member_roles(uuid, uuid, gov.member_role[]) to authenticated;
grant execute on function gov.remove_member(uuid, uuid) to authenticated;
grant execute on function gov.can_grant(uuid, gov.member_role) to authenticated;
grant execute on function gov.mark_approval_viewed(uuid) to authenticated;
grant execute on function gov.set_key_date(uuid, uuid, integer) to authenticated;
grant execute on function gov.decide_key_date(uuid, text) to authenticated;
grant execute on function gov.business_days_between(date, date) to authenticated;
grant execute on function gov.add_business_days(date, integer) to authenticated;
grant usage on schema gov to anon;

grant all on all tables in schema gov to service_role;
grant all on all sequences in schema gov to service_role;
grant execute on all functions in schema gov to service_role;

-- Run the daily job at 06:15 UK time where pg_cron is available (Supabase).
do $$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    create extension if not exists pg_cron;
    perform cron.schedule('gov-run-daily', '15 6 * * *', 'select gov.run_daily()');
  end if;
exception when others then
  raise notice 'pg_cron not scheduled: %', sqlerrm;
end $$;
