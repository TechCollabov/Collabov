-- Stage 5a tests: suppliers (BYOV fast-track, screening, onboarding decisions),
-- engagements, structured SOWs and versions, work orders, mobilisation, access.
-- Users from earlier files: alice org admin · bob finance · carol vendor lead
-- · dan legal · erin vendor lead + contract manager · mallory outsider.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'rita@halden.example'),    -- risk and compliance
  ('00000000-0000-0000-0000-0000000000a2', 'owen@halden.example');    -- engagement owner
create temp table s5 (k text primary key, v text);
grant all on s5 to authenticated;
set role authenticated;

select test.login('00000000-0000-0000-0000-00000000000a');
insert into gov.memberships (tenant_id, user_id, role) select v::uuid, '00000000-0000-0000-0000-0000000000a1', 'risk_compliance' from ids where k = 'tenant';
insert into gov.memberships (tenant_id, user_id, role) select v::uuid, '00000000-0000-0000-0000-0000000000a2', 'engagement_owner' from ids where k = 'tenant';

-- ---------------------------------------------------------------------------
-- BYOV fast-track (P1.2 acceptance tests 1-3)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol, vendor lead
with s as (
  insert into gov.suppliers (tenant_id, name, company_number, domain, supplier_type, risk_tier, personal_data, relationship_since, contact_email)
  select v::uuid, 'Northbridge IT Services Ltd', '08123456', 'https://www.northbridge-it.example', 'msp', 'high', true, '2023-04-01', 'Ops@Northbridge-IT.example'
  from ids where k = 'tenant' returning id
) insert into s5 select 'nb', id::text from s;
select test.ok((select status = 'active' and fast_track and participation = 'non_participating' and domain = 'northbridge-it.example'
                from gov.suppliers where id = (select v::uuid from s5 where k = 'nb')),
               'an existing supplier goes straight to active, non-participating');
select test.ok((select due_date = current_date + 60 and status = 'open' from gov.onboarding_items
                where supplier_id = (select v::uuid from s5 where k = 'nb') and code = 'insurance'),
               'its outstanding insurance certificate is a condition due in 60 days, not a blocker');
select test.ok((select count(*) >= 6 from gov.onboarding_items where supplier_id = (select v::uuid from s5 where k = 'nb')),
               'high-risk MSP with personal data gets DPA, sub-processors, security, certifications and continuity items');
reset role;
select test.ok((select count(*) = 0 from gov.email_outbox where to_email like '%northbridge%'), 'the supplier receives nothing');
set role authenticated;

-- Duplicates by company number, VAT or domain are proposed.
select test.ok((select matched_on = 'company number' from gov.find_duplicate_suppliers((select v::uuid from ids where k = 'tenant'), '08123456', null, null)),
               'duplicate found by company number');
select test.ok((select count(*) = 1 from gov.find_duplicate_suppliers((select v::uuid from ids where k = 'tenant'), null, null, 'northbridge-it.example')),
               'duplicate found by domain');

-- Status changes only through the actions.
select test.expect_error(format($q$update gov.suppliers set status = 'rejected' where id = %L$q$, (select v from s5 where k = 'nb')), 'onboarding and screening actions');

-- Screening possible match suspends the fast-track until RC clears it.
select test.expect_error(format($q$select gov.record_screening(%L, 'clear')$q$, (select v from s5 where k = 'nb')), 'Only risk and compliance');
select test.login('00000000-0000-0000-0000-0000000000a1');
select gov.record_screening((select v::uuid from s5 where k = 'nb'), 'possible_match', 'Director name similar to a sanctions entry');
select test.ok((select status = 'onboarding' from gov.suppliers where id = (select v::uuid from s5 where k = 'nb')), 'a possible match blocks the fast-track');
select test.ok((select count(*) = 1 from gov.exceptions where kind = 'screening_match' and status = 'detected'), 'a screening exception is raised');
select test.login('00000000-0000-0000-0000-00000000000c');
select test.expect_error(format($q$select gov.decide_onboarding(%L, 'conditional', 'ok')$q$, (select v from s5 where k = 'nb')), 'Screening must be clear');
select test.login('00000000-0000-0000-0000-0000000000a1');
select test.expect_error(format($q$select gov.record_screening(%L, 'cleared')$q$, (select v from s5 where k = 'nb')), 'reason');
select gov.record_screening((select v::uuid from s5 where k = 'nb'), 'cleared', 'Different date of birth and nationality');
select test.ok((select status = 'active' and screening_status = 'cleared' from gov.suppliers where id = (select v::uuid from s5 where k = 'nb')),
               'once RC clears it, the fast-tracked supplier is active again');
select test.ok((select status = 'closed' from gov.exceptions where kind = 'screening_match'), 'the screening exception closes');

-- ---------------------------------------------------------------------------
-- New supplier onboarding (P1.9)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000c');
with s as (
  insert into gov.suppliers (tenant_id, name, supplier_type, risk_tier) select v::uuid, 'Pixel Forge Ltd', 'agency', 'low' from ids where k = 'tenant' returning id
) insert into s5 select 'pf', id::text from s;
select test.ok((select status = 'onboarding' and not fast_track from gov.suppliers where id = (select v::uuid from s5 where k = 'pf')), 'a new supplier starts in onboarding');
select test.ok((select count(*) = 0 from gov.onboarding_items where supplier_id = (select v::uuid from s5 where k = 'pf') and code = 'security_q'),
               'a low-risk supplier skips the security questionnaire');
select test.login('00000000-0000-0000-0000-0000000000a1');
select gov.record_screening((select v::uuid from s5 where k = 'pf'), 'clear');
select test.login('00000000-0000-0000-0000-00000000000c');
select test.expect_error(format($q$select gov.decide_onboarding(%L, 'approved')$q$, (select v from s5 where k = 'pf')), 'mandatory checklist items are still open');

-- Conditional approval: insurance due Fri 15 Jan 2027; still open on Mon 18 Jan → exception.
update gov.onboarding_items set status = 'accepted' where supplier_id = (select v::uuid from s5 where k = 'pf') and code <> 'insurance';
update gov.onboarding_items set due_date = '2027-01-15' where supplier_id = (select v::uuid from s5 where k = 'pf') and code = 'insurance';
select gov.decide_onboarding((select v::uuid from s5 where k = 'pf'), 'conditional', 'Insurance certificate to follow');
select test.ok((select status = 'conditional' from gov.suppliers where id = (select v::uuid from s5 where k = 'pf')), 'conditional approval');
reset role;
select test.ok((gov.run_daily_suppliers('2027-01-15') ->> 'conditions_overdue')::int = 0, 'not overdue on the due date');
select test.ok((gov.run_daily_suppliers('2027-01-18') ->> 'conditions_overdue')::int = 1, 'overdue on Monday 18 Jan, the next business day');
select test.ok((select severity = 'high' from gov.exceptions where kind = 'obligation_overdue' and title like 'Pixel Forge%'), 'obligation_overdue exception raised');
set role authenticated;

-- Expired evidence is not accepted.
select test.login('00000000-0000-0000-0000-00000000000c');
update gov.onboarding_items set status = 'accepted', expires_on = '2024-01-01' where supplier_id = (select v::uuid from s5 where k = 'pf') and code = 'insurance';
select test.ok((select status = 'expired' from gov.onboarding_items where supplier_id = (select v::uuid from s5 where k = 'pf') and code = 'insurance'),
               'an expired certificate is flagged expired, not accepted');

-- A rejected supplier's draft engagement is cancelled and its owner told.
with s as (
  insert into gov.suppliers (tenant_id, name, supplier_type) select v::uuid, 'Shady Systems', 'contractor' from ids where k = 'tenant' returning id
) insert into s5 select 'shady', id::text from s;
insert into gov.engagements (tenant_id, title, supplier_id, owner_user)
select (select v::uuid from ids where k = 'tenant'), 'Shady pilot', (select v::uuid from s5 where k = 'shady'), '00000000-0000-0000-0000-0000000000a2';
select test.expect_error(format($q$select gov.decide_onboarding(%L, 'rejected')$q$, (select v from s5 where k = 'shady')), 'reason');
select gov.decide_onboarding((select v::uuid from s5 where k = 'shady'), 'rejected', 'Failed references');
select test.ok((select status = 'cancelled' from gov.engagements where title = 'Shady pilot'), 'the draft engagement is cancelled');
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.ok((select count(*) = 1 from gov.notifications where kind = 'supplier_rejected'), 'the engagement owner is notified');
select test.expect_error(format($q$insert into gov.engagements (tenant_id, title, supplier_id) values (%L, 'Again', %L)$q$,
  (select v from ids where k = 'tenant'), (select v from s5 where k = 'shady')), 'rejected in onboarding');

-- ---------------------------------------------------------------------------
-- Engagements and SOWs (P1.8)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000c');
with e as (
  insert into gov.engagements (tenant_id, title, supplier_id, owner_user, existing, engagement_type)
  select (select v::uuid from ids where k = 'tenant'), 'Managed IT services', (select v::uuid from s5 where k = 'nb'), '00000000-0000-0000-0000-0000000000a2', true, 'managed_service'
  returning id
) insert into s5 select 'eng_nb', id::text from e;
select test.ok((select status = 'active' and readiness = 'ready' and readiness_reason = 'Existing engagement' and ref like 'EN-%'
                from gov.engagements where id = (select v::uuid from s5 where k = 'eng_nb')),
               'a BYOV engagement is created ready, with no mobilisation plan required');
select test.expect_error(format($q$update gov.engagements set readiness = 'blocked' where id = %L$q$, (select v from s5 where k = 'eng_nb')), 'engagement actions');

insert into s5 select 'v1', gov.new_sow_version((select v::uuid from s5 where k = 'eng_nb'));
update gov.sow_versions set objective = 'Run end-user IT and infrastructure' where id = (select v::uuid from s5 where k = 'v1');
select test.expect_error(format($q$insert into gov.sow_lines (tenant_id, sow_version_id, ref, line_type, title, amount) values (%L, %L, 'D1', 'deliverable', 'Runbook', 5000)$q$,
  (select v from ids where k = 'tenant'), (select v from s5 where k = 'v1')), 'sow_line_acceptance');
insert into gov.sow_lines (tenant_id, sow_version_id, ref, line_type, title, amount, acceptance_criteria)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s5 where k = 'v1'), 'D1', 'deliverable', 'Runbook', 5000, 'Reviewed and signed off by the service owner';
insert into gov.sow_lines (tenant_id, sow_version_id, ref, line_type, title, price_basis, rate, unit, quantity, depends_on)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s5 where k = 'v1'), 'S1', 'service', 'Service desk', 'unit', 12000, 'month', 12,
       array[(select id from gov.sow_lines where ref = 'D1')];
select test.expect_error($q$update gov.sow_lines set depends_on = array[(select id from gov.sow_lines where ref = 'S1')] where ref = 'D1'$q$, 'cycle');
select test.expect_error($q$update gov.sow_lines set depends_on = array[id] where ref = 'D1'$q$, 'itself');

-- Submit for approval: £149,000 is band B (vendor lead, then finance).
insert into s5 select 'req1', gov.submit_sow((select v::uuid from s5 where k = 'v1'));
select test.ok((select status = 'submitted' from gov.sow_versions where id = (select v::uuid from s5 where k = 'v1')), 'the SOW is submitted');
select test.ok((select amount = 149000 and band_code = 'B' and payload -> 'lines' -> 0 ->> 'ref' = 'D1' from gov.approval_requests where id = (select v::uuid from s5 where k = 'req1')),
               'the approval covers the exact lines and total');
select test.expect_error($q$update gov.sow_lines set amount = 6000 where ref = 'D1'$q$, 'start a new version');
select test.login('00000000-0000-0000-0000-0000000000f1');   -- erin, vendor lead
select gov.decide_approval((select v::uuid from s5 where k = 'req1'), 'approved', (select payload_hash from gov.approval_requests where id = (select v::uuid from s5 where k = 'req1')));
select test.login('00000000-0000-0000-0000-00000000000b');   -- bob, finance
select gov.decide_approval((select v::uuid from s5 where k = 'req1'), 'approved', (select payload_hash from gov.approval_requests where id = (select v::uuid from s5 where k = 'req1')));
select test.ok((select status = 'approved' and approved_at is not null from gov.sow_versions where id = (select v::uuid from s5 where k = 'v1')), 'approval makes SOW v1 approved');

-- Work orders: within the remaining SOW value, and not started before supplier acceptance.
select test.login('00000000-0000-0000-0000-00000000000c');
insert into gov.work_orders (tenant_id, engagement_id, sow_version_id, ref, title, value)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s5 where k = 'eng_nb'), (select v::uuid from s5 where k = 'v1'), 'WO-1', 'Year 1 service', 140000;
select test.expect_error(format($q$insert into gov.work_orders (tenant_id, engagement_id, sow_version_id, ref, title, value) values (%L, %L, %L, 'WO-2', 'Extra', 10000)$q$,
  (select v from ids where k = 'tenant'), (select v from s5 where k = 'eng_nb'), (select v from s5 where k = 'v1')), 'more than the SOW value remaining');
select test.expect_error($q$update gov.work_orders set status = 'started' where ref = 'WO-1'$q$, 'before the supplier accepts');
update gov.work_orders set status = 'accepted' where ref = 'WO-1';
update gov.work_orders set status = 'started' where ref = 'WO-1';
select test.ok((select status = 'started' and supplier_accepted_at is not null from gov.work_orders where ref = 'WO-1'), 'a work order starts after acceptance');

-- A new version copies the lines and supersedes v1 once approved; v1 keeps its lines.
insert into s5 select 'v2', gov.new_sow_version((select v::uuid from s5 where k = 'eng_nb'));
select test.ok((select version = 2 and status = 'draft' from gov.sow_versions where id = (select v::uuid from s5 where k = 'v2')), 'version 2 starts as a draft');
select test.ok((select count(*) = 2 from gov.sow_lines where sow_version_id = (select v::uuid from s5 where k = 'v2')), 'v2 copies the lines');
select test.ok((select depends_on = array[(select id from gov.sow_lines where sow_version_id = (select v::uuid from s5 where k = 'v2') and ref = 'D1')]
                from gov.sow_lines where sow_version_id = (select v::uuid from s5 where k = 'v2') and ref = 'S1'), 'dependencies point at the v2 lines');
update gov.sow_lines set quantity = 24 where sow_version_id = (select v::uuid from s5 where k = 'v2') and ref = 'S1';
insert into s5 select 'req2', gov.submit_sow((select v::uuid from s5 where k = 'v2'));
select test.login('00000000-0000-0000-0000-0000000000f1');
select gov.decide_approval((select v::uuid from s5 where k = 'req2'), 'approved', (select payload_hash from gov.approval_requests where id = (select v::uuid from s5 where k = 'req2')));
select test.ok((select band_code = 'C' from gov.approval_requests where id = (select v::uuid from s5 where k = 'req2')), '£293,000 is band C');
select test.login('00000000-0000-0000-0000-00000000000b');   -- bob, finance
select gov.decide_approval((select v::uuid from s5 where k = 'req2'), 'approved', (select payload_hash from gov.approval_requests where id = (select v::uuid from s5 where k = 'req2')));
select test.ok((select status = 'approved' from gov.sow_versions where id = (select v::uuid from s5 where k = 'v1')), 'v1 stays approved until v2 is fully approved');
select test.login('00000000-0000-0000-0000-00000000000a');   -- alice, org admin
select gov.decide_approval((select v::uuid from s5 where k = 'req2'), 'approved', (select payload_hash from gov.approval_requests where id = (select v::uuid from s5 where k = 'req2')));
select test.ok((select status = 'superseded' from gov.sow_versions where id = (select v::uuid from s5 where k = 'v1')), 'v1 is superseded by v2');
select test.ok((select quantity = 12 from gov.sow_lines where sow_version_id = (select v::uuid from s5 where k = 'v1') and ref = 'S1'), 'v1 keeps what it said');

-- Only legal marks a SOW executed.
select test.login('00000000-0000-0000-0000-00000000000c');
select test.expect_error(format($q$update gov.sow_versions set executed = true where id = %L$q$, (select v from s5 where k = 'v2')), 'Only legal');

-- ---------------------------------------------------------------------------
-- Mobilisation and go-live (P1.10)
-- ---------------------------------------------------------------------------
with e as (
  insert into gov.engagements (tenant_id, title, supplier_id, owner_user, go_live_date)
  select (select v::uuid from ids where k = 'tenant'), 'Azure landing zone', (select v::uuid from s5 where k = 'pf'), '00000000-0000-0000-0000-0000000000a2', '2027-02-01'
  returning id
) insert into s5 select 'eng_az', id::text from e;
select test.ok((select status = 'draft' and readiness = 'not_started' from gov.engagements where id = (select v::uuid from s5 where k = 'eng_az')), 'a new engagement starts not started');
insert into gov.mobilisation_actions (tenant_id, engagement_id, title, owner_user, due_date, mandatory)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s5 where k = 'eng_az'), 'Action ' || g, '00000000-0000-0000-0000-0000000000a2',
       current_date + 10, true
from generate_series(1, 12) g;
select test.ok((select status = 'mobilising' and readiness = 'in_progress' from gov.engagements where id = (select v::uuid from s5 where k = 'eng_az')), 'with a plan it is mobilising');
update gov.mobilisation_actions set status = 'done' where engagement_id = (select v::uuid from s5 where k = 'eng_az') and title <> 'Action 7';
select test.expect_error(format($q$select gov.request_go_live(%L)$q$, (select v from s5 where k = 'eng_az')), 'Mandatory actions still open: Action 7');
select test.expect_error(format($q$insert into gov.mobilisation_actions (tenant_id, engagement_id, title, due_date) values (%L, %L, 'No owner', current_date)$q$,
  (select v from ids where k = 'tenant'), (select v from s5 where k = 'eng_az')), 'owner');

-- Overdue by 5 business days → blocked and the owner is told.
reset role;
update gov.mobilisation_actions set due_date = current_date - 10 where title = 'Action 7';
set role authenticated;
select test.ok((select readiness = 'blocked' from gov.engagements where id = (select v::uuid from s5 where k = 'eng_az')), 'a mandatory action 5+ business days overdue blocks readiness');
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.ok((select count(*) >= 1 from gov.notifications where kind = 'mobilisation_blocked'), 'the engagement owner is notified');
update gov.mobilisation_actions set status = 'done' where title = 'Action 7';
select test.ok((select readiness = 'ready' from gov.engagements where id = (select v::uuid from s5 where k = 'eng_az')), 'all mandatory actions done: ready');

-- Go-live needs the engagement owner then a vendor lead.
select test.login('00000000-0000-0000-0000-00000000000c');
insert into s5 select 'golive', gov.request_go_live((select v::uuid from s5 where k = 'eng_az'));
select test.ok((select approver_role = 'engagement_owner' and levels = array['engagement_owner', 'vendor_lead']::gov.member_role[]
                from gov.approval_requests where id = (select v::uuid from s5 where k = 'golive')), 'go-live routes to the engagement owner, then a vendor lead');
select test.login('00000000-0000-0000-0000-0000000000a2');
select gov.decide_approval((select v::uuid from s5 where k = 'golive'), 'approved', (select payload_hash from gov.approval_requests where id = (select v::uuid from s5 where k = 'golive')));
select test.login('00000000-0000-0000-0000-0000000000f1');
select gov.decide_approval((select v::uuid from s5 where k = 'golive'), 'approved', (select payload_hash from gov.approval_requests where id = (select v::uuid from s5 where k = 'golive')));
select test.ok((select status = 'active' from gov.engagements where id = (select v::uuid from s5 where k = 'eng_az')), 'approved go-live makes the engagement active');

-- Access grants: system owner confirms; provisioned 1 Dec 2026 → review 1 Mar 2027.
select test.login('00000000-0000-0000-0000-00000000000c');
insert into gov.access_grants (tenant_id, engagement_id, person_name, system_name, system_owner)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s5 where k = 'eng_az'), 'Sam Patel', 'Azure portal', '00000000-0000-0000-0000-0000000000a2';
select test.expect_error($q$update gov.access_grants set status = 'approved' where person_name = 'Sam Patel'$q$, 'Only the system owner');
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.expect_error($q$update gov.access_grants set status = 'provisioned' where person_name = 'Sam Patel'$q$, 'requested → approved → provisioned');
update gov.access_grants set status = 'approved' where person_name = 'Sam Patel';
update gov.access_grants set status = 'provisioned', provisioned_on = '2026-12-01' where person_name = 'Sam Patel';
select test.ok((select review_due = '2027-03-01' from gov.access_grants where person_name = 'Sam Patel'), 'access provisioned 1 Dec 2026 is reviewed on 1 Mar 2027');

-- Outsiders see nothing.
select test.login('00000000-0000-0000-0000-00000000000d');
select test.ok((select count(*) = 0 from gov.suppliers) and (select count(*) = 0 from gov.engagements) and (select count(*) = 0 from gov.sow_lines),
               'outsiders see no suppliers, engagements or SOW lines');

select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok(gov.verify_audit_chain((select v::uuid from ids where k = 'tenant')) is not null, 'audit chain still reports the stage 1 tampering');

\echo 'All stage 5a tests passed'
