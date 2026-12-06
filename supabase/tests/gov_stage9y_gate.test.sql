-- Phase 2 acceptance gate (spec: Phase 2 journeys, acceptance gate and metrics).
-- Items 1-6 build their own engagement so each result is traceable to inputs in
-- this file, including the ten golden invoice cases. Items 7-11 check
-- the end state of the journeys the stage 8 and 9 suites run in full.
-- Halden: alice OA · bob finance · owen EO · erin VL+CM. Northbridge: sam SA.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
select test.login(null);
create temp table g (k text primary key, v text);
grant all on g to authenticated, anon;
create function test.g(p_k text) returns uuid language sql stable as $$ select v::uuid from g where k = p_k $$;
grant execute on function test.g(text) to authenticated, anon;

insert into g select 'tenant', v from ids where k = 'tenant';
insert into g select 'sup', id::text from gov.suppliers where name = 'Northbridge IT Services Ltd' and tenant_id = test.g('tenant');
insert into g select 'agr', id::text from gov.agreements where title = 'Northbridge MSA 2023';
update gov.suppliers set country = 'GB' where id = test.g('sup');
select test.login('00000000-0000-0000-0000-0000000000a2');   -- fixtures are created as owen (EO)

-- ---------------------------------------------------------------------------
-- Fixture: "Gate programme" with Northbridge. SOW v1: a £10,000 milestone, a
-- £4,000 deliverable and 20 engineer days at £500.
-- ---------------------------------------------------------------------------
set gov.deciding = 'on';
insert into gov.engagements (tenant_id, ref, title, supplier_id, agreement_id, engagement_type, owner_user, currency, start_date, created_by)
values (test.g('tenant'), 'ENG-GATE', 'Gate programme', test.g('sup'), test.g('agr'), 'project', '00000000-0000-0000-0000-0000000000a2', 'GBP',
        '2027-01-04', '00000000-0000-0000-0000-00000000000a');
insert into g select 'eng', id::text from gov.engagements where ref = 'ENG-GATE';
update gov.engagements set status = 'active', shared_with_supplier = true where id = test.g('eng');
insert into gov.sow_versions (tenant_id, engagement_id, version, status, objective, created_by)
values (test.g('tenant'), test.g('eng'), 1, 'approved', 'Gate programme delivery', '00000000-0000-0000-0000-00000000000a');
insert into g select 'v1', id::text from gov.sow_versions where engagement_id = test.g('eng');
update gov.sow_versions set status = 'approved' where id = test.g('v1');
insert into gov.sow_lines (tenant_id, sow_version_id, ref, line_type, title, price_basis, amount, rate, unit, quantity, acceptance_criteria, planned_end) values
  (test.g('tenant'), test.g('v1'), 'G1', 'milestone', 'Design signed off', 'fixed', 10000, null, null, null, 'Design approved by the board', '2027-02-05'),
  (test.g('tenant'), test.g('v1'), 'G2', 'deliverable', 'Test strategy', 'fixed', 4000, null, null, null, 'Strategy approved', '2027-03-31'),
  (test.g('tenant'), test.g('v1'), 'GR', 'role', 'Engineer', 'rate_line', null, 500, 'day', 20, null, '2027-06-30');
insert into g select lower(ref), id::text from gov.sow_lines where sow_version_id = test.g('v1');
-- G1: evidence requested and accepted; accepted Fri 12 Feb against a Fri 5 Feb baseline.
insert into gov.evidence_requests (tenant_id, engagement_id, sow_line_id, description, due_date)
values (test.g('tenant'), test.g('eng'), test.g('g1'), 'Board minutes approving the design', '2027-02-05');
insert into gov.evidence (tenant_id, engagement_id, sow_version_id, sow_line_id, title, submitted_by)
values (test.g('tenant'), test.g('eng'), test.g('v1'), test.g('g1'), 'Board minutes 4 Feb', '00000000-0000-0000-0000-0000000000a2');
update gov.evidence set review_status = 'accepted' where title = 'Board minutes 4 Feb';
insert into gov.acceptance_submissions (tenant_id, engagement_id, sow_version_id, sow_line_id, submitted_on)
values (test.g('tenant'), test.g('eng'), test.g('v1'), test.g('g1'), '2027-02-10');
update gov.acceptance_submissions set status = 'accepted', decided_at = '2027-02-12 10:00', decided_by = '00000000-0000-0000-0000-0000000000a2'
 where sow_line_id = test.g('g1');
-- Five approved engineer days, 1-5 Feb 2027.
insert into gov.assignments (tenant_id, engagement_id, person_name, role, sow_line_id, rate, rate_unit, start_date, status, created_side)
values (test.g('tenant'), test.g('eng'), 'Ada Byrne', 'Engineer', test.g('gr'), 500, 'day', '2027-02-01', 'active', 'supplier');
insert into g select 'asg', id::text from gov.assignments where person_name = 'Ada Byrne' and engagement_id = test.g('eng');
insert into gov.timesheets (tenant_id, engagement_id, assignment_id, period_kind, period_start, period_end, status, created_side)
values (test.g('tenant'), test.g('eng'), test.g('asg'), 'weekly', '2027-02-01', '2027-02-07', 'draft', 'supplier');
set session_replication_role = replica;   -- past periods are locked to people; fixtures bypass the rule
insert into gov.timesheet_entries (tenant_id, timesheet_id, work_date, hours)
select test.g('tenant'), t.id, d, 8 from gov.timesheets t, generate_series('2027-02-01'::date, '2027-02-05', '1 day') d where t.assignment_id = test.g('asg');
set session_replication_role = origin;
update gov.timesheets set status = 'approved' where assignment_id = test.g('asg');
-- An availability SLA with a 5%-per-0.5% credit; January breached.
insert into gov.sla_definitions (tenant_id, engagement_id, metric_key, name, target, unit, credit_rule)
values (test.g('tenant'), test.g('eng'), 'availability', 'Service availability', 99.5, '%',
        '{"monthly_charge": 8000, "step": 0.5, "percent_per_step": 5, "cap_percent": 15}');
insert into g select 'sla', id::text from gov.sla_definitions where engagement_id = test.g('eng');
insert into gov.sla_measurements (tenant_id, engagement_id, definition_id, period_start, period_end, result, data_complete, outcome)
values (test.g('tenant'), test.g('eng'), test.g('sla'), '2027-01-01', '2027-01-31', 98.9, true, 'breached');
set gov.deciding = 'off';

-- ---------------------------------------------------------------------------
-- Gate 1: a commitment shows baseline, evidence, approved changes and variance.
-- ---------------------------------------------------------------------------
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000a2');   -- owen (EO)
select test.ok((select baseline_date = '2027-02-05' and actual_date = '2027-02-12' and status = 'accepted' and variance_days = 5
                       and evidence_requested = 1 and evidence_accepted = 1 and receipted = 10000 and not baseline_changed
                from gov.commitments(test.g('eng')) where ref = 'G1'),
  'gate 1: G1 shows its 5 Feb baseline, 12 Feb acceptance (+5 business days), 1 of 1 evidence and a £10,000 receipt');

-- ---------------------------------------------------------------------------
-- Gate 3: credits are reproducible and only drafted.
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000b');   -- bob (finance)
insert into g select 'cc', id::text from gov.credit_claims where definition_id = test.g('sla');
select test.ok((select amount = 800.00 and status = 'draft' and sent_at is null from gov.credit_claims where id = test.g('cc')),
  'gate 3a: 98.9% against 99.5% is 0.6% short, two started 0.5% steps: 10% of £8,000 = £800.00, drafted and not sent');
select test.ok(gov.calc_credit('{"monthly_charge": 8000, "step": 0.5, "percent_per_step": 5, "cap_percent": 15}', 99.5, 98.9)
               = gov.calc_credit('{"monthly_charge": 8000, "step": 0.5, "percent_per_step": 5, "cap_percent": 15}', 99.5, 98.9),
  'gate 3b: the same inputs always give the same credit');
select test.expect_error(format($q$select gov.mark_credit_sent(%L)$q$, test.g('cc')), 'only after approval');
select test.login('00000000-0000-0000-0000-0000000000b1');   -- sam
select test.ok((select count(*) = 0 from gov.credit_claims where id = test.g('cc')), 'gate 3c: the supplier sees nothing until the claim is approved and sent');

-- ---------------------------------------------------------------------------
-- Gate 5: the golden invoice cases. Invoice GATE-1 from Northbridge.
-- ---------------------------------------------------------------------------
insert into gov.invoices (tenant_id, supplier_id, engagement_id, invoice_number, invoice_date, currency, file_hash)
values (test.g('tenant'), test.g('sup'), test.g('eng'), 'GATE-1', '2027-02-26', 'GBP', 'hash-gate-1');
insert into g select 'inv', id::text from gov.invoices where invoice_number = 'GATE-1';
insert into gov.invoice_lines (invoice_id, line_no, description, quantity, unit, unit_price, amount, tax_rate, sow_line_id, period_start, period_end) values
  (test.g('inv'), 1, 'Design milestone', null, null, null, 10000, 20, test.g('g1'), null, null),                                 -- exact match (fixed)
  (test.g('inv'), 2, 'Engineer, week 1', 5, 'day', 500, 2500, 20, test.g('gr'), '2027-02-01', '2027-02-07'),                     -- exact match (time)
  (test.g('inv'), 3, 'Engineer, week 1 overtime rate', 1, 'day', 550, 550, 20, test.g('gr'), '2027-02-01', '2027-02-07'),        -- rate mismatch
  (test.g('inv'), 4, 'Engineer, February', 25, 'day', 500, 12500, 20, test.g('gr'), '2027-02-01', '2027-02-28'),                 -- quantity mismatch
  (test.g('inv'), 5, 'Engineer, March', 3, 'day', 500, 1500, 20, test.g('gr'), '2027-03-01', '2027-03-31'),                      -- period mismatch
  (test.g('inv'), 6, 'Test strategy', null, null, null, 4000, 20, test.g('g2'), null, null);                                      -- insufficient evidence
-- Duplicate invoice: the same number (any case) from the same supplier is refused.
select test.expect_error($q$insert into gov.invoices (tenant_id, supplier_id, engagement_id, invoice_number, invoice_date) values
  (test.g('tenant'), test.g('sup'), test.g('eng'), 'gate-1', '2027-02-27')$q$, 'Duplicate invoice');
select test.ok(true, 'golden 5: a duplicate invoice number is refused on arrival');

select test.login('00000000-0000-0000-0000-00000000000b');   -- bob checks
select gov.check_invoice(test.g('inv'));
reset role;
create function test.ck(p_line int, p_check text) returns jsonb language sql stable as $$
  select c from gov.invoice_lines l, jsonb_array_elements(l.checks) c where l.invoice_id = test.g('inv') and l.line_no = p_line and c ->> 'check' = p_check $$;
grant execute on function test.ck(int, text) to authenticated;
create function test.res(p_line int) returns text language sql stable as $$
  select result from gov.invoice_lines where invoice_id = test.g('inv') and line_no = p_line $$;
grant execute on function test.res(int) to authenticated;
set role authenticated;

select test.ok(test.res(1) = 'matched' and test.ck(1, 'acceptance') ->> 'status' = 'pass', 'golden 1a: exact match on a fixed milestone within its receipt');
select test.ok(test.res(2) = 'matched' and test.ck(2, 'rate') ->> 'status' = 'pass' and test.ck(2, 'timesheet') ->> 'status' = 'pass',
  'golden 1b: exact match on time: 5 days at the £500 rate with 5 approved days');
select test.ok(test.res(3) = 'exception' and test.ck(3, 'rate') ->> 'status' = 'fail' and (test.ck(3, 'rate') ->> 'variance')::numeric = 50,
  'golden 2: rate mismatch, £550 against £500, a £50 variance');
select test.ok(test.res(4) = 'exception' and test.ck(4, 'quantity') ->> 'status' = 'fail', 'golden 3: quantity mismatch, 25 days against 20 on the SOW line');
select test.ok(test.res(5) = 'exception' and test.ck(5, 'timesheet') ->> 'flag' = 'period_mismatch',
  'golden 4: period mismatch, March billed while the approved time is in February');
select test.ok(test.res(6) = 'insufficient_evidence' and test.ck(6, 'acceptance') ->> 'status' = 'insufficient',
  'golden 8: insufficient evidence, a deliverable not yet accepted is neither passed nor failed');

-- Gate 6: every exception shows the comparison and the rule; nothing is approved by Collabov.
select test.ok((select bool_and(length(c ->> 'detail') > 0 and c ->> 'rule_version' = 'v2' and (c ->> 'status' <> 'fail' or length(c ->> 'detail') > 25))
                from gov.invoice_lines l, jsonb_array_elements(l.checks) c where l.invoice_id = test.g('inv')),
  'gate 6a: every check carries its comparison in words and the rule version');
select test.ok((select bool_and(c ? 'citation') from gov.invoice_lines l, jsonb_array_elements(l.checks) c
                where l.invoice_id = test.g('inv') and c ->> 'status' = 'fail' and c ->> 'check' in ('rate', 'quantity', 'timesheet', 'acceptance')),
  'gate 6b: each failed contract check cites its source');
select test.ok((select count(*) = 6 from gov.invoice_lines where invoice_id = test.g('inv') and decision = 'pending')
               and (select status not in ('approved', 'paid') from gov.invoices where id = test.g('inv')),
  'gate 6c: checking decides nothing: even matched lines wait for a person');
select test.ok(not exists (select 1 from pg_proc where pronamespace = 'gov'::regnamespace
                           and proname ~ '(pay_invoice|make_payment|initiate_payment|send_payment|disburse|transfer_funds|approve_invoice)')
               and not exists (select 1 from information_schema.columns where table_schema = 'gov' and column_name ~ '(iban|sort_code|bank_account|account_number|swift|bic)'),
  'gate 6d: nothing can approve a whole invoice or pay; no bank details are held (payment status is only recorded from finance)');

-- Decisions: approve the two exact matches, hold the insufficient line, reject the rest.
select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = test.g('inv') and line_no = 1), 'approved', 'Matches');
select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = test.g('inv') and line_no = 2), 'approved', 'Matches');
select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = test.g('inv') and line_no = 6), 'held', 'Awaiting acceptance of the strategy');
select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = test.g('inv') and line_no = n), 'rejected', 'Does not match the contract')
  from generate_series(3, 5) n;

-- Duplicate line on a second invoice: the same SOW line and period.
select test.login('00000000-0000-0000-0000-0000000000b1');
insert into gov.invoices (tenant_id, supplier_id, engagement_id, invoice_number, invoice_date, currency)
values (test.g('tenant'), test.g('sup'), test.g('eng'), 'GATE-2', '2027-02-27', 'GBP');
insert into g select 'inv2', id::text from gov.invoices where invoice_number = 'GATE-2';
insert into gov.invoice_lines (invoice_id, line_no, description, quantity, unit, unit_price, amount, tax_rate, sow_line_id, period_start, period_end)
values (test.g('inv2'), 1, 'Engineer, week 1 (resent)', 5, 'day', 500, 2500, 20, test.g('gr'), '2027-02-01', '2027-02-07');
select test.login('00000000-0000-0000-0000-00000000000b');
select gov.check_invoice(test.g('inv2'));
select test.ok((select result = 'exception' and exists (select 1 from jsonb_array_elements(checks) c where c ->> 'check' = 'duplicate' and c ->> 'status' = 'fail')
                from gov.invoice_lines where invoice_id = test.g('inv2')),
  'golden 5b: the same SOW line and period billed again is caught as a duplicate');

-- Held line excluded, then duplicate export.
insert into g select 'fx', (gov.request_finance_export(test.g('tenant'), 'generic', 'csv',
  (select array_agg(id) from gov.invoice_lines where invoice_id = test.g('inv'))) ->> 'id');
select test.ok((select cardinality(line_ids) = 2 and not duplicate from gov.finance_exports where id = test.g('fx'))
               and not exists (select 1 from gov.finance_exports x, gov.invoice_lines l where x.id = test.g('fx') and l.id = any (x.line_ids) and l.decision <> 'approved'),
  'golden 10: a held line (and rejected ones) never reach the finance export');
select test.approve_chain((select approval_request_id from gov.finance_exports where id = test.g('fx')));
select test.login('00000000-0000-0000-0000-00000000000b');
select gov.finance_export_rows(test.g('fx'));
insert into g select 'fx2', (gov.request_finance_export(test.g('tenant'), 'generic', 'csv',
  (select array_agg(id) from gov.invoice_lines where invoice_id = test.g('inv') and decision = 'approved')) ->> 'id');
select test.ok((select duplicate and status = 'awaiting_confirmation' and approval_request_id is null from gov.finance_exports where id = test.g('fx2')),
  'golden 6: exporting the same lines again is flagged duplicate and waits for finance to confirm');

-- ---------------------------------------------------------------------------
-- Gate 4 and golden 7: a change makes SOW v2 without touching past results,
-- and an invoice for the changed scope matches.
-- ---------------------------------------------------------------------------
reset role;
insert into g select 'sla_before', (select string_agg(inputs::text || result || outcome, ';' order by period_start) from gov.sla_measurements where engagement_id = test.g('eng'));
insert into g select 'acc_before', (select string_agg(sow_version_id::text || status || decided_at, ';') from gov.acceptance_submissions where engagement_id = test.g('eng'));
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000a2');   -- owen
insert into gov.change_requests (engagement_id, title, description, reason)
values (test.g('eng'), 'Ten more engineer days', 'Ten days for the data migration', 'Migration is larger than planned');
insert into g select 'cr', id::text from gov.change_requests where title = 'Ten more engineer days';
insert into gov.change_lines (change_id, action, title, line_type, quantity, unit, rate)
values (test.g('cr'), 'add', 'Data migration engineer', 'role', 10, 'day', 500);
select gov.submit_change(test.g('cr'));
select test.login('00000000-0000-0000-0000-0000000000b1');
select gov.respond_change(test.g('cr'), 'accepted', 'Agreed');
select test.login('00000000-0000-0000-0000-0000000000a2');
insert into g select 'crreq', gov.request_change_approval(test.g('cr'), 'CCN: ten more engineer days')::text;
select test.approve_chain(test.g('crreq'));
select test.login('00000000-0000-0000-0000-0000000000f1');   -- erin (CM)
insert into g select 'sig', gov.send_change_for_signature(test.g('cr'))::text;
select test.approve_chain(test.g('sig'));
select test.login('00000000-0000-0000-0000-0000000000f1');
insert into g select 'v2', gov.execute_change(test.g('cr'), '2027-03-01')::text;
reset role;
select test.ok((select version = 2 and status = 'approved' from gov.sow_versions where id = test.g('v2'))
               and (select status = 'superseded' from gov.sow_versions where id = test.g('v1')),
  'gate 4a: the executed change makes SOW version 2 and supersedes version 1');
select test.ok((select string_agg(inputs::text || result || outcome, ';' order by period_start) from gov.sla_measurements where engagement_id = test.g('eng'))
                 = (select v from g where k = 'sla_before')
               and (select string_agg(sow_version_id::text || status || decided_at, ';') from gov.acceptance_submissions where engagement_id = test.g('eng'))
                 = (select v from g where k = 'acc_before'),
  'gate 4b: past acceptances and SLA results are unchanged by the new version');
insert into g select 'newline', id::text from gov.sow_lines where sow_version_id = test.g('v2') and title = 'Data migration engineer';
set gov.deciding = 'on';
insert into gov.assignments (tenant_id, engagement_id, person_name, role, sow_line_id, rate, rate_unit, start_date, status, created_side)
values (test.g('tenant'), test.g('eng'), 'Ben Okafor', 'Data migration engineer', test.g('newline'), 500, 'day', '2027-03-01', 'active', 'supplier');
insert into gov.timesheets (tenant_id, engagement_id, assignment_id, period_kind, period_start, period_end, status, created_side)
select test.g('tenant'), test.g('eng'), id, 'monthly', '2027-03-01', '2027-03-31', 'draft', 'supplier' from gov.assignments where person_name = 'Ben Okafor';
set session_replication_role = replica;
insert into gov.timesheet_entries (tenant_id, timesheet_id, work_date, hours)
select test.g('tenant'), t.id, d, 8 from gov.timesheets t join gov.assignments a on a.id = t.assignment_id, generate_series('2027-03-01'::date, '2027-03-12', '1 day') d
 where a.person_name = 'Ben Okafor' and extract(isodow from d) < 6;
set session_replication_role = origin;
update gov.timesheets t set status = 'approved' from gov.assignments a where a.id = t.assignment_id and a.person_name = 'Ben Okafor';
set gov.deciding = 'off';
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000b1');
insert into gov.invoices (tenant_id, supplier_id, engagement_id, invoice_number, invoice_date, currency)
values (test.g('tenant'), test.g('sup'), test.g('eng'), 'GATE-3', '2027-03-31', 'GBP');
insert into g select 'inv3', id::text from gov.invoices where invoice_number = 'GATE-3';
insert into gov.invoice_lines (invoice_id, line_no, description, quantity, unit, unit_price, amount, tax_rate, sow_line_id, period_start, period_end)
values (test.g('inv3'), 1, 'Data migration engineer, March', 10, 'day', 500, 5000, 20, test.g('newline'), '2027-03-01', '2027-03-31');
select test.login('00000000-0000-0000-0000-00000000000b');
select gov.check_invoice(test.g('inv3'));
select test.ok((select result = 'matched' from gov.invoice_lines where invoice_id = test.g('inv3')),
  'golden 7: ten days added by an approved change are billed and matched against the new SOW line');

-- ---------------------------------------------------------------------------
-- Golden 9: a reverse-charge case is flagged for review.
-- ---------------------------------------------------------------------------
reset role;
set gov.deciding = 'on';
insert into gov.suppliers (tenant_id, name, country, status) values (test.g('tenant'), 'Liffey Analytics Ltd', 'IE', 'active');
insert into g select 'ie', id::text from gov.suppliers where name = 'Liffey Analytics Ltd' and tenant_id = test.g('tenant');
insert into gov.engagements (tenant_id, ref, title, supplier_id, engagement_type, owner_user, currency, start_date, created_by)
values (test.g('tenant'), 'ENG-IE', 'Analytics retainer', test.g('ie'), 'project', '00000000-0000-0000-0000-0000000000a2', 'GBP', '2027-01-04',
        '00000000-0000-0000-0000-00000000000a');
insert into g select 'ieeng', id::text from gov.engagements where ref = 'ENG-IE';
update gov.engagements set status = 'active' where id = test.g('ieeng');
insert into gov.sow_versions (tenant_id, engagement_id, version, status, objective, created_by)
values (test.g('tenant'), test.g('ieeng'), 1, 'approved', 'Analytics', '00000000-0000-0000-0000-00000000000a');
update gov.sow_versions set status = 'approved' where engagement_id = test.g('ieeng');
insert into gov.sow_lines (tenant_id, sow_version_id, ref, line_type, title, price_basis, amount, acceptance_criteria, planned_end)
select test.g('tenant'), id, 'A1', 'milestone', 'Dashboard live', 'fixed', 3000, 'Dashboard in use', '2027-02-26' from gov.sow_versions where engagement_id = test.g('ieeng');
insert into g select 'a1', l.id::text from gov.sow_lines l join gov.sow_versions v on v.id = l.sow_version_id where v.engagement_id = test.g('ieeng');
insert into gov.acceptance_submissions (tenant_id, engagement_id, sow_version_id, sow_line_id, submitted_on)
select test.g('tenant'), test.g('ieeng'), sow_version_id, id, '2027-02-24' from gov.sow_lines where id = test.g('a1');
update gov.acceptance_submissions set status = 'accepted', decided_at = '2027-02-25 10:00', decided_by = '00000000-0000-0000-0000-0000000000a2'
 where sow_line_id = test.g('a1');
set gov.deciding = 'off';
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000b');
insert into gov.invoices (tenant_id, supplier_id, engagement_id, invoice_number, invoice_date, currency)
values (test.g('tenant'), test.g('ie'), test.g('ieeng'), 'LA-2027-004', '2027-02-28', 'GBP');
insert into g select 'inv4', id::text from gov.invoices where invoice_number = 'LA-2027-004';
insert into gov.invoice_lines (invoice_id, line_no, description, amount, tax_rate, sow_line_id)
values (test.g('inv4'), 1, 'Dashboard milestone', 3000, 0, test.g('a1'));
select gov.check_invoice(test.g('inv4'));
select test.ok((select result = 'exception' and exists (select 1 from jsonb_array_elements(checks) c
                  where c ->> 'check' = 'tax' and c ->> 'flag' = 'reverse_charge' and c ->> 'detail' like '%Review before approving%')
                from gov.invoice_lines where invoice_id = test.g('inv4')),
  'golden 9: an Irish supplier invoicing at 0% is flagged as reverse charge for a person to review');

-- ---------------------------------------------------------------------------
-- Gate 2: missing or conflicting data never produces a false pass or fail.
-- ---------------------------------------------------------------------------
reset role;
select test.ok(not exists (select 1 from gov.sla_measurements where not data_complete and outcome in ('met', 'breached')),
  'gate 2a: no SLA period with incomplete data is marked met or breached');
select test.ok(not exists (select 1 from gov.sla_measurements m join gov.exceptions x on x.kind = 'sla_breach' and x.engagement_id = m.engagement_id
                           and x.entity_id = m.id and x.status <> 'closed' where m.outcome in ('not_calculable', 'disputed', 'interim')),
  'gate 2b: a not-calculable, disputed or interim period never raises a breach');
set gov.deciding = 'on';
insert into gov.sla_definitions (tenant_id, engagement_id, metric_key, name, pattern, target)
values (test.g('tenant'), test.g('eng'), 'uptime', 'Portal uptime', 'availability', 99.5);
set gov.deciding = 'off';
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000b1');   -- sam reports February without the denominator
select gov.submit_service_report(test.g('eng'), '2027-02-01', '[{"metric_key": "uptime", "numerator": 99.9}]');
select test.ok((select outcome = 'not_calculable' and result is null and not data_complete from gov.sla_measurements m join gov.sla_definitions d on d.id = m.definition_id
                where d.engagement_id = test.g('eng') and d.metric_key = 'uptime' and m.period_start = '2027-02-01'),
  'gate 2c: a report missing its denominator is not calculable, neither met nor breached');
select test.login('00000000-0000-0000-0000-0000000000a2');   -- owen reports different figures
select gov.submit_service_report(test.g('eng'), '2027-02-01', '[{"metric_key": "uptime", "numerator": 98.0, "denominator": 100}]');
select test.ok((select outcome = 'disputed' from gov.sla_measurements m join gov.sla_definitions d on d.id = m.definition_id
                where d.engagement_id = test.g('eng') and d.metric_key = 'uptime' and m.period_start = '2027-02-01')
               and not exists (select 1 from gov.exceptions x join gov.sla_measurements m on m.id = x.entity_id join gov.sla_definitions d on d.id = m.definition_id
                               where d.metric_key = 'uptime' and d.engagement_id = test.g('eng') and x.status <> 'closed'),
  'gate 2d: conflicting reports are held as disputed, with no breach raised until a person resolves them');
reset role;
select test.ok(not exists (select 1 from gov.invoice_lines l, jsonb_array_elements(l.checks) c
                           where c ->> 'check' = 'acceptance' and c ->> 'status' in ('pass', 'fail')
                             and not exists (select 1 from gov.receipts r where r.sow_line_id = l.sow_line_id)),
  'gate 2e: an invoice line with no accepted work is never passed or failed on acceptance');

-- ---------------------------------------------------------------------------
-- Gates 7-11: end state of the full journeys run by the stage 8 and 9 suites.
-- ---------------------------------------------------------------------------
select test.ok((select bool_and(cardinality(evidence_ids) > 0) from gov.disputes where stage in ('evidenced_breach', 'dispute'))
               and exists (select 1 from gov.dispute_steps where kind = 'hold')
               and not exists (select 1 from gov.dispute_steps where actor is null),
  'gate 7: disputes carry evidence and holds, and every step is a person''s; no AI decides');
select test.ok(exists (select 1 from gov.renewals where status = 'decided')
               and exists (select 1 from gov.exit_plans)
               and not exists (select 1 from gov.dispute_notices where status = 'sent' and approval_request_id is null),
  'gate 8: renewal and exit ran end to end; no notice was sent without approval');
select test.ok(exists (select 1 from gov.sourcing_events r join gov.approval_requests a on a.entity_id = r.id and a.action_type = 'award' and a.status = 'approved'
                       where r.status = 'awarded' and r.award_agreement_id is not null and r.ai_drafted),
  'gate 9: a sourcing event ran from its drafted RFP to an approved award and a draft agreement (stage 9 starts it from a demand)');
select test.ok(exists (select 1 from gov.supplier_reviews where author_first_name is not null and status = 'published'
                       and moderated_by = '00000000-0000-0000-0000-0000000000c2' and moderated_at is not null),
  'gate 10a: a review written in the app is published only by a Collabov moderator');
select test.login('00000000-0000-0000-0000-0000000000a2');
set role authenticated;
select test.expect_error($q$update gov.supplier_reviews set status = 'published' where status = 'pending'$q$, 'permission denied');
select test.expect_error($q$insert into gov.supplier_reviews (tenant_id, supplier_id, supplier_tenant_id, author_user, author_first_name, rating, title, body, status, moderation_due)
  select tenant_id, id, supplier_tenant_id, auth.uid(), 'Owen', 5, 'Self-published', 'Trying to skip moderation', 'published', '2030-01-01'
  from gov.suppliers where supplier_tenant_id is not null limit 1$q$, 'permission denied');
select test.ok(true, 'gate 10b: nobody can publish or insert a review directly; only moderation publishes');
reset role;
select test.login('00000000-0000-0000-0000-0000000000b3');   -- a prospect supplier
set role authenticated;
select test.ok((select count(*) = 0 from gov.performance_snapshots where supplier_tenant_id <> '00000000-0000-0000-0000-0000000000b3'
                and tenant_id not in (select tenant_id from gov.memberships where user_id = auth.uid())),
  'gate 10c: a prospect never sees another supplier''s delivery metrics');
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok((select r ? 'coverage' and r ? 'freshness' and (r -> 'coverage') ? 'engagements'
                from (select gov.run_report(test.g('tenant'), 'sla_results') r) x),
  'gate 11: portfolio reports show data coverage and freshness');
reset role;

\echo 'All Phase 2 gate tests passed'
