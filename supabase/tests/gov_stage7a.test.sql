-- Stage 7a tests: demand intake, Decision Compass, command centre, AI
-- controls and connectors.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
create temp table s7 (k text primary key, v text);
grant all on s7 to authenticated, anon;
set role authenticated;

-- ---------------------------------------------------------------------------
-- P1.4 Demand intake
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000b');   -- bob (finance) raises a need
insert into gov.demands (tenant_id, title, business_unit, need_by, category, budget_mode)
values ((select v::uuid from ids where k = 'tenant'), 'Service desk for the Leeds office', 'Operations', '2027-03-01', 'it_support', 'unknown');
insert into s7 select 'dm1', id::text from gov.demands where title = 'Service desk for the Leeds office';
select test.ok((select ref like 'DM-%' and status = 'draft' and draft_expires_on = current_date + 30 from gov.demands where id = (select v::uuid from s7 where k = 'dm1')),
  'a demand starts as a draft kept for 30 days');
select test.expect_error($q$update gov.demands set status = 'open' where title = 'Service desk for the Leeds office'$q$, 'demand actions');
select test.expect_error($q$insert into gov.demands (tenant_id, title, category) values ((select v::uuid from ids where k = 'tenant'), 'Office cleaning', 'cleaning')$q$, 'check');

-- Test 1: budget 'not known yet' → still opens and can go to the compass and discovery.
select test.ok(gov.submit_demand((select v::uuid from s7 where k = 'dm1')) = 'open', 'an unknown budget opens the demand without approval');
select gov.route_demand((select v::uuid from s7 where k = 'dm1'), 'compass');
select gov.route_demand((select v::uuid from s7 where k = 'dm1'), 'discovery', 'Look for local MSPs');
select test.ok((select route = 'discovery' and not budget_approved from gov.demands where id = (select v::uuid from s7 where k = 'dm1')),
  'test 1: unknown budget can still run the compass and supplier discovery');
select test.ok(exists (select 1 from gov.demand_gaps((select v::uuid from s7 where k = 'dm1')) where field = 'budget_cap' and blocks = 'award or commitment'),
  'the missing cap shows that it blocks award');
select test.expect_error($q$select gov.route_demand((select v::uuid from s7 where k = 'dm1'), 'rfx')$q$, 'not available');

-- Test 2: an AI-drafted hard location requirement stays labelled until confirmed.
insert into gov.demand_requirements (tenant_id, demand_id, kind, text, hard, source)
values ((select v::uuid from ids where k = 'tenant'), (select v::uuid from s7 where k = 'dm1'), 'location', 'Staff must be UK-based', true, 'ai_inferred');
select test.ok((select source = 'ai_inferred' and hard and not confirmed from gov.demand_requirements where text = 'Staff must be UK-based'),
  'test 2: a hard location requirement appears labelled AI-drafted until confirmed');
select test.ok(exists (select 1 from gov.demand_gaps((select v::uuid from s7 where k = 'dm1')) where field = 'ai_requirements_unconfirmed'),
  'unconfirmed AI requirements block sending a brief');
update gov.demand_requirements set confirmed = true where text = 'Staff must be UK-based';
select test.ok((select confirmed and confirmed_by = '00000000-0000-0000-0000-00000000000b' from gov.demand_requirements where text = 'Staff must be UK-based'),
  'confirming records who confirmed');

-- Test 3: a £40,000–£60,000 range routes approval on £60,000.
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol raises this one
insert into gov.demands (tenant_id, title, business_unit, need_by, category, budget_mode, budget_min, budget_max)
values ((select v::uuid from ids where k = 'tenant'), 'Azure landing zone', 'Technology', '2027-06-30', 'cloud_infrastructure', 'range', 40000, 60000);
insert into s7 select 'dm2', id::text from gov.demands where title = 'Azure landing zone';
select test.expect_error($q$update gov.demands set budget_min = 70000 where title = 'Azure landing zone'$q$, 'check');
select test.ok(gov.submit_demand((select v::uuid from s7 where k = 'dm2')) = 'submitted', 'a known budget goes to approval');
select test.ok((select r.amount = 60000 and r.action_type = 'demand_budget' and r.band_code = 'B'
                from gov.approval_requests r join gov.demands d on d.approval_request_id = r.id where d.id = (select v::uuid from s7 where k = 'dm2')),
  'test 3: a £40,000–£60,000 range routes approval on £60,000');
-- A budget change after submission voids the approval; it routes again on resubmit.
insert into s7 select 'req2', approval_request_id::text from gov.demands where id = (select v::uuid from s7 where k = 'dm2');
update gov.demands set budget_max = 65000 where id = (select v::uuid from s7 where k = 'dm2');
select test.ok((select status = 'invalidated' from gov.approval_requests where id = (select v::uuid from s7 where k = 'req2'))
               and (select status = 'draft' and approval_request_id is null from gov.demands where id = (select v::uuid from s7 where k = 'dm2')),
  'changing the budget voids the pending approval');
select gov.submit_demand((select v::uuid from s7 where k = 'dm2'));
reset role;
select test.approve_chain((select approval_request_id from gov.demands where id = (select v::uuid from s7 where k = 'dm2')));
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000b');
select test.ok((select status = 'open' and budget_approved from gov.demands where id = (select v::uuid from s7 where k = 'dm2')),
  'an approved budget opens the demand');

-- Duplicate warning (M02-R03) links both requesters.
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol
insert into gov.demands (tenant_id, title, business_unit, need_by, category)
values ((select v::uuid from ids where k = 'tenant'), 'Helpdesk for Leeds', 'operations ', '2027-04-01', 'it_support');
select test.ok(exists (select 1 from gov.demand_duplicates((select id from gov.demands where title = 'Helpdesk for Leeds'))
                       where ref = (select ref from gov.demands where id = (select v::uuid from s7 where k = 'dm1'))),
  'a second request for the same need is warned about the first');

-- Rejection: reason recorded, demand closed, requester notified.
insert into gov.demands (tenant_id, title, business_unit, need_by, category, budget_mode, budget_min)
values ((select v::uuid from ids where k = 'tenant'), 'Pen testing', 'Security', '2027-02-01', 'cybersecurity', 'fixed', 12000);
select gov.submit_demand((select id from gov.demands where title = 'Pen testing'));
select test.login('00000000-0000-0000-0000-0000000000f1');   -- erin, vendor lead
select gov.decide_approval(r.id, 'rejected', r.payload_hash, 'Covered by the existing MSSP contract')
  from gov.approval_requests r join gov.demands d on d.approval_request_id = r.id where d.title = 'Pen testing';
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok((select status = 'rejected' and decision_note = 'Covered by the existing MSSP contract' from gov.demands where title = 'Pen testing')
               and exists (select 1 from gov.notifications where kind = 'demand_rejected' and user_id = '00000000-0000-0000-0000-00000000000c'),
  'a rejected demand records the reason and tells the requester');

-- Abandoned drafts go after 30 days.
reset role;
select gov.run_daily_stage7(current_date + 31);
select test.ok(not exists (select 1 from gov.demands where title = 'Helpdesk for Leeds'), 'an abandoned draft is removed after 30 days');
set role authenticated;

-- ---------------------------------------------------------------------------
-- P1.5 Decision Compass
-- ---------------------------------------------------------------------------
create temp table answers as select '{"outcome_clarity":"clear","duration":"3to12m","internal_skills":"none","management_capacity":"low",
  "control_need":"low","scope_stability":"fixed","volume":"medium","strategic":"supporting","budget_model":"fixed_price",
  "urgency":"months","knowledge_retention":"not_needed","hiring_ability":"hard"}'::jsonb as a;
grant select on answers to authenticated, anon;
select test.ok(gov.compass_score((select a from answers)) = gov.compass_score((select a from answers)), 'same answers twice give the same scores');
select test.ok((gov.compass_score((select a from answers)) -> 'ranking' ->> 0) = 'project_outsourcing', 'a fixed outcome with no skills ranks project outsourcing first');
select test.ok((select not (r ->> 'complete')::boolean and r -> 'scores' is null and jsonb_array_length(r -> 'missing') = 1
                from (select gov.compass_score((select a - 'urgency' from answers)) r) z), 'a missing answer gives no score and lists the question');
select test.ok((select (r ->> 'close_call')::boolean = ((r -> 'scores' ->> (r -> 'ranking' ->> 0))::int - (r -> 'scores' ->> (r -> 'ranking' ->> 1))::int <= 5)
                from (select gov.compass_score((select a from answers)) r) z), 'close call flag follows the 5-point rule');
-- Find answers where the top two are within 5 points → close call.
select test.ok(exists (select 1 from (select gov.compass_score((select a from answers) || jsonb_build_object('strategic', s, 'volume', v, 'urgency', u)) r
                         from unnest(array['core', 'supporting', 'commodity']) s, unnest(array['small', 'medium', 'large']) v,
                              unnest(array['asap', 'months', 'flexible']) u) z where (r ->> 'close_call')::boolean),
  'two options within 5 points are a close call');

-- Public mode: anonymous result for 30 days, moved into the tenant on sign-up.
reset role;
set role anon;
select test.login(null);
insert into s7 select 'anon', token from gov.save_compass((select a from answers));
select test.ok(gov.compass_by_token((select v from s7 where k = 'anon')) is not null, 'an anonymous result can be read back by its token');
reset role;
update gov.compass_results set expires_at = now() - interval '1 day', created_at = now() - interval '31 days' where anon_token = (select v from s7 where k = 'anon');
set role anon;
select test.ok(gov.compass_by_token((select v from s7 where k = 'anon')) is null, 'an anonymous result older than 30 days is gone');
reset role;
select gov.run_daily_stage7(current_date);
select test.ok(not exists (select 1 from gov.compass_results where anon_token = (select v from s7 where k = 'anon')), 'expired anonymous results are deleted');
set role anon;
insert into s7 select 'anon2', token from gov.save_compass((select a from answers));
select test.expect_error($q$select gov.decide_compass((select id from gov.compass_results where anon_token = (select v from s7 where k = 'anon2')), 'managed_service', 'x')$q$, 'permission denied');
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000b');
insert into s7 values ('c1', gov.claim_compass((select v from s7 where k = 'anon2'), (select v::uuid from ids where k = 'tenant'))::text);
select test.ok((select tenant_id is not null and anon_token is null and expires_at is null from gov.compass_results where id = (select v::uuid from s7 where k = 'c1')),
  'signing up moves the anonymous result into the organisation');

-- Changing an answer keeps both versions.
insert into s7 select 'c2', id::text from gov.save_compass((select a || '{"duration":"ongoing"}' from answers), (select v::uuid from ids where k = 'tenant'),
  (select v::uuid from s7 where k = 'dm1'), (select v::uuid from s7 where k = 'c1'));
select test.ok((select count(*) = 2 from gov.compass_results where id in ((select v::uuid from s7 where k = 'c1'), (select v::uuid from s7 where k = 'c2')))
               and (select previous_id = (select v::uuid from s7 where k = 'c1') from gov.compass_results where id = (select v::uuid from s7 where k = 'c2')),
  'a changed answer is recalculated and both versions are kept');

-- The explanation never shows a figure different from the score.
reset role;
select test.ok(not gov.set_compass_explanation((select v::uuid from s7 where k = 'c2'), 'Managed service scores 99 because the work is ongoing.', 'ai'),
  'an explanation quoting a figure that is not a score is rejected');
select test.ok(gov.set_compass_explanation((select v::uuid from s7 where k = 'c2'),
  'Managed service scores ' || (select result -> 'scores' ->> 'managed_service' from gov.compass_results where id = (select v::uuid from s7 where k = 'c2')) || ' because the work is ongoing.', 'ai'),
  'an explanation quoting the calculated score is kept');
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000b');
select test.expect_error($q$select gov.decide_compass((select v::uuid from s7 where k = 'c2'), 'managed_service', '  ')$q$, 'rationale');
select gov.decide_compass((select v::uuid from s7 where k = 'c2'), 'managed_service', 'Ongoing commodity service; no internal capacity');
select test.ok((select decision = 'managed_service' and decided_by = '00000000-0000-0000-0000-00000000000b' from gov.compass_results where id = (select v::uuid from s7 where k = 'c2')),
  'the decision record keeps option, rationale and who decided');

-- ---------------------------------------------------------------------------
-- P1.18 Command centre
-- ---------------------------------------------------------------------------
-- Test 1: FA with pending approvals and a critical exception due tomorrow sees the exception first.
reset role;
set gov.deciding = 'on';
insert into gov.exceptions (tenant_id, kind, severity, title, owner_user, due_at, status)
values ((select v::uuid from ids where k = 'tenant'), 'manual', 'critical', 'Backups failing', '00000000-0000-0000-0000-00000000000b', now() + interval '1 day', 'triaged');
set gov.deciding = 'off';
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000b');
select test.ok((select kind = 'exception' from gov.attention_queue((select v::uuid from ids where k = 'tenant')) limit 1),
  'test 1: the critical exception due tomorrow comes first');
select test.ok((gov.command_centre((select v::uuid from ids where k = 'tenant')) -> 'exceptions') @> '[{"severity":"critical","band":"0-5"}]',
  'exception widget counts by severity and age band');
select test.ok(jsonb_array_length(gov.command_centre((select v::uuid from ids where k = 'tenant')) -> 'doa') = 3, 'the DoA matrix is shown read-only');
select test.ok(not (gov.command_centre((select v::uuid from ids where k = 'tenant')) ->> 'ai_summary_enabled')::boolean,
  'test 4: the AI summary is off by default');

-- Test 2: no data for 40 days shows 'unknown', not green.
reset role;
set gov.deciding = 'on';
insert into gov.engagements (tenant_id, title, supplier_id, engagement_type, status, readiness, start_date, go_live_date, existing)
select (select v::uuid from ids where k = 'tenant'), 'Quiet print service', id, 'managed_service', 'active', 'ready', current_date - 60, current_date - 40, true
  from gov.suppliers where name = 'Northbridge IT Services Ltd' and tenant_id = (select v::uuid from ids where k = 'tenant');
set gov.deciding = 'off';
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok(gov.engagement_health((select id from gov.engagements where title = 'Quiet print service')) = 'unknown',
  'test 2: an engagement with no data for 40 days is unknown, not green');

-- Test 3: a supplier user sees only customers in its scope.
select test.login('00000000-0000-0000-0000-0000000000b1');   -- sam
reset role;
create temp table nb_scope as
  select distinct e.tenant_id from gov.engagements e join gov.suppliers s on s.id = e.supplier_id
   where s.supplier_tenant_id = (select id from gov.tenants where name = 'Northbridge IT Services Ltd' and kind = 'supplier')
     and s.participation = 'full_account' and e.shared_with_supplier;
grant select on nb_scope to authenticated;
set role authenticated;
select test.ok((select bool_and((c ->> 'tenant')::uuid in (select tenant_id from nb_scope)) and count(*) = (select count(*) from nb_scope)
                  and bool_or(c ->> 'name' = 'Halden Group')
                from jsonb_array_elements(gov.supplier_command_centre((select id from gov.tenants where name = 'Northbridge IT Services Ltd' and kind = 'supplier')) -> 'customers') c),
  'test 3: the supplier dashboard shows only customers in scope');
select test.expect_error($q$select gov.command_centre((select v::uuid from ids where k = 'tenant'))$q$, 'Not a member');

-- ---------------------------------------------------------------------------
-- P1.19 AI controls
-- ---------------------------------------------------------------------------
reset role;
insert into gov.platform_admins (user_id) values ('00000000-0000-0000-0000-0000000000a1') on conflict do nothing;
-- Test 1: messaging a supplier without an approval reference is denied, logged and alerted.
select test.ok(not gov.ai_policy_check((select v::uuid from ids where k = 'tenant'), 'assurance.draft_chaser', 'message_supplier', '{"to":"Northbridge"}'),
  'test 1: an AI call to message a supplier without approval is denied');
select test.ok(exists (select 1 from gov.ai_tool_calls where tool = 'message_supplier' and not allowed and alert_opened)
               and exists (select 1 from gov.notifications where kind = 'ai_alert'), 'the denial is logged and an alert opens');
select test.ok(not gov.ai_policy_check((select v::uuid from ids where k = 'tenant'), 'delivery.pack_draft', 'accept_deliverable'), 'AI never accepts deliverables');
select test.ok(gov.ai_policy_check((select v::uuid from ids where k = 'tenant'), 'contract.extract', 'read_document'), 'a read tool for an enabled skill is allowed');
set role authenticated;
-- Test 3: an A05 version scoring 96% on key dates is blocked.
select test.login('00000000-0000-0000-0000-0000000000a1');
select test.ok(not gov.release_skill_version('contract.extract', '2.0.0', '{"key_dates_exact":0.96,"notice_periods_exact":0.99}'),
  'test 3: an A05 version at 96% on key dates is blocked from release');
select test.ok(gov.release_skill_version('contract.extract', '2.0.1', '{"key_dates_exact":0.985,"notice_periods_exact":0.99}'),
  'a version that meets every gate is released');
select test.ok((select released_version = '2.0.1' from gov.ai_skills where skill = 'contract.extract'), 'the released version is recorded');
-- Test 4: with the A05 kill switch on, extraction is off (the import shows manual entry).
select gov.set_skill_kill_switch('contract.extract', true);
select test.ok(not gov.ai_skill_enabled('contract.extract') and gov.ai_may_run((select v::uuid from ids where k = 'tenant'), 'contract.extract') = 'kill_switch',
  'test 4: the kill switch stops the skill');
select gov.set_skill_kill_switch('contract.extract', false);
select test.login('00000000-0000-0000-0000-00000000000b');
select test.expect_error($q$select gov.set_skill_kill_switch('contract.extract', true)$q$, 'Collabov staff');
-- Budget: background skills pause at 100%, user-requested ones go on to 110%.
reset role;
update gov.tenants set ai_budget_tokens = 1000 where id = (select v::uuid from ids where k = 'tenant');
insert into gov.ai_runs (tenant_id, skill, skill_version, status, input_tokens, output_tokens) values ((select v::uuid from ids where k = 'tenant'), 'x', '1', 'succeeded', 600, 450);
select test.ok(gov.ai_may_run((select v::uuid from ids where k = 'tenant'), 'delivery.link_suggest') = 'budget_paused'
               and gov.ai_may_run((select v::uuid from ids where k = 'tenant'), 'assistant.answer_with_citations') = 'ok',
  'at 105% background skills pause and user-requested reads continue');
update gov.ai_runs set output_tokens = 600 where skill = 'x';
select test.ok(gov.ai_may_run((select v::uuid from ids where k = 'tenant'), 'assistant.answer_with_citations') = 'budget_exhausted', 'at 120% user skills stop too');
delete from gov.ai_runs where skill = 'x';
update gov.tenants set ai_budget_tokens = 2000000 where id = (select v::uuid from ids where k = 'tenant');
set role authenticated;

-- ---------------------------------------------------------------------------
-- P1.20 Connectors
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000b');
select test.expect_error($q$insert into gov.connectors (tenant_id, kind) values ((select v::uuid from ids where k = 'tenant'), 'docusign')$q$, 'row-level security');
select test.login('00000000-0000-0000-0000-00000000000a');   -- alice, org admin
insert into gov.connectors (tenant_id, kind, status) values ((select v::uuid from ids where k = 'tenant'), 'docusign', 'active');
select test.ok((select status = 'selected' and scopes = array['signature', 'envelope:read'] from gov.connectors where kind = 'docusign'),
  'a new connector starts Selected with least-privilege scopes');
select test.expect_error($q$update gov.connectors set status = 'active' where kind = 'docusign'$q$, 'connector actions');
select test.expect_error($q$select gov.set_connector_status((select id from gov.connectors where kind = 'docusign'), 'active')$q$, 'cannot move');
select gov.set_connector_status((select id from gov.connectors where kind = 'docusign'), 'authorised');
select gov.set_connector_status((select id from gov.connectors where kind = 'docusign'), 'active');
insert into s7 values ('job', gov.enqueue_connector_job((select v::uuid from ids where k = 'tenant'), 'docusign', 'send_envelope', '{"document":"MSA v3"}', 'env-1')::text);
select test.ok(gov.enqueue_connector_job((select v::uuid from ids where k = 'tenant'), 'docusign', 'send_envelope', '{}', 'env-1')::text = (select v from s7 where k = 'job'),
  'a duplicate event with the same idempotency key is ignored');
reset role;
-- Test 1: DocuSign unavailable → step queued, pending, not done.
select gov.connector_job_result((select v::uuid from s7 where k = 'job'), false, 'HTTP 503', null, now());
select gov.connector_job_result((select v::uuid from s7 where k = 'job'), false, 'HTTP 503', null, now() + interval '2 minutes');
select test.ok((select status = 'active' from gov.connectors where kind = 'docusign'), 'two failures leave the connector active');
select gov.connector_job_result((select v::uuid from s7 where k = 'job'), false, 'HTTP 503', null, now() + interval '5 minutes');
select test.ok((select status = 'degraded' and consecutive_failures = 3 from gov.connectors where kind = 'docusign')
               and (select status = 'pending' and attempts = 3 and next_attempt_at > now() + interval '8 minutes' from gov.connector_jobs where id = (select v::uuid from s7 where k = 'job')),
  'test 1: after 3 failures the connector is Degraded and the step stays pending with backoff');
select test.ok(gov.connector_job_result((select v::uuid from s7 where k = 'job'), false, 'HTTP 503', null, now() + interval '25 hours') = 'needs_person',
  'after 24 hours of failing the job needs a person');
select test.ok(exists (select 1 from gov.tasks where source = 'connector' and user_id = '00000000-0000-0000-0000-00000000000a'),
  'after 24 hours a task asks a person to retry or proceed manually');
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
select gov.resolve_connector_job((select v::uuid from s7 where k = 'job'), 'retry');
reset role;
select gov.connector_job_result((select v::uuid from s7 where k = 'job'), true, null, '{"envelope":"abc"}');
select test.ok((select status = 'active' and consecutive_failures = 0 from gov.connectors where kind = 'docusign')
               and not exists (select 1 from gov.tasks where source = 'connector' and done_at is null),
  'a success restores the connector and closes the task');
set role authenticated;

-- Test 2: Jira revoked → earlier Jira evidence still visible, marked inaccessible.
select test.login('00000000-0000-0000-0000-00000000000a');
insert into gov.connectors (tenant_id, kind) values ((select v::uuid from ids where k = 'tenant'), 'jira');
select gov.set_connector_status((select id from gov.connectors where kind = 'jira'), 'authorised');
select gov.set_connector_status((select id from gov.connectors where kind = 'jira'), 'active');
insert into gov.evidence (tenant_id, engagement_id, title, evidence_type, source, source_ref, work_item_id)
values ((select v::uuid from ids where k = 'tenant'), (select id from gov.engagements where title = 'Managed IT services'), 'NB-101 closed', 'jira_issue', 'jira', 'NB-101',
        (select id from gov.work_items where engagement_id = (select id from gov.engagements where title = 'Managed IT services') limit 1));
select gov.set_connector_status((select id from gov.connectors where kind = 'jira'), 'revoked');
select test.ok((select inaccessible and source_ref = 'NB-101' and captured_at is not null from gov.evidence where title = 'NB-101 closed'),
  'test 2: after revoking Jira, earlier evidence stays visible with source ID and time, marked inaccessible');

-- Supplier list import: one bad row → nothing imported, row-level report.
select test.ok((select (r ->> 'imported')::int = 0 and jsonb_array_length(r -> 'errors') = 3 and r -> 'errors' @> '[{"row": 2, "field": "risk_tier"}, {"row": 3, "field": "contact_email"}]'
                from (select gov.import_suppliers((select v::uuid from ids where k = 'tenant'),
                  '[{"name":"Acme Print"},{"name":"X","risk_tier":"extreme"},{"name":"Delta Cloud","contact_email":"ops@delta"}]') r) z)
               and not exists (select 1 from gov.suppliers where name = 'Acme Print'),
  'a supplier file with bad rows imports nothing and lists the errors by row');
select test.ok((gov.import_suppliers((select v::uuid from ids where k = 'tenant'), '[{"name":"Acme Print","risk_tier":"low"},{"name":"Delta Cloud","contact_email":"ops@delta.example"}]') ->> 'imported')::int = 2,
  'a clean supplier file imports every row');

-- ---------------------------------------------------------------------------
-- P1.22 Search and 'ask your contracts' retrieval
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok(exists (select 1 from gov.search_contracts((select v::uuid from ids where k = 'tenant'), 'When does the initial term renew?') s
                         join gov.extracted_items i on i.id = s.item_id where i.clause_type = 'renewal'),
  'a member asking about renewal finds the cited renewal clause');
select test.ok(exists (select 1 from gov.search_documents((select v::uuid from ids where k = 'tenant'), 'master services')), 'documents are found by title');
select test.login('00000000-0000-0000-0000-00000000000d');   -- mallory, not a member
select test.ok(not exists (select 1 from gov.search_contracts((select v::uuid from ids where k = 'tenant'), 'When does the initial term renew?')),
  'test 1: a user without access finds nothing, so no accessible document answers');

reset role;
select test.ok((select count(distinct entity) >= 4 from gov.audit_events where entity in ('demands', 'demand_requirements', 'connectors', 'connector_jobs', 'ai_tool_calls')),
  'stage 7a records are audited');

\echo 'All stage 7a tests passed'
