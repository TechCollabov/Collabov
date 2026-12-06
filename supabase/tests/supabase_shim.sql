-- Minimal stand-in for the parts of Supabase that gov migrations rely on, so
-- they can be tested against plain PostgreSQL (locally and in CI).
-- Mirrors Supabase: roles anon/authenticated/service_role, auth.users,
-- auth.uid() read from the request JWT claims, pgcrypto in `extensions`.
-- Never run this against a real Supabase project.

do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema if not exists extensions;
create schema if not exists auth;
grant usage on schema auth to anon, authenticated, service_role;

create table if not exists auth.users (
  id uuid primary key,
  email text unique,
  raw_app_meta_data jsonb default '{}'::jsonb,
  raw_user_meta_data jsonb default '{}'::jsonb
);

create table if not exists auth.identities (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  provider text not null,
  identity_data jsonb not null default '{}'::jsonb,
  last_sign_in_at timestamptz
);

create or replace function auth.uid() returns uuid language sql stable as $$
  -- Same shape as Supabase's auth.uid(): empty claims mean no signed-in user.
  select nullif(nullif(current_setting('request.jwt.claims', true), '')::json ->> 'sub', '')::uuid;
$$;
grant execute on function auth.uid() to anon, authenticated, service_role;
