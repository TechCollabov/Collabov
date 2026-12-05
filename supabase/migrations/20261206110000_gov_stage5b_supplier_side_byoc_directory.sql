-- Stage 5b: the supplier side.
--   P1.2 M01-R05/R06  invite a supplier (approval, single-use link, email must
--                     match), supplier accepts and sees only shared engagements.
--   P1.3 M01-R09..R11 BYOC: a supplier prepares a draft engagement for an
--                     existing customer; the customer reviews it section by
--                     section; only accepted sections are copied.
--   P1.6 M04-R01..R04 supplier profiles, discovery opt-in, document-reviewed
--                     verification by a platform admin, directory search.
-- In a supplier organisation org_admin is the supplier admin (SA) and
-- engagement_owner the delivery lead (SD).

-- -----------------------------------------------------------------------------
-- Platform admins (PM) and link secrets
-- -----------------------------------------------------------------------------

create table gov.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table gov.platform_admins enable row level security;
revoke all on gov.platform_admins from anon, authenticated;

create function gov.is_platform_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from gov.platform_admins where user_id = auth.uid());
$$;

-- Plain link tokens are kept only until the link is used, so the person who
-- created an invitation can copy the link again. No client can read this table.
create table gov.link_secrets (
  ref_id uuid primary key,
  token text not null,
  created_at timestamptz not null default now()
);
alter table gov.link_secrets enable row level security;
revoke all on gov.link_secrets from anon, authenticated;

alter table gov.tenants add column byoc_suspended boolean not null default false;
alter table gov.tenants add column contact_email text;

create function gov.tenant_kind(p_tenant uuid)
returns text language sql stable security definer set search_path = '' as $$
  select kind from gov.tenants where id = p_tenant;
$$;

-- -----------------------------------------------------------------------------
-- Engagements shared with a supplier on Collabov
-- -----------------------------------------------------------------------------

alter table gov.sow_lines add column supplier_provided boolean not null default false;
alter table gov.engagements add column supplier_provided jsonb not null default '{}';   -- accepted BYOC sections
alter table gov.engagements add column byoc_invitation_id uuid;

-- Is the caller a member of the supplier organisation an engagement is shared with?
create function gov.is_supplier_party(p_engagement uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from gov.engagements e join gov.suppliers s on s.id = e.supplier_id
    where e.id = p_engagement and e.shared_with_supplier and s.participation = 'full_account'
      and s.supplier_tenant_id is not null and gov.is_member(s.supplier_tenant_id)
  );
$$;

create policy engagements_supplier_read on gov.engagements for select to authenticated using (gov.is_supplier_party(id));
create policy sow_versions_supplier_read on gov.sow_versions for select to authenticated
  using (status in ('submitted', 'approved', 'superseded') and gov.is_supplier_party(engagement_id));
create policy sow_lines_supplier_read on gov.sow_lines for select to authenticated
  using (exists (select 1 from gov.sow_versions v where v.id = sow_version_id and v.status in ('submitted', 'approved', 'superseded')
                 and gov.is_supplier_party(v.engagement_id)));
create policy work_orders_supplier_read on gov.work_orders for select to authenticated
  using (status <> 'draft' and gov.is_supplier_party(engagement_id));
create policy mobilisation_supplier_read on gov.mobilisation_actions for select to authenticated
  using (for_supplier and gov.is_supplier_party(engagement_id));

-- Only new work orders (or a move to another SOW) need an approved version;
-- orders under a superseded version can still be completed or cancelled.
create or replace function gov.work_order_rules()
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
  if (tg_op = 'INSERT' or new.sow_version_id <> old.sow_version_id) and v.status <> 'approved' then
    raise exception 'Work orders need an approved SOW version' using errcode = 'check_violation';
  end if;
  if new.status <> 'cancelled' and (tg_op = 'INSERT' or new.value <> old.value or old.status = 'cancelled') then
    select coalesce(sum(gov.sow_line_value(l)), 0) into sow_total from gov.sow_lines l
     where l.sow_version_id = (select x.id from gov.sow_versions x where x.engagement_id = new.engagement_id and x.status = 'approved' limit 1);
    select coalesce(sum(w.value), 0) into used from gov.work_orders w
     where w.engagement_id = new.engagement_id and w.status <> 'cancelled' and w.id <> new.id;
    if used + new.value > sow_total then
      raise exception 'This work order (£%) is more than the SOW value remaining (£%). Raise a change note to increase the SOW.',
        to_char(new.value, 'FM999,999,990.00'), to_char(greatest(sow_total - used, 0), 'FM999,999,990.00') using errcode = 'check_violation';
    end if;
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

-- A supplier on Collabov accepts work orders itself.
create or replace function gov.work_order_supplier_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.status = 'accepted' and old.status <> 'accepted'
     and coalesce(current_setting('gov.deciding', true), '') <> 'on'
     and exists (select 1 from gov.engagements e join gov.suppliers s on s.id = e.supplier_id
                 where e.id = new.engagement_id and s.participation = 'full_account' and e.shared_with_supplier) then
    raise exception 'This supplier is on Collabov and accepts work orders in its own workspace' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger work_orders_supplier_guard before update on gov.work_orders
  for each row execute function gov.work_order_supplier_guard();

create function gov.supplier_accept_work_order(p_order uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  w gov.work_orders;
begin
  select * into w from gov.work_orders where id = p_order for update;
  if w.id is null or not gov.is_supplier_party(w.engagement_id) then
    raise exception 'Work order not found' using errcode = 'no_data_found';
  end if;
  if w.status <> 'issued' then
    raise exception 'Only an issued work order can be accepted' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.work_orders set status = 'accepted' where id = p_order;
  perform set_config('gov.deciding', 'off', true);
  perform gov.notify(w.tenant_id, array['vendor_lead']::gov.member_role[],
    array[(select owner_user from gov.engagements where id = w.engagement_id)], 'work_order_accepted',
    'Work order ' || w.ref || ' accepted by the supplier', w.title, '/app/engagements/' || w.engagement_id || '/work-orders');
end;
$$;

create function gov.supplier_complete_action(p_action uuid, p_done boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a gov.mobilisation_actions;
begin
  select * into a from gov.mobilisation_actions where id = p_action;
  if a.id is null or not a.for_supplier or not gov.is_supplier_party(a.engagement_id) then
    raise exception 'Action not found' using errcode = 'no_data_found';
  end if;
  update gov.mobilisation_actions set status = case when p_done then 'done' else 'open' end where id = p_action;
end;
$$;

-- What a supplier sees of its customers: shared engagements with the customer name.
create function gov.supplier_engagements(p_supplier_tenant uuid)
returns table (id uuid, ref text, title text, customer text, customer_tenant uuid, engagement_type text, status text,
               readiness text, start_date date, end_date date, go_live_date date)
language sql stable security definer set search_path = '' as $$
  select e.id, e.ref, e.title, t.name, t.id, e.engagement_type, e.status, e.readiness, e.start_date, e.end_date, e.go_live_date
  from gov.engagements e join gov.suppliers s on s.id = e.supplier_id join gov.tenants t on t.id = e.tenant_id
  where s.supplier_tenant_id = p_supplier_tenant and s.participation = 'full_account' and e.shared_with_supplier
    and gov.is_member(p_supplier_tenant)
  order by e.created_at desc;
$$;

-- -----------------------------------------------------------------------------
-- BYOV: invite a supplier (M01-R05, M01-R06)
-- -----------------------------------------------------------------------------

create table gov.supplier_invitations (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  supplier_id uuid not null references gov.suppliers (id) on delete cascade,
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  engagement_ids uuid[] not null default '{}',
  message text not null default '',
  status text not null default 'pending_approval' check (status in ('pending_approval', 'sent', 'accepted', 'declined', 'revoked', 'expired', 'rejected')),
  approval_request_id uuid references gov.approval_requests (id),
  token_hash text unique,
  sent_at timestamptz,
  expires_at timestamptz,
  accepted_at timestamptz,
  accepted_by uuid references auth.users (id),
  supplier_tenant_id uuid references gov.tenants (id),
  decline_reason text,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
create unique index supplier_invitations_open on gov.supplier_invitations (supplier_id) where status in ('pending_approval', 'sent');

create function gov.supplier_invitation_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('gov.deciding', true), '') <> 'on' then
    raise exception 'Use the invitation actions' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger supplier_invitations_rules before insert or update on gov.supplier_invitations
  for each row execute function gov.supplier_invitation_rules();

-- Sending is an external action: it needs a vendor lead's approval first.
create function gov.invite_supplier(p_supplier uuid, p_email text, p_engagements uuid[] default '{}', p_message text default '')
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  s gov.suppliers;
  inv uuid;
  req uuid;
  em text := lower(btrim(p_email));
begin
  select * into s from gov.suppliers where id = p_supplier;
  if s.id is null or not gov.is_member(s.tenant_id) then
    raise exception 'Supplier not found' using errcode = 'no_data_found';
  end if;
  if not gov.can_manage_suppliers(s.tenant_id) then
    raise exception 'Your role cannot invite suppliers' using errcode = 'insufficient_privilege';
  end if;
  if s.status = 'rejected' then
    raise exception 'This supplier was rejected in onboarding' using errcode = 'check_violation';
  end if;
  if s.participation = 'full_account' then
    raise exception 'This supplier is already on Collabov' using errcode = 'check_violation';
  end if;
  if exists (select 1 from unnest(p_engagements) x where not exists (
               select 1 from gov.engagements e where e.id = x and e.supplier_id = s.id and e.status not in ('cancelled', 'closed'))) then
    raise exception 'Share only current engagements with this supplier' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.supplier_invitations set status = 'revoked' where supplier_id = s.id and status in ('pending_approval', 'sent');
  insert into gov.supplier_invitations (tenant_id, supplier_id, email, engagement_ids, message)
  values (s.tenant_id, s.id, em, coalesce(p_engagements, '{}'), coalesce(p_message, ''))
  returning id into inv;
  insert into gov.approval_requests (tenant_id, action_type, title, payload, requested_by, entity, entity_id, levels)
  values (s.tenant_id, 'external_invitation', 'Invite ' || s.name || ' to Collabov',
          jsonb_build_object('supplier', s.name, 'email', em,
            'engagements', (select coalesce(jsonb_agg(e.ref || ' ' || e.title order by e.ref), '[]') from gov.engagements e where e.id = any (p_engagements)),
            'message', coalesce(p_message, '')),
          auth.uid(), 'supplier_invitation', inv, array['vendor_lead']::gov.member_role[])
  returning id into req;
  update gov.supplier_invitations set approval_request_id = req where id = inv;
  update gov.suppliers set participation = 'invited' where id = s.id;
  perform set_config('gov.deciding', 'off', true);
  return inv;
end;
$$;

-- Send once approved: token, 14-day expiry, email queued.
create function gov.send_supplier_invitation(p_invitation uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  i gov.supplier_invitations;
  tok text := encode(extensions.gen_random_bytes(24), 'hex');
  cust text;
begin
  select * into i from gov.supplier_invitations where id = p_invitation;
  select name into cust from gov.tenants where id = i.tenant_id;
  perform set_config('gov.deciding', 'on', true);
  update gov.supplier_invitations set status = 'sent', sent_at = now(), expires_at = now() + interval '14 days',
         token_hash = encode(extensions.digest(tok, 'sha256'), 'hex') where id = p_invitation;
  insert into gov.link_secrets (ref_id, token) values (p_invitation, tok)
    on conflict (ref_id) do update set token = excluded.token, created_at = now();
  insert into gov.email_outbox (tenant_id, to_email, subject, body, link)
  values (i.tenant_id, i.email, cust || ' invites you to work together on Collabov',
          cust || ' uses Collabov to govern its suppliers and would like you to take part. You will see only what they share with you. '
          || 'The link works once and expires in 14 days.' || case when i.message <> '' then E'\n\n' || i.message else '' end,
          '/supplier-invite/' || tok);
end;
$$;

-- The link, for the customer to copy while the invitation is open.
create function gov.supplier_invitation_link(p_invitation uuid)
returns text language sql stable security definer set search_path = '' as $$
  select '/supplier-invite/' || x.token
  from gov.supplier_invitations i join gov.link_secrets x on x.ref_id = i.id
  where i.id = p_invitation and i.status = 'sent' and i.expires_at > now() and gov.can_manage_suppliers(i.tenant_id);
$$;

create function gov.supplier_invitation_preview(p_token text)
returns table (customer text, supplier text, email text, engagements text[], message text, status text)
language sql stable security definer set search_path = '' as $$
  select t.name, s.name, i.email,
         array(select e.ref || ' ' || e.title from gov.engagements e where e.id = any (i.engagement_ids) order by e.ref),
         i.message,
         case when i.status = 'sent' and i.expires_at < now() then 'expired' when i.status = 'sent' then 'open' else i.status end
  from gov.supplier_invitations i join gov.tenants t on t.id = i.tenant_id join gov.suppliers s on s.id = i.supplier_id
  where i.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
$$;

create function gov.open_supplier_invitation(p_token text)
returns gov.supplier_invitations language plpgsql security definer set search_path = '' as $$
declare
  i gov.supplier_invitations;
begin
  select * into i from gov.supplier_invitations where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') for update;
  if i.id is null then
    raise exception 'This invitation link is not valid' using errcode = 'no_data_found';
  end if;
  if i.status <> 'sent' then
    raise exception 'This invitation has been %', replace(i.status, '_', ' ') using errcode = 'check_violation';
  end if;
  if i.expires_at < now() then
    raise exception 'This invitation has expired. Ask the customer for a new one.' using errcode = 'check_violation';
  end if;
  if lower(coalesce(gov.my_email(), '')) <> i.email then
    raise exception 'This invitation was sent to %. Sign in with that email to accept it.', i.email using errcode = 'insufficient_privilege';
  end if;
  return i;
end;
$$;

-- Accept into the caller's supplier organisation (created first if needed).
create function gov.accept_supplier_invitation(p_token text, p_supplier_tenant uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  i gov.supplier_invitations := gov.open_supplier_invitation(p_token);
begin
  if gov.tenant_kind(p_supplier_tenant) is distinct from 'supplier' or not gov.has_role(p_supplier_tenant, array['org_admin']::gov.member_role[]) then
    raise exception 'Choose a supplier organisation you administer' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from gov.suppliers s where s.tenant_id = i.tenant_id and s.supplier_tenant_id = p_supplier_tenant and s.id <> i.supplier_id) then
    raise exception 'Your organisation is already linked to another supplier record at this customer' using errcode = 'unique_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.supplier_invitations set status = 'accepted', accepted_at = now(), accepted_by = auth.uid(), supplier_tenant_id = p_supplier_tenant
   where id = i.id;
  update gov.suppliers set participation = 'full_account', supplier_tenant_id = p_supplier_tenant where id = i.supplier_id;
  update gov.engagements set shared_with_supplier = true where id = any (i.engagement_ids);
  delete from gov.link_secrets where ref_id = i.id;
  perform set_config('gov.deciding', 'off', true);
  perform gov.notify(i.tenant_id, array['vendor_lead']::gov.member_role[], array[i.created_by], 'supplier_joined',
    (select name from gov.suppliers where id = i.supplier_id) || ' accepted your invitation', 'They can now see the engagements you shared.',
    '/app/suppliers/' || i.supplier_id);
  return i.supplier_id;
end;
$$;

-- Declining keeps the supplier non-participating; the engagement continues.
create function gov.decline_supplier_invitation(p_token text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  i gov.supplier_invitations := gov.open_supplier_invitation(p_token);
begin
  perform set_config('gov.deciding', 'on', true);
  update gov.supplier_invitations set status = 'declined', decline_reason = p_reason where id = i.id;
  update gov.suppliers set participation = 'non_participating' where id = i.supplier_id;
  delete from gov.link_secrets where ref_id = i.id;
  perform set_config('gov.deciding', 'off', true);
  perform gov.notify(i.tenant_id, array['vendor_lead']::gov.member_role[], array[i.created_by], 'supplier_declined',
    (select name from gov.suppliers where id = i.supplier_id) || ' declined your invitation',
    coalesce(p_reason, 'They stay non-participating; you can keep governing the engagement yourself.'), '/app/suppliers/' || i.supplier_id);
end;
$$;

create function gov.revoke_supplier_invitation(p_invitation uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  i gov.supplier_invitations;
begin
  select * into i from gov.supplier_invitations where id = p_invitation;
  if i.id is null or not gov.can_manage_suppliers(i.tenant_id) then
    raise exception 'Invitation not found' using errcode = 'no_data_found';
  end if;
  if i.status not in ('pending_approval', 'sent') then
    raise exception 'This invitation is already %', i.status using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.supplier_invitations set status = 'revoked' where id = i.id;
  update gov.suppliers set participation = 'non_participating' where id = i.supplier_id and participation = 'invited';
  delete from gov.link_secrets where ref_id = i.id;
  if i.approval_request_id is not null then
    update gov.approval_requests set status = 'withdrawn' where id = i.approval_request_id and status = 'pending';
  end if;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- Share or stop sharing one engagement with a supplier already on Collabov.
create function gov.share_engagement(p_engagement uuid, p_share boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e gov.engagements;
begin
  select * into e from gov.engagements where id = p_engagement;
  if e.id is null or not gov.can_manage_suppliers(e.tenant_id) then
    raise exception 'Engagement not found' using errcode = 'no_data_found';
  end if;
  if p_share and (select participation from gov.suppliers where id = e.supplier_id) <> 'full_account' then
    raise exception 'Invite the supplier to Collabov first' using errcode = 'check_violation';
  end if;
  update gov.engagements set shared_with_supplier = p_share where id = p_engagement;
end;
$$;

-- -----------------------------------------------------------------------------
-- BYOC (M01-R09..R11)
-- -----------------------------------------------------------------------------

create table gov.byoc_invitations (
  id uuid primary key default gen_random_uuid(),
  supplier_tenant_id uuid not null references gov.tenants (id) on delete cascade,
  customer_org_name text not null check (length(btrim(customer_org_name)) between 2 and 200),
  contact_email text not null check (contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  contract_ref text not null check (length(btrim(contract_ref)) > 0),
  start_date date not null,
  engagement_type text not null check (engagement_type in ('managed_service', 'project', 'staff_augmentation', 'saas', 'consultancy', 'other')),
  title text not null check (length(btrim(title)) between 2 and 200),
  -- Every field below is supplier-provided until the customer accepts it.
  sections jsonb not null default '{"sow_lines": [], "slas": [], "contacts": [], "team": []}',
  document_id uuid references gov.documents (id) on delete set null,
  status text not null default 'draft' check (status in ('draft', 'pending_approval', 'sent', 'accepted', 'declined', 'withdrawn', 'expired')),
  submitted_by uuid references auth.users (id),
  submitted_at timestamptz,
  approved_by uuid references auth.users (id),
  approved_at timestamptz,
  sole_admin_confirmed boolean not null default false,
  token_hash text unique,
  sent_at timestamptz,
  expires_at timestamptz,
  reminded_at timestamptz,
  customer_tenant_id uuid references gov.tenants (id) on delete set null,
  customer_engagement_id uuid references gov.engagements (id) on delete set null,
  section_decisions jsonb,
  accepted_by uuid references auth.users (id),
  accepted_at timestamptz,
  decline_reason text,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index byoc_supplier on gov.byoc_invitations (supplier_tenant_id, status);

-- A customer's block stops further invitations from that supplier to its domain.
create table gov.byoc_blocks (
  supplier_tenant_id uuid not null references gov.tenants (id) on delete cascade,
  email_domain text not null,
  blocked_by_email text,
  created_at timestamptz not null default now(),
  primary key (supplier_tenant_id, email_domain)
);
alter table gov.byoc_blocks enable row level security;
revoke all on gov.byoc_blocks from anon, authenticated;

create function gov.is_supplier_editor(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.tenant_kind(p_tenant) = 'supplier' and gov.has_role(p_tenant, array['org_admin', 'engagement_owner']::gov.member_role[]);
$$;

create function gov.byoc_rules()
returns trigger language plpgsql set search_path = '' as $$
declare
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
  s jsonb;
begin
  new.updated_at := now();
  new.contact_email := lower(btrim(new.contact_email));
  if tg_op = 'INSERT' then
    if gov.tenant_kind(new.supplier_tenant_id) is distinct from 'supplier' then
      raise exception 'Only a supplier organisation can bring a customer' using errcode = 'check_violation';
    end if;
    new.status := 'draft';
    new.submitted_by := null; new.approved_by := null; new.token_hash := null; new.customer_tenant_id := null;
    new.customer_engagement_id := null; new.accepted_by := null;
  elsif not deciding then
    if new.status is distinct from old.status or new.token_hash is distinct from old.token_hash
       or new.approved_by is distinct from old.approved_by or new.customer_tenant_id is distinct from old.customer_tenant_id then
      raise exception 'Use the invitation actions to submit, approve or withdraw it' using errcode = 'insufficient_privilege';
    end if;
    if old.status <> 'draft' then
      raise exception 'This invitation is %; withdraw it to make changes', replace(old.status, '_', ' ') using errcode = 'check_violation';
    end if;
  end if;
  -- Sections are lists; the start date is in the past or near future (existing relationships only).
  for s in select value from jsonb_each(new.sections) loop
    if jsonb_typeof(s) <> 'array' then
      raise exception 'Each draft section must be a list' using errcode = 'check_violation';
    end if;
  end loop;
  return new;
end;
$$;
create trigger byoc_rules before insert or update on gov.byoc_invitations
  for each row execute function gov.byoc_rules();

create function gov.byoc_pending_count(p_supplier_tenant uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select count(*)::int from gov.byoc_invitations
  where supplier_tenant_id = p_supplier_tenant
    and (status = 'pending_approval' or (status = 'sent' and expires_at > now()));
$$;

-- SD or SA submits the draft for the supplier's own approval step.
create function gov.submit_byoc(p_invitation uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b gov.byoc_invitations;
  l jsonb;
begin
  select * into b from gov.byoc_invitations where id = p_invitation for update;
  if b.id is null or not gov.is_supplier_editor(b.supplier_tenant_id) then
    raise exception 'Invitation not found' using errcode = 'no_data_found';
  end if;
  if b.status <> 'draft' then
    raise exception 'Only a draft can be submitted' using errcode = 'check_violation';
  end if;
  if (select byoc_suspended from gov.tenants where id = b.supplier_tenant_id) then
    raise exception 'Bringing customers is suspended for your organisation. Contact Collabov support.' using errcode = 'insufficient_privilege';
  end if;
  if exists (select 1 from gov.byoc_blocks k where k.supplier_tenant_id = b.supplier_tenant_id and k.email_domain = split_part(b.contact_email, '@', 2)) then
    raise exception 'This customer has asked not to receive invitations from you' using errcode = 'insufficient_privilege';
  end if;
  if b.start_date > current_date + 30 then
    raise exception 'Bring a customer only for an existing relationship (start date on or before today, or within 30 days)' using errcode = 'check_violation';
  end if;
  if gov.byoc_pending_count(b.supplier_tenant_id) >= 10 then
    raise exception 'You already have 10 pending customer invitations. Wait for answers or withdraw one first.' using errcode = 'check_violation';
  end if;
  for l in select value from jsonb_array_elements(coalesce(b.sections -> 'sow_lines', '[]')) loop
    if coalesce(btrim(l ->> 'title'), '') = '' then
      raise exception 'Every scope line needs a title' using errcode = 'check_violation';
    end if;
    if l ->> 'line_type' in ('deliverable', 'milestone') and coalesce(btrim(l ->> 'acceptance_criteria'), '') = '' then
      raise exception 'Scope line "%" needs acceptance criteria', l ->> 'title' using errcode = 'check_violation';
    end if;
  end loop;
  perform set_config('gov.deciding', 'on', true);
  update gov.byoc_invitations set status = 'pending_approval', submitted_by = auth.uid(), submitted_at = now() where id = b.id;
  perform set_config('gov.deciding', 'off', true);
  perform gov.notify(b.supplier_tenant_id, array['org_admin']::gov.member_role[], null, 'byoc_submitted',
    'Customer invitation to approve: ' || b.customer_org_name, b.title, '/app/customers/byoc/' || b.id, false, auth.uid());
end;
$$;

-- SA approves and sends. A one-person supplier's SA approves its own with a recorded confirmation.
create function gov.approve_byoc(p_invitation uuid, p_confirm_sole boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare
  b gov.byoc_invitations;
  tok text := encode(extensions.gen_random_bytes(24), 'hex');
  admins integer;
  sup text;
begin
  select * into b from gov.byoc_invitations where id = p_invitation for update;
  if b.id is null or not gov.is_member(b.supplier_tenant_id) then
    raise exception 'Invitation not found' using errcode = 'no_data_found';
  end if;
  if not gov.has_role(b.supplier_tenant_id, array['org_admin']::gov.member_role[]) then
    raise exception 'Only a supplier admin can approve customer invitations' using errcode = 'insufficient_privilege';
  end if;
  if b.status <> 'pending_approval' then
    raise exception 'This invitation is %', replace(b.status, '_', ' ') using errcode = 'check_violation';
  end if;
  select count(*) into admins from gov.memberships where tenant_id = b.supplier_tenant_id and role = 'org_admin';
  if b.submitted_by = auth.uid() then
    if admins > 1 then
      raise exception 'Another admin must approve an invitation you submitted' using errcode = 'insufficient_privilege';
    end if;
    if not p_confirm_sole then
      raise exception 'Confirm that you are approving your own invitation as the only admin' using errcode = 'check_violation';
    end if;
  end if;
  if gov.byoc_pending_count(b.supplier_tenant_id) > 10 then
    raise exception 'You already have 10 pending customer invitations' using errcode = 'check_violation';
  end if;
  select name into sup from gov.tenants where id = b.supplier_tenant_id;
  perform set_config('gov.deciding', 'on', true);
  update gov.byoc_invitations set status = 'sent', approved_by = auth.uid(), approved_at = now(), sole_admin_confirmed = (b.submitted_by = auth.uid()),
         sent_at = now(), expires_at = now() + interval '14 days', token_hash = encode(extensions.digest(tok, 'sha256'), 'hex')
   where id = b.id;
  perform set_config('gov.deciding', 'off', true);
  insert into gov.link_secrets (ref_id, token) values (b.id, tok) on conflict (ref_id) do update set token = excluded.token, created_at = now();
  insert into gov.email_outbox (tenant_id, to_email, subject, body, link)
  values (b.supplier_tenant_id, b.contact_email, sup || ' has prepared your engagement on Collabov',
          sup || ' has prepared "' || b.title || '" (contract ' || b.contract_ref || ') for you to review on Collabov. '
          || 'Nothing is stored in your organisation until you accept it, section by section. The link expires in 14 days.',
          '/byoc/' || tok);
  return '/byoc/' || tok;
end;
$$;

create function gov.reject_byoc_submission(p_invitation uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b gov.byoc_invitations;
begin
  select * into b from gov.byoc_invitations where id = p_invitation;
  if b.id is null or not gov.has_role(b.supplier_tenant_id, array['org_admin']::gov.member_role[]) then
    raise exception 'Only a supplier admin can send this back' using errcode = 'insufficient_privilege';
  end if;
  if b.status <> 'pending_approval' then
    raise exception 'This invitation is %', replace(b.status, '_', ' ') using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.byoc_invitations set status = 'draft' where id = b.id;
  perform set_config('gov.deciding', 'off', true);
  perform gov.notify(b.supplier_tenant_id, null, array[b.submitted_by], 'byoc_returned', 'Customer invitation sent back: ' || b.customer_org_name,
    coalesce(p_note, ''), '/app/customers/byoc/' || b.id);
end;
$$;

create function gov.byoc_link(p_invitation uuid)
returns text language sql stable security definer set search_path = '' as $$
  select '/byoc/' || x.token from gov.byoc_invitations b join gov.link_secrets x on x.ref_id = b.id
  where b.id = p_invitation and b.status = 'sent' and b.expires_at > now() and gov.is_supplier_editor(b.supplier_tenant_id);
$$;

-- The supplier withdraws: the link stops working; nothing was stored at the customer.
create function gov.withdraw_byoc(p_invitation uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b gov.byoc_invitations;
begin
  select * into b from gov.byoc_invitations where id = p_invitation;
  if b.id is null or not gov.is_supplier_editor(b.supplier_tenant_id) then
    raise exception 'Invitation not found' using errcode = 'no_data_found';
  end if;
  if b.status not in ('pending_approval', 'sent') then
    raise exception 'This invitation is %', replace(b.status, '_', ' ') using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.byoc_invitations set status = 'withdrawn', token_hash = null where id = b.id;
  perform set_config('gov.deciding', 'off', true);
  delete from gov.link_secrets where ref_id = b.id;
end;
$$;

-- Back to an editable draft after withdrawal or expiry (kept in the supplier workspace).
create function gov.reopen_byoc(p_invitation uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b gov.byoc_invitations;
begin
  select * into b from gov.byoc_invitations where id = p_invitation;
  if b.id is null or not gov.is_supplier_editor(b.supplier_tenant_id) then
    raise exception 'Invitation not found' using errcode = 'no_data_found';
  end if;
  if b.status not in ('withdrawn', 'expired') then
    raise exception 'Only a withdrawn or expired invitation can be reopened' using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.byoc_invitations set status = 'draft', token_hash = null, sent_at = null, expires_at = null, reminded_at = null,
         approved_by = null, approved_at = null, sole_admin_confirmed = false where id = b.id;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- Public header of a BYOC link (no sections until the right person signs in).
create function gov.byoc_preview(p_token text)
returns table (supplier text, customer_org_name text, contact_email text, title text, contract_ref text, start_date date,
               engagement_type text, status text, expires_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select t.name, b.customer_org_name, b.contact_email, b.title, b.contract_ref, b.start_date, b.engagement_type,
         case when b.status = 'sent' and b.expires_at < now() then 'expired' when b.status = 'sent' then 'open' else b.status end,
         b.expires_at
  from gov.byoc_invitations b join gov.tenants t on t.id = b.supplier_tenant_id
  where b.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex');
$$;

create function gov.open_byoc(p_token text)
returns gov.byoc_invitations language plpgsql security definer set search_path = '' as $$
declare
  b gov.byoc_invitations;
begin
  select * into b from gov.byoc_invitations where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') for update;
  if b.id is null then
    raise exception 'This link is not valid' using errcode = 'no_data_found';
  end if;
  if b.status <> 'sent' then
    raise exception 'This invitation has been %', replace(b.status, '_', ' ') using errcode = 'check_violation';
  end if;
  if b.expires_at < now() then
    raise exception 'This invitation has expired. Ask the supplier to send it again.' using errcode = 'check_violation';
  end if;
  if lower(coalesce(gov.my_email(), '')) <> b.contact_email then
    raise exception 'This invitation was sent to %. Sign in with that email to review it.', b.contact_email using errcode = 'insufficient_privilege';
  end if;
  return b;
end;
$$;

-- The draft, for the invited customer contact only.
create function gov.byoc_review(p_token text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  b gov.byoc_invitations := gov.open_byoc(p_token);
begin
  return jsonb_build_object('id', b.id, 'title', b.title, 'contract_ref', b.contract_ref, 'start_date', b.start_date,
    'engagement_type', b.engagement_type, 'supplier', (select name from gov.tenants where id = b.supplier_tenant_id),
    'supplier_tenant_id', b.supplier_tenant_id, 'sections', b.sections, 'has_document', b.document_id is not null);
end;
$$;

-- Accept section by section into a customer organisation the caller administers.
-- p_accept: {"sow_lines": true, "slas": false, "contacts": true, "team": true}
create function gov.accept_byoc(p_token text, p_tenant uuid, p_accept jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  b gov.byoc_invitations := gov.open_byoc(p_token);
  sup_name text;
  sup uuid;
  eng uuid;
  ver uuid;
  l jsonb;
  n integer := 0;
  kept jsonb := '{}';
  sec text;
begin
  if gov.tenant_kind(p_tenant) is distinct from 'customer' or not gov.has_role(p_tenant, array['org_admin', 'vendor_lead']::gov.member_role[]) then
    raise exception 'Choose a customer organisation where you are an admin or vendor lead' using errcode = 'insufficient_privilege';
  end if;
  select name into sup_name from gov.tenants where id = b.supplier_tenant_id;
  perform set_config('gov.deciding', 'on', true);
  -- Existing supplier record: linked to this supplier, else same name; otherwise added as an existing relationship.
  select id into sup from gov.suppliers where tenant_id = p_tenant and supplier_tenant_id = b.supplier_tenant_id limit 1;
  if sup is null then
    select id into sup from gov.suppliers where tenant_id = p_tenant and lower(name) = lower(sup_name) and supplier_tenant_id is null limit 1;
  end if;
  if sup is null then
    insert into gov.suppliers (tenant_id, name, relationship_since, contact_email)
    values (p_tenant, sup_name, b.start_date, (select contact_email from gov.tenants where id = b.supplier_tenant_id))
    returning id into sup;
  end if;
  update gov.suppliers set participation = 'full_account', supplier_tenant_id = b.supplier_tenant_id where id = sup;
  perform set_config('gov.deciding', 'off', true);

  for sec in select unnest(array['slas', 'contacts', 'team']) loop
    if coalesce((p_accept ->> sec)::boolean, false) then
      kept := kept || jsonb_build_object(sec, b.sections -> sec);
    end if;
  end loop;
  insert into gov.engagements (tenant_id, title, supplier_id, engagement_type, owner_user, existing, start_date, shared_with_supplier,
                               source_ref, supplier_provided, byoc_invitation_id)
  values (p_tenant, b.title, sup, b.engagement_type, auth.uid(), true, b.start_date, true,
          'BYOC ' || b.contract_ref, kept, b.id)
  returning id into eng;

  if coalesce((p_accept ->> 'sow_lines')::boolean, false) and jsonb_array_length(coalesce(b.sections -> 'sow_lines', '[]')) > 0 then
    insert into gov.sow_versions (tenant_id, engagement_id, version, objective)
    values (p_tenant, eng, 1, 'Prepared by ' || sup_name || ' (supplier-provided); review before approval')
    returning id into ver;
    for l in select value from jsonb_array_elements(b.sections -> 'sow_lines') loop
      n := n + 1;
      insert into gov.sow_lines (tenant_id, sow_version_id, ref, line_type, title, description, price_basis, amount, rate, unit, quantity,
                                 acceptance_criteria, supplier_provided)
      values (p_tenant, ver, coalesce(nullif(l ->> 'ref', ''), 'L' || n), coalesce(l ->> 'line_type', 'service'), l ->> 'title',
              coalesce(l ->> 'description', ''), coalesce(l ->> 'price_basis', 'fixed'), (l ->> 'amount')::numeric, (l ->> 'rate')::numeric,
              l ->> 'unit', (l ->> 'quantity')::numeric, l ->> 'acceptance_criteria', true);
    end loop;
  end if;

  perform set_config('gov.deciding', 'on', true);
  update gov.byoc_invitations set status = 'accepted', customer_tenant_id = p_tenant, customer_engagement_id = eng,
         section_decisions = p_accept, accepted_by = auth.uid(), accepted_at = now() where id = b.id;
  perform set_config('gov.deciding', 'off', true);
  delete from gov.link_secrets where ref_id = b.id;
  perform gov.notify(b.supplier_tenant_id, array['org_admin', 'engagement_owner']::gov.member_role[], null, 'byoc_accepted',
    b.customer_org_name || ' accepted "' || b.title || '"', 'The engagement is now shared with you.', '/app/customers');
  return eng;
end;
$$;

-- Decline, and optionally block further invitations from this supplier.
create function gov.decline_byoc(p_token text, p_reason text default null, p_block boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
declare
  b gov.byoc_invitations := gov.open_byoc(p_token);
begin
  perform set_config('gov.deciding', 'on', true);
  update gov.byoc_invitations set status = 'declined', decline_reason = p_reason, token_hash = null where id = b.id;
  perform set_config('gov.deciding', 'off', true);
  delete from gov.link_secrets where ref_id = b.id;
  if p_block then
    insert into gov.byoc_blocks (supplier_tenant_id, email_domain, blocked_by_email)
    values (b.supplier_tenant_id, split_part(b.contact_email, '@', 2), b.contact_email) on conflict do nothing;
  end if;
  perform gov.notify(b.supplier_tenant_id, array['org_admin']::gov.member_role[], array[b.created_by], 'byoc_declined',
    b.customer_org_name || ' declined "' || b.title || '"', coalesce(p_reason, ''), '/app/customers/byoc/' || b.id);
end;
$$;

-- -----------------------------------------------------------------------------
-- Supplier profiles, verification and the directory (P1.6)
-- -----------------------------------------------------------------------------

create table gov.supplier_profiles (
  tenant_id uuid primary key references gov.tenants (id) on delete cascade,
  display_name text not null check (length(btrim(display_name)) between 2 and 200),
  supplier_type text not null default 'msp' check (supplier_type in (
    'msp', 'mssp', 'saas', 'ai_provider', 'consultancy', 'agency', 'contractor', 'hardware', 'telecoms', 'other')),
  services text[] not null default '{}',
  location text,
  country char(2) not null default 'GB',
  size_band text check (size_band is null or size_band in ('micro', 'small', 'medium', 'large')),
  certifications text[] not null default '{}',
  summary text not null default '' check (length(summary) <= 2000),
  website text,
  company_number text,
  discoverable boolean not null default false,
  updated_at timestamptz not null default now()
);

create function gov.supplier_profile_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if gov.tenant_kind(new.tenant_id) is distinct from 'supplier' then
    raise exception 'Profiles are for supplier organisations' using errcode = 'check_violation';
  end if;
  new.updated_at := now();
  new.services := array(select distinct lower(btrim(x)) from unnest(new.services) x where btrim(x) <> '');
  new.certifications := array(select distinct btrim(x) from unnest(new.certifications) x where btrim(x) <> '');
  return new;
end;
$$;
create trigger supplier_profiles_rules before insert or update on gov.supplier_profiles
  for each row execute function gov.supplier_profile_rules();

create table gov.supplier_verifications (
  id uuid primary key default gen_random_uuid(),
  supplier_tenant_id uuid not null references gov.tenants (id) on delete cascade,
  country char(2) not null default 'GB',
  document_type text not null check (length(btrim(document_type)) > 0),   -- e.g. Companies House certificate of incorporation
  document_id uuid references gov.documents (id) on delete set null,
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected')),
  reviewer uuid references auth.users (id),
  reviewer_name text,
  reviewed_at timestamptz,
  expires_on date,
  note text,
  submitted_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create function gov.verification_rules()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'submitted'; new.reviewer := null; new.reviewed_at := null; new.reviewer_name := null;
    if new.document_id is not null and not exists (select 1 from gov.documents d where d.id = new.document_id and d.tenant_id = new.supplier_tenant_id) then
      raise exception 'Document belongs to another organisation' using errcode = 'foreign_key_violation';
    end if;
  elsif coalesce(current_setting('gov.deciding', true), '') <> 'on' then
    raise exception 'Verifications are reviewed by Collabov' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger supplier_verifications_rules before insert or update on gov.supplier_verifications
  for each row execute function gov.verification_rules();

-- PM review. The report records reviewer, date, source document and expiry.
create function gov.review_verification(p_verification uuid, p_decision text, p_expires date default null, p_note text default null)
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

-- Never 'verified with registry': the badge says what was reviewed, by whom and when.
create function gov.verification_badge(p_supplier_tenant uuid)
returns text language sql stable security definer set search_path = '' as $$
  select case
    when v.id is null then null
    when v.expires_on < current_date then 'Verification expired'
    else 'Document-reviewed on ' || to_char(v.reviewed_at, 'FMDD Mon YYYY') || ' by ' || v.reviewer_name
         || ' (' || v.document_type || ', ' || v.country || ', expires ' || to_char(v.expires_on, 'FMDD Mon YYYY') || ')'
  end
  from (select 1) one
  left join lateral (select * from gov.supplier_verifications x where x.supplier_tenant_id = p_supplier_tenant and x.status = 'approved'
                     order by x.reviewed_at desc limit 1) v on true;
$$;

-- Verifications waiting for PM (platform staff only).
create function gov.pending_verifications()
returns table (id uuid, supplier text, supplier_tenant_id uuid, country char(2), document_type text, document_path text, file_name text, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select v.id, t.name, v.supplier_tenant_id, v.country, v.document_type, d.storage_path, d.file_name, v.created_at
  from gov.supplier_verifications v join gov.tenants t on t.id = v.supplier_tenant_id left join gov.documents d on d.id = v.document_id
  where v.status = 'submitted' and gov.is_platform_admin()
  order by v.created_at;
$$;

-- M04-R01/R02: own suppliers plus discoverable profiles, with why each matches.
create function gov.search_directory(p_tenant uuid, p_type text default null, p_service text default null, p_location text default null,
                                     p_certification text default null, p_size text default null)
returns table (source text, supplier_id uuid, supplier_tenant_id uuid, name text, supplier_type text, services text[], location text,
               country text, size_band text, certifications text[], summary text, badge text, why text[])
language plpgsql stable security definer set search_path = '' as $$
begin
  if not gov.is_member(p_tenant) then
    raise exception 'Organisation not found' using errcode = 'no_data_found';
  end if;
  return query
  with candidates as (
    select 'yours'::text as src, s.id as sid, s.supplier_tenant_id as stid, s.name as nm,
           coalesce(p.supplier_type, s.supplier_type) as typ, coalesce(nullif(p.services, '{}'), s.services) as svc,
           coalesce(p.location, s.location) as loc, coalesce(p.country, s.country)::text as ctry, coalesce(p.size_band, s.size_band) as sz,
           coalesce(p.certifications, '{}') as certs, coalesce(p.summary, '') as summ
    from gov.suppliers s left join gov.supplier_profiles p on p.tenant_id = s.supplier_tenant_id
    where s.tenant_id = p_tenant and s.status <> 'offboarded'
    union all
    select 'directory', null, p.tenant_id, p.display_name, p.supplier_type, p.services, p.location, p.country::text, p.size_band,
           p.certifications, p.summary
    from gov.supplier_profiles p
    where p.discoverable and gov.verification_badge(p.tenant_id) like 'Document-reviewed%'
      and not exists (select 1 from gov.suppliers s where s.tenant_id = p_tenant and s.supplier_tenant_id = p.tenant_id)
  )
  select c.src, c.sid, c.stid, c.nm, c.typ, c.svc, c.loc, c.ctry, c.sz, c.certs, c.summ,
         case when c.stid is not null then gov.verification_badge(c.stid) end,
         array_remove(array[
           case when p_type is not null and c.typ = p_type then 'Type: ' || c.typ end,
           case when p_service is not null then (select 'Service: ' || x from unnest(c.svc) x where x ilike '%' || p_service || '%' limit 1) end,
           case when p_location is not null and (c.loc ilike '%' || p_location || '%' or c.ctry ilike p_location) then 'Location: ' || coalesce(c.loc, c.ctry) end,
           case when p_certification is not null then (select 'Certification: ' || x from unnest(c.certs) x where x ilike '%' || p_certification || '%' limit 1) end,
           case when p_size is not null and c.sz = p_size then 'Size: ' || c.sz end,
           case when c.src = 'yours' then 'Already one of your suppliers' end
         ], null)
  from candidates c
  where (p_type is null or c.typ = p_type)
    and (p_service is null or exists (select 1 from unnest(c.svc) x where x ilike '%' || p_service || '%'))
    and (p_location is null or c.loc ilike '%' || p_location || '%' or c.ctry ilike p_location)
    and (p_certification is null or exists (select 1 from unnest(c.certs) x where x ilike '%' || p_certification || '%'))
    and (p_size is null or c.sz = p_size)
  order by (c.src = 'yours') desc, c.nm;
end;
$$;

-- -----------------------------------------------------------------------------
-- Approval outcome for supplier invitations; daily expiry and reminders
-- -----------------------------------------------------------------------------

create or replace function gov.approval_outcome()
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
  elsif new.entity = 'supplier_invitation' then
    if new.status = 'approved' then
      perform gov.send_supplier_invitation(new.entity_id);
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn') then
      update gov.supplier_invitations set status = 'rejected' where id = new.entity_id and status = 'pending_approval';
      update gov.suppliers set participation = 'non_participating'
       where id = (select supplier_id from gov.supplier_invitations where id = new.entity_id) and participation = 'invited';
    end if;
  end if;
  perform set_config('gov.deciding', 'off', true);
  return new;
end;
$$;

create function gov.run_daily_invitations(p_today date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  expired integer;
  reminded integer;
begin
  perform set_config('gov.deciding', 'on', true);
  with x as (
    update gov.byoc_invitations set status = 'expired', token_hash = null
    where status = 'sent' and expires_at < p_today::timestamptz returning id
  ) select count(*) into expired from x;
  delete from gov.link_secrets s where exists (select 1 from gov.byoc_invitations b where b.id = s.ref_id and b.status = 'expired');
  with x as (
    update gov.supplier_invitations set status = 'expired' where status = 'sent' and expires_at < p_today::timestamptz returning id, supplier_id
  ) update gov.suppliers set participation = 'non_participating' where id in (select supplier_id from x) and participation = 'invited';
  -- One reminder at day 7.
  with x as (
    update gov.byoc_invitations b set reminded_at = now()
    where b.status = 'sent' and b.reminded_at is null and b.sent_at::date + 7 <= p_today
    returning b.*
  ) insert into gov.email_outbox (tenant_id, to_email, subject, body)
    select x.supplier_tenant_id, x.contact_email, 'Reminder: ' || x.title || ' is waiting for your review',
           'The engagement prepared for you on Collabov expires on ' || to_char(x.expires_at, 'FMDD Mon YYYY') || '.' from x;
  get diagnostics reminded = row_count;
  perform set_config('gov.deciding', 'off', true);
  return jsonb_build_object('byoc_expired', expired, 'byoc_reminded', reminded);
end;
$$;

create or replace function gov.run_daily_all(p_today date default current_date)
returns jsonb language sql security definer set search_path = '' as $$
  select gov.run_daily(p_today) || gov.run_daily_suppliers(p_today) || gov.run_daily_invitations(p_today);
$$;

-- -----------------------------------------------------------------------------
-- Audit, RLS, grants
-- -----------------------------------------------------------------------------

-- Supplier-side rows carry supplier_tenant_id instead of tenant_id.
create or replace function gov.audit_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  rec jsonb := to_jsonb(coalesce(new, old));
  t uuid := coalesce((rec ->> 'tenant_id')::uuid, (rec ->> 'supplier_tenant_id')::uuid,
                     case when tg_table_name = 'tenants' then (rec ->> 'id')::uuid end);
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

create trigger supplier_invitations_audit after insert or update or delete on gov.supplier_invitations
  for each row execute function gov.audit_row();
create trigger byoc_invitations_audit after insert or update or delete on gov.byoc_invitations
  for each row execute function gov.audit_row();
create trigger supplier_verifications_audit after insert or update or delete on gov.supplier_verifications
  for each row execute function gov.audit_row();

alter table gov.supplier_invitations enable row level security;
alter table gov.byoc_invitations enable row level security;
alter table gov.supplier_profiles enable row level security;
alter table gov.supplier_verifications enable row level security;

create policy supplier_invitations_read on gov.supplier_invitations for select to authenticated using (gov.is_member(tenant_id));

create policy byoc_read on gov.byoc_invitations for select to authenticated using (gov.is_member(supplier_tenant_id));
create policy byoc_insert on gov.byoc_invitations for insert to authenticated with check (gov.is_supplier_editor(supplier_tenant_id));
create policy byoc_update on gov.byoc_invitations for update to authenticated
  using (gov.is_supplier_editor(supplier_tenant_id)) with check (gov.is_supplier_editor(supplier_tenant_id));
create policy byoc_delete on gov.byoc_invitations for delete to authenticated using (gov.is_supplier_editor(supplier_tenant_id) and status = 'draft');

create policy profiles_read on gov.supplier_profiles for select to authenticated
  using (discoverable or gov.is_member(tenant_id)
         or exists (select 1 from gov.suppliers s where s.supplier_tenant_id = supplier_profiles.tenant_id and gov.is_member(s.tenant_id)));
create policy profiles_write on gov.supplier_profiles for all to authenticated
  using (gov.has_role(tenant_id, array['org_admin']::gov.member_role[])) with check (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]));

create policy verifications_read on gov.supplier_verifications for select to authenticated
  using (gov.is_member(supplier_tenant_id) or gov.is_platform_admin());
create policy verifications_insert on gov.supplier_verifications for insert to authenticated
  with check (gov.has_role(supplier_tenant_id, array['org_admin']::gov.member_role[]));

grant select on gov.supplier_invitations to authenticated;
grant select, insert, update, delete on gov.byoc_invitations to authenticated;
grant select, insert, update, delete on gov.supplier_profiles to authenticated;
grant select, insert on gov.supplier_verifications to authenticated;

grant execute on function gov.supplier_invitation_preview(text), gov.byoc_preview(text) to anon, authenticated;
revoke execute on function gov.send_supplier_invitation(uuid), gov.run_daily_invitations(date), gov.open_supplier_invitation(text), gov.open_byoc(text)
  from public, anon, authenticated;

-- Platform staff can open verification documents.
do $$
begin
  if to_regclass('storage.objects') is not null then
    create policy gov_documents_platform_read on storage.objects for select to authenticated
    using (bucket_id = 'gov-documents' and gov.is_platform_admin()
           and exists (select 1 from gov.supplier_verifications v join gov.documents d on d.id = v.document_id
                       where d.storage_path = storage.objects.name));
  end if;
end;
$$;
