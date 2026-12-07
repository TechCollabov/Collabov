-- =============================================================================
-- Stage 10k: sign-in with a one-time email code; authenticator app switched off
--
-- People now sign in with their work email and a 6-digit code (or a company
-- single sign-on). The authenticator-app requirement from stage 10g is kept
-- but switched off by one setting, gov.auth_settings.mfa_required, so it can
-- be switched back on without a code change:
--
--   update gov.auth_settings set mfa_required = true, updated_at = now();
--
-- The app reads the same setting through gov.auth_policy(). The 12-hour
-- session limit and the 30-minute idle sign-out for admins are unchanged.
-- =============================================================================

create table gov.auth_settings (
  id boolean primary key default true check (id),
  mfa_required boolean not null default false,
  updated_at timestamptz not null default now()
);
insert into gov.auth_settings (id, mfa_required) values (true, false);
alter table gov.auth_settings enable row level security;
revoke all on gov.auth_settings from anon, authenticated;

-- If the setting row were ever missing, require the authenticator (fail safe).
create function gov.mfa_required()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select s.mfa_required from gov.auth_settings s where s.id), true);
$$;

-- What the sign-in screens need to know. Safe to show anyone.
create function gov.auth_policy()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('mfa_required', gov.mfa_required(), 'sign_in', 'email_code');
$$;

create or replace function gov.session_problem()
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

  if not gov.mfa_required() then
    return null;                                   -- authenticator switched off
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

revoke all on function gov.mfa_required(), gov.auth_policy() from public;
grant execute on function gov.mfa_required() to anon, authenticated, service_role;
grant execute on function gov.auth_policy() to anon, authenticated, service_role;
