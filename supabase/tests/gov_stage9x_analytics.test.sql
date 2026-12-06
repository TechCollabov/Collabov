-- Stage 10 tests: product analytics. Runs after every other suite, so the events
-- recorded while those suites ran are here to inspect.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
select test.login(null);

create temp table s10 (k text primary key, v text);
grant all on s10 to authenticated, anon;
insert into s10 select 'tenant', v from ids where k = 'tenant';
create function test.t(p_k text) returns uuid language sql stable as $$ select v::uuid from s10 where k = p_k $$;
grant execute on function test.t(text) to authenticated, anon;

-- Events recorded by the earlier suites.
select test.ok((select count(*) > 0 from gov.product_events where event = 'tenant_created' and tenant_id = test.t('tenant') and side = 'customer'),
  'creating a workspace records tenant_created');
select test.ok((select count(*) > 0 from gov.product_events where event = 'contract_uploaded'), 'uploading a contract records contract_uploaded');
select test.ok((select count(*) > 0 from gov.product_events where event = 'approval_requested')
               and (select count(*) > 0 from gov.product_events where event = 'approval_decided'),
  'approvals record approval_requested and approval_decided');
select test.ok((select count(*) > 0 from gov.product_events where event = 'invoice_received')
               and (select count(*) > 0 from gov.product_events where event = 'invoice_line_checked'),
  'invoices record invoice_received and invoice_line_checked');

-- Spec test 1: confirming an extracted date sends extracted_field_confirmed with
-- the tenant ID and no field value.
with d as (insert into gov.documents (tenant_id, title, file_name, mime_type, size_bytes)
           values (test.t('tenant'), 'Analytics MSA', 'analytics-msa.pdf', 'application/pdf', 1000) returning id)
insert into s10 select 'doc', id::text from d;
with i as (insert into gov.extracted_items (tenant_id, document_id, kind, label, value_text, key_date, notice_days, date_type, status, source)
           values (test.t('tenant'), test.t('doc'), 'key_date', 'Secret renewal label', 'Renews on 31 March 2028 unless Zebra Corp gives notice',
                   '2028-03-31', 90, 'renewal', 'under_review', 'manual') returning id)
insert into s10 select 'item', id::text from i;
select test.login('00000000-0000-0000-0000-00000000000a');   -- alice
set gov.deciding = 'on';
update gov.extracted_items set status = 'confirmed', owner_user = '00000000-0000-0000-0000-00000000000a' where id = test.t('item');
reset gov.deciding;
select test.login(null);
select test.ok((select count(*) = 1 from gov.product_events e
                where e.event = 'extracted_field_confirmed' and e.tenant_id = test.t('tenant') and e.occurred_at >= now() - interval '1 minute'
                  and e.props ->> 'kind' = 'key_date' and e.role = 'org_admin'
                  and e.actor is not null and e.actor <> '00000000-0000-0000-0000-00000000000a'),
  'confirming a date records extracted_field_confirmed with tenant, role and a pseudonymous actor');
select test.ok((select count(*) = 1 from gov.product_events where event = 'key_date_confirmed' and tenant_id = test.t('tenant') and props ->> 'date_type' = 'renewal'
                and props ->> 'source' = 'manual' and occurred_at >= now() - interval '1 minute'),
  'a confirmed key date also records key_date_confirmed');
select test.ok((select count(*) = 0 from gov.product_events e
                where e.props::text ~* '(zebra|secret|2028|31 March|halden|@)' or coalesce(e.screen, '') ~* '(zebra|@)'),
  'no event holds a field value, label, name or email');
select test.ok((select bool_and(props::text !~ '"(value|value_text|label|title|name|email|note|body)"') from gov.product_events),
  'event properties never carry value, label, title, name, email, note or body keys');

-- Only the fixed event list is accepted, and free text is stripped.
insert into s10 values ('mark', clock_timestamp()::text);
select test.login('00000000-0000-0000-0000-00000000000b');   -- bob
set role authenticated;
select gov.track_event('help_article_opened', test.t('tenant'), '/app/help/00000000-0000-0000-0000-0000000000ff?q=zebra',
                       '{"article": "renewals", "note": "call Zebra Corp on 0123"}');
select gov.track_event('tenant_created', test.t('tenant'));
select gov.track_event('made_up_event', test.t('tenant'));
select test.expect_error($q$select count(*) from gov.product_events$q$, 'permission denied');
reset role;
select test.ok((select count(*) = 1 from gov.product_events where event = 'help_article_opened' and tenant_id = test.t('tenant')
                and screen = '/app/help/:id' and props = '{"article": "renewals"}'::jsonb and role = 'finance'),
  'a help article view is recorded with the screen route, the article slug and nothing else');
select test.ok((select count(*) = 0 from gov.product_events where event = 'made_up_event')
               and (select count(*) = 0 from gov.product_events where event = 'tenant_created' and actor = gov.pseudonym('00000000-0000-0000-0000-00000000000b')
                     and occurred_at >= (select v::timestamptz from s10 where k = 'mark')),
  'the app cannot record server events or events outside the list');

-- An outsider cannot record events against someone else''s workspace.
select test.login('00000000-0000-0000-0000-00000000000d');   -- mallory
set role authenticated;
select gov.track_event('support_contact_opened', test.t('tenant'));
reset role;
select test.ok((select count(*) = 0 from gov.product_events where event = 'support_contact_opened' and tenant_id = test.t('tenant')),
  'an outsider cannot record events for another workspace');

-- Public page views: anonymous only, pseudonymous visitor.
select test.login(null);
set role anon;
select gov.track_event('page_viewed', null, '/how-it-works', '{}', 'visitor-123');
select gov.track_event('help_article_opened', test.t('tenant'), '/help', '{}', 'visitor-123');
reset role;
select test.ok((select count(*) = 1 from gov.product_events where event = 'page_viewed' and side = 'visitor' and screen = '/how-it-works'
                and actor is not null and actor <> 'visitor-123' and tenant_id is null),
  'a consented page view is recorded against a pseudonymous visitor');
select test.ok((select count(*) = 1 from gov.product_events where event = 'help_article_opened'),
  'a signed-out visitor cannot record product events');

-- The dashboard is for Collabov staff only.
select test.login('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select test.expect_error($q$select gov.product_metrics(12)$q$, 'Collabov staff only');
select test.login('00000000-0000-0000-0000-0000000000c2');   -- Collabov moderator
select test.ok((select jsonb_array_length(gov.product_metrics(12) -> 'funnel') = 5
                and (gov.product_metrics(12) -> 'funnel' -> 0 ->> 'tenants')::int >= 1
                and (gov.product_metrics(12) -> 'totals' ->> 'tenant_created')::int >= 1),
  'staff see weekly totals and the five-step activation funnel');
reset role;

-- An event never breaks the action it measures.
select test.login(null);
update gov.analytics_secret set secret = secret;   -- still present
select test.ok(gov.clean_event_props('{"kind": "x", "status": "this has spaces"}') = '{"kind": "x"}', 'values with free text are dropped');

-- Events are kept 24 months.
insert into gov.product_events (occurred_at, event, side) values ('2024-01-01', 'page_viewed', 'visitor'), ('2026-11-01', 'page_viewed', 'visitor');
select test.ok((gov.purge_product_events('2026-12-06') ->> 'product_events_purged')::int = 1, 'the purge reports one old event');
select test.ok((select count(*) = 0 from gov.product_events where occurred_at < '2024-12-06')
               and (select count(*) = 1 from gov.product_events where occurred_at = '2026-11-01'),
  'events older than 24 months are deleted and recent ones kept');
select test.ok(gov.run_daily_all('2027-06-03') ? 'product_events_purged', 'the daily job purges old events');

\echo 'All analytics tests passed'
