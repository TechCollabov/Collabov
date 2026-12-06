-- =============================================================================
-- Stage 10g: session assurance (spec: security and assurance, authentication)
--
--   * MFA for every user. A password-only session (aal1) reaches no
--     workspace data: gov.is_member / gov.has_role (and so every row-level
--     policy and storage policy built on them) need a second factor, and a
--     PostgREST pre-request check refuses aal1 calls before any function runs,
--     which also covers SECURITY DEFINER functions that check membership
--     themselves.
--   * Sign-ins through the customer's identity provider (SAML, or Entra ID
--     over OIDC) count as assured: that provider asks for MFA.
--   * Sessions end 12 hours after sign-in, whatever the activity. (The
--     30-minute idle limit for admin roles is enforced by the app, which is
--     where activity is visible.)
--
-- Calls with no JWT (database jobs, the service key, SQL run by staff) and
-- anonymous calls are not affected; anonymous calls only reach functions
-- granted to anon.
-- =============================================================================

create function gov.session_max_hours()
returns integer language sql immutable set search_path = '' as $$ select 12 $$;

-- Why the current request may not touch workspace data, or null when it may.
create function gov.session_problem()
returns text language plpgsql stable set search_path = '' as $$
declare
  v_raw text := nullif(current_setting('request.jwt.claims', true), '');
  v_claims jsonb;
  v_amr jsonb;
  v_started numeric;
begin
  if v_raw is null then
    return null;                                   -- no JWT: jobs, service key, SQL
  end if;
  begin
    v_claims := v_raw::jsonb;
  exception when others then
    return 'session_invalid';
  end;
  if coalesce(v_claims ->> 'role', '') <> 'authenticated' then
    return null;                                   -- anon and service_role
  end if;

  v_amr := case when jsonb_typeof(v_claims -> 'amr') = 'array' then v_claims -> 'amr' else '[]'::jsonb end;
  select min((e ->> 'timestamp')::numeric) into v_started
    from jsonb_array_elements(v_amr) e
   where (e ->> 'timestamp') ~ '^[0-9]+(\.[0-9]+)?$';
  if v_started is not null
     and extract(epoch from now()) - v_started > gov.session_max_hours() * 3600 then
    return 'session_expired';
  end if;

  if v_claims ->> 'aal' = 'aal2' then
    return null;
  end if;
  if exists (select 1 from jsonb_array_elements(v_amr) e where e ->> 'method' = 'sso/saml') then
    return null;
  end if;
  if exists (select 1 from jsonb_array_elements(v_amr) e where e ->> 'method' = 'oauth')
     and coalesce(v_claims -> 'app_metadata' -> 'providers', '[]'::jsonb) ? 'azure' then
    return null;
  end if;
  return 'mfa_required';
end;
$$;

create function gov.session_assured()
returns boolean language sql stable set search_path = '' as $$
  select gov.session_problem() is null;
$$;

revoke all on function gov.session_max_hours(), gov.session_problem(), gov.session_assured() from public;
grant execute on function gov.session_max_hours(), gov.session_problem(), gov.session_assured() to anon, authenticated, service_role;

-- Membership only counts in an assured session.
create or replace function gov.is_member(p_tenant uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.session_assured() and exists (
    select 1 from gov.memberships m
    where m.tenant_id = p_tenant and m.user_id = auth.uid()
  );
$$;

create or replace function gov.has_role(p_tenant uuid, p_roles gov.member_role[])
returns boolean language sql stable security definer set search_path = '' as $$
  select gov.session_assured() and (exists (
    select 1 from gov.memberships m
    where m.tenant_id = p_tenant and m.user_id = auth.uid() and m.role = any (p_roles)
  ) or exists (
    -- A delegation counts only while active and only if the delegator holds the role.
    select 1 from gov.delegations d
    join gov.memberships m on m.tenant_id = d.tenant_id and m.user_id = d.from_user and m.role = d.role
    where d.tenant_id = p_tenant and d.to_user = auth.uid() and d.role = any (p_roles)
      and now() between d.starts_at and d.ends_at
  ));
$$;

-- PostgREST runs this before every API request (pgrst.db_pre_request).
create function gov.check_request()
returns void language plpgsql stable set search_path = '' as $$
declare
  v_problem text := gov.session_problem();
begin
  if v_problem = 'mfa_required' then
    raise exception 'Two-step sign-in is required'
      using errcode = 'PT403', detail = 'mfa_required',
            hint = 'Finish setting up or entering your authenticator code, then try again.';
  elsif v_problem = 'session_expired' then
    raise exception 'Your session has ended'
      using errcode = 'PT401', detail = 'session_expired',
            hint = 'Sessions end 12 hours after sign-in. Sign in again.';
  elsif v_problem is not null then
    raise exception 'Your session could not be read'
      using errcode = 'PT401', detail = v_problem;
  end if;
end;
$$;

revoke all on function gov.check_request() from public;
grant execute on function gov.check_request() to anon, authenticated, service_role;

-- Register the check with PostgREST where it runs (Supabase); a plain
-- PostgreSQL test database has no authenticator role.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    execute 'alter role authenticator set pgrst.db_pre_request = ''gov.check_request''';
    perform pg_notify('pgrst', 'reload config');
  end if;
end;
$$;
