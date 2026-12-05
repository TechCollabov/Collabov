-- Stage 7b tests: communications, reports and exports, billing, privacy,
-- moderation and support access.
-- Halden: alice OA · bob finance · carol VL · dan legal · owen EO.
-- Northbridge (supplier, shares "Managed IT services"): sam SA, sid SD.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
create temp table s7b (k text primary key, v text);
grant all on s7b to authenticated, anon;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000c1', 'sue@collabov.example'),     -- Collabov support
  ('00000000-0000-0000-0000-0000000000c2', 'max@collabov.example'),     -- Collabov moderator
  ('00000000-0000-0000-0000-0000000000c3', 'tom@northbridge.example'),  -- supplier user who leaves
  ('00000000-0000-0000-0000-0000000000c4', 'pat@halden.example'),       -- erasure subject
  ('00000000-0000-0000-0000-0000000000c5', 'quinn@halden.example');     -- under legal hold
insert into gov.platform_admins (user_id, role) values
  ('00000000-0000-0000-0000-0000000000c1', 'support'), ('00000000-0000-0000-0000-0000000000c2', 'moderator');
insert into s7b select 'eng', id::text from gov.engagements where title = 'Managed IT services';
insert into s7b select 'nb', id::text from gov.tenants where name = 'Northbridge IT Services Ltd' and kind = 'supplier';
insert into gov.memberships (tenant_id, user_id, role) values
  ((select v::uuid from s7b where k = 'nb'), '00000000-0000-0000-0000-0000000000c3', 'engagement_owner'),
  ((select v::uuid from ids where k = 'tenant'), '00000000-0000-0000-0000-0000000000c4', 'viewer'),
  ((select v::uuid from ids where k = 'tenant'), '00000000-0000-0000-0000-0000000000c5', 'viewer');
-- An exception on the shared engagement, shared with the supplier.
set gov.deciding = 'on';
insert into gov.exceptions (tenant_id, kind, severity, title, engagement_id, shared_with_supplier, owner_user)
values ((select v::uuid from ids where k = 'tenant'), 'sla_breach', 'high', 'Availability below target in November',
        (select v::uuid from s7b where k = 'eng'), true, '00000000-0000-0000-0000-0000000000a2');
update gov.exceptions set shared_with_supplier = true where title = 'Availability below target in November';
set gov.deciding = 'off';
insert into s7b select 'ex', id::text from gov.exceptions where title = 'Availability below target in November';
set role authenticated;

-- ---------------------------------------------------------------------------
-- P1.21 Communications
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000a');   -- alice
insert into s7b select 'op', gov.start_thread((select v::uuid from ids where k = 'tenant'), 'operational', 'November availability',
  'Please explain the outage on 12 November.', 'exception', (select v::uuid from s7b where k = 'ex'))::text;
insert into s7b select 'note', gov.start_thread((select v::uuid from ids where k = 'tenant'), 'internal', 'Do we claim credits?',
  'I think we should claim the service credit this time.', 'exception', (select v::uuid from s7b where k = 'ex'))::text;
select test.ok((select ref like 'TH-%' and engagement_id = (select v::uuid from s7b where k = 'eng') from gov.threads where id = (select v::uuid from s7b where k = 'op')),
  'a thread on an exception is linked to the record and its engagement');
select test.expect_error($q$insert into gov.messages (thread_id, tenant_id, author_side, body) select id, tenant_id, 'customer', 'x' from gov.threads limit 1$q$, 'permission denied|post_message');
select test.expect_error(format($q$select gov.start_thread(%L, 'operational', 'Loose thread', 'Hello')$q$, (select v from ids where k = 'tenant')), 'attached to a record');
select test.ok((select count(*) = 2 from gov.threads where entity = 'exception' and entity_id = (select v::uuid from s7b where k = 'ex')),
  'the customer sees both threads on the exception timeline');

-- Test 1: the internal note is invisible to the supplier and leaves no indicator.
select test.login('00000000-0000-0000-0000-0000000000b1');   -- sam (supplier)
select test.ok((select count(*) = 1 from gov.threads where entity = 'exception' and entity_id = (select v::uuid from s7b where k = 'ex')),
  'the supplier sees only the shared thread on the exception');
select test.ok((select count(*) = 0 from gov.messages where thread_id = (select v::uuid from s7b where k = 'note'))
               and (select count(*) = 0 from gov.thread_messages((select v::uuid from s7b where k = 'note')))
               and not exists (select 1 from gov.inbox_threads((select v::uuid from s7b where k = 'nb')) where kind = 'internal')
               and (select messages = 1 from gov.inbox_threads((select v::uuid from s7b where k = 'nb')) where id = (select v::uuid from s7b where k = 'op')),
  'test 1: an internal note on an exception is invisible to the supplier and leaves no indicator');
select test.expect_error(format($q$select gov.post_message(%L, 'Can I see this?')$q$, (select v from s7b where k = 'note')), 'not found');
select test.expect_error(format($q$select gov.start_thread(%L, 'internal', 'Supplier note', 'x', null, null, %L)$q$,
  (select v from ids where k = 'tenant'), (select v from s7b where k = 'eng')), 'customer only');
select gov.post_message((select v::uuid from s7b where k = 'op'), 'A storage controller failed; root cause report attached by Friday.');

-- Test 2: an @mention creates a task (on both sides).
select test.login('00000000-0000-0000-0000-00000000000a');
select gov.post_message((select v::uuid from s7b where k = 'op'), '@Sam please confirm the credit; @Bob for awareness.',
  array['00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000b']::uuid[]);
reset role;
select test.ok((select count(*) = 2 from gov.tasks where source = 'mention' and link like '/app/messages/' || (select v from s7b where k = 'op') || '#%'
                and user_id in ('00000000-0000-0000-0000-0000000000b1', '00000000-0000-0000-0000-00000000000b')),
  'test 2: an @mention creates a task with a link to the message');
select test.ok((select tenant_id = (select v::uuid from s7b where k = 'nb') from gov.tasks where source = 'mention' and user_id = '00000000-0000-0000-0000-0000000000b1'),
  'the supplier user''s task sits in their own workspace');
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
select test.expect_error(format($q$select gov.post_message(%L, 'Mallory?', array['00000000-0000-0000-0000-00000000000d']::uuid[])$q$, (select v from s7b where k = 'note')),
  'cannot see this thread');
select test.expect_error(format($q$select gov.post_message(%L, 'Sam, see this', array['00000000-0000-0000-0000-0000000000b1']::uuid[])$q$, (select v from s7b where k = 'note')),
  'cannot see this thread');
select test.ok(exists (select 1 from gov.thread_recipients((select v::uuid from s7b where k = 'op')) where side = 'supplier')
               and not exists (select 1 from gov.thread_recipients((select v::uuid from s7b where k = 'note')) where side = 'supplier'),
  'the recipient preview shows who will see a message');

-- Test 3: a removed supplier user's past messages stay as 'former supplier user'.
select test.login('00000000-0000-0000-0000-0000000000c3');   -- tom
select gov.post_message((select v::uuid from s7b where k = 'op'), 'I was the engineer on shift that night.');
reset role;
delete from gov.memberships where user_id = '00000000-0000-0000-0000-0000000000c3';
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok((select author_name = 'Former supplier user' and author_id is null from gov.thread_messages((select v::uuid from s7b where k = 'op'))
                where body like 'I was the engineer%'),
  'test 3: a removed supplier user''s past messages still appear as ''former supplier user''');
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select count(*) = 4 from gov.thread_messages((select v::uuid from s7b where k = 'op'))), 'the supplier keeps its copy of the thread');
select test.login('00000000-0000-0000-0000-0000000000c3');
select test.ok((select count(*) = 0 from gov.threads), 'the person who left no longer sees the thread');

-- Direct threads have two people; an outsider cannot be added.
select test.login('00000000-0000-0000-0000-00000000000a');
insert into s7b select 'dm', gov.start_thread((select v::uuid from ids where k = 'tenant'), 'direct', 'Budget question', 'Got a minute?',
  null, null, null, array['00000000-0000-0000-0000-00000000000b']::uuid[])::text;
select test.expect_error(format($q$select gov.start_thread(%L, 'group', 'Outsiders', 'hi', null, null, null, array['00000000-0000-0000-0000-00000000000d']::uuid[])$q$,
  (select v from ids where k = 'tenant')), 'must belong');
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol is not in the direct thread
select test.ok((select count(*) = 0 from gov.threads where id = (select v::uuid from s7b where k = 'dm')), 'a direct thread is private to its two people');

-- ---------------------------------------------------------------------------
-- P1.23 Reports and exports
-- ---------------------------------------------------------------------------
reset role;
select test.login('00000000-0000-0000-0000-00000000000a');
insert into s7b select 'rc', gov.create_tenant('Report Co');
set gov.deciding = 'on';
insert into gov.suppliers (tenant_id, name, status) values ((select v::uuid from s7b where k = 'rc'), 'Report Supplier', 'active');
insert into gov.engagements (tenant_id, title, supplier_id, engagement_type, status)
select (select v::uuid from s7b where k = 'rc'), 'Engagement ' || g, (select id from gov.suppliers where name = 'Report Supplier'), 'managed_service', 'active'
from generate_series(1, 10) g;
update gov.engagements set status = 'active' where tenant_id = (select v::uuid from s7b where k = 'rc');
-- Engagement 1: ten evidence requests in November, eight accepted. Engagements 2–7: one request each; 8–10: none.
insert into gov.evidence_requests (tenant_id, engagement_id, description, due_date)
select e.tenant_id, e.id, 'Monthly patch report ' || g, date '2026-11-01' + g from gov.engagements e, generate_series(1, 10) g where e.title = 'Engagement 1';
insert into gov.evidence_requests (tenant_id, engagement_id, description, due_date)
select e.tenant_id, e.id, 'Backup test', date '2026-11-20' from gov.engagements e
where e.tenant_id = (select v::uuid from s7b where k = 'rc') and e.title in ('Engagement 2', 'Engagement 3', 'Engagement 4', 'Engagement 5', 'Engagement 6', 'Engagement 7');
insert into gov.evidence (tenant_id, engagement_id, request_id, title, review_status)
select r.tenant_id, r.engagement_id, r.id, 'Report for ' || r.description, 'accepted'
from gov.evidence_requests r join gov.engagements e on e.id = r.engagement_id
where e.title = 'Engagement 1' and e.tenant_id = (select v::uuid from s7b where k = 'rc') order by r.due_date limit 8;
update gov.evidence set review_status = 'accepted' where tenant_id = (select v::uuid from s7b where k = 'rc');
set gov.deciding = 'off';
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
insert into s7b select 'rep', gov.run_report((select v::uuid from s7b where k = 'rc'), 'evidence_completeness', '2026-11-01', '2026-11-30')::text;
select test.ok((select (r -> 'completeness_pct')::numeric = 80 from jsonb_array_elements((select v::jsonb -> 'rows' from s7b where k = 'rep')) r
                where r ->> 'engagement' like '% Engagement 1'),
  'test 1: evidence completeness with 8 accepted out of 10 requested = 80%');
select test.ok((select (v::jsonb -> 'coverage' ->> 'pct')::int = 70 and (v::jsonb -> 'coverage' ->> 'with_data')::int = 7 from s7b where k = 'rep'),
  'test 3: data coverage 70% when 3 of 10 engagements have no data for the period');
select test.ok((select count(*) = 7 from gov.report_definitions()) and (select formula like '%÷ evidence requested%' from gov.report_definitions() where key = 'evidence_completeness'),
  'each metric is defined with its formula and sources');
select test.ok(jsonb_array_length(gov.run_report((select v::uuid from ids where k = 'tenant'), 'supplier_list') -> 'rows') >= 1, 'the supplier list report runs');
select test.ok(gov.run_report((select v::uuid from ids where k = 'tenant'), 'exceptions_ageing') -> 'rows' @> '[{"severity": "high", "age_band": "0-5"}]',
  'exceptions are aged by severity and band');
select test.login('00000000-0000-0000-0000-00000000000b');   -- bob is not in Report Co
select test.expect_error(format($q$select gov.run_report(%L, 'supplier_list')$q$, (select v from s7b where k = 'rc')), 'Not allowed');

-- Test 2: an export needs approval and is logged with user, time and filter.
select test.login('00000000-0000-0000-0000-00000000000b');   -- bob
insert into s7b select 'exp', (gov.request_export((select v::uuid from ids where k = 'tenant'), 'supplier_list', 'csv', '{"from": "2026-11-01", "to": "2026-11-30"}') ->> 'id');
select test.expect_error(format($q$select gov.export_data(%L)$q$, (select v from s7b where k = 'exp')), 'not been approved');
select test.approve_chain((select approval_request_id from gov.exports where id = (select v::uuid from s7b where k = 'exp')));
select test.login('00000000-0000-0000-0000-00000000000b');
select test.ok(jsonb_array_length(gov.export_data((select v::uuid from s7b where k = 'exp')) -> 'rows') >= 1, 'the approved export downloads');
select test.login('00000000-0000-0000-0000-00000000000c');
select test.expect_error(format($q$select gov.export_data(%L)$q$, (select v from s7b where k = 'exp')), 'not found|Only the person');
reset role;
select test.ok((select count(*) >= 2 and bool_and(actor = '00000000-0000-0000-0000-00000000000b' or action = 'update')
                and bool_or(data -> 'filters' ->> 'from' = '2026-11-01') and bool_and(occurred_at is not null)
                from gov.audit_events where entity = 'exports' and entity_id = (select v from s7b where k = 'exp')),
  'test 2: an export is logged with user, time and filter');
select test.ok((select status = 'downloaded' and row_count >= 1 from gov.exports where id = (select v::uuid from s7b where k = 'exp')), 'the download is recorded');

-- Schedules: approval, delivery, recipients who lose access are removed.
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000b');
insert into s7b select 'sch', gov.schedule_report((select v::uuid from ids where k = 'tenant'), 'exceptions_ageing', 'xlsx', 'weekly',
  array['00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000c4']::uuid[], '2026-12-07')::text;
select test.approve_chain((select approval_request_id from gov.report_schedules where id = (select v::uuid from s7b where k = 'sch')));
reset role;
select test.ok((select status = 'active' from gov.report_schedules where id = (select v::uuid from s7b where k = 'sch')), 'an approved schedule is active');
select test.ok((gov.run_daily_reports('2026-12-07') ->> 'scheduled_reports_sent')::int = 1, 'a scheduled report is delivered');
select test.ok((select next_run_on = '2026-12-14' from gov.report_schedules where id = (select v::uuid from s7b where k = 'sch'))
               and exists (select 1 from gov.notifications where kind = 'scheduled_report' and user_id = '00000000-0000-0000-0000-0000000000c4'),
  'recipients are told and the next run is set');
delete from gov.memberships where user_id = '00000000-0000-0000-0000-0000000000c4' and tenant_id = (select v::uuid from ids where k = 'tenant');
select test.ok((select recipients = array['00000000-0000-0000-0000-00000000000b']::uuid[] from gov.report_schedules where id = (select v::uuid from s7b where k = 'sch')),
  'a recipient who loses access is removed from the schedule');
insert into gov.memberships (tenant_id, user_id, role) values ((select v::uuid from ids where k = 'tenant'), '00000000-0000-0000-0000-0000000000c4', 'viewer');

-- ---------------------------------------------------------------------------
-- P1.25 Billing
-- ---------------------------------------------------------------------------
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
insert into s7b select 'bc', gov.create_tenant('Billing Co');
select test.ok((select plan = 'trial' and status = 'trialing' and trial_ends_on = current_date + 14 from gov.subscriptions where tenant_id = (select v::uuid from s7b where k = 'bc')),
  'a new organisation gets a 14-day trial without a card');
reset role;
select gov.billing_event((select v::uuid from s7b where k = 'bc'), 'checkout_completed', '{"plan": "starter", "period_end": "2027-01-31", "customer": "cus_test"}');
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
set gov.today = '2027-01-10';
select test.ok((select (r ->> 'access_until')::date = '2027-01-31' and (r ->> 'export_until')::date = '2027-03-02'
                from gov.cancel_subscription((select v::uuid from s7b where k = 'bc')) r),
  'test 1: cancel on 10 Jan with period ending 31 Jan → access to 31 Jan, export until 2 Mar');
reset gov.today;
reset role;
select gov.run_daily_billing('2027-01-31');
select test.ok((select status = 'active' from gov.subscriptions where tenant_id = (select v::uuid from s7b where k = 'bc')), 'access continues to the end of the period');
select gov.run_daily_billing('2027-02-01');
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok((gov.usage_state((select v::uuid from s7b where k = 'bc')) ->> 'read_only')::boolean, 'after the period the organisation is read-only');
select test.expect_error(format($q$insert into gov.suppliers (tenant_id, name) values (%L, 'Late Supplier')$q$, (select v from s7b where k = 'bc')), 'read-only');
select test.ok(jsonb_array_length(gov.run_report((select v::uuid from s7b where k = 'bc'), 'supplier_list') -> 'rows') = 0, 'reports still run while read-only');

-- Failed payment: 7 days' grace, then read-only.
select test.login('00000000-0000-0000-0000-00000000000a');
insert into s7b select 'pc', gov.create_tenant('Payments Co');
reset role;
select gov.billing_event((select v::uuid from s7b where k = 'pc'), 'checkout_completed', '{"plan": "growth", "period_end": "2027-03-31"}');
set gov.today = '2027-03-01';
select gov.billing_event((select v::uuid from s7b where k = 'pc'), 'payment_failed');
reset gov.today;
select test.ok((select status = 'past_due' and grace_until = '2027-03-08' from gov.subscriptions where tenant_id = (select v::uuid from s7b where k = 'pc')),
  'a failed payment gives 7 days'' grace');
select gov.run_daily_billing('2027-03-08');
select test.ok((select status = 'past_due' from gov.subscriptions where tenant_id = (select v::uuid from s7b where k = 'pc')), 'still usable on the last day of grace');
select gov.run_daily_billing('2027-03-09');
select test.ok((select status = 'read_only' and read_only_reason = 'payment_failed' from gov.subscriptions where tenant_id = (select v::uuid from s7b where k = 'pc')),
  'then read-only; nothing is deleted');

-- Test 2: usage at 80% warns the org admin.
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
insert into s7b select 'uc', gov.create_tenant('Usage Co');
insert into gov.suppliers (tenant_id, name) select (select v::uuid from s7b where k = 'uc'), 'Usage supplier ' || g from generate_series(1, 7) g;
select test.ok(not exists (select 1 from gov.notifications where tenant_id = (select v::uuid from s7b where k = 'uc') and kind = 'usage_warning'), 'no warning at 70%');
insert into gov.suppliers (tenant_id, name) values ((select v::uuid from s7b where k = 'uc'), 'Usage supplier 8');
select test.ok(exists (select 1 from gov.notifications where tenant_id = (select v::uuid from s7b where k = 'uc') and kind = 'usage_warning'
                       and user_id = '00000000-0000-0000-0000-00000000000a'),
  'test 2: usage at 80% → OA warned');
insert into gov.suppliers (tenant_id, name) select (select v::uuid from s7b where k = 'uc'), 'Usage supplier ' || g from generate_series(9, 11) g;
select test.ok((select count(*) = 11 from gov.suppliers where tenant_id = (select v::uuid from s7b where k = 'uc'))
               and exists (select 1 from gov.notifications where tenant_id = (select v::uuid from s7b where k = 'uc') and kind = 'usage_limit'),
  'reaching the limit warns again and never blocks work');

-- Test 3: a supplier is never asked for payment.
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select not (s ->> 'billing_applies')::boolean and s ->> 'plan' = 'supplier_free' and not (s ->> 'read_only')::boolean
                from gov.usage_state((select v::uuid from s7b where k = 'nb')) s),
  'test 3: a supplier workspace is free and never asked for payment');
select test.expect_error(format($q$select gov.cancel_subscription(%L)$q$, (select v from s7b where k = 'nb')), 'free');
select test.expect_error($q$select gov.billing_event(null, 'payment_failed')$q$, 'permission denied');

-- ---------------------------------------------------------------------------
-- P1.26 Privacy, moderation and support access
-- ---------------------------------------------------------------------------
-- Test 1: support staff without a granted session cannot open a customer record.
select test.login('00000000-0000-0000-0000-0000000000c1');   -- sue (support)
select test.ok((select count(*) = 0 from gov.engagements) and (select count(*) = 0 from gov.suppliers),
  'test 1: support staff without a granted session cannot open a customer record');
select test.expect_error(format($q$select gov.support_overview(%L)$q$, (select v from ids where k = 'tenant')), 'No support session');
select test.expect_error($q$select gov.release_skill_version('contract.extract', '9', '{}')$q$, 'Only Collabov staff');
select test.login('00000000-0000-0000-0000-00000000000b');
select test.expect_error(format($q$select gov.grant_support_session(%L, 'sue@collabov.example', 3, 'Help with import')$q$, (select v from ids where k = 'tenant')),
  'Only an org admin');
select test.login('00000000-0000-0000-0000-00000000000a');
select test.expect_error(format($q$select gov.grant_support_session(%L, 'sue@collabov.example', 15, 'Help with import')$q$, (select v from ids where k = 'tenant')),
  '1 to 14 days');
select test.expect_error(format($q$select gov.grant_support_session(%L, 'mallory@example.com', 3, 'Help')$q$, (select v from ids where k = 'tenant')),
  'not a Collabov support account');
insert into s7b select 'ss', gov.grant_support_session((select v::uuid from ids where k = 'tenant'), 'SUE@collabov.example', 3, 'Help with contract import')::text;
select test.login('00000000-0000-0000-0000-0000000000c1');
select test.ok((select count(*) >= 1 from gov.engagements where tenant_id = (select v::uuid from ids where k = 'tenant'))
               and (select count(*) = 0 from gov.engagements where tenant_id <> (select v::uuid from ids where k = 'tenant')),
  'with a session support can read that organisation only');
select test.ok((gov.support_overview((select v::uuid from ids where k = 'tenant')) ->> 'tenant') = 'Halden Group', 'the support overview opens');
update gov.engagements set title = 'Changed by support';
select test.ok((select count(*) = 0 from gov.engagements where title = 'Changed by support'), 'support access is read-only');
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok((select count(*) = 1 from gov.support_access_log where session_id = (select v::uuid from s7b where k = 'ss')), 'each support look is recorded');
select gov.revoke_support_session((select v::uuid from s7b where k = 'ss'));
select test.login('00000000-0000-0000-0000-0000000000c1');
select test.ok((select count(*) = 0 from gov.engagements), 'a revoked session ends access');

-- Test 2: a moderator cannot read engagements.
select test.login('00000000-0000-0000-0000-0000000000c2');   -- max (moderator)
select test.ok((select count(*) = 0 from gov.engagements) and (select count(*) = 0 from gov.exceptions) and (select count(*) = 0 from gov.messages),
  'test 2: a moderator account cannot read engagements');
select test.ok(gov.is_platform_admin() and gov.platform_role() = 'moderator', 'a moderator reviews verifications');
-- Edge case: a moderator who is also a supplier user cannot moderate that supplier.
reset role;
insert into gov.memberships (tenant_id, user_id, role) values ((select v::uuid from s7b where k = 'nb'), '00000000-0000-0000-0000-0000000000c2', 'viewer');
set gov.deciding = 'on';
insert into gov.supplier_verifications (supplier_tenant_id, country, document_type, status)
values ((select v::uuid from s7b where k = 'nb'), 'GB', 'Certificate of incorporation', 'submitted');
set gov.deciding = 'off';
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000c2');
select test.expect_error(format($q$select gov.review_verification(id, 'approved', '2028-01-01') from gov.supplier_verifications where supplier_tenant_id = %L and status = 'submitted'$q$,
  (select v from s7b where k = 'nb')), 'another moderator');

-- Test 3: erasure of a user under legal hold is refused with the reason.
select test.login('00000000-0000-0000-0000-00000000000a');
select gov.place_legal_hold((select v::uuid from ids where k = 'tenant'), '00000000-0000-0000-0000-0000000000c5', 'Employment tribunal claim');
insert into s7b select 'dr1', gov.create_data_request((select v::uuid from ids where k = 'tenant'), 'erasure', 'quinn@halden.example')::text;
select test.ok((select due_on = current_date + 30 and subject_user = '00000000-0000-0000-0000-0000000000c5' from gov.data_requests where id = (select v::uuid from s7b where k = 'dr1')),
  'a data request is due within 30 days');
select test.ok(gov.complete_data_request((select v::uuid from s7b where k = 'dr1')) = 'refused', 'the erasure is refused');
select test.ok((select refused_reason = 'Legal hold: Employment tribunal claim' from gov.data_requests where id = (select v::uuid from s7b where k = 'dr1')),
  'test 3: an erasure request on a user under legal hold is refused with the reason');
-- Without a hold the person is removed and their messages show as an erased user.
select test.login('00000000-0000-0000-0000-0000000000c4');
reset role;
insert into gov.memberships (tenant_id, user_id, role) values ((select v::uuid from ids where k = 'tenant'), '00000000-0000-0000-0000-0000000000c4', 'vendor_lead');
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000c4');
select gov.post_message((select v::uuid from s7b where k = 'op'), 'Pat here, noting this for the record.');
select test.login('00000000-0000-0000-0000-00000000000a');
insert into s7b select 'dr2', gov.create_data_request((select v::uuid from ids where k = 'tenant'), 'erasure', 'pat@halden.example')::text;
select test.ok(gov.data_request_export((select v::uuid from s7b where k = 'dr2')) -> 'messages' @> '[{"body": "Pat here, noting this for the record."}]',
  'an access request lists what the organisation holds');
select test.ok(gov.complete_data_request((select v::uuid from s7b where k = 'dr2')) = 'completed', 'erasure without a hold completes');
reset role;
select test.ok(not exists (select 1 from gov.memberships where user_id = '00000000-0000-0000-0000-0000000000c4' and tenant_id = (select v::uuid from ids where k = 'tenant'))
               and (select author_name = 'Erased user' from gov.thread_messages((select v::uuid from s7b where k = 'op')) where body like 'Pat here%'),
  'the person is removed and their messages kept as an erased user');
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000b');
select test.expect_error(format($q$select gov.create_data_request(%L, 'access', 'bob@halden.example')$q$, (select v from ids where k = 'tenant')), 'Only legal');

reset role;
select test.ok((select count(distinct entity) >= 6 from gov.audit_events where entity in
                ('threads', 'messages', 'exports', 'report_schedules', 'subscriptions', 'support_sessions', 'legal_holds', 'data_requests')),
  'stage 7b records are audited');
select test.ok((gov.run_daily_all(current_date) ? 'data_request_reminders') and (gov.run_daily_all(current_date) ? 'scheduled_reports_sent'),
  'the daily run includes reports, billing and privacy');

\echo 'All stage 7b tests passed'
