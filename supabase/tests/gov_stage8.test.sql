-- Stage 8 tests: commitments and variance, service credits and snapshots,
-- change control, invoice validation and finance handoff, spend and value,
-- disputes.
-- Halden: alice OA · bob finance · carol VL · dan legal · erin VL+CM · owen EO.
-- Northbridge (supplier): sam SA. Lone Wolf (another supplier): b3.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
create temp table s8 (k text primary key, v text);
grant all on s8 to authenticated, anon;
create function test.v(p_k text) returns uuid language sql stable as $$ select v::uuid from s8 where k = p_k $$;
grant execute on function test.v(text) to authenticated, anon;

-- A second shared engagement with Northbridge: "Cloud migration", SOW v1 approved.
insert into s8 select 'tenant', v from ids where k = 'tenant';
insert into s8 select 'sup', id::text from gov.suppliers where name = 'Northbridge IT Services Ltd' and tenant_id = test.v('tenant');
insert into s8 select 'nb', id::text from gov.tenants where name = 'Northbridge IT Services Ltd' and kind = 'supplier';
insert into s8 select 'agr', id::text from gov.agreements where title = 'Northbridge MSA 2023';
set gov.deciding = 'on';
insert into gov.extracted_items (tenant_id, document_id, kind, clause_type, label, value, page, status, confidence)
select test.v('tenant'), d.id, 'rate_line', 'rate_card', 'Cloud engineer', '{"rate": 650, "unit": "day", "role": "Cloud engineer"}', 12, 'extracted', 0.97
from gov.documents d where d.agreement_id = test.v('agr') order by d.created_at limit 1;
update gov.extracted_items set status = 'active' where label = 'Cloud engineer';
set gov.deciding = 'off';
insert into s8 select 'rate', id::text from gov.extracted_items where label = 'Cloud engineer' and tenant_id = test.v('tenant');
select test.login('00000000-0000-0000-0000-0000000000a2');
set gov.deciding = 'on';
set gov.today = '2027-01-25';
-- Halden is a paying customer again (stage 7b left it read-only).
update gov.subscriptions set plan = 'growth', status = 'active', current_period_end = '2027-12-31', read_only_reason = null, grace_until = null
 where tenant_id = test.v('tenant');
insert into gov.engagements (tenant_id, ref, title, supplier_id, agreement_id, engagement_type, owner_user, currency, start_date, created_by)
values (test.v('tenant'), 'ENG-CM', 'Cloud migration', test.v('sup'), test.v('agr'), 'project', '00000000-0000-0000-0000-0000000000a2', 'GBP',
        '2027-01-04', '00000000-0000-0000-0000-00000000000a');
insert into s8 select 'eng', id::text from gov.engagements where title = 'Cloud migration';
update gov.engagements set status = 'active', shared_with_supplier = true where id = test.v('eng');
insert into gov.sow_versions (tenant_id, engagement_id, version, status, objective, cap_amount, created_by)
values (test.v('tenant'), test.v('eng'), 1, 'approved', 'Move the estate to the cloud', 60000, '00000000-0000-0000-0000-00000000000a');
insert into s8 select 'v1', id::text from gov.sow_versions where engagement_id = test.v('eng');
update gov.sow_versions set status = 'approved' where id = test.v('v1');
insert into gov.sow_lines (tenant_id, sow_version_id, ref, line_type, title, price_basis, amount, rate, unit, quantity, acceptance_criteria, planned_end) values
  (test.v('tenant'), test.v('v1'), 'M1', 'milestone', 'Landing zone live', 'fixed', 20000, null, null, null, 'Landing zone passes the security review', '2027-01-15'),
  (test.v('tenant'), test.v('v1'), 'D2', 'deliverable', 'Migration runbook', 'fixed', 5000, null, null, null, 'Runbook approved', '2027-01-29'),
  (test.v('tenant'), test.v('v1'), 'R1', 'role', 'Senior engineer', 'rate_line', null, 650, 'day', 40, null, '2027-03-31'),
  (test.v('tenant'), test.v('v1'), 'M2', 'milestone', 'First wave migrated', 'fixed', 15000, null, null, null, 'Wave one in production', '2027-02-26');
insert into s8 select lower(ref), id::text from gov.sow_lines where sow_version_id = test.v('v1');
-- Evidence under version 1 (it must stay on version 1 after a change executes).
insert into gov.evidence (tenant_id, engagement_id, sow_version_id, sow_line_id, title, submitted_by)
values (test.v('tenant'), test.v('eng'), test.v('v1'), test.v('d2'), 'Runbook draft v0.3', '00000000-0000-0000-0000-0000000000a2');
insert into s8 select 'ev', id::text from gov.evidence where title = 'Runbook draft v0.3';
update gov.evidence set review_status = 'accepted' where id = test.v('ev');
-- M1 accepted on Fri 22 Jan 2027 (baseline Fri 15 Jan).
insert into gov.acceptance_submissions (tenant_id, engagement_id, sow_version_id, sow_line_id, submitted_on)
values (test.v('tenant'), test.v('eng'), test.v('v1'), test.v('m1'), '2027-01-20');
update gov.acceptance_submissions set status = 'accepted', decided_at = '2027-01-22 10:00', decided_by = '00000000-0000-0000-0000-0000000000a2'
 where sow_line_id = test.v('m1');
set gov.deciding = 'off';
set role authenticated;

-- ---------------------------------------------------------------------------
-- P2.1 Commitments, variance and receipts
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000a2');   -- owen (EO)
select test.ok((select variance_days = 5 and rag = 'amber' and status = 'accepted' and cause = 'supplier' from gov.commitments(test.v('eng')) where ref = 'M1'),
  'test 1: baseline Fri 15 Jan, accepted Fri 22 Jan → +5 business days, amber');
-- D2: the customer owes a test environment by 20 Jan, provided 25 Jan (3 business days late); forecast 3 Feb.
select gov.update_commitment(test.v('d2'), '2027-02-03', '00000000-0000-0000-0000-0000000000a2', 'Confirm the cut-over window',
                             'Provide the test environment', '2027-01-20', '2027-01-25');
select test.ok((select customer_dependency_late_days = 3 and cause = 'customer_dependency' and variance_days = 3 from gov.commitments(test.v('eng')) where ref = 'D2'),
  'test 2: a customer dependency late by 3 business days labels the variance customer dependency');
select test.ok((select amount = 20000 and not partial from gov.receipts where sow_line_id = test.v('m1')),
  'test 3a: accepting the £20,000 milestone creates a £20,000 receipt');
select gov.flag_slippage(test.v('m2'), 'Wave one is waiting on the landing zone sign-off', '[{"kind":"work_item","title":"Firewall rules"}]', 'ai');
select test.ok((select status = 'on_track' and open_flags = 1 and forecast_date = '2027-02-26' from gov.commitments(test.v('eng')) where ref = 'M2'),
  'test 4: a slippage flag does not change the commitment''s status or dates');
select test.login('00000000-0000-0000-0000-0000000000b1');   -- sam (supplier)
select test.ok((select customer_dependency is null and next_decision is null from gov.commitments(test.v('eng')) where ref = 'D2'),
  'the supplier sees the commitment without the customer''s internal notes');
select test.ok((select count(*) = 0 from gov.slippage_flags where sow_line_id = test.v('m2')), 'the supplier does not see AI slippage flags');

-- ---------------------------------------------------------------------------
-- P2.2 Service credits and performance snapshots
-- ---------------------------------------------------------------------------
reset role;
set gov.deciding = 'on';
insert into gov.sla_definitions (tenant_id, engagement_id, metric_key, name, target, unit, credit_rule)
values (test.v('tenant'), test.v('eng'), 'availability', 'Platform availability', 99.5, '%',
        '{"monthly_charge": 20000, "step": 0.5, "percent_per_step": 5, "cap_percent": 15}');
insert into s8 select 'sla', id::text from gov.sla_definitions where engagement_id = test.v('eng') and metric_key = 'availability';
insert into gov.sla_measurements (tenant_id, engagement_id, definition_id, period_start, period_end, result, data_complete, outcome)
values (test.v('tenant'), test.v('eng'), test.v('sla'), '2026-12-01', '2026-12-31', 99.2, true, 'breached');
set gov.deciding = 'off';
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000b');   -- bob (finance)
insert into s8 select 'cc', id::text from gov.credit_claims where definition_id = test.v('sla');
select test.ok((select amount = 1000.00 and status = 'draft' and sent_at is null and (calc ->> 'steps')::int = 1 from gov.credit_claims where id = test.v('cc')),
  'test 1: 99.2% against 99.5%, 5% per 0.5% shortfall on £20,000 → £1,000.00 drafted, not sent');
select test.ok(gov.calc_credit('{"monthly_charge": 20000, "step": 0.5, "percent_per_step": 5, "cap_percent": 15}', 99.5, 97.0) ->> 'credit' = '3000.00'
               and (gov.calc_credit('{"monthly_charge": 20000, "step": 0.5, "percent_per_step": 5, "cap_percent": 15}', 99.5, 97.0) ->> 'cap_applied')::boolean,
  'a cap is applied after the calculation and shown');
select test.expect_error(format($q$update gov.credit_claims set amount = 5 where id = %L$q$, test.v('cc')), 'permission denied|credit claim actions');
select test.expect_error(format($q$select gov.mark_credit_sent(%L)$q$, test.v('cc')), 'only after approval');
select test.login('00000000-0000-0000-0000-0000000000b1');   -- sam cannot see a draft
select test.ok((select count(*) = 0 from gov.credit_claims where id = test.v('cc')), 'the supplier does not see a draft credit claim');
select test.login('00000000-0000-0000-0000-00000000000b');
insert into s8 select 'ccreq', gov.submit_credit_claim(test.v('cc'))::text;
select test.approve_chain(test.v('ccreq'));
select test.login('00000000-0000-0000-0000-00000000000b');
select gov.mark_credit_sent(test.v('cc'));
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select status = 'sent' from gov.credit_claims where id = test.v('cc')), 'after approval the claim is sent and the supplier sees it');

reset role;
select gov.build_snapshots('2027-01-01');
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000b3');   -- Lone Wolf, a prospect for Halden
select test.ok((select count(*) = 0 from gov.performance_snapshots where supplier_tenant_id = test.v('nb')),
  'test 2: a prospect sees no snapshot data');
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select count(*) >= 1 from gov.performance_snapshots where supplier_tenant_id = test.v('nb')),
  'the supplier sees its own snapshots');
select test.ok((select not (b ->> 'published')::boolean and b ->> 'message' = 'Not enough comparable suppliers yet' and b ? 'own'
                from (select gov.cohort_benchmark(test.v('nb'), '2027-01-01') b) x),
  'test 3: a cohort below 5 suppliers is not published; only the supplier''s own figures show');

-- ---------------------------------------------------------------------------
-- P2.3 Change control
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000a2');   -- owen raises a change
insert into gov.change_requests (engagement_id, title, description, reason)
values (test.v('eng'), 'Extend the senior engineer', 'Fifteen more days for wave two', 'Wave two is larger than planned');
insert into s8 select 'cr', id::text from gov.change_requests where title = 'Extend the senior engineer';
select test.ok((select ref like 'CR-%' and status = 'draft' and raised_side = 'customer' from gov.change_requests where id = test.v('cr')),
  'a customer-raised change starts as a draft');
insert into gov.change_lines (change_id, action, title, line_type, quantity, unit, rate_line_id)
values (test.v('cr'), 'add', 'Senior engineer (extension)', 'role', 15, 'day', test.v('rate'));
select test.ok((select (gov.assess_change(test.v('cr')) ->> 'cost_impact')::numeric = 9750.00), 'test 1a: 15 extra days at £650/day → £9,750.00');
select gov.submit_change(test.v('cr'));
select test.ok((select status = 'impact_assessment' and response_due = gov.add_business_days('2027-01-25', 5) from gov.change_requests where id = test.v('cr')),
  'submitting sends the change to the supplier with a 5 business-day response window');
select test.expect_error(format($q$select gov.request_change_approval(%L)$q$, test.v('cr')), 'supplier''s response');
select test.login('00000000-0000-0000-0000-0000000000b1');
select gov.respond_change(test.v('cr'), 'accepted', 'Agreed');
select test.login('00000000-0000-0000-0000-0000000000a2');
insert into s8 select 'crreq', gov.request_change_approval(test.v('cr'), 'CCN 4: extend the senior engineer by 15 days')::text;
select test.ok((select band_code = 'A' and amount = 9750 and entity = 'change_request' from gov.approval_requests where id = test.v('crreq')),
  'test 1b: the change routes to the DoA band for £9,750 (band A)');
select test.expect_error(format($q$update gov.change_requests set title = 'Changed' where id = %L$q$, test.v('cr')), 'awaiting approval');
select test.approve_chain(test.v('crreq'));
select test.login('00000000-0000-0000-0000-0000000000f1');   -- erin (CM)
select test.ok((select status = 'approved' from gov.change_requests where id = test.v('cr')), 'approval moves the change to approved');
select test.expect_error(format($q$select gov.execute_change(%L, '2027-02-01')$q$, test.v('cr')), 'only after signature');
insert into s8 select 'sigreq', gov.send_change_for_signature(test.v('cr'))::text;
select test.approve_chain(test.v('sigreq'));
select test.login('00000000-0000-0000-0000-0000000000f1');
insert into s8 select 'v2', gov.execute_change(test.v('cr'), '2027-02-01')::text;
select test.ok((select status = 'approved' and version = 2 from gov.sow_versions where id = test.v('v2'))
               and (select status = 'superseded' from gov.sow_versions where id = test.v('v1'))
               and (select count(*) = 5 from gov.sow_lines where sow_version_id = test.v('v2')),
  'executing the change makes a new approved SOW version with the added line');
select test.ok((select sow_version_id = test.v('v1') and sow_line_id = test.v('d2') from gov.evidence where id = test.v('ev')),
  'test 2: evidence created under SOW version 1 stays on version 1 after the change executes');

-- Retrospective change: work already done needs one more approval level.
select test.login('00000000-0000-0000-0000-0000000000a2');
insert into gov.change_requests (engagement_id, title, description, reason, retrospective)
values (test.v('eng'), 'Weekend cut-over already worked', 'Fifteen days worked over the holiday', 'Urgent cut-over', true);
insert into s8 select 'cr2', id::text from gov.change_requests where title = 'Weekend cut-over already worked';
insert into gov.change_lines (change_id, action, title, line_type, quantity, unit, rate) values (test.v('cr2'), 'add', 'Cut-over support', 'role', 15, 'day', 650);
select gov.submit_change(test.v('cr2'));
select test.login('00000000-0000-0000-0000-0000000000b1');
select gov.respond_change(test.v('cr2'), 'accepted', null);
select test.login('00000000-0000-0000-0000-0000000000a2');
insert into s8 select 'cr2req', gov.request_change_approval(test.v('cr2'))::text;
select test.ok((select band_code = 'B' and escalate_one_level from gov.approval_requests where id = test.v('cr2req')),
  'test 3: a retrospective change of £9,750 needs one extra approval level (band B)');

-- Detected change: 5 timesheet days on an assignment with no SOW line.
reset role;
set gov.deciding = 'on';
insert into gov.assignments (tenant_id, engagement_id, person_name, role, rate, rate_unit, start_date, status, created_side)
values (test.v('tenant'), test.v('eng'), 'Priya Shah', 'Network specialist', 700, 'day', '2027-01-11', 'active', 'supplier');
insert into s8 select 'asg', id::text from gov.assignments where person_name = 'Priya Shah' and engagement_id = test.v('eng');
insert into gov.timesheets (tenant_id, engagement_id, assignment_id, period_kind, period_start, period_end, status, created_side)
values (test.v('tenant'), test.v('eng'), test.v('asg'), 'weekly', '2027-01-11', '2027-01-17', 'draft', 'supplier');
set session_replication_role = replica;   -- past periods are locked to people; fixtures bypass the rule
insert into gov.timesheet_entries (tenant_id, timesheet_id, work_date, hours)
select test.v('tenant'), t.id, d, 8 from gov.timesheets t, generate_series('2027-01-11'::date, '2027-01-15', '1 day') d where t.assignment_id = test.v('asg');
set session_replication_role = origin;
update gov.timesheets set status = 'submitted' where assignment_id = test.v('asg');
set gov.deciding = 'off';
select gov.detect_changes('2027-01-25');
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.ok((select c.status = 'draft' and c.raised_side = 'rules' and c.retrospective and l.quantity = 5 and l.rate = 700
                from gov.change_requests c join gov.change_lines l on l.change_id = c.id where c.detection_key = 'ts:' || test.v('asg')),
  'test 4: 5 timesheet days against no SOW line appear as a draft change, not submitted');

-- ---------------------------------------------------------------------------
-- P2.4 Invoice validation and finance handoff
-- ---------------------------------------------------------------------------
-- Approved time for R1 (10 days in January) so the timesheet check has evidence.
reset role;
set gov.deciding = 'on';
insert into gov.assignments (tenant_id, engagement_id, person_name, role, sow_line_id, rate, rate_unit, start_date, status, created_side)
values (test.v('tenant'), test.v('eng'), 'Sam Jones', 'Senior engineer', test.v('r1'), 650, 'day', '2027-01-04', 'active', 'supplier');
insert into s8 select 'asg2', id::text from gov.assignments where person_name = 'Sam Jones' and engagement_id = test.v('eng');
insert into gov.timesheets (tenant_id, engagement_id, assignment_id, period_kind, period_start, period_end, status, created_side)
values (test.v('tenant'), test.v('eng'), test.v('asg2'), 'monthly', '2027-01-01', '2027-01-31', 'draft', 'supplier');
set session_replication_role = replica;
insert into gov.timesheet_entries (tenant_id, timesheet_id, work_date, hours)
select test.v('tenant'), t.id, d, 8 from gov.timesheets t, generate_series('2027-01-04'::date, '2027-01-15', '1 day') d
 where t.assignment_id = test.v('asg2') and extract(isodow from d) < 6;
set session_replication_role = origin;
update gov.timesheets set status = 'approved' where assignment_id = test.v('asg2');
set gov.deciding = 'off';
set role authenticated;

-- The supplier submits invoice NB-1001 through the portal: 6 lines.
select test.login('00000000-0000-0000-0000-0000000000b1');
insert into gov.invoices (tenant_id, supplier_id, engagement_id, invoice_number, invoice_date, currency, file_hash)
values (test.v('tenant'), test.v('sup'), test.v('eng'), 'NB-1001', '2027-01-29', 'GBP', 'hash-nb-1001');
insert into s8 select 'inv', id::text from gov.invoices where invoice_number = 'NB-1001';
select test.ok((select submitted_side = 'supplier' and source = 'portal' and status = 'received' and ref like 'IN-%' from gov.invoices where id = test.v('inv')),
  'a supplier invoice arrives through the portal');
insert into gov.invoice_lines (invoice_id, line_no, description, quantity, unit, unit_price, amount, tax_rate, sow_line_id, rate_line_id, period_start, period_end) values
  (test.v('inv'), 1, 'Senior engineer, January', 10, 'day', 680, 6800, 20, test.v('r1'), test.v('rate'), '2027-01-01', '2027-01-31'),
  (test.v('inv'), 2, 'Landing zone milestone', null, null, null, 22000, 20, test.v('m1'), null, null, null),
  (test.v('inv'), 3, 'Migration runbook', null, null, null, 5000, 20, test.v('d2'), null, null, null),
  (test.v('inv'), 4, 'Wave one milestone', null, null, null, 15000, 20, test.v('m2'), null, null, null),
  (test.v('inv'), 5, 'Travel', null, null, null, 360, 20, null, null, null, null),
  (test.v('inv'), 6, 'Licence uplift', null, null, null, 1200, 20, test.v('r1'), null, null, null);
select test.expect_error($q$insert into gov.invoices (tenant_id, supplier_id, engagement_id, invoice_number, invoice_date) values
  (test.v('tenant'), test.v('sup'), test.v('eng'), 'nb-1001', '2027-01-30')$q$, 'Duplicate invoice');
select test.login('00000000-0000-0000-0000-00000000000b');   -- bob (finance)
select test.expect_error($q$insert into gov.invoices (tenant_id, supplier_id, invoice_number, invoice_date, file_hash) values
  (test.v('tenant'), test.v('sup'), 'NB-1001-COPY', '2027-01-30', 'hash-nb-1001')$q$, 'same file');
select gov.check_invoice(test.v('inv'));
select test.ok((select result = 'exception' and c ->> 'status' = 'fail' and (c ->> 'variance')::numeric = 300.00 and c ->> 'citation' = 'Cloud engineer, page 12'
                       and c ->> 'rule_version' = 'v1'
                from gov.invoice_lines l, jsonb_array_elements(l.checks) c where l.invoice_id = test.v('inv') and l.line_no = 1 and c ->> 'check' = 'rate'),
  'test 1: 10 days at £680 against a £650 rate line fails the rate check by £300.00, citing the rate line');
select test.ok((select result = 'exception' and (c ->> 'variance')::numeric = 2000
                from gov.invoice_lines l, jsonb_array_elements(l.checks) c where l.invoice_id = test.v('inv') and l.line_no = 2 and c ->> 'check' = 'acceptance'),
  'P2.1 test 3b: a £22,000 line for the £20,000 receipted milestone fails the acceptance check by £2,000');
select test.ok((select result = 'insufficient_evidence' from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 4),
  'test 4: a line for a milestone not yet accepted shows insufficient evidence, not a pass');
select test.ok((select result = 'out_of_scope' and checks -> 0 ->> 'flag' = 'unmapped_line' from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 5),
  'an unmapped line is out of scope for automated comparison');
select test.ok((select c ->> 'status' = 'not_applicable' from gov.invoice_lines l, jsonb_array_elements(l.checks) c
                where l.invoice_id = test.v('inv') and l.line_no = 1 and c ->> 'check' = 'po'),
  'with no PO in use the PO check is not applicable, never a failure');
select test.ok((select count(*) = 10 from gov.invoice_lines l, jsonb_array_elements(l.checks) c where l.invoice_id = test.v('inv') and l.line_no = 3),
  'a mapped line runs all ten checks');
select test.expect_error(format($q$update gov.invoice_lines set decision = 'approved' where invoice_id = %L$q$, test.v('inv')), 'invoice line actions');
select test.expect_error(format($q$select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = %L and line_no = 1), 'approved')$q$, test.v('inv')),
  'say why you approve');
-- Six lines: four approved, one rejected, one held → partially approved.
select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 1), 'approved', 'Rate uplift agreed by email; credit to follow');
select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 2), 'approved', 'Receipt to be topped up');
select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 3), 'approved', 'Runbook accepted separately');
select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 6), 'approved', 'Licence uplift agreed');
select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 5), 'rejected', 'Travel is not rechargeable');
select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 4), 'held', 'Wave one not yet accepted');
select test.ok((select status = 'partially_approved' from gov.invoices where id = test.v('inv')), 'test 2a: 4 approved, 1 rejected, 1 held → header partially approved');
select test.login('00000000-0000-0000-0000-00000000000a');   -- alice asks; finance approves (no self-approval)
insert into s8 select 'fx1', (gov.request_finance_export(test.v('tenant'), 'xero', 'csv') ->> 'id');
select test.login('00000000-0000-0000-0000-00000000000b');
select test.ok((select cardinality(line_ids) = 4 and not duplicate and status = 'pending_approval' from gov.finance_exports where id = test.v('fx1')),
  'test 2b: only the 4 approved lines go into the export');
select test.expect_error(format($q$select gov.finance_export_rows(%L)$q$, test.v('fx1')), 'not been approved');
select test.approve_chain((select approval_request_id from gov.finance_exports where id = test.v('fx1')));
select test.login('00000000-0000-0000-0000-00000000000b');
select test.ok((select jsonb_array_length(r -> 'rows') = 4 and r -> 'rows' -> 0 ? 'ContactName' from (select gov.finance_export_rows(test.v('fx1')) r) x),
  'the approved export downloads in the Xero import layout');
insert into s8 select 'fx2', (gov.request_finance_export(test.v('tenant'), 'generic', 'csv',
  (select array_agg(id) from gov.invoice_lines where invoice_id = test.v('inv') and decision = 'approved')) ->> 'id');
select test.ok((select duplicate and status = 'awaiting_confirmation' and approval_request_id is null from gov.finance_exports where id = test.v('fx2')),
  'test 3a: a second export of the same lines is flagged duplicate');
select test.login('00000000-0000-0000-0000-0000000000a2');   -- owen (EO) cannot confirm
select test.expect_error(format($q$select gov.confirm_duplicate_export(%L)$q$, test.v('fx2')), 'Only finance');
select test.login('00000000-0000-0000-0000-00000000000b');
select gov.confirm_duplicate_export(test.v('fx2'));
select test.ok((select status = 'pending_approval' and duplicate_confirmed_by = '00000000-0000-0000-0000-00000000000b' from gov.finance_exports where id = test.v('fx2')),
  'test 3b: the duplicate export needs finance confirmation before approval');

-- Edge: a credit note is a reduction; a different currency is flagged for FA.
select test.login('00000000-0000-0000-0000-0000000000b1');
insert into gov.invoices (tenant_id, supplier_id, engagement_id, invoice_number, invoice_date, credit_note, credits_invoice_id)
values (test.v('tenant'), test.v('sup'), test.v('eng'), 'NB-CN-1', '2027-02-05', true, test.v('inv'));
insert into s8 select 'cn', id::text from gov.invoices where invoice_number = 'NB-CN-1';
insert into gov.invoice_lines (invoice_id, line_no, description, amount, tax_rate, credits_line_id)
values (test.v('cn'), 1, 'Credit for travel', 360, 20, (select id from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 5));
reset role;
insert into gov.fx_rates (currency, rate_date, gbp_per_unit, source) values ('EUR', '2027-01-29', 0.85, 'boe'), ('EUR', '2027-01-29', 0.86, 'ecb');
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000b');
insert into gov.invoices (tenant_id, supplier_id, engagement_id, invoice_number, invoice_date, currency)
values (test.v('tenant'), test.v('sup'), test.v('eng'), 'NB-EUR-7', '2027-01-29', 'EUR');
insert into s8 select 'eur', id::text from gov.invoices where invoice_number = 'NB-EUR-7';
insert into gov.invoice_lines (invoice_id, line_no, description, quantity, unit, unit_price, amount, tax_rate, sow_line_id)
values (test.v('eur'), 1, 'Senior engineer days', 2, 'day', 650, 1300, 20, test.v('r1'));
select gov.check_invoice(test.v('eur'));
select test.ok((select c ->> 'flag' = 'currency_differs' and c ->> 'detail' like '%1105.00%'
                from gov.invoice_lines l, jsonb_array_elements(l.checks) c where l.invoice_id = test.v('eur') and c ->> 'check' = 'fx'),
  'an invoice in another currency is converted at the invoice-date Bank of England rate and flagged for finance');
select test.ok(gov.fx_to(100, 'EUR', 'GBP', '2027-01-29') = 85.00, 'the Bank of England rate wins over the ECB fallback');

select test.ok((select (r ->> 'held_lines')::numeric = 15000 and (r ->> 'unclaimed_credits')::numeric = 0 from (select gov.money_at_risk(test.v('tenant')) r) x),
  'money at risk includes held lines');
reset role;
insert into gov.budgets (tenant_id, business_unit, period, amount) values (test.v('tenant'), 'Unassigned', '2027-01-01', 30000);
set role authenticated;
select test.ok((select spend = 35000 and variance = 5000 from gov.budget_variance(test.v('tenant'), '2027-01-01', '2027-01-31') where business_unit = 'Unassigned'),
  'budget variance per business unit and period');

-- ---------------------------------------------------------------------------
-- P2.5 Spend and value
-- ---------------------------------------------------------------------------
reset role;
-- £1.2m of governed spend and £0.3m to payees with no supplier record (a separate customer, for clean figures).
insert into s8 select 'pc', gov.create_tenant('Coverage Co', 'customer')::text
  from (select set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-00000000000b"}', false)) x;
set gov.deciding = 'on';
insert into gov.suppliers (tenant_id, name, country, status) values (test.v('pc'), 'Atlas Cloud Ltd', 'GB', 'active');
insert into gov.invoices (tenant_id, supplier_id, invoice_number, invoice_date, currency, created_by)
select test.v('pc'), id, 'AT-1', '2027-01-10', 'GBP', '00000000-0000-0000-0000-00000000000a' from gov.suppliers where tenant_id = test.v('pc');
insert into gov.invoice_lines (invoice_id, line_no, description, amount, decision, category)
select id, 1, 'Hosting 2027', 1200000, 'approved', 'Cloud hosting' from gov.invoices where tenant_id = test.v('pc');
insert into gov.payment_records (tenant_id, payee, amount, paid_on) values
  (test.v('pc'), 'Quickfix IT', 200000, '2027-01-15'), (test.v('pc'), 'Cable Guys', 100000, '2027-01-20');
set gov.deciding = 'off';
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000b');
select test.ok((select (c ->> 'coverage')::numeric = 0.8 and jsonb_array_length(c -> 'unmanaged_payees') = 2
                       and c -> 'unmanaged_payees' -> 0 ->> 'payee' = 'Quickfix IT'
                from (select gov.spend_coverage(test.v('pc'), '2027-01-01', '2027-12-31') c) x),
  'test 1: £1.2m governed and £0.3m to unregistered payees → coverage 80% with the payees listed');
select test.ok((select amount = 1200000 from gov.spend_view(test.v('pc'), '2027-01-01', '2027-12-31', 'category') where grp = 'Cloud hosting'),
  'the spend view groups approved lines by category');

-- Value entries on Halden: the £360 rejected travel line and its £360 credit note are the same money.
select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = test.v('cn') and line_no = 1), 'approved', 'Credit for the rejected travel line');
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol (VL) records value
insert into gov.value_entries (tenant_id, kind, amount, description, source_entity, source_id)
values (test.v('tenant'), 'leakage_recovered', 360, 'Travel rejected on NB-1001', 'invoice_line',
        (select id from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 5));
select test.expect_error($q$insert into gov.value_entries (tenant_id, kind, amount, description, source_entity, source_id)
  values (test.v('tenant'), 'leakage_recovered', 360, 'Credit note for travel', 'invoice_line',
          (select id from gov.invoice_lines where invoice_id = test.v('cn') and line_no = 1))$q$, 'already counted');
select test.ok(true, 'test 3: a rejected £360 line and the £360 credit note for it cannot both be counted');
insert into gov.value_entries (tenant_id, kind, amount, description, source_entity, source_id)
values (test.v('tenant'), 'credit', 1000, 'December availability credit', 'credit_claim', test.v('cc'));
select test.login('00000000-0000-0000-0000-00000000000b');
select test.ok((select (v ->> 'total')::numeric = 0 and (v ->> 'pending_validation')::int = 2 from (select gov.value_summary(test.v('tenant'), '2027-01-01', '2027-12-31') v) x),
  'test 2: value entries without finance validation are excluded from totals');
select gov.validate_value_entry((select id from gov.value_entries where description = 'Travel rejected on NB-1001'), true);
select gov.validate_value_entry((select id from gov.value_entries where description = 'December availability credit'), true);
select test.ok((select (v ->> 'leakage_recovered')::numeric = 360 and (v ->> 'credits_claimed')::numeric = 1000 and (v ->> 'credits_received')::numeric = 0
                from (select gov.value_summary(test.v('tenant'), '2027-01-01', '2027-12-31') v) x),
  'validated entries count; an unreceived credit counts as claimed');
select gov.mark_credit_received(test.v('cc'), 1000, '2027-02-10');
select test.ok((select (v ->> 'credits_received')::numeric = 1000 from (select gov.value_summary(test.v('tenant'), '2027-01-01', '2027-12-31') v) x),
  'the credit moves to received once matched');
select gov.suggest_line_category((select id from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 3), 'Professional services', 0.72);
select test.ok((select category is null and category_suggestion is null from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 3),
  'test 4: a categorisation at 0.72 confidence stays uncategorised');
select gov.suggest_line_category((select id from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 1), 'Professional services', 0.91);
select test.ok((select category is null and category_suggestion = 'Professional services' from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 1),
  'a confident suggestion waits for a person to accept it');
select test.login('00000000-0000-0000-0000-0000000000a2');   -- owen (EO) sees spend for his engagements only
select test.ok((select count(*) >= 1 from gov.spend_lines(test.v('tenant'), '2027-01-01', '2027-12-31'))
               and not exists (select 1 from gov.spend_lines(test.v('tenant'), '2027-01-01', '2027-12-31') where engagement is distinct from 'ENG-CM'),
  'an engagement owner sees spend for its engagements only');

-- ---------------------------------------------------------------------------
-- P2.6 Disputes
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000b1');   -- sam submits NB-1002
insert into gov.invoices (tenant_id, supplier_id, engagement_id, invoice_number, invoice_date)
values (test.v('tenant'), test.v('sup'), test.v('eng'), 'NB-1002', '2027-02-26');
insert into s8 select 'inv2', id::text from gov.invoices where invoice_number = 'NB-1002';
insert into gov.invoice_lines (invoice_id, line_no, description, amount, tax_rate, sow_line_id)
select test.v('inv2'), n, 'Service charge ' || n, 1000 * n, 20, test.v('d2') from generate_series(1, 5) n;
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol opens a dispute
insert into gov.disputes (tenant_id, engagement_id, title, statement)
values (test.v('tenant'), test.v('eng'), 'February charges for undelivered service', 'The supplier billed for service not provided.');
insert into s8 select 'ds', id::text from gov.disputes where engagement_id = test.v('eng');
select test.ok((select ref like 'DS-%' and stage = 'issue' and status = 'open' from gov.disputes where id = test.v('ds')), 'a dispute starts as an open issue');
select gov.hold_invoice_lines(test.v('ds'), (select array_agg(id) from gov.invoice_lines where invoice_id = test.v('inv2') and line_no in (4, 5)), 'Disputed service days');
select test.login('00000000-0000-0000-0000-00000000000b');
select gov.decide_invoice_line(id, 'approved', 'Runbook delivered; receipt pending') from gov.invoice_lines where invoice_id = test.v('inv2') and line_no <= 3;
select test.expect_error(format($q$select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = %L and line_no = 4), 'approved', 'x')$q$,
  test.v('inv2')), 'held by a dispute');
insert into s8 select 'fx3', (gov.request_finance_export(test.v('tenant'), 'generic', 'csv') ->> 'id');
select test.ok((select cardinality(line_ids) = 4 from gov.finance_exports where id = test.v('fx3'))
               and not exists (select 1 from gov.finance_exports x, gov.invoice_lines l where x.id = test.v('fx3') and l.id = any (x.line_ids) and l.invoice_id = test.v('inv2') and l.line_no > 3)
               and (select count(*) = 3 from gov.finance_exports x, gov.invoice_lines l where x.id = test.v('fx3') and l.id = any (x.line_ids) and l.invoice_id = test.v('inv2')),
  'test 1: 2 of 5 lines on hold → only the 3 others are exported');
select test.login('00000000-0000-0000-0000-00000000000c');
select test.expect_error(format($q$select gov.hold_invoice_lines(%L, array[(select id from gov.invoice_lines where invoice_id = %L and line_no = 1)], 'x')$q$,
  test.v('ds'), test.v('inv')), 'Request a credit note');
select gov.request_credit_note(test.v('ds'), (select id from gov.invoice_lines where invoice_id = test.v('inv') and line_no = 1), 'Rate above the card');
select test.expect_error(format($q$select gov.advance_dispute(%L, 'potential_breach', 'Service not delivered')$q$, test.v('ds')), 'next step after issue');
select gov.advance_dispute(test.v('ds'), 'allegation', 'Supplier told in the monthly review');
select test.expect_error(format($q$select gov.advance_dispute(%L, 'potential_breach', 'Service not delivered')$q$, test.v('ds')), 'needs the clause');
select test.ok(true, 'test 2: moving to potential breach without a clause is refused');
select gov.advance_dispute(test.v('ds'), 'potential_breach', 'Service not delivered', null, 'Schedule 2, clause 4.1');
select test.expect_error(format($q$select gov.advance_dispute(%L, 'evidenced_breach', 'We have the logs')$q$, test.v('ds')), 'needs linked evidence');
select gov.advance_dispute(test.v('ds'), 'evidenced_breach', 'Runbook shows the outage', null, null, array[test.v('ev')]);
select test.ok((select gov.advance_dispute(test.v('ds'), 'dispute', 'No resolution at the review') = 'pending_approval'), 'moving to dispute needs approval');
select test.ok((select levels = array['vendor_lead', 'legal']::gov.member_role[] from gov.approval_requests where id = (select pending_stage_request_id from gov.disputes where id = test.v('ds'))),
  'the dispute step needs a vendor lead and legal');
select test.approve_chain((select pending_stage_request_id from gov.disputes where id = test.v('ds')));
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok((select stage = 'dispute' from gov.disputes where id = test.v('ds')) and (select count(*) = 4 from gov.dispute_steps where dispute_id = test.v('ds') and kind = 'stage'),
  'each step records who, when and why');
select test.expect_error(format($q$update gov.dispute_steps set reason = 'edited' where dispute_id = %L$q$, test.v('ds')), 'cannot be changed|permission denied');

-- Notice: needs a notice address from the contract and approval.
select test.expect_error(format($q$select gov.request_dispute_notice(%L, 'Formal notice of dispute')$q$, test.v('ds')), 'no notice address');
reset role;
update gov.agreements set notice_address = 'Legal Department, Northbridge IT Services Ltd, 1 Dock Road, Leeds LS1 1AA', notice_method = 'recorded delivery'
 where id = test.v('agr');
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000c');
insert into s8 select 'nt', gov.request_dispute_notice(test.v('ds'), 'Formal notice of dispute under clause 4.1')::text;
select test.expect_error(format($q$select gov.record_notice_sent(%L, null, 'Posted')$q$, test.v('nt')), 'only after approval');
select test.ok(true, 'test 3: a notice cannot be sent without approval and a notice address from the contract');
select test.approve_chain((select approval_request_id from gov.dispute_notices where id = test.v('nt')));
select test.login('00000000-0000-0000-0000-00000000000c');
select gov.record_notice_sent(test.v('nt'), null, 'Recorded delivery ref RD123456789GB');
select test.ok((select status = 'sent' and notice_method = 'recorded delivery' from gov.dispute_notices where id = test.v('nt')), 'the sent notice keeps its proof');

-- Chronology and bundle.
select test.ok(gov.draft_chronology(test.v('ds')) >= 5, 'the chronology is drafted from records');
select test.expect_error(format($q$select gov.build_evidence_bundle(%L)$q$, test.v('ds')), 'Confirm the chronology');
select gov.confirm_chronology(test.v('ds'));
insert into s8 select 'bundle', (gov.build_evidence_bundle(test.v('ds')) ->> 'sha256');
select test.ok((select length(sha256) = 64 and sha256 = (select v from s8 where k = 'bundle') from gov.dispute_bundles where dispute_id = test.v('ds')),
  'the evidence bundle is stored with its SHA-256 hash');

-- Settlement with a £5,000 credit.
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select count(*) = 0 from gov.disputes), 'the supplier never sees the customer''s disputes');
select test.login('00000000-0000-0000-0000-00000000000c');
insert into s8 select 've', gov.settle_dispute(test.v('ds'), 'Supplier credits £5,000 against the March invoice', 5000)::text;
select test.ok((select status = 'pending_validation' and amount = 5000 and source_entity = 'dispute' and kind = 'leakage_recovered' from gov.value_entries where id = test.v('ve')),
  'test 4: a settled dispute with a £5,000 credit creates a value entry awaiting finance validation');
select test.ok((select count(*) = 2 and bool_and(decision = 'pending' and hold_dispute_id is null) from gov.invoice_lines where invoice_id = test.v('inv2') and line_no > 3),
  'settlement releases the holds');

-- An outsider and a supplier cannot reach any of this.
select test.login('00000000-0000-0000-0000-00000000000d');   -- mallory
select test.ok((select count(*) = 0 from gov.invoices) and (select count(*) = 0 from gov.change_requests) and (select count(*) = 0 from gov.value_entries),
  'an outsider sees no invoices, changes or value');
select test.expect_error(format($q$select gov.money_at_risk(%L)$q$, test.v('tenant')), 'not found');

reset role;
select test.ok((select (gov.run_daily_all('2027-02-01') ? 'changes_detected')), 'the daily job runs change detection');

\echo 'All stage 8 tests passed'
