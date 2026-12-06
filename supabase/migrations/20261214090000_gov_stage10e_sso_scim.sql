-- Single sign-on and SCIM provisioning (spec M31-R01, M29-R02, M29-R04,
-- Integrations: Entra ID and Okta "OIDC/SAML sign-on; SCIM provisioning;
-- group membership -> role mapping set by OA").
--
-- * SSO hangs off the existing entra_id / okta connectors. Entra ID signs in
--   with OIDC (Collabov's multi-tenant app) or SAML; Okta with SAML.
-- * An organisation proves it owns an email domain with a DNS TXT record
--   before anyone from that domain can sign in to it through SSO.
-- * The identity provider owns identity and authentication; Collabov owns
--   roles. An org admin maps identity-provider groups to Collabov roles.
--   Roles granted through SCIM are tracked so SCIM never removes a role an
--   admin gave by hand.
-- * Password + MFA keeps working when the identity provider is down
--   (P1.20 acceptance test 3): SSO is offered, never the only way in.
-- * The SCIM 2.0 endpoint lives in the gov-identity edge function and calls
--   the service-only functions below; bearer tokens are stored as SHA-256.

alter table gov.memberships add column source text not null default 'manual' check (source in ('manual', 'scim', 'sso'));

-- -----------------------------------------------------------------------------
-- SSO settings and verified domains
-- -----------------------------------------------------------------------------
create table gov.sso_settings (
  connector_id uuid primary key references gov.connectors (id) on delete cascade,
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  protocol text not null check (protocol in ('oidc', 'saml')),
  metadata_url text check (metadata_url is null or metadata_url ~ '^https://'),
  idp_tenant text,                 -- Entra directory (tenant) ID
  provider_ref text,               -- Supabase Auth SAML provider ID, set once registered
  default_role gov.member_role not null default 'viewer' check (default_role <> 'org_admin'),
  jit boolean not null default true,
  updated_by uuid references auth.users (id),
  updated_at timestamptz not null default now()
);
create index sso_settings_tenant on gov.sso_settings (tenant_id);

create table gov.sso_domains (
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  domain text not null check (domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  token text not null default encode(extensions.gen_random_bytes(16), 'hex'),
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (tenant_id, domain)
);
-- A domain belongs to one organisation once verified.
create unique index sso_domains_verified on gov.sso_domains (domain) where verified_at is not null;

alter table gov.sso_settings enable row level security;
alter table gov.sso_domains enable row level security;
create policy sso_settings_read on gov.sso_settings for select to authenticated
  using (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]));
create policy sso_domains_read on gov.sso_domains for select to authenticated
  using (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]));
revoke all on gov.sso_settings, gov.sso_domains from public, anon, authenticated;
grant select on gov.sso_settings, gov.sso_domains to authenticated;

create function gov.require_org_admin(p_tenant uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not gov.has_role(p_tenant, array['org_admin']::gov.member_role[]) then
    raise exception 'Only an org admin manages sign-in and provisioning' using errcode = 'insufficient_privilege';
  end if;
end;
$$;
revoke all on function gov.require_org_admin(uuid) from public;

-- The org admin chooses the identity provider and how it signs people in.
create function gov.save_sso_settings(p_tenant uuid, p_kind text, p_protocol text, p_metadata_url text default null,
                                      p_idp_tenant text default null, p_default_role gov.member_role default 'viewer',
                                      p_jit boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  cid uuid;
  old gov.sso_settings;
begin
  perform gov.require_org_admin(p_tenant);
  if p_kind not in ('entra_id', 'okta') then
    raise exception 'Single sign-on works with Entra ID or Okta' using errcode = 'invalid_parameter_value';
  end if;
  if p_protocol not in ('oidc', 'saml') or (p_kind = 'okta' and p_protocol = 'oidc') then
    raise exception 'Okta signs in with SAML; Entra ID with OIDC or SAML' using errcode = 'invalid_parameter_value';
  end if;
  if p_protocol = 'saml' and coalesce(p_metadata_url, '') !~ '^https://[^ ]+$' then
    raise exception 'Give the identity provider''s SAML metadata URL (https)' using errcode = 'invalid_parameter_value';
  end if;
  if p_protocol = 'oidc' and coalesce(p_idp_tenant, '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Give your Entra directory (tenant) ID' using errcode = 'invalid_parameter_value';
  end if;
  if p_default_role = 'org_admin' then
    raise exception 'New people cannot become org admins automatically' using errcode = 'check_violation';
  end if;
  select id into cid from gov.connectors where tenant_id = p_tenant and kind = p_kind;
  if cid is null then
    insert into gov.connectors (tenant_id, kind) values (p_tenant, p_kind) returning id into cid;
  end if;
  select * into old from gov.sso_settings where connector_id = cid;
  insert into gov.sso_settings (connector_id, tenant_id, protocol, metadata_url, idp_tenant, default_role, jit, updated_by)
  values (cid, p_tenant, p_protocol, nullif(btrim(p_metadata_url), ''), lower(nullif(btrim(p_idp_tenant), '')), p_default_role, p_jit, auth.uid())
  on conflict (connector_id) do update set
    protocol = excluded.protocol, metadata_url = excluded.metadata_url, idp_tenant = excluded.idp_tenant,
    default_role = excluded.default_role, jit = excluded.jit, updated_by = excluded.updated_by, updated_at = now(),
    -- A new SAML metadata URL must be registered again.
    provider_ref = case when gov.sso_settings.metadata_url is distinct from excluded.metadata_url
                          or excluded.protocol <> 'saml' then null else gov.sso_settings.provider_ref end;
  return cid;
end;
$$;

create function gov.add_sso_domain(p_tenant uuid, p_domain text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  d text := lower(btrim(coalesce(p_domain, '')));
  r gov.sso_domains;
begin
  perform gov.require_org_admin(p_tenant);
  d := regexp_replace(d, '^.*@', '');
  if d in ('gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'me.com',
           'aol.com', 'proton.me', 'protonmail.com', 'gmx.com', 'mail.com', 'yahoo.co.uk', 'hotmail.co.uk', 'btinternet.com') then
    raise exception 'Use your organisation''s own email domain, not a public email service' using errcode = 'check_violation';
  end if;
  if exists (select 1 from gov.sso_domains where domain = d and verified_at is not null and tenant_id <> p_tenant) then
    raise exception 'Another organisation has verified this domain' using errcode = 'unique_violation';
  end if;
  insert into gov.sso_domains (tenant_id, domain) values (p_tenant, d)
  on conflict (tenant_id, domain) do nothing;
  select * into r from gov.sso_domains where tenant_id = p_tenant and domain = d;
  return jsonb_build_object('domain', r.domain, 'record', '_collabov.' || r.domain,
                            'value', 'collabov-verification=' || r.token, 'verified', r.verified_at is not null);
end;
$$;

create function gov.remove_sso_domain(p_tenant uuid, p_domain text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform gov.require_org_admin(p_tenant);
  delete from gov.sso_domains where tenant_id = p_tenant and domain = lower(btrim(p_domain));
end;
$$;

-- Called by the gov-identity function after it has found the TXT record.
create function gov.mark_sso_domain_verified(p_tenant uuid, p_domain text)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from gov.sso_domains where domain = p_domain and verified_at is not null and tenant_id <> p_tenant) then
    return false;
  end if;
  update gov.sso_domains set verified_at = coalesce(verified_at, now()) where tenant_id = p_tenant and domain = p_domain;
  return found;
end;
$$;

-- Records the Supabase Auth SAML provider once registered (by the
-- gov-identity function, or by Collabov staff by hand).
create function gov.set_sso_provider_ref(p_connector uuid, p_ref text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not gov.is_platform_admin() then
    raise exception 'Collabov staff only' using errcode = 'insufficient_privilege';
  end if;
  if coalesce(p_ref, '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Not a provider ID' using errcode = 'invalid_parameter_value';
  end if;
  update gov.sso_settings set provider_ref = lower(p_ref), updated_at = now() where connector_id = p_connector and protocol = 'saml';
  if not found then
    raise exception 'No SAML set-up for this connector' using errcode = 'no_data_found';
  end if;
end;
$$;

-- Switches SSO on: needs a verified domain, and for SAML a registered provider.
create function gov.activate_sso(p_tenant uuid, p_kind text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c gov.connectors;
  s gov.sso_settings;
begin
  perform gov.require_org_admin(p_tenant);
  select * into c from gov.connectors where tenant_id = p_tenant and kind = p_kind;
  select * into s from gov.sso_settings where connector_id = c.id;
  if s.connector_id is null then
    raise exception 'Save the identity provider settings first' using errcode = 'check_violation';
  end if;
  if not exists (select 1 from gov.sso_domains where tenant_id = p_tenant and verified_at is not null) then
    raise exception 'Verify at least one email domain first' using errcode = 'check_violation';
  end if;
  if s.protocol = 'saml' and s.provider_ref is null then
    raise exception 'Collabov has not registered your SAML identity provider yet' using errcode = 'check_violation';
  end if;
  if c.status = 'selected' then perform gov.set_connector_status(c.id, 'authorised'); c.status := 'authorised'; end if;
  if c.status in ('authorised', 'paused', 'degraded') then perform gov.set_connector_status(c.id, 'active'); end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Sign-in
-- -----------------------------------------------------------------------------

-- Before sign-in: does this email's domain sign in through SSO? Says only how
-- to sign in, never which organisation.
create function gov.sso_lookup(p_email text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  d text := lower(regexp_replace(btrim(coalesce(p_email, '')), '^.*@', ''));
  s gov.sso_settings;
begin
  select st.* into s
    from gov.sso_domains sd
    join gov.sso_settings st on st.tenant_id = sd.tenant_id
    join gov.connectors c on c.id = st.connector_id and c.status in ('active', 'degraded')
   where sd.domain = d and sd.verified_at is not null
   order by st.protocol = 'saml' desc
   limit 1;
  if s.connector_id is null then
    return jsonb_build_object('sso', false);
  end if;
  return jsonb_build_object('sso', true, 'domain', d, 'method', case when s.protocol = 'oidc' then 'azure' else 'saml' end);
end;
$$;

-- After an SSO sign-in: checks the identity came from the organisation's own
-- identity provider, then gives access (just-in-time) if allowed.
create function gov.sso_complete_sign_in()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  u record;
  d text;
  provider text;
  tid text;
  s gov.sso_settings;
  c gov.connectors;
  su record;
begin
  if uid is null then
    raise exception 'Sign in first' using errcode = 'insufficient_privilege';
  end if;
  select email, raw_app_meta_data, raw_user_meta_data into u from auth.users where id = uid;
  provider := u.raw_app_meta_data ->> 'provider';
  if provider is distinct from 'azure' and coalesce(provider, '') not like 'sso:%' then
    return jsonb_build_object('status', 'not_sso');
  end if;
  d := lower(split_part(u.email, '@', 2));
  for s in
    select st.* from gov.sso_domains sd join gov.sso_settings st on st.tenant_id = sd.tenant_id
     where sd.domain = d and sd.verified_at is not null
  loop
    select * into c from gov.connectors where id = s.connector_id;
    continue when c.status not in ('active', 'degraded');
    if s.protocol = 'saml' then
      continue when provider <> 'sso:' || s.provider_ref;
    else
      continue when provider <> 'azure';
      -- The Entra directory must be the organisation's own, not any directory
      -- that happens to claim the email address.
      select coalesce(i.identity_data -> 'custom_claims' ->> 'tid',
                      substring(i.identity_data ->> 'iss' from 'microsoftonline\.com/([0-9a-fA-F-]{36})'))
        into tid
        from auth.identities i where i.user_id = uid and i.provider = 'azure'
       order by i.last_sign_in_at desc nulls last limit 1;
      continue when lower(coalesce(tid, '')) <> s.idp_tenant;
    end if;

    select * into su from gov.scim_users where tenant_id = s.tenant_id and user_id = uid;
    if found and not su.active then
      return jsonb_build_object('status', 'deactivated');
    end if;
    if not exists (select 1 from gov.memberships where tenant_id = s.tenant_id and user_id = uid) then
      if not s.jit then
        return jsonb_build_object('status', 'no_access');
      end if;
      insert into gov.memberships (tenant_id, user_id, role, source) values (s.tenant_id, uid, s.default_role, 'sso')
      on conflict do nothing;
      perform gov.emit_event('user_activated', s.tenant_id, jsonb_build_object('role', s.default_role, 'via', 'sso'));
    end if;
    update gov.connectors set last_success_at = now() where id = c.id;
    return jsonb_build_object('status', 'ok', 'tenant', s.tenant_id);
  end loop;
  return jsonb_build_object('status', 'no_match');
end;
$$;

-- -----------------------------------------------------------------------------
-- SCIM provisioning
-- -----------------------------------------------------------------------------
create table gov.scim_tokens (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  connector_id uuid not null references gov.connectors (id) on delete cascade,
  token_hash text not null unique,
  hint text not null,
  created_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);

create table gov.scim_users (
  id uuid primary key default gen_random_uuid(),       -- the SCIM resource id
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  external_id text,
  user_name text not null,
  given_name text,
  family_name text,
  email text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, user_id),
  unique (tenant_id, user_name)
);

create table gov.scim_groups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  external_id text,
  display_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (tenant_id, display_name)
);

create table gov.scim_group_members (
  group_id uuid not null references gov.scim_groups (id) on delete cascade,
  scim_user_id uuid not null references gov.scim_users (id) on delete cascade,
  primary key (group_id, scim_user_id)
);

-- Identity-provider group -> Collabov roles, set by the org admin.
create table gov.scim_role_map (
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  group_name text not null,
  role gov.member_role not null,
  primary key (tenant_id, group_name, role)
);

alter table gov.scim_tokens enable row level security;
alter table gov.scim_users enable row level security;
alter table gov.scim_groups enable row level security;
alter table gov.scim_group_members enable row level security;
alter table gov.scim_role_map enable row level security;
revoke all on gov.scim_tokens, gov.scim_users, gov.scim_groups, gov.scim_group_members, gov.scim_role_map from public, anon, authenticated;
create policy scim_role_map_read on gov.scim_role_map for select to authenticated
  using (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]));
grant select on gov.scim_role_map to authenticated;

-- Brings one person's roles in line with their groups. Roles an admin gave
-- by hand are never removed; a deactivated person loses all access here.
create function gov.scim_sync_roles(p_scim_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  su gov.scim_users;
  wanted gov.member_role[];
  fallback gov.member_role;
begin
  select * into su from gov.scim_users where id = p_scim_user;
  if not found then return; end if;
  if not su.active then
    delete from gov.delegations where tenant_id = su.tenant_id and (from_user = su.user_id or to_user = su.user_id);
    delete from gov.memberships where tenant_id = su.tenant_id and user_id = su.user_id;
    return;
  end if;
  select array_agg(distinct rm.role) into wanted
    from gov.scim_group_members gm
    join gov.scim_groups g on g.id = gm.group_id
    join gov.scim_role_map rm on rm.tenant_id = g.tenant_id and lower(rm.group_name) = lower(g.display_name)
   where gm.scim_user_id = su.id;
  if wanted is null then
    select coalesce((select st.default_role from gov.sso_settings st where st.tenant_id = su.tenant_id order by st.updated_at desc limit 1), 'viewer')
      into fallback;
    -- With no mapped group, a person keeps any role they already have, or gets the default.
    if exists (select 1 from gov.memberships where tenant_id = su.tenant_id and user_id = su.user_id and source <> 'scim') then
      wanted := '{}';
    else
      wanted := array[fallback];
    end if;
  end if;
  insert into gov.memberships (tenant_id, user_id, role, source)
  select su.tenant_id, su.user_id, r, 'scim' from unnest(wanted) r
  on conflict do nothing;
  delete from gov.memberships
   where tenant_id = su.tenant_id and user_id = su.user_id and source = 'scim' and role <> all (wanted);
end;
$$;

-- Bearer token -> organisation. Service only.
create function gov.scim_auth(p_token_hash text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  t gov.scim_tokens;
begin
  select * into t from gov.scim_tokens where token_hash = p_token_hash and revoked_at is null;
  if not found then return null; end if;
  if not exists (select 1 from gov.connectors c where c.id = t.connector_id and c.status not in ('revoked', 'paused')) then
    return null;
  end if;
  update gov.scim_tokens set last_used_at = now() where id = t.id and (last_used_at is null or last_used_at < now() - interval '1 minute');
  return t.tenant_id;
end;
$$;

create function gov.scim_user_json(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'schemas', jsonb_build_array('urn:ietf:params:scim:schemas:core:2.0:User'),
    'id', u.id, 'externalId', u.external_id, 'userName', u.user_name, 'active', u.active,
    'name', jsonb_build_object('givenName', u.given_name, 'familyName', u.family_name),
    'displayName', nullif(btrim(coalesce(u.given_name, '') || ' ' || coalesce(u.family_name, '')), ''),
    'emails', case when u.email is not null then jsonb_build_array(jsonb_build_object('value', u.email, 'type', 'work', 'primary', true)) end,
    'groups', (select jsonb_agg(jsonb_build_object('value', g.id, 'display', g.display_name))
                 from gov.scim_group_members gm join gov.scim_groups g on g.id = gm.group_id where gm.scim_user_id = u.id),
    'meta', jsonb_build_object('resourceType', 'User', 'created', u.created_at, 'lastModified', u.updated_at)))
  from gov.scim_users u where u.id = p_id;
$$;

create function gov.scim_group_json(p_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_strip_nulls(jsonb_build_object(
    'schemas', jsonb_build_array('urn:ietf:params:scim:schemas:core:2.0:Group'),
    'id', g.id, 'externalId', g.external_id, 'displayName', g.display_name,
    'members', coalesce((select jsonb_agg(jsonb_build_object('value', u.id, 'display', u.user_name))
                           from gov.scim_group_members gm join gov.scim_users u on u.id = gm.scim_user_id where gm.group_id = g.id), '[]'),
    'meta', jsonb_build_object('resourceType', 'Group', 'created', g.created_at, 'lastModified', g.updated_at)))
  from gov.scim_groups g where g.id = p_id;
$$;

-- Create (p_id null) or replace a user. p_auth_user is the Supabase Auth user
-- the function found or created for the email. Errors use SCIM wording.
create function gov.scim_put_user(p_tenant uuid, p_id uuid, p_auth_user uuid, p_user_name text, p_external_id text,
                                  p_given text, p_family text, p_email text, p_active boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  rid uuid;
begin
  if coalesce(btrim(p_user_name), '') = '' then
    raise exception 'userName is required' using errcode = 'invalid_parameter_value';
  end if;
  if p_id is null then
    if exists (select 1 from gov.scim_users where tenant_id = p_tenant and (lower(user_name) = lower(p_user_name) or user_id = p_auth_user)) then
      raise exception 'User already exists' using errcode = 'unique_violation';
    end if;
    insert into gov.scim_users (tenant_id, user_id, external_id, user_name, given_name, family_name, email, active)
    values (p_tenant, p_auth_user, p_external_id, btrim(p_user_name), p_given, p_family, lower(p_email), coalesce(p_active, true))
    returning id into rid;
  else
    update gov.scim_users set external_id = p_external_id, user_name = btrim(p_user_name), given_name = p_given,
           family_name = p_family, email = lower(p_email), active = coalesce(p_active, true), updated_at = now(),
           user_id = coalesce(p_auth_user, user_id)
     where id = p_id and tenant_id = p_tenant
    returning id into rid;
    if rid is null then
      raise exception 'User not found' using errcode = 'no_data_found';
    end if;
  end if;
  perform gov.scim_sync_roles(rid);
  return gov.scim_user_json(rid);
end;
$$;

create function gov.scim_delete_user(p_tenant uuid, p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  su gov.scim_users;
begin
  select * into su from gov.scim_users where id = p_id and tenant_id = p_tenant;
  if not found then return false; end if;
  update gov.scim_users set active = false where id = p_id;
  perform gov.scim_sync_roles(p_id);
  delete from gov.scim_users where id = p_id;
  return true;
end;
$$;

-- Create (p_id null) or update a group. p_members null leaves members as they
-- are; otherwise it is the full list. p_add / p_remove change members.
create function gov.scim_put_group(p_tenant uuid, p_id uuid, p_display_name text, p_external_id text,
                                   p_members uuid[] default null, p_add uuid[] default null, p_remove uuid[] default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  gid uuid;
  affected uuid[];
  x uuid;
begin
  if p_id is null then
    if coalesce(btrim(p_display_name), '') = '' then
      raise exception 'displayName is required' using errcode = 'invalid_parameter_value';
    end if;
    if exists (select 1 from gov.scim_groups where tenant_id = p_tenant and lower(display_name) = lower(btrim(p_display_name))) then
      raise exception 'Group already exists' using errcode = 'unique_violation';
    end if;
    insert into gov.scim_groups (tenant_id, display_name, external_id) values (p_tenant, btrim(p_display_name), p_external_id)
    returning id into gid;
  else
    update gov.scim_groups set display_name = coalesce(nullif(btrim(p_display_name), ''), display_name),
           external_id = coalesce(p_external_id, external_id), updated_at = now()
     where id = p_id and tenant_id = p_tenant returning id into gid;
    if gid is null then
      raise exception 'Group not found' using errcode = 'no_data_found';
    end if;
  end if;
  select coalesce(array_agg(scim_user_id), '{}') into affected from gov.scim_group_members where group_id = gid;
  if p_members is not null then
    delete from gov.scim_group_members where group_id = gid;
    insert into gov.scim_group_members (group_id, scim_user_id)
    select gid, u.id from gov.scim_users u where u.tenant_id = p_tenant and u.id = any (p_members) on conflict do nothing;
  end if;
  if p_add is not null then
    insert into gov.scim_group_members (group_id, scim_user_id)
    select gid, u.id from gov.scim_users u where u.tenant_id = p_tenant and u.id = any (p_add) on conflict do nothing;
  end if;
  if p_remove is not null then
    delete from gov.scim_group_members where group_id = gid and scim_user_id = any (p_remove);
  end if;
  affected := affected || coalesce(p_members, '{}') || coalesce(p_add, '{}') || coalesce(p_remove, '{}');
  foreach x in array (select coalesce(array_agg(distinct a), '{}') from unnest(affected) a) loop
    perform gov.scim_sync_roles(x);
  end loop;
  return gov.scim_group_json(gid);
end;
$$;

create function gov.scim_delete_group(p_tenant uuid, p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  members uuid[];
  x uuid;
begin
  select coalesce(array_agg(gm.scim_user_id), '{}') into members
    from gov.scim_group_members gm join gov.scim_groups g on g.id = gm.group_id where g.id = p_id and g.tenant_id = p_tenant;
  delete from gov.scim_groups where id = p_id and tenant_id = p_tenant;
  if not found then return false; end if;
  foreach x in array members loop perform gov.scim_sync_roles(x); end loop;
  return true;
end;
$$;

-- Org admin: a new SCIM token, shown once.
create function gov.create_scim_token(p_tenant uuid, p_kind text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  cid uuid;
  tok text := 'scim_' || encode(extensions.gen_random_bytes(24), 'hex');
begin
  perform gov.require_org_admin(p_tenant);
  select id into cid from gov.connectors where tenant_id = p_tenant and kind = p_kind and status <> 'revoked';
  if cid is null then
    raise exception 'Set up the % connector first', p_kind using errcode = 'check_violation';
  end if;
  insert into gov.scim_tokens (tenant_id, connector_id, token_hash, hint, created_by)
  values (p_tenant, cid, encode(extensions.digest(tok, 'sha256'), 'hex'), right(tok, 4), auth.uid());
  return tok;
end;
$$;

create function gov.revoke_scim_token(p_token uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  t uuid;
begin
  select tenant_id into t from gov.scim_tokens where id = p_token;
  perform gov.require_org_admin(t);
  update gov.scim_tokens set revoked_at = coalesce(revoked_at, now()) where id = p_token;
end;
$$;

-- Org admin: which Collabov roles a group gives. Applies to everyone in the
-- group straight away.
create function gov.set_scim_role_map(p_tenant uuid, p_group text, p_roles gov.member_role[])
returns void language plpgsql security definer set search_path = '' as $$
declare
  x uuid;
begin
  perform gov.require_org_admin(p_tenant);
  if coalesce(btrim(p_group), '') = '' then
    raise exception 'Name the group' using errcode = 'invalid_parameter_value';
  end if;
  delete from gov.scim_role_map where tenant_id = p_tenant and lower(group_name) = lower(btrim(p_group));
  insert into gov.scim_role_map (tenant_id, group_name, role)
  select p_tenant, btrim(p_group), r from unnest(coalesce(p_roles, '{}')) r on conflict do nothing;
  for x in
    select gm.scim_user_id from gov.scim_group_members gm join gov.scim_groups g on g.id = gm.group_id
     where g.tenant_id = p_tenant and lower(g.display_name) = lower(btrim(p_group))
  loop
    perform gov.scim_sync_roles(x);
  end loop;
end;
$$;

-- Everything the sign-in settings page shows.
create function gov.identity_overview(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform gov.require_org_admin(p_tenant);
  return jsonb_build_object(
    'providers', coalesce((select jsonb_agg(jsonb_build_object(
        'connector_id', c.id, 'kind', c.kind, 'status', c.status, 'last_success_at', c.last_success_at,
        'protocol', s.protocol, 'metadata_url', s.metadata_url, 'idp_tenant', s.idp_tenant,
        'registered', s.provider_ref is not null, 'default_role', s.default_role, 'jit', s.jit) order by c.kind)
      from gov.connectors c left join gov.sso_settings s on s.connector_id = c.id
      where c.tenant_id = p_tenant and c.kind in ('entra_id', 'okta')), '[]'),
    'domains', coalesce((select jsonb_agg(jsonb_build_object('domain', d.domain, 'record', '_collabov.' || d.domain,
        'value', 'collabov-verification=' || d.token, 'verified_at', d.verified_at) order by d.domain)
      from gov.sso_domains d where d.tenant_id = p_tenant), '[]'),
    'tokens', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'kind', c.kind, 'hint', t.hint, 'created_at', t.created_at,
        'last_used_at', t.last_used_at) order by t.created_at desc)
      from gov.scim_tokens t join gov.connectors c on c.id = t.connector_id where t.tenant_id = p_tenant and t.revoked_at is null), '[]'),
    'role_map', coalesce((select jsonb_agg(jsonb_build_object('group', group_name, 'roles', roles) order by group_name)
      from (select min(group_name) as group_name, array_agg(role order by role) as roles from gov.scim_role_map
             where tenant_id = p_tenant group by lower(group_name)) m), '[]'),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('name', g.display_name,
        'members', (select count(*) from gov.scim_group_members gm where gm.group_id = g.id)) order by g.display_name)
      from gov.scim_groups g where g.tenant_id = p_tenant), '[]'),
    'people', coalesce((select jsonb_agg(jsonb_build_object('user_name', u.user_name,
        'name', nullif(btrim(coalesce(u.given_name, '') || ' ' || coalesce(u.family_name, '')), ''), 'active', u.active, 'updated_at', u.updated_at,
        'roles', (select coalesce(jsonb_agg(jsonb_build_object('role', m.role, 'source', m.source) order by m.role), '[]')
                    from gov.memberships m where m.tenant_id = u.tenant_id and m.user_id = u.user_id)) order by u.user_name)
      from gov.scim_users u where u.tenant_id = p_tenant), '[]'));
end;
$$;

-- Collabov staff: SAML set-ups waiting to be registered with Supabase Auth.
create function gov.sso_registrations_pending()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not gov.is_platform_admin() then
    raise exception 'Collabov staff only' using errcode = 'insufficient_privilege';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('connector_id', s.connector_id, 'organisation', t.name, 'kind', c.kind,
      'metadata_url', s.metadata_url, 'domains', (select coalesce(jsonb_agg(d.domain), '[]') from gov.sso_domains d
                                                   where d.tenant_id = s.tenant_id and d.verified_at is not null),
      'updated_at', s.updated_at) order by s.updated_at)
    from gov.sso_settings s join gov.connectors c on c.id = s.connector_id join gov.tenants t on t.id = s.tenant_id
    where s.protocol = 'saml' and s.provider_ref is null and c.status <> 'revoked'), '[]');
end;
$$;

-- Grants
revoke all on function gov.save_sso_settings(uuid, text, text, text, text, gov.member_role, boolean) from public;
revoke all on function gov.add_sso_domain(uuid, text) from public;
revoke all on function gov.remove_sso_domain(uuid, text) from public;
revoke all on function gov.mark_sso_domain_verified(uuid, text) from public, anon, authenticated;
revoke all on function gov.set_sso_provider_ref(uuid, text) from public;
revoke all on function gov.activate_sso(uuid, text) from public;
revoke all on function gov.sso_lookup(text) from public;
revoke all on function gov.sso_complete_sign_in() from public;
revoke all on function gov.scim_sync_roles(uuid) from public, anon, authenticated;
revoke all on function gov.scim_auth(text) from public, anon, authenticated;
revoke all on function gov.scim_user_json(uuid) from public, anon, authenticated;
revoke all on function gov.scim_group_json(uuid) from public, anon, authenticated;
revoke all on function gov.scim_put_user(uuid, uuid, uuid, text, text, text, text, text, boolean) from public, anon, authenticated;
revoke all on function gov.scim_delete_user(uuid, uuid) from public, anon, authenticated;
revoke all on function gov.scim_put_group(uuid, uuid, text, text, uuid[], uuid[], uuid[]) from public, anon, authenticated;
revoke all on function gov.scim_delete_group(uuid, uuid) from public, anon, authenticated;
revoke all on function gov.create_scim_token(uuid, text) from public;
revoke all on function gov.revoke_scim_token(uuid) from public;
revoke all on function gov.set_scim_role_map(uuid, text, gov.member_role[]) from public;
revoke all on function gov.identity_overview(uuid) from public;
revoke all on function gov.sso_registrations_pending() from public;

grant execute on function gov.save_sso_settings(uuid, text, text, text, text, gov.member_role, boolean) to authenticated;
grant execute on function gov.add_sso_domain(uuid, text) to authenticated;
grant execute on function gov.remove_sso_domain(uuid, text) to authenticated;
grant execute on function gov.set_sso_provider_ref(uuid, text) to authenticated;
grant execute on function gov.activate_sso(uuid, text) to authenticated;
grant execute on function gov.sso_lookup(text) to anon, authenticated;
grant execute on function gov.sso_complete_sign_in() to authenticated;
grant execute on function gov.create_scim_token(uuid, text) to authenticated;
grant execute on function gov.revoke_scim_token(uuid) to authenticated;
grant execute on function gov.set_scim_role_map(uuid, text, gov.member_role[]) to authenticated;
grant execute on function gov.identity_overview(uuid) to authenticated;
grant execute on function gov.sso_registrations_pending() to authenticated;
