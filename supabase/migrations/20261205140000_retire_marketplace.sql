-- Retire the old marketplace backend (replaced by the gov governance backend).
--
-- Every table and type in `public` moves to the schema `legacy_archive`, which
-- no API role can reach (anon, authenticated and service_role have no access,
-- and the schema is not exposed by the REST API). The data is kept so it can be
-- recovered; when nobody needs it, remove it with:
--   drop schema legacy_archive cascade;
--
-- The marketplace's functions are dropped, which also removes the trigger on
-- auth.users that created marketplace profiles on sign-up, and the triggers and
-- policies that used them. Storage policies for the old buckets are dropped and
-- the buckets made private, so their files are no longer reachable.
--
-- Safe to re-run and safe on a database without the marketplace (it does
-- nothing there).

create schema if not exists legacy_archive;
revoke all on schema legacy_archive from public;
do $$ begin
  execute 'revoke all on schema legacy_archive from anon, authenticated, service_role';
exception when undefined_object then null;
end $$;
comment on schema legacy_archive is
  'Old marketplace data, retired 2026-12-05. Not used by the app. Remove with: drop schema legacy_archive cascade;';

do $$
declare
  r record;
begin
  -- Functions first (cascade removes the auth.users trigger and dependent triggers/policies).
  for r in
    select p.oid::regprocedure as sig
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('drop function if exists %s cascade', r.sig);
  end loop;

  -- Tables (with their data, indexes and constraints).
  for r in
    select c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('r', 'p')
       and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
  loop
    execute format('alter table public.%I set schema legacy_archive', r.relname);
  end loop;

  -- Views, if any.
  for r in
    select c.relname, c.relkind
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind in ('v', 'm')
       and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')
  loop
    execute format('drop %s if exists public.%I cascade',
                   case r.relkind when 'v' then 'view' else 'materialized view' end, r.relname);
  end loop;

  -- Enum, domain and composite types that the moved tables use.
  for r in
    select t.typname
      from pg_type t join pg_namespace n on n.oid = t.typnamespace
     where n.nspname = 'public' and t.typtype in ('e', 'd', 'c')
       and not exists (select 1 from pg_class c where c.reltype = t.oid)
       and not exists (select 1 from pg_depend d where d.objid = t.oid and d.deptype = 'e')
  loop
    execute format('alter type public.%I set schema legacy_archive', r.typname);
  end loop;

  -- Policies left on archived tables are meaningless now; RLS stays on, no grants.
  for r in select schemaname, tablename, policyname from pg_policies where schemaname = 'legacy_archive' loop
    execute format('drop policy if exists %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;

  -- Old storage buckets: private, with no policies (files unreachable).
  if to_regclass('storage.buckets') is not null then
    for r in
      select policyname from pg_policies
       where schemaname = 'storage' and tablename = 'objects' and policyname not like 'gov\_%'
    loop
      execute format('drop policy if exists %I on storage.objects', r.policyname);
    end loop;
    update storage.buckets set public = false where id <> 'gov-documents';
  end if;
end $$;

revoke all on all tables in schema legacy_archive from anon, authenticated, service_role;
