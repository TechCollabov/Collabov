-- Supplier-side acceptance tests (spec: Supplier-side acceptance tests, 1-7).
-- Northbridge (supplier, sam SA) serves Halden (managed IT services, projects)
-- and, set up here, Brightwater Housing (a project and a resource engagement).
-- Halden: alice OA · carol VL · rita RC · owen EO.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
select test.login(null);
create temp table ss (k text primary key, v text);
grant all on ss to authenticated, anon;
create function test.s(p_k text) returns uuid language sql stable as $$ select v::uuid from ss where k = p_k $$;
grant execute on function test.s(text) to authenticated, anon;

insert into ss select 'halden', v from ids where k = 'tenant';
insert into ss select 'nb', id::text from gov.tenants where name = 'Northbridge IT Services Ltd' and kind = 'supplier';
insert into ss select 'msa', id::text from gov.engagements where title = 'Managed IT services' and tenant_id = test.s('halden');

-- A second customer: Brightwater Housing, with its own admin.
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000d7', 'bea@brightwater.example') on conflict do nothing;
insert into gov.tenants (name, kind, created_by) values ('Brightwater Housing', 'customer', '00000000-0000-0000-0000-0000000000d7');
insert into ss select 'bw', id::text from gov.tenants where name = 'Brightwater Housing';
insert into gov.memberships (tenant_id, user_id, role) values (test.s('bw'), '00000000-0000-0000-0000-0000000000d7', 'org_admin')
  on conflict do nothing;
select test.login('00000000-0000-0000-0000-0000000000d7');
set gov.deciding = 'on';
insert into gov.suppliers (tenant_id, name, supplier_type, risk_tier, relationship_since)
values (test.s('bw'), 'Northbridge IT Services Ltd', 'saas', 'medium', '2024-01-01');
insert into ss select 'bwsup', id::text from gov.suppliers where tenant_id = test.s('bw');
update gov.suppliers set participation = 'full_account', supplier_tenant_id = test.s('nb'), screening_status = 'clear' where id = test.s('bwsup');
insert into gov.engagements (tenant_id, ref, title, supplier_id, engagement_type, owner_user, start_date, created_by)
values (test.s('bw'), 'BW-1', 'Tenant portal rebuild', test.s('bwsup'), 'project', '00000000-0000-0000-0000-0000000000d7', '2027-01-04', '00000000-0000-0000-0000-0000000000d7'),
       (test.s('bw'), 'BW-2', 'Contract developers', test.s('bwsup'), 'staff_augmentation', '00000000-0000-0000-0000-0000000000d7', '2027-01-04', '00000000-0000-0000-0000-0000000000d7');
update gov.engagements set status = 'active', shared_with_supplier = true where tenant_id = test.s('bw');
insert into ss select lower(ref), id::text from gov.engagements where tenant_id = test.s('bw');
set gov.deciding = 'off';
reset role;

-- ---------------------------------------------------------------------------
-- 1  Two customers: each seen only through the customer switcher.
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000b1');   -- sam (Northbridge)
set role authenticated;
select test.ok((select bool_and(e ->> 'id' in (select id::text from gov.engagements where tenant_id = test.s('halden')))
                from jsonb_array_elements(gov.supplier_home(test.s('nb'), test.s('halden')) -> 'engagements') e)
               and (select bool_and(e ->> 'id' in (test.s('bw-1')::text, test.s('bw-2')::text))
                    from jsonb_array_elements(gov.supplier_home(test.s('nb'), test.s('bw')) -> 'engagements') e)
               and jsonb_array_length(gov.supplier_home(test.s('nb'), test.s('bw')) -> 'engagements') = 2,
  'test 1a: the home for each customer holds only that customer''s engagements');
select test.ok((select bool_and(x.v -> 'customer' ->> 'tenant' = x.c::text)
                from (select c, gov.supplier_home(test.s('nb'), c) v from unnest(array[test.s('halden'), test.s('bw')]) c) x),
  'test 1b: every answer names the one customer in scope');
select test.expect_error(format($q$select gov.supplier_home(%L, %L)$q$, test.s('nb'), gen_random_uuid()), 'Customer not found');
select test.login('00000000-0000-0000-0000-0000000000b3');   -- another supplier
select test.expect_error(format($q$select gov.supplier_home(%L, %L)$q$, test.s('nb'), test.s('bw')), 'Not a member');
select test.ok(true, 'test 1c: a supplier cannot open a customer it does not serve, nor another supplier''s view');

-- ---------------------------------------------------------------------------
-- 7  One account, the right home for each customer.
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok(gov.supplier_home(test.s('nb'), test.s('halden')) ->> 'home' = 'managed_services'
               and gov.supplier_home(test.s('nb'), test.s('bw')) ->> 'home' = 'project',
  'test 7: managed services for Halden opens on service levels; Brightwater''s project opens on milestones');

-- ---------------------------------------------------------------------------
-- 2  Missing denominator: a row-level error before the customer sees anything.
-- ---------------------------------------------------------------------------
select test.ok((select w ->> 'row' = '1' and w ->> 'field' = 'denominator' and w ->> 'message' like '%denominator is missing%'
                from jsonb_array_elements(gov.validate_service_report(test.s('msa'), '2027-05-01',
                       '[{"metric_key": "availability", "numerator": 43100}, {"metric_key": "backups", "value": 31}]') -> 'warnings') w
                where w ->> 'metric_key' = 'availability'),
  'test 2a: the supplier sees row 1''s missing denominator before submitting');
select test.ok((select e ->> 'row' = '1' and e ->> 'message' like '%numerator is larger%'
                from jsonb_array_elements(gov.validate_service_report(test.s('msa'), '2027-05-01',
                       '[{"metric_key": "availability", "numerator": 200, "denominator": 100}, {"metric_key": "backups", "value": 31}]') -> 'errors') e),
  'test 2b: impossible figures are errors on their row');
select test.ok(jsonb_array_length(gov.validate_service_report(test.s('msa'), '2027-05-01',
                 '[{"metric_key": "availability", "numerator": 43100, "denominator": 43200}, {"metric_key": "backups", "value": 31}]') -> 'warnings') = 0,
  'a complete report has no warnings');
reset role;
select test.ok(not exists (select 1 from gov.service_reports where engagement_id = test.s('msa') and period_start = '2027-05-01')
               and not exists (select 1 from gov.sla_measurements where engagement_id = test.s('msa') and period_start = '2027-05-01'),
  'test 2c: validating stores nothing, so the customer sees no result');

-- ---------------------------------------------------------------------------
-- 3  A resource-provision supplier cannot approve its own timesheet.
-- ---------------------------------------------------------------------------
set gov.deciding = 'on';
insert into gov.assignments (tenant_id, engagement_id, person_name, role, rate, rate_unit, start_date, status, created_side)
values (test.s('bw'), test.s('bw-2'), 'Kit Mensah', 'Developer', 480, 'day', '2027-01-04', 'active', 'supplier');
insert into gov.timesheets (tenant_id, engagement_id, assignment_id, period_kind, period_start, period_end, status, created_side, submitted_by)
select test.s('bw'), test.s('bw-2'), id, 'weekly', '2027-01-04', '2027-01-10', 'submitted', 'supplier', '00000000-0000-0000-0000-0000000000b1'
  from gov.assignments where person_name = 'Kit Mensah';
insert into ss select 'ts', t.id::text from gov.timesheets t join gov.assignments a on a.id = t.assignment_id where a.person_name = 'Kit Mensah';
set gov.deciding = 'off';
select test.login('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select test.expect_error(format($q$select gov.decide_timesheet(%L, 'approved')$q$, test.s('ts')), 'Only the customer can approve');
select test.expect_error(format($q$update gov.timesheets set status = 'approved' where id = %L$q$, test.s('ts')), 'permission denied|Use the timesheet actions|cannot');
select test.ok((select status = 'submitted' from gov.timesheets where id = test.s('ts')), 'test 3: the supplier cannot approve its own timesheet');
select test.login('00000000-0000-0000-0000-0000000000d7');
select gov.decide_timesheet(test.s('ts'), 'approved');
reset role;
select test.ok((select status = 'approved' from gov.timesheets where id = test.s('ts')), 'the customer approves it');

-- ---------------------------------------------------------------------------
-- 4  Rejection: reason and corrective date shared; the internal note is not.
-- ---------------------------------------------------------------------------
set gov.deciding = 'on';
insert into gov.sow_versions (tenant_id, engagement_id, version, status, objective, created_by)
values (test.s('bw'), test.s('bw-1'), 1, 'approved', 'Portal rebuild', '00000000-0000-0000-0000-0000000000d7');
update gov.sow_versions set status = 'approved' where engagement_id = test.s('bw-1');
insert into gov.sow_lines (tenant_id, sow_version_id, ref, line_type, title, price_basis, amount, acceptance_criteria, planned_end)
select test.s('bw'), id, 'P1', 'deliverable', 'Accessibility audit', 'fixed', 6000, 'WCAG 2.2 AA with no critical findings', '2027-02-26'
  from gov.sow_versions where engagement_id = test.s('bw-1');
insert into ss select 'p1', l.id::text from gov.sow_lines l join gov.sow_versions v on v.id = l.sow_version_id where v.engagement_id = test.s('bw-1');
set gov.deciding = 'off';
select test.login('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
insert into ss select 'sub', gov.submit_acceptance(test.s('p1'), 'Audit report attached')::text;
select test.login('00000000-0000-0000-0000-0000000000d7');
select gov.decide_acceptance(test.s('sub'), 'rejected', 'Three critical findings remain on the payment pages', null, '2027-03-12');
insert into gov.acceptance_internal_notes (submission_id, note) values (test.s('sub'), 'Second miss this quarter; raise at the QBR and consider withholding the next milestone');
select test.ok((select count(*) = 1 from gov.acceptance_internal_notes where submission_id = test.s('sub')), 'the customer keeps an internal note on the rejection');
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select status = 'rejected' and decision_note like 'Three critical findings%' and condition_due = '2027-03-12'
                from gov.acceptance_submissions where id = test.s('sub')),
  'test 4a: the supplier sees the rejection reason and the corrective due date');
select test.ok((select count(*) = 0 from gov.acceptance_internal_notes)
               and not exists (select 1 from gov.notifications where body ~ 'QBR|withholding'),
  'test 4b: the supplier never sees the customer''s internal note, in records or notifications');
select test.ok((select r ->> 'reason' like 'Three critical findings%' and r ->> 'resubmit_by' = '2027-03-12' and not (r::text ~ 'QBR')
                from jsonb_array_elements(gov.supplier_home(test.s('nb'), test.s('bw')) -> 'rejections') r),
  'test 4c: the supplier home shows the rejection to fix and by when');
select test.expect_error(format($q$insert into gov.acceptance_internal_notes (submission_id, note) values (%L, 'x')$q$, test.s('sub')), 'Acceptance not found|row-level security');

-- ---------------------------------------------------------------------------
-- 5  DPA and sub-processor list only when the engagement involves personal data.
-- ---------------------------------------------------------------------------
reset role;
select test.ok(not exists (select 1 from gov.onboarding_items where supplier_id = test.s('bwsup') and code in ('dpa', 'subprocessors')),
  'test 5a: a SaaS supplier with no personal data in scope is not asked for a DPA or sub-processor list');
select test.login('00000000-0000-0000-0000-0000000000d7');
set role authenticated;
update gov.engagements set personal_data = true where id = test.s('bw-1');
reset role;
select test.ok((select count(*) = 2 from gov.onboarding_items where supplier_id = test.s('bwsup') and code in ('dpa', 'subprocessors') and status = 'open' and mandatory),
  'test 5b: once the engagement involves personal data, the DPA and sub-processor list are asked for');
select test.login('00000000-0000-0000-0000-0000000000b1');
set role authenticated;
select test.ok((select count(*) = 2 from jsonb_array_elements(gov.supplier_home(test.s('nb'), test.s('bw')) -> 'onboarding_requests') r
                where r ->> 'code' in ('dpa', 'subprocessors')),
  'test 5c: the supplier sees both requests on its home for that customer');
select test.ok((select count(*) = 0 from jsonb_array_elements(gov.supplier_home(test.s('nb'), test.s('halden')) -> 'onboarding_requests') r
                where r ->> 'code' in ('dpa', 'subprocessors') and r ->> 'title' like '%Brightwater%'),
  'and not under the other customer');
select test.login('00000000-0000-0000-0000-0000000000d7');
update gov.engagements set personal_data = false where id = test.s('bw-1');
update gov.engagements set personal_data = true where id = test.s('bw-1');
reset role;
select test.ok((select count(*) = 2 from gov.onboarding_items where supplier_id = test.s('bwsup') and code in ('dpa', 'subprocessors')),
  'asking again does not duplicate the requests');

-- ---------------------------------------------------------------------------
-- 6  An AI provider that trains on customer data is flagged before activation.
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000a');   -- alice adds two AI providers
set role authenticated;
insert into gov.suppliers (tenant_id, name, supplier_type, risk_tier, ai_training_use)
values (test.s('halden'), 'Parrot Models Ltd', 'ai_provider', 'medium', 'yes'),
       (test.s('halden'), 'Quiet Models Ltd', 'ai_provider', 'medium', 'no');
insert into ss select 'parrot', id::text from gov.suppliers where name = 'Parrot Models Ltd';
insert into ss select 'quiet', id::text from gov.suppliers where name = 'Quiet Models Ltd';
reset role;
select test.ok((select count(*) = 1 from gov.exceptions where kind = 'ai_training_review' and entity_id = test.s('parrot') and status <> 'closed')
               and exists (select 1 from gov.notifications n join gov.memberships m on m.user_id = n.user_id and m.tenant_id = n.tenant_id
                           where n.kind = 'ai_training_use' and m.role = 'risk_compliance' and n.tenant_id = test.s('halden'))
               and not exists (select 1 from gov.exceptions where kind = 'ai_training_review' and entity_id = test.s('quiet')),
  'test 6a: a yes answer flags risk and compliance; a no answer does not');
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000a1');   -- rita screens both
select gov.record_screening(test.s('parrot'), 'clear');
select gov.record_screening(test.s('quiet'), 'clear');
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol (VL)
select test.expect_error(format($q$select gov.decide_onboarding(%L, 'conditional', 'Pending documents')$q$, test.s('parrot')),
  'Risk and compliance must review');
select test.ok((select status = 'onboarding' from gov.suppliers where id = test.s('parrot')), 'test 6b: it cannot be activated before the review');
select gov.decide_onboarding(test.s('quiet'), 'conditional', 'Pending documents');
select test.ok((select status = 'conditional' from gov.suppliers where id = test.s('quiet')), 'a provider that does not train on customer data activates as usual');
select test.expect_error(format($q$select gov.review_ai_training(%L, 'Fine')$q$, test.s('parrot')), 'Only risk and compliance');
select test.expect_error(format($q$update gov.suppliers set ai_training_reviewed_at = now() where id = %L$q$, test.s('parrot')), 'AI training review action');
select test.login('00000000-0000-0000-0000-0000000000a1');   -- rita reviews
select gov.review_ai_training(test.s('parrot'), 'Opt-out signed in the order form; training excluded for our tenant');
select test.login('00000000-0000-0000-0000-00000000000c');
select gov.decide_onboarding(test.s('parrot'), 'conditional', 'Pending documents');
select test.ok((select status = 'conditional' and ai_training_reviewed_by = '00000000-0000-0000-0000-0000000000a1' from gov.suppliers where id = test.s('parrot'))
               and not exists (select 1 from gov.exceptions where kind = 'ai_training_review' and entity_id = test.s('parrot') and status <> 'closed'),
  'test 6c: after the RC review it can be activated, and the flag closes');
select test.login('00000000-0000-0000-0000-00000000000a');
update gov.suppliers set ai_training_use = 'unknown' where id = test.s('parrot');
update gov.suppliers set ai_training_use = 'yes' where id = test.s('parrot');
select test.ok((select ai_training_reviewed_at is null from gov.suppliers where id = test.s('parrot')), 'a changed answer needs a fresh review');
reset role;

\echo 'All supplier-side tests passed'
