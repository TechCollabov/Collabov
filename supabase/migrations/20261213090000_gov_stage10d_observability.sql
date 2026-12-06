-- Monitoring (spec: Availability, performance and recovery; Observability).
-- * gov.health(): a cheap, public check for external uptime monitors. It says
--   whether the database answers and whether the background queues are
--   flowing, and reveals nothing about any tenant.
-- * Client errors and real-user timings: the app reports uncaught errors,
--   page loads and API read times. Messages are scrubbed of emails, numbers
--   and IDs; nothing identifies a person.
-- * gov.service_health(): the staff view against the targets: page loads
--   95% under 2 s, API reads 95% under 500 ms, notifications sent within
--   2 minutes, extraction within 10 minutes.

-- -----------------------------------------------------------------------------
-- Public health check
-- -----------------------------------------------------------------------------
create function gov.health()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  email_age numeric;
  extraction_stuck integer;
begin
  select extract(epoch from now() - min(created_at)) / 60 into email_age
    from gov.email_outbox where sent_at is null and attempts < 5;
  select count(*) into extraction_stuck from gov.documents
   where extraction_status in ('queued', 'running') and created_at < now() - interval '30 minutes';
  return jsonb_build_object(
    'status', case when coalesce(email_age, 0) > 15 or extraction_stuck > 0 then 'degraded' else 'ok' end,
    'time', now(),
    'database', 'ok',
    'email_queue_oldest_minutes', round(coalesce(email_age, 0), 1),
    'extraction_stuck', extraction_stuck);
end;
$$;
revoke all on function gov.health() from public;
grant execute on function gov.health() to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Client errors (error tracking)
-- -----------------------------------------------------------------------------
create table gov.client_errors (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  fingerprint text not null,
  message text not null,
  source text,
  screen text,
  release text,
  signed_in boolean not null default false
);
create index client_errors_time on gov.client_errors (occurred_at desc);
create index client_errors_fingerprint on gov.client_errors (fingerprint, occurred_at desc);
alter table gov.client_errors enable row level security;
revoke all on gov.client_errors from public, anon, authenticated;

-- Removes anything that could identify a person or a record from free text.
create function gov.scrub_text(p text, p_max integer default 300)
returns text language sql immutable set search_path = '' as $$
  select left(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(coalesce(p, ''), '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}', '<email>', 'g'),
          '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', '<id>', 'g'),
        'eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*', '<token>', 'g'),
      '[0-9]{3,}', '<n>', 'g'),
    p_max);
$$;

create function gov.log_client_error(p_message text, p_source text default null, p_screen text default null, p_release text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  msg text := gov.scrub_text(p_message, 300);
  src text := gov.scrub_text(regexp_replace(coalesce(p_source, ''), '\?.*$', ''), 200);
  fp text := left(md5(msg || '|' || src), 16);
begin
  if btrim(msg) = '' then return; end if;
  -- At most 20 reports of one error a minute, and 600 in all: a loop on one
  -- page cannot flood the table.
  if (select count(*) from gov.client_errors where fingerprint = fp and occurred_at > now() - interval '1 minute') >= 20
     or (select count(*) from gov.client_errors where occurred_at > now() - interval '1 minute') >= 600 then
    return;
  end if;
  insert into gov.client_errors (fingerprint, message, source, screen, release, signed_in)
  values (fp, msg, nullif(src, ''), gov.clean_screen(p_screen), left(regexp_replace(coalesce(p_release, ''), '[^A-Za-z0-9._-]', '', 'g'), 40),
          auth.uid() is not null);
end;
$$;
revoke all on function gov.log_client_error(text, text, text, text) from public;
grant execute on function gov.log_client_error(text, text, text, text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Real-user timings
-- -----------------------------------------------------------------------------
create table gov.perf_samples (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  kind text not null check (kind in ('page_load', 'route_change', 'api_read', 'api_write')),
  name text not null,
  ms integer not null check (ms between 0 and 600000),
  ok boolean not null default true
);
create index perf_samples_time on gov.perf_samples (kind, occurred_at desc);
alter table gov.perf_samples enable row level security;
revoke all on gov.perf_samples from public, anon, authenticated;

-- Up to 50 samples in one call. Names are screen routes or API resource
-- names, cleaned the same way as analytics screens.
create function gov.record_perf(p_samples jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  if jsonb_typeof(p_samples) <> 'array' then return 0; end if;
  if (select count(*) from gov.perf_samples where occurred_at > now() - interval '1 minute') >= 5000 then return 0; end if;
  insert into gov.perf_samples (kind, name, ms, ok)
  select s ->> 'kind', coalesce(gov.clean_screen(s ->> 'name'), 'unknown'), (s ->> 'ms')::numeric::integer, coalesce((s ->> 'ok')::boolean, true)
  from (select s from jsonb_array_elements(p_samples) s limit 50) x
  where s ->> 'kind' in ('page_load', 'route_change', 'api_read', 'api_write')
    and jsonb_typeof(s -> 'ms') = 'number' and (s ->> 'ms')::numeric between 0 and 600000;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function gov.record_perf(jsonb) from public;
grant execute on function gov.record_perf(jsonb) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Staff view against the targets
-- -----------------------------------------------------------------------------
create function gov.service_health(p_hours integer default 24)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  since timestamptz := now() - make_interval(hours => greatest(1, least(p_hours, 24 * 30)));
begin
  if not gov.is_platform_admin() then
    raise exception 'Collabov staff only' using errcode = 'insufficient_privilege';
  end if;
  return jsonb_build_object(
    'since', since,
    'health', gov.health(),
    'timings', coalesce((select jsonb_agg(t order by t.kind) from (
        select kind, count(*) as samples,
               round(percentile_cont(0.5) within group (order by ms)::numeric) as p50,
               round(percentile_cont(0.95) within group (order by ms)::numeric) as p95,
               round(100.0 * count(*) filter (where (kind in ('page_load', 'route_change') and ms <= 2000)
                                                 or (kind in ('api_read', 'api_write') and ms <= 500)) / count(*), 1) as within_target_pct,
               round(100.0 * count(*) filter (where not ok) / count(*), 2) as error_pct
        from gov.perf_samples where occurred_at >= since group by kind) t), '[]'),
    'slowest', coalesce((select jsonb_agg(t) from (
        select kind, name, count(*) as samples, round(percentile_cont(0.95) within group (order by ms)::numeric) as p95
        from gov.perf_samples where occurred_at >= since group by kind, name having count(*) >= 5
        order by 4 desc limit 10) t), '[]'),
    'errors', coalesce((select jsonb_agg(t) from (
        select fingerprint, min(message) as message, min(source) as source, count(*) as count, max(occurred_at) as last_seen,
               count(distinct screen) as screens
        from gov.client_errors where occurred_at >= since group by fingerprint order by count(*) desc limit 20) t), '[]'),
    'notifications', (select jsonb_build_object(
        'sent', count(*) filter (where sent_at is not null),
        'within_2_minutes_pct', round(100.0 * count(*) filter (where sent_at - created_at <= interval '2 minutes') / nullif(count(*) filter (where sent_at is not null), 0), 1),
        'failed', count(*) filter (where sent_at is null and attempts >= 5))
      from gov.email_outbox where created_at >= since),
    'extraction', (select jsonb_build_object(
        'finished', count(*) filter (where d.extraction_status in ('ready_for_review', 'manual', 'failed')),
        'failed', count(*) filter (where d.extraction_status = 'failed'),
        'waiting', count(*) filter (where d.extraction_status in ('queued', 'running')))
      from gov.documents d where d.created_at >= since));
end;
$$;
revoke all on function gov.service_health(integer) from public;
grant execute on function gov.service_health(integer) to authenticated;

-- Retention: errors 90 days, timings 30 days.
create function gov.purge_observability(p_today date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  e integer; s integer;
begin
  delete from gov.client_errors where occurred_at < p_today - interval '90 days';
  get diagnostics e = row_count;
  delete from gov.perf_samples where occurred_at < p_today - interval '30 days';
  get diagnostics s = row_count;
  return jsonb_build_object('client_errors_purged', e, 'perf_samples_purged', s);
end;
$$;
revoke all on function gov.purge_observability(date) from public;

create or replace function gov.run_daily_all(p_today date default current_date)
returns jsonb language sql security definer set search_path = '' as $$
  select gov.run_daily(p_today) || gov.run_daily_suppliers(p_today) || gov.run_daily_invitations(p_today)
         || gov.run_daily_delivery(p_today) || gov.run_daily_stage7(p_today) || gov.run_daily_reports(p_today)
         || gov.run_daily_billing(p_today) || gov.run_daily_privacy(p_today) || gov.run_daily_stage8(p_today)
         || gov.run_daily_stage9(p_today) || gov.purge_product_events(p_today) || gov.purge_observability(p_today);
$$;
