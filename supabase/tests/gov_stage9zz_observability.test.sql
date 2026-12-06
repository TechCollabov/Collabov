-- Monitoring: health check, client errors, real-user timings, staff view.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
select test.login(null);

-- The public health check answers anonymously and reveals no tenant data.
set role anon;
select test.ok((select h ->> 'database' = 'ok' and h ->> 'status' in ('ok', 'degraded') and not (h::text ~* 'halden|northbridge|@')
                from (select gov.health() h) x),
  'an uptime monitor can call the health check without signing in, and it names no customer');
reset role;
insert into gov.email_outbox (to_email, subject, body, created_at) values ('stuck@example.com', 'Stuck', 'x', now() - interval '20 minutes');
select test.ok(gov.health() ->> 'status' = 'degraded' and (gov.health() ->> 'email_queue_oldest_minutes')::numeric >= 20,
  'an email waiting 20 minutes marks the service degraded');
delete from gov.email_outbox where to_email = 'stuck@example.com';

-- Client errors are scrubbed and rate-limited.
set role anon;
select gov.log_client_error('TypeError: cannot read x of undefined for alice@halden.example on 00000000-0000-0000-0000-00000000000a order 123456',
                            'https://collabov.onrender.com/assets/index.js?v=123', '/app/engagements/00000000-0000-0000-0000-0000000000aa?tab=x', 'abc123');
reset role;
select test.ok((select message !~ '@|00000000-|123456' and message like '%<email>%<id>%<n>%' and source !~ '\?' and screen = '/app/engagements/:id' and not signed_in
                from gov.client_errors order by id desc limit 1),
  'an error report keeps no email, record ID, number or query string');
set role anon;
select gov.log_client_error('Loop error') from generate_series(1, 40);
reset role;
select test.ok((select count(*) = 20 from gov.client_errors where message = 'Loop error'), 'one error is recorded at most 20 times a minute');
set role authenticated;
select test.expect_error($q$select count(*) from gov.client_errors$q$, 'permission denied');
reset role;

-- Real-user timings.
select test.login('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select test.ok(gov.record_perf('[{"kind": "page_load", "name": "/app", "ms": 900},
                                 {"kind": "page_load", "name": "/app/engagements/00000000-0000-0000-0000-0000000000aa", "ms": 2600},
                                 {"kind": "api_read", "name": "rpc/command_centre", "ms": 120, "ok": true},
                                 {"kind": "api_read", "name": "engagements", "ms": 700, "ok": false},
                                 {"kind": "made_up", "name": "x", "ms": 1},
                                 {"kind": "api_read", "name": "x", "ms": "slow"}]') = 4,
  'valid timings are kept; unknown kinds and non-numbers are dropped');
select test.expect_error($q$select count(*) from gov.perf_samples$q$, 'permission denied');
select test.expect_error($q$select gov.service_health(24)$q$, 'Collabov staff only');
select test.login('00000000-0000-0000-0000-0000000000c2');   -- Collabov moderator
select test.ok((select (h -> 'timings') @> '[{"kind": "page_load", "samples": 2, "within_target_pct": 50.0}]'
                       and (h -> 'timings') @> '[{"kind": "api_read", "samples": 2, "error_pct": 50.00}]'
                       and jsonb_array_length(h -> 'errors') >= 2 and h -> 'health' ->> 'database' = 'ok'
                from (select gov.service_health(24) h) x),
  'staff see p95s and the share within target, error rates, top errors and queue health');
reset role;

-- Retention.
insert into gov.client_errors (occurred_at, fingerprint, message) values ('2026-01-01', 'old', 'old');
insert into gov.perf_samples (occurred_at, kind, name, ms) values ('2026-01-01', 'page_load', '/', 1);
select test.ok((gov.purge_observability('2026-12-06') ->> 'client_errors_purged')::int = 1, 'old errors are purged');
select test.ok(gov.run_daily_all('2027-06-04') ? 'perf_samples_purged', 'the daily job purges old timings');

\echo 'All observability tests passed'
