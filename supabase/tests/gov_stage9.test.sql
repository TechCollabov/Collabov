-- Stage 9 tests: incidents and risk acceptance, compliance, licences, renewals and exit,
-- full sourcing, reviews and the public grade.
-- Halden: alice OA · bob finance · carol VL · dan legal · erin VL+CM · rita RC · owen EO.
-- Northbridge (supplier): sam SA. Lone Wolf (another supplier): b3. Collabov moderator: c2.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
create temp table s9 (k text primary key, v text);
grant all on s9 to authenticated, anon;
create function test.w(p_k text) returns uuid language sql stable as $$ select v::uuid from s9 where k = p_k $$;
grant execute on function test.w(text) to authenticated, anon;
create function test.doc(p_title text) returns uuid language sql as $$
  insert into gov.documents (tenant_id, title, file_name, mime_type, size_bytes)
  values ((select v::uuid from ids where k = 'tenant'), p_title, lower(replace(p_title, ' ', '-')) || '.pdf', 'application/pdf', 1000) returning id;
$$;

insert into s9 select 'tenant', v from ids where k = 'tenant';
insert into s9 select 'nb', id::text from gov.tenants where name = 'Northbridge IT Services Ltd' and kind = 'supplier';
insert into s9 select 'lw', id::text from gov.tenants where name = 'Lone Wolf Consulting';
insert into s9 select 'cov', id::text from gov.tenants where name = 'Coverage Co';
insert into s9 select 'rep', id::text from gov.tenants where name = 'Report Co';
insert into s9 select 'nbsup', id::text from gov.suppliers where name = 'Northbridge IT Services Ltd' and tenant_id = test.w('tenant');
insert into s9 select 'cm', id::text from gov.engagements where title = 'Cloud migration';

-- Atlas Cloud: three live engagements under one MSA, with open invoice lines.
set gov.deciding = 'on';
set gov.today = '2026-12-01';
update gov.subscriptions set plan = 'growth', status = 'active', current_period_end = '2027-12-31', read_only_reason = null, grace_until = null
 where tenant_id = test.w('tenant');
update gov.tenants set small_company = false where id = test.w('tenant');
insert into gov.suppliers (tenant_id, name, supplier_type, personal_data, status, risk_tier)
values (test.w('tenant'), 'Atlas Cloud Ltd', 'msp', true, 'active', 'high');
insert into s9 select 'atlas', id::text from gov.suppliers where name = 'Atlas Cloud Ltd' and tenant_id = test.w('tenant');
update gov.suppliers set status = 'active' where id = test.w('atlas');
insert into gov.agreements (tenant_id, title, supplier_name, contract_value, notice_address, notice_method, created_by)
values (test.w('tenant'), 'Atlas MSA', 'Atlas Cloud Ltd', 120000, 'Company Secretary, 1 Atlas Way, Leeds', 'recorded delivery', '00000000-0000-0000-0000-00000000000a');
insert into s9 select 'agr', id::text from gov.agreements where title = 'Atlas MSA';
insert into gov.engagements (tenant_id, ref, title, supplier_id, agreement_id, engagement_type, owner_user, start_date, created_by) values
  (test.w('tenant'), 'ENG-A1', 'Atlas hosting', test.w('atlas'), test.w('agr'), 'managed_service', '00000000-0000-0000-0000-0000000000a2', '2026-01-05', '00000000-0000-0000-0000-00000000000a'),
  (test.w('tenant'), 'ENG-A2', 'Atlas backup', test.w('atlas'), test.w('agr'), 'managed_service', '00000000-0000-0000-0000-0000000000f1', '2026-01-05', '00000000-0000-0000-0000-00000000000a'),
  (test.w('tenant'), 'ENG-A3', 'Atlas engineers', test.w('atlas'), test.w('agr'), 'staff_augmentation', '00000000-0000-0000-0000-0000000000a2', '2026-01-05', '00000000-0000-0000-0000-00000000000a');
update gov.engagements set status = 'active' where ref in ('ENG-A1', 'ENG-A2', 'ENG-A3');
insert into s9 select lower(replace(ref, 'ENG-', '')), id::text from gov.engagements where ref in ('ENG-A1', 'ENG-A2', 'ENG-A3');
insert into gov.sow_versions (tenant_id, engagement_id, version, status, objective, cap_amount, created_by)
values (test.w('tenant'), test.w('a1'), 1, 'approved', 'Hosting', 50000, '00000000-0000-0000-0000-00000000000a');
update gov.sow_versions set status = 'approved' where engagement_id = test.w('a1');
insert into s9 select 'a1v1', id::text from gov.sow_versions where engagement_id = test.w('a1');
insert into gov.sow_lines (tenant_id, sow_version_id, ref, line_type, title, price_basis, amount) values (test.w('tenant'), test.w('a1v1'), 'S1', 'service', 'Hosting', 'fixed', 50000);
insert into gov.invoices (tenant_id, supplier_id, engagement_id, invoice_number, invoice_date, currency, net_total, created_by)
values (test.w('tenant'), test.w('atlas'), test.w('a1'), 'AT-100', '2026-11-30', 'GBP', 42000, '00000000-0000-0000-0000-00000000000b');
insert into s9 select 'inv', id::text from gov.invoices where invoice_number = 'AT-100';
insert into gov.invoice_lines (tenant_id, invoice_id, line_no, description, amount, engagement_id) values
  (test.w('tenant'), test.w('inv'), 1, 'Hosting November', 30000, test.w('a1')),
  (test.w('tenant'), test.w('inv'), 2, 'Backup November', 12000, test.w('a1'));
insert into gov.risks (tenant_id, supplier_id, title, likelihood, impact, owner_user)
values (test.w('tenant'), test.w('atlas'), 'Atlas financial stability', 4, 4, '00000000-0000-0000-0000-0000000000a2');
insert into s9 select 'risk', id::text from gov.risks where title = 'Atlas financial stability';
insert into gov.supplier_events (tenant_id, supplier_id, event_type, event_date, source, title)
values (test.w('tenant'), test.w('atlas'), 'insolvency_rumour', '2026-12-01', 'screening', 'Administrators appointed to Atlas Cloud Ltd');
insert into s9 select 'event', id::text from gov.supplier_events where supplier_id = test.w('atlas');
set gov.deciding = 'off';
set role authenticated;

-- ---------------------------------------------------------------------------
-- P2.7 Incidents, portfolio impact and risk acceptance
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000a1');   -- rita (RC)
insert into s9 select 'inc', gov.open_incident(test.w('atlas'), 'Atlas insolvency', 'Screening reports administrators', test.w('event'))::text;
select test.expect_error(format($q$select gov.assess_incident(%L, 'x')$q$, test.w('inc')), 'Confirm the facts');
select gov.confirm_incident_facts(test.w('inc'), 'Administrators appointed on 1 Dec 2026, confirmed with Companies House');
select test.ok((select jsonb_array_length(i -> 'engagements') = 3 and (i ->> 'open_invoice_value')::numeric = 42000 and (i ->> 'contract_value')::numeric = 360000
                and i ->> 'data_access' = 'personal_data' from (select gov.assess_incident(test.w('inc'), 'All three services exposed', 'suspend') i) x),
  'test 1: an insolvency event on a supplier with 3 engagements shows all 3 and the £42,000 of open invoice lines');
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol (VL) decides
select test.ok(gov.decide_incident(test.w('inc'), 'suspend', 'Protect the estate until the administrators confirm continuity') = 'pending_approval',
  'suspension needs RC and VL approval');
select test.ok((select control_status = 'normal' from gov.suppliers where id = test.w('atlas')), 'nothing changes before approval');
select test.approve_chain((select approval_request_id from gov.supplier_incidents where id = test.w('inc')));
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok((select control_status = 'suspended' from gov.suppliers where id = test.w('atlas')) and
               (select status = 'decided' from gov.supplier_incidents where id = test.w('inc')), 'approved by RC and VL, the supplier is suspended');
reset role;
select test.ok((select count(distinct user_id) = 2 from gov.notifications where kind = 'supplier_incident'
                and user_id in ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000f1')), 'each affected engagement owner is told');
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000c');
select test.expect_error(format($q$insert into gov.work_orders (tenant_id, engagement_id, sow_version_id, ref, title, value)
  values (%L, %L, %L, 'WO-9', 'More hosting', 1000)$q$, test.w('tenant'), test.w('a1'), test.w('a1v1')), 'new work orders are blocked|permission denied');
reset role;
select test.expect_error(format($q$insert into gov.work_orders (tenant_id, engagement_id, sow_version_id, ref, title, value)
  values (%L, %L, %L, 'WO-9', 'More hosting', 1000)$q$, test.w('tenant'), test.w('a1'), test.w('a1v1')), 'new work orders are blocked');
set role authenticated;
select test.ok(true, 'test 2: suspension blocks a new work order');
select test.login('00000000-0000-0000-0000-00000000000b');   -- bob (finance) adds a new invoice
insert into gov.invoices (tenant_id, supplier_id, engagement_id, invoice_number, invoice_date, currency)
values (test.w('tenant'), test.w('atlas'), test.w('a1'), 'AT-101', '2026-12-01', 'GBP');
insert into s9 select 'inv2', id::text from gov.invoices where invoice_number = 'AT-101';
insert into gov.invoice_lines (tenant_id, invoice_id, line_no, description, amount) values (test.w('tenant'), test.w('inv2'), 1, 'Hosting December', 30000);
select test.ok((select risk_review = 'pending' from gov.invoices where id = test.w('inv2')), 'a new invoice from a suspended supplier is held for RC review');
select test.login('00000000-0000-0000-0000-00000000000c');
select test.expect_error(format($q$select gov.decide_invoice_line((select id from gov.invoice_lines where invoice_id = %L), 'approved', 'ok')$q$, test.w('inv2')), 'risk and compliance review');
select test.expect_error(format($q$select gov.clear_invoice_risk_review(%L, 'Reviewed')$q$, test.w('inv2')), 'Risk and compliance');
select test.login('00000000-0000-0000-0000-0000000000a1');
select gov.clear_invoice_risk_review(test.w('inv2'), 'Services continued; pay as normal');
-- The event proves wrong: the same approvers reverse it; every step is kept.
select test.login('00000000-0000-0000-0000-00000000000c');
select gov.reverse_incident(test.w('inc'), 'The administrators were appointed to a different Atlas company');
select test.approve_chain((select approval_request_id from gov.supplier_incidents where id = test.w('inc')));
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok((select control_status = 'normal' from gov.suppliers where id = test.w('atlas'))
               and (select array_agg(step order by occurred_at) from gov.incident_steps where incident_id = test.w('inc'))
                   = array['opened', 'facts_confirmed', 'assessed', 'decision_requested', 'decided', 'reversal_requested', 'reversed'],
  'a wrong event is reversed by the same approvers, with every step kept');

-- A subcontractor event lists the engagements that use it.
select test.login('00000000-0000-0000-0000-0000000000a1');
insert into gov.subcontractor_links (tenant_id, supplier_id, name, data_access, engagement_ids)
values (test.w('tenant'), test.w('atlas'), 'Rack Partners Ltd', true, array[test.w('a2')]);
select test.ok((select jsonb_array_length(gov.supplier_impact(null, (select id from gov.subcontractor_links where name = 'Rack Partners Ltd')) -> 'engagements') = 1),
  'an event about a subcontractor starts from the subcontractor and lists the engagements using it');

-- Risk acceptance.
select test.login('00000000-0000-0000-0000-0000000000a2');   -- owen (EO)
select test.expect_error(format($q$select gov.request_risk_acceptance(%L, 'Atlas is being replaced next year', 'moderate', '2028-01-01')$q$, test.w('risk')),
  'within 12 months');
select test.ok(true, 'test 3: a risk acceptance with a review date 13 months away is refused');
insert into s9 select 'ra', gov.request_risk_acceptance(test.w('risk'), 'Atlas is being replaced next year', 'moderate', '2027-03-31')::text;
select test.ok((select levels = array['risk_compliance', 'vendor_lead']::gov.member_role[] from gov.approval_requests a join gov.risk_acceptances r on r.approval_request_id = a.id
                where r.id = test.w('ra')), 'a high risk is accepted by RC and VL');
select test.approve_chain((select approval_request_id from gov.risk_acceptances where id = test.w('ra')));
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.ok((select status = 'accepted' from gov.risks where id = test.w('risk')), 'an approved acceptance marks the risk accepted');
reset role;
select gov.run_daily_lifecycle('2027-04-01');
select test.ok((select status = 'open' from gov.risks where id = test.w('risk')) and (select status = 'expired' from gov.risk_acceptances where id = test.w('ra'))
               and exists (select 1 from gov.notifications where kind = 'risk_acceptance_expired' and user_id = '00000000-0000-0000-0000-0000000000a2'),
  'test 4: an expired risk acceptance returns the risk to Open and notifies the owner');
set role authenticated;

-- ---------------------------------------------------------------------------
-- P2.8 Compliance
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000a1');   -- rita (RC)
select gov.refresh_compliance(test.w('atlas'));
insert into s9 select 'ce', r.id::text from gov.compliance_records r join gov.compliance_requirements q on q.id = r.requirement_id
 where r.supplier_id = test.w('atlas') and q.code = 'cyber_essentials';
select test.ok((select applicability = 'applies' and status = 'missing' from gov.compliance_records where id = test.w('ce')), 'Cyber Essentials applies to an MSP');
reset role;
insert into s9 select 'cedoc', test.doc('Atlas Cyber Essentials Plus')::text;
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000a1');
select test.ok((select d ->> 'suggested' = 'partial' from (select gov.submit_compliance_evidence(test.w('ce'), test.w('cedoc')) d) x),
  'a certificate with no expiry date is drafted as partial');
select test.expect_error(format($q$select gov.assess_compliance(%L, 'meets', 'Checked')$q$, test.w('ce')), 'expiry date or mark it as having no expiry');
select gov.assess_compliance(test.w('ce'), 'meets', 'Certificate checked against the IASME register', '2027-01-31');
reset role;
select gov.run_daily_compliance('2026-12-01');
select test.ok((select alerts_sent = '{}' from gov.compliance_records where id = test.w('ce')), 'no alert 61 days out');
select gov.run_daily_compliance('2026-12-02');
select test.ok((select alerts_sent = '{60}' from gov.compliance_records where id = test.w('ce')), 'alert on 2 Dec 2026 (60 days)');
select gov.run_daily_compliance('2026-12-03');
select gov.run_daily_compliance('2027-01-01');
select test.ok((select alerts_sent @> '{30}' and not alerts_sent @> '{7}' from gov.compliance_records where id = test.w('ce')), 'alert on 1 Jan 2027 (30 days)');
select gov.run_daily_compliance('2027-01-23');
select test.ok((select not alerts_sent @> '{7}' from gov.compliance_records where id = test.w('ce')), 'no 7-day alert on 23 Jan');
select gov.run_daily_compliance('2027-01-24');
select test.ok((select alerts_sent @> '{7}' from gov.compliance_records where id = test.w('ce'))
               and (select count(*) = 3 from gov.notifications where kind = 'compliance_expiring' and user_id = '00000000-0000-0000-0000-0000000000a1'),
  'alert on 24 Jan 2027 (7 days): three alerts in all');
select gov.run_daily_compliance('2027-01-31');
select test.ok((select status = 'meets' from gov.compliance_records where id = test.w('ce')), 'still current on its expiry date');
select gov.run_daily_compliance('2027-02-01');
select test.ok((select status = 'expired' from gov.compliance_records where id = test.w('ce'))
               and exists (select 1 from gov.exceptions where kind = 'compliance_expired' and entity_id = test.w('ce') and created_at is not null),
  'test 1: a certificate expiring 31 Jan 2027 alerts 2 Dec, 1 Jan and 24 Jan, and raises compliance_expired on 1 Feb');
set role authenticated;

-- No personal data → no DPA requirement.
reset role;
set gov.deciding = 'on';
insert into gov.suppliers (tenant_id, name, supplier_type, personal_data, status) values (test.w('tenant'), 'Quiet Tools Ltd', 'hardware', false, 'active');
set gov.deciding = 'off';
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000a1');
select gov.refresh_compliance((select id from gov.suppliers where name = 'Quiet Tools Ltd'));
select test.ok((select r.applicability = 'not_applies' and r.status = 'not_applicable' and r.reason like 'No personal data%' from gov.compliance_records r
                join gov.compliance_requirements q on q.id = r.requirement_id join gov.suppliers s on s.id = r.supplier_id
                where s.name = 'Quiet Tools Ltd' and q.code = 'uk_gdpr_dpa'),
  'test 3: a supplier with no personal data access does not get the DPA requirement, with the reason');
-- Transfers: personal data outside the UK.
reset role;
update gov.engagements set data_countries = '{GB,PT}' where id = test.w('a2');
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000a1');
select gov.refresh_compliance(test.w('atlas'));
select test.ok((select applicability = 'applies' and reason like '%outside the UK (PT)%' from gov.compliance_records r join gov.compliance_requirements q on q.id = r.requirement_id
                where r.engagement_id = test.w('a2') and q.code = 'uk_gdpr_transfer'), 'personal data processed in Portugal needs a transfer mechanism');

-- Off-payroll: a determination per worker where the rules apply; disagreement response in 45 days.
select test.login('00000000-0000-0000-0000-0000000000a2');
reset role;
set gov.deciding = 'on';
insert into gov.assignments (tenant_id, engagement_id, person_name, role, location, start_date, rate, status)
values (test.w('tenant'), test.w('a3'), 'Jo Bloggs', 'Network engineer', 'UK', '2026-12-01', 500, 'active');
set gov.deciding = 'off';
insert into s9 select 'asg', id::text from gov.assignments where person_name = 'Jo Bloggs';
insert into s9 select 'opw', id::text from gov.opw_determinations where assignment_id = test.w('asg') and status = 'required';
set role authenticated;
select test.ok(test.w('opw') is not null, 'a staff-augmentation worker needs an off-payroll determination');
select test.login('00000000-0000-0000-0000-0000000000a1');
select test.expect_error(format($q$select gov.record_opw_determination(%L, 'inside', 'x')$q$, test.w('opw')), 'reasons');
select gov.record_opw_determination(test.w('opw'), 'inside', 'Works under our direction, as part of our team, on our equipment');
select test.ok(gov.record_opw_disagreement(test.w('opw'), '2027-03-02') = '2027-04-16',
  'test 2: a disagreement received on 2 Mar 2027 is due a response by 16 Apr 2027 (45 calendar days)');
-- A small-company client: no determination, the reason recorded.
select test.ok((select result = 'not_applies' from gov.compliance_applies('off_payroll', test.w('atlas'), test.w('a1'))), 'an outcome-based service is outside the rules');
-- Moving from the UK to Portugal triggers a re-check.
reset role;
set gov.deciding = 'on';
update gov.assignments set location = 'Portugal' where id = test.w('asg');
set gov.deciding = 'off';
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000a1');
select test.ok((select count(*) = 1 from gov.compliance_rechecks where source_id = test.w('asg') and reason like '%from UK to Portugal%')
               and exists (select 1 from gov.tasks where user_id = '00000000-0000-0000-0000-0000000000a1' and title like 'Compliance re-check%Portugal%'),
  'test 4: an assignment moving from the UK to Portugal triggers a re-check and a task for risk and compliance');
select test.ok((select status = 'determined' from gov.opw_determinations where id = test.w('opw'))
               and (select applicability = 'unknown' from gov.compliance_records r join gov.compliance_requirements q on q.id = r.requirement_id
                     where r.engagement_id = test.w('a3') and q.code = 'off_payroll'),
  'applicability is re-checked: a worker abroad is flagged unknown for a person to decide');

-- Remediation not completed proposes restrict to VL + RC.
select test.login('00000000-0000-0000-0000-0000000000a1');
select gov.create_remediation(test.w('ce'), '[{"text": "Renew Cyber Essentials Plus", "owner": "Atlas"}]', '2027-02-15');
reset role;
select gov.run_daily_compliance('2027-02-16');
select test.ok((select proposed_decision = 'restrict' and status = 'assessed' and source = 'compliance' from gov.supplier_incidents
                where supplier_id = test.w('atlas') and title like 'Remediation not completed%'),
  'failure to remediate proposes restricting the supplier to VL and RC');
set role authenticated;

-- ---------------------------------------------------------------------------
-- P2.9 Licences
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000b');   -- bob (finance)
insert into gov.licences (tenant_id, supplier_id, product, unit, entitled_quantity, unit_price, true_up_date, true_up_owner)
values (test.w('tenant'), test.w('atlas'), 'Atlas Desk', 'seat', 250, 12, '2027-06-30', '00000000-0000-0000-0000-00000000000b');
insert into s9 select 'lic', id::text from gov.licences where product = 'Atlas Desk';
select test.ok(exists (select 1 from gov.key_dates where id = test.w('lic') and source = 'licence' and owner_user = '00000000-0000-0000-0000-00000000000b')
               and exists (select 1 from gov.tasks where source_id = test.w('lic')), 'a true-up date is a key date with an owner');
insert into gov.licence_usage (tenant_id, licence_id, month, quantity) values (test.w('tenant'), test.w('lic'), '2026-10-01', 268);
select test.ok((select impact_amount = 216 and kind = 'licence_overuse' from gov.exceptions where entity_id = (select id from gov.licence_usage where licence_id = test.w('lic'))),
  'test 1: 250 seats, 268 used → exception with impact 18 × £12 = £216');
select test.expect_error(format($q$insert into gov.licence_usage (tenant_id, licence_id, month, quantity, unit) values (%L, %L, '2026-11-01', 9, 'credit')$q$,
  test.w('tenant'), test.w('lic')), 'conversion factor');
insert into gov.licence_usage (tenant_id, licence_id, month, quantity) values
  (test.w('tenant'), test.w('lic'), '2026-11-01', 150), (test.w('tenant'), test.w('lic'), '2026-12-01', 150);
select test.ok((select overlicensing_flagged_on is null from gov.licences where id = test.w('lic')), 'two low months are not enough');
insert into gov.licence_usage (tenant_id, licence_id, month, quantity) values (test.w('tenant'), test.w('lic'), '2027-01-01', 150);
select test.ok((select overlicensing_flagged_on is not null from gov.licences where id = test.w('lic')), 'test 2: three months at 60% usage → over-licensing flag');
-- AI provider terms.
insert into gov.licences (tenant_id, supplier_id, product, unit, entitled_quantity, unit_price, usage_unit, conversion_factor, is_ai, model_tier, training_terms)
values (test.w('tenant'), test.w('atlas'), 'Atlas AI', 'credit', 1000000, 0.002, 'api_call', 10, true, 'pro', 'No training on customer data');
insert into gov.licence_usage (tenant_id, licence_id, month, quantity, unit) values (test.w('tenant'), (select id from gov.licences where product = 'Atlas AI'), '2027-01-01', 5000, 'api_call');
select test.ok((select converted = 50000 from gov.licence_usage u join gov.licences l on l.id = u.licence_id where l.product = 'Atlas AI'),
  'usage in another unit is converted with the conversion factor');
update gov.licences set training_terms = 'Customer data may be used for training unless opted out' where product = 'Atlas AI';
select test.login('00000000-0000-0000-0000-0000000000a1');
select test.ok(exists (select 1 from gov.compliance_rechecks where source_entity = 'licence' and reason like '%training use%')
               and exists (select 1 from gov.tasks where user_id = '00000000-0000-0000-0000-0000000000a1' and title like '%training use%'),
  'test 3: an AI provider changing its training terms creates a compliance re-check task');

-- ---------------------------------------------------------------------------
-- P2.10 Renewals, notices, exit and re-sourcing
-- ---------------------------------------------------------------------------
reset role;
set gov.deciding = 'on';
insert into s9 select 'msa', test.doc('Atlas MSA signed')::text;
update gov.documents set agreement_id = test.w('agr') where id = test.w('msa');
insert into gov.extracted_items (tenant_id, document_id, kind, clause_type, label, value, page, status, confidence, key_date, notice_days, owner_user)
values (test.w('tenant'), test.w('msa'), 'key_date', 'term', 'Atlas MSA renewal', '{"date_type": "renewal"}', 3, 'extracted', 0.95, '2027-06-30', 60,
        '00000000-0000-0000-0000-00000000000c');
update gov.extracted_items set status = 'active' where label = 'Atlas MSA renewal';
insert into s9 select 'kd', id::text from gov.extracted_items where label = 'Atlas MSA renewal';
set gov.deciding = 'off';
select test.ok((select action_by from gov.key_dates where id = test.w('kd')) < '2027-05-01', 'the key date has an action-by date before the notice period');
select gov.run_daily_lifecycle('2026-09-01');
select test.ok(not exists (select 1 from gov.renewals where key_date_id = test.w('kd')), 'no brief more than 90 business days out');
select gov.run_daily_lifecycle('2027-01-04');
insert into s9 select 'rn', id::text from gov.renewals where key_date_id = test.w('kd');
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok(gov.start_renewal(test.w('kd')) = test.w('rn'), 'starting a renewal from a key date that already has one opens it');
select test.login('00000000-0000-0000-0000-00000000000b');
select test.expect_error(format($q$select gov.start_renewal(%L)$q$, test.w('kd')), 'can start a renewal');
reset role;
select test.ok((select brief ? 'performance' and brief ? 'spend_12m' and brief ? 'exceptions' and brief ? 'disputes' and brief ? 'compliance'
                       and jsonb_array_length(brief -> 'options') = 4 and supplier_id = test.w('atlas') from gov.renewals where id = test.w('rn')),
  'the renewal brief covers performance, spend, exceptions, disputes, compliance and the four options');
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol (VL)
select set_config('gov.today', (select (action_by + 3)::text from gov.renewals where id = test.w('rn')), false);
insert into s9 select 'rnreq', gov.record_renewal_decision(test.w('rn'), 'renegotiate', 90000, 'Prices are above market')::text;
select test.ok((select late from gov.renewals where id = test.w('rn'))
               and exists (select 1 from gov.exceptions where entity_id = test.w('rn') and kind = 'renewal_late_decision' and status not in ('closed', 'waived')),
  'test 2: a decision after the action-by date is flagged late and an exception remains');
select test.ok((select amount = 90000 and band_code = 'B' from gov.approval_requests where id = test.w('rnreq')), 'the decision routes by DoA on next-term value');
select test.approve_chain(test.w('rnreq'));
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok((select status = 'decided' from gov.renewals where id = test.w('rn'))
               and exists (select 1 from gov.exceptions where entity_id = test.w('rn') and kind = 'renewal_late_decision' and status not in ('closed', 'waived')),
  'approval records the decision; the late exception stays open');
select set_config('gov.today', '2026-12-01', false);

-- Non-renewal notice needs approval before it is sent.
insert into s9 select 'nt', gov.request_contract_notice(test.w('agr'), 'non_renewal', 'We give notice that we will not renew the Atlas MSA.', test.w('rn'))::text;
select test.expect_error(format($q$select gov.record_contract_notice_sent(%L, null, 'Sent by recorded delivery')$q$, test.w('nt')), 'only after approval');
select test.ok(true, 'test 4: a non-renewal notice cannot be sent without approval');
select test.ok((select notice_address = 'Company Secretary, 1 Atlas Way, Leeds' and notice_method = 'recorded delivery' from gov.contract_notices where id = test.w('nt')),
  'the notice goes to the contract''s notice address by its method');
select test.approve_chain((select approval_request_id from gov.contract_notices where id = test.w('nt')));
select test.login('00000000-0000-0000-0000-00000000000c');
select gov.record_contract_notice_sent(test.w('nt'), null, 'Royal Mail recorded delivery ref RD123456');
select test.ok((select status = 'sent' and proof_note like 'Royal Mail%' from gov.contract_notices where id = test.w('nt')), 'proof of delivery is stored');

-- Exit: Exited only when every item is done.
select test.login('00000000-0000-0000-0000-0000000000f1');   -- erin (VL + CM)
insert into s9 select 'xp', gov.draft_exit_plan(test.w('a2'), 'planned', 'Backup moves in-house')::text;
select test.ok((select count(*) = 6 and bool_and(owner_user is not null and due_date is not null) from gov.exit_items where plan_id = test.w('xp')),
  'the exit plan is drafted with six items, each with an owner and a due date');
select gov.complete_exit_item(i.id, 'Done') from gov.exit_items i where i.plan_id = test.w('xp') and i.kind in ('knowledge_transfer', 'asset_return', 'access_revocation', 'final_invoice');
select test.expect_error(format($q$select gov.complete_exit_item((select id from gov.exit_items where plan_id = %L and kind = 'data_return'), 'Done')$q$, test.w('xp')),
  'risk and compliance accept it');
reset role;
insert into s9 select 'cert1', test.doc('Atlas data return certificate')::text;
insert into s9 select 'cert2', test.doc('Atlas deletion certificate')::text;
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000a1');
select gov.accept_exit_certificate((select id from gov.exit_items where plan_id = test.w('xp') and kind = 'data_return'), test.w('cert1'), 'Checked');
select test.login('00000000-0000-0000-0000-0000000000f1');
select gov.mark_exit_item_issue((select id from gov.exit_items where plan_id = test.w('xp') and kind = 'deletion_certificate'), 'Atlas refuses to certify deletion');
select test.ok(exists (select 1 from gov.exceptions where kind = 'issue' and entity_id = (select id from gov.exit_items where plan_id = test.w('xp') and kind = 'deletion_certificate')),
  'a refused deletion certificate raises an Issue');
select test.login('00000000-0000-0000-0000-00000000000c');
select test.expect_error(format($q$select gov.mark_supplier_exited(%L)$q$, test.w('atlas')), 'deletion certificate');
select test.expect_error(format($q$select gov.complete_exit(%L)$q$, test.w('xp')), 'deletion certificate');
select test.ok(true, 'test 1: with the deletion certificate open, marking the supplier Exited is refused');
select test.login('00000000-0000-0000-0000-0000000000a1');
select gov.accept_exit_certificate((select id from gov.exit_items where plan_id = test.w('xp') and kind = 'deletion_certificate'), test.w('cert2'));
select test.login('00000000-0000-0000-0000-00000000000c');
select gov.complete_exit(test.w('xp'));
select test.ok((select status = 'closed' from gov.engagements where id = test.w('a2')) and (select status = 'active' from gov.suppliers where id = test.w('atlas')),
  'exiting one of several engagements closes only that engagement');

-- Early termination closes open work orders and drafts a termination notice.
reset role;
set gov.deciding = 'on';
insert into gov.work_orders (tenant_id, engagement_id, sow_version_id, ref, title, value, status) values
  (test.w('tenant'), test.w('a1'), test.w('a1v1'), 'WO-1', 'Hosting Q1', 5000, 'draft');
update gov.work_orders set status = 'issued' where ref = 'WO-1' and engagement_id = test.w('a1');
set gov.deciding = 'off';
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000c');
select gov.start_early_termination(test.w('a1'), 'Material breach of the hosting SLA', 'We terminate the hosting schedule for material breach.');
select test.ok((select status = 'cancelled' from gov.work_orders where ref = 'WO-1' and engagement_id = test.w('a1'))
               and exists (select 1 from gov.contract_notices where kind = 'termination' and status = 'pending_approval')
               and exists (select 1 from gov.exit_plans where engagement_id = test.w('a1') and kind = 'early_termination'),
  'early termination closes open work orders, drafts the notice for legal approval and starts the exit plan');
select test.ok((gov.final_invoice_reconciliation(test.w('a1')) ->> 'invoiced_pending')::numeric > 0, 'the final invoice is reconciled against accepted work');

-- Re-sourcing.
select test.login('00000000-0000-0000-0000-0000000000a2');   -- owen
insert into s9 select 'dm', gov.create_resourcing_demand(test.w('cm'), null, null, true, 'Northbridge delivered wave one well')::text;
select test.ok((select count(*) filter (where kind = 'functional') >= 4 and count(*) filter (where kind = 'service_level' and text like 'Platform availability%') = 1
                       and bool_and(not confirmed and source = 'ai_inferred')
                from gov.demand_requirements where demand_id = test.w('dm')),
  'test 3: a re-sourcing demand contains the current SOW lines and SLAs as draft requirements');
select test.ok((select incumbent_invited and incumbent_supplier_id = test.w('nbsup') and source_engagement_id = test.w('cm') from gov.demands where id = test.w('dm')),
  'the incumbent is invited, with the reason');

-- Hypercare.
select test.login('00000000-0000-0000-0000-0000000000a2');
select gov.set_hypercare(test.w('a3'), 10);
reset role;
update gov.engagements set hypercare_started_on = '2027-01-04' where id = test.w('a3');
select gov.run_daily_lifecycle('2027-01-15');
select test.ok((select hypercare_status = 'active' from gov.engagements where id = test.w('a3')), 'hypercare continues before 10 business days');
select gov.run_daily_lifecycle('2027-01-18');
select test.ok((select hypercare_status = 'met' from gov.engagements where id = test.w('a3')), 'hypercare exits after 10 business days without a critical exception');
set role authenticated;

-- ---------------------------------------------------------------------------
-- P2.11 Full sourcing
-- ---------------------------------------------------------------------------
reset role;
set gov.deciding = 'on';
insert into gov.suppliers (tenant_id, name, supplier_type, status, supplier_tenant_id) values (test.w('tenant'), 'Lone Wolf Consulting', 'consultancy', 'prospective', test.w('lw'));
insert into s9 select 'lwsup', id::text from gov.suppliers where name = 'Lone Wolf Consulting' and tenant_id = test.w('tenant');
update gov.suppliers set supplier_tenant_id = test.w('lw'), status = 'prospective' where id = test.w('lwsup');
update gov.suppliers set control_status = 'normal' where id = test.w('atlas');
update gov.demand_requirements set confirmed = true, hard = (kind = 'service_level') where demand_id = test.w('dm');   -- people confirm the drafts
set gov.deciding = 'off';
set role authenticated;
set gov.now = '2027-03-01 09:00:00+00';
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol (VL) runs the event
insert into s9 select 'se', gov.create_sourcing_event(test.w('tenant'), test.w('dm'), 'rfp', 'Cloud operations re-tender')::text;
select test.ok((select ai_drafted and jsonb_array_length(document -> 'sections') = 3 and demand_id = test.w('dm') from gov.sourcing_events where id = test.w('se'))
               and exists (select 1 from gov.sourcing_participants where event_id = test.w('se') and supplier_id = test.w('nbsup') and incumbent and status = 'invited'),
  'the RFP is drafted from the demand and the incumbent is invited');
select test.expect_error(format($q$select gov.set_evaluation_plan(%L, '[{"name": "Quality", "weight": 60}, {"name": "Price", "weight": 35}]')$q$, test.w('se')),
  'total exactly 100');
select test.ok(true, 'test 1: weights totalling 95 are refused');
select gov.set_evaluation_plan(test.w('se'), '[{"name": "Quality", "weight": 60}, {"name": "Price", "weight": 40}, {"name": "Insurance in place", "pass_fail": true}]');
select gov.set_evaluators(test.w('se'), array['00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000e1', '00000000-0000-0000-0000-0000000000a2']::uuid[]);
select gov.invite_participant(test.w('se'), test.w('lwsup'));
select gov.invite_participant(test.w('se'), test.w('atlas'));
select gov.update_sourcing_event(test.w('se'), null, null, null, '2027-03-12 17:00:00 Europe/London', 'Europe/London', 36);
select test.ok(not gov.is_participant_of(test.w('se')), 'nothing is visible to suppliers before publication');
insert into s9 select 'pubreq', gov.request_rfx_publish(test.w('se'))::text;
select test.approve_chain(test.w('pubreq'));
select test.login('00000000-0000-0000-0000-0000000000b1');   -- sam (Northbridge)
select test.ok((select status = 'published' and participant_status = 'invited' from gov.my_rfx() where event_id = test.w('se')), 'after approval the invited supplier sees the RFP');
select gov.ask_rfx_question(test.w('se'), 'Is weekend cover required?');
select test.login('00000000-0000-0000-0000-00000000000c');
select gov.approve_rfx_answer((select id from gov.rfx_questions where event_id = test.w('se')), 'Yes: weekend cover for priority 1 incidents.');
select test.login('00000000-0000-0000-0000-0000000000b3');   -- Lone Wolf sees the answer, not who asked
select test.ok((select count(*) = 1 and bool_and(not mine and answer like 'Yes%') from gov.rfx_questions_for(test.w('se'))), 'answers go to every participant, anonymised');
select test.ok((select count(*) = 0 from gov.rfx_questions), 'another supplier cannot read who asked');
-- Amendment 2 business days before the close forces a new deadline.
select test.login('00000000-0000-0000-0000-00000000000c');
set gov.now = '2027-03-10 10:00:00+00';
insert into s9 select 'newdl', gov.issue_amendment(test.w('se'), 'Added weekend cover to the service levels')::text;
select test.ok((select v::timestamptz = '2027-03-15 17:00:00+00' from s9 where k = 'newdl')
               and (select forced from gov.rfx_amendments where event_id = test.w('se') order by issued_at desc limit 1),
  'test 4: an amendment 2 business days before close forces a new deadline 3 business days after it');
-- Proposals.
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select jsonb_array_length(p -> 'missing_answers') > 0 from (select gov.proposal_precheck(test.w('se'), '{}', '[]') p) x),
  'the supplier sees missing mandatory answers before submitting');
select gov.submit_proposal(test.w('se'), (select jsonb_object_agg(q ->> 'id', 'We will.') from gov.sourcing_events, jsonb_array_elements(document -> 'questions') q where id = test.w('se')),
  '[{"item": "Managed cloud operations", "amount": 5000, "basis": "monthly"}]', 'GBP', 36);
select test.login('00000000-0000-0000-0000-0000000000b3');
select gov.submit_proposal(test.w('se'), (select jsonb_object_agg(q ->> 'id', 'Yes.') from gov.sourcing_events, jsonb_array_elements(document -> 'questions') q where id = test.w('se')),
  '[{"item": "Managed cloud operations", "amount": 4500, "basis": "monthly"}]', 'GBP', 36);
select test.login('00000000-0000-0000-0000-00000000000c');
select gov.record_proposal((select id from gov.sourcing_participants where event_id = test.w('se') and supplier_id = test.w('atlas')), null,
  '[{"item": "Managed cloud operations", "amount": 4000, "basis": "monthly", "confidence": 0.7}]', 'GBP', 36);
set gov.now = '2027-03-15 17:01:00+00';
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.expect_error(format($q$select gov.submit_proposal(%L, '{}', '[{"item": "x", "amount": 1}]')$q$, test.w('se')), 'Submissions closed at 15 Mar 2027 17:00');
select test.ok(true, 'test 3: a submission at 17:01 against a 17:00 Europe/London deadline is refused');
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok(gov.close_submissions(test.w('se')) = 'competitive', 'three responses: evaluation starts');
select test.ok((select bool_or(s ->> 'supplier' = 'Atlas Cloud Ltd' and s ->> 'flag' = 'pricing not confirmed')
                       and bool_or(s ->> 'supplier' = 'Northbridge IT Services Ltd' and (s ->> 'term_value_gbp')::numeric = 180000)
                from jsonb_array_elements(gov.commercial_comparison(test.w('se')) -> 'suppliers') s)
               and jsonb_array_length(gov.commercial_comparison(test.w('se')) -> 'assumptions') >= 4,
  'test 7: an unconfirmed low-confidence price flags that supplier; figures are normalised with assumptions stated');
-- Scoring: COI first; scores hidden until everyone submits.
reset role;
create temp table sc as select p.id participant, c.id criterion, s.name supplier, c.name criterion_name from gov.sourcing_participants p
  join gov.suppliers s on s.id = p.supplier_id cross join gov.evaluation_criteria c where p.event_id = test.w('se') and c.event_id = test.w('se') and p.status = 'responded';
grant select on sc to authenticated;
create function test.scores(p_quality_nb integer) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('participant', participant, 'criterion', criterion,
    'score', case when supplier like 'Northbridge%' and criterion_name = 'Quality' then p_quality_nb when supplier like 'Northbridge%' then 4 else 3 end,
    'rationale', 'Scored against the criterion')) from sc;
$$;
grant execute on function test.scores(integer) to authenticated;
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000f1');
select test.expect_error($q$select gov.submit_scores(test.w('se'), test.scores(1))$q$, 'conflict of interest');
select gov.declare_coi(test.w('se'), false, null);
select gov.submit_scores(test.w('se'), test.scores(1));
select test.ok((select plan_locked from gov.sourcing_events where id = test.w('se')), 'the plan locks when the first score is submitted');
select test.expect_error(format($q$select gov.set_evaluation_plan(%L, '[{"name": "Quality", "weight": 100}]')$q$, test.w('se')), 'locked');
select test.login('00000000-0000-0000-0000-0000000000e1');   -- dan
select gov.declare_coi(test.w('se'), false, null);
select test.ok((select count(*) = 0 from gov.evaluation_scores), 'another evaluator cannot see scores before everyone submits');
select gov.submit_scores(test.w('se'), test.scores(4));
select test.login('00000000-0000-0000-0000-0000000000a2');   -- owen
select gov.declare_coi(test.w('se'), false, null);
select gov.submit_scores(test.w('se'), test.scores(5));
select test.ok((select count(*) = 27 from gov.evaluation_scores), 'once all have submitted, the scores are visible');
select test.ok((select count(*) = 1 and bool_and(scores = array[1, 4, 5] and not moderated) from gov.moderation_needed(test.w('se'))),
  'test 2: scores of 1, 4 and 5 on one criterion require moderation');
select test.login('00000000-0000-0000-0000-00000000000c');
select test.expect_error(format($q$select gov.recommend_award(%L, (select id from gov.sourcing_participants where event_id = %L and supplier_id = %L), 180000, 'Best value')$q$,
  test.w('se'), test.w('se'), test.w('nbsup')), 'Moderate the scores');
select test.expect_error(format($q$select gov.moderate_score(%L, (select participant from sc where supplier like 'Northbridge%%' limit 1),
  (select criterion from sc where criterion_name = 'Quality' limit 1), 4, 'Agreed in moderation')$q$, test.w('se')), 'Procurement moderates');
select test.login('00000000-0000-0000-0000-00000000000a');   -- alice moderates
select gov.moderate_score(test.w('se'), (select participant from sc where supplier like 'Northbridge%' limit 1),
  (select criterion from sc where criterion_name = 'Quality' limit 1), 4, 'Agreed in moderation: strong delivery evidence, weaker on innovation');
select test.ok((select weighted_score = 80.0 and passed from gov.evaluation_results(test.w('se')) where supplier like 'Northbridge%'),
  'the weighted result uses the moderated score: 60 × 4/5 + 40 × 4/5 = 80');
-- Shortlist with COI declarations.
insert into s9 select 'slreq', gov.request_shortlist(test.w('se'),
  array(select id from gov.sourcing_participants where event_id = test.w('se') and supplier_id in (test.w('nbsup'), test.w('lwsup'))), 'Top two on quality')::text;
select test.ok((select jsonb_array_length(payload -> 'coi') = 3 from gov.approval_requests where id = test.w('slreq')), 'the shortlist approval carries every evaluator''s declaration');
select test.approve_chain(test.w('slreq'));
select test.login('00000000-0000-0000-0000-00000000000c');
-- Negotiation record and playbook.
select gov.add_negotiation_round((select id from gov.sourcing_participants where event_id = test.w('se') and supplier_id = test.w('nbsup')), 'playbook', 'Walk-away: £5,200 a month');
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.ok((select count(*) = 0 from gov.negotiation_rounds), 'the playbook is hidden from an engagement owner');
-- Award.
select test.login('00000000-0000-0000-0000-00000000000c');
insert into s9 select 'awreq', gov.recommend_award(test.w('se'), (select id from gov.sourcing_participants where event_id = test.w('se') and supplier_id = test.w('nbsup')),
  180000, 'Highest moderated score within budget')::text;
select test.ok((select amount = 180000 and band_code = 'B' and action_type = 'award' from gov.approval_requests where id = test.w('awreq')),
  'test 5: a £180,000 three-year award routes on £180,000');
select gov.draft_award_letters(test.w('se'));
select test.expect_error(format($q$select gov.send_award_letters(%L)$q$, test.w('se')), 'only after the award is approved');
select test.ok(true, 'test 6: letters cannot be sent before award approval');
select test.approve_chain(test.w('awreq'));
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok((select status = 'awarded' and award_agreement_id is not null from gov.sourcing_events where id = test.w('se'))
               and (select contract_value = 180000 from gov.agreements where id = (select award_agreement_id from gov.sourcing_events where id = test.w('se'))),
  'an approved award creates a draft agreement');
select test.ok(gov.send_award_letters(test.w('se')) = 3, 'letters go after approval');
select test.login('00000000-0000-0000-0000-0000000000b3');   -- Lone Wolf
select test.ok((select count(*) = 1 and bool_and(kind = 'unsuccessful' and body not like '%Northbridge%') from gov.award_letters),
  'an unsuccessful bidder sees only its own letter and score summary');
select test.ok((select count(*) = 0 from gov.evaluation_scores) and (select count(*) = 0 from gov.proposals where participant_id <> gov.my_participant(test.w('se'))),
  'a supplier never sees scores or other proposals');
reset gov.now;

-- ---------------------------------------------------------------------------
-- P2.12 Reviews and the public grade
-- ---------------------------------------------------------------------------
reset role;
set gov.deciding = 'on';
update gov.supplier_profiles set discoverable = true where tenant_id = test.w('nb');
insert into gov.suppliers (tenant_id, name, status, supplier_tenant_id) values
  (test.w('cov'), 'Northbridge IT Services Ltd', 'active', test.w('nb')), (test.w('rep'), 'Northbridge IT Services Ltd', 'active', test.w('nb'));
update gov.suppliers set supplier_tenant_id = test.w('nb') where name = 'Northbridge IT Services Ltd' and tenant_id in (test.w('cov'), test.w('rep'));
delete from gov.performance_snapshots where supplier_tenant_id = test.w('nb');
insert into gov.performance_snapshots (tenant_id, supplier_id, supplier_tenant_id, month, metrics)
select s.tenant_id, s.id, test.w('nb'), '2027-05-01', '{"sla_met": 9, "sla_breached": 1, "acceptances": 4, "first_time_acceptances": 4, "exceptions_opened": 1, "evidence_on_time_pct": 90}'
  from gov.suppliers s where s.supplier_tenant_id = test.w('nb') and s.tenant_id in (test.w('tenant'), test.w('cov'));
set gov.deciding = 'off';
set gov.today = '2027-06-01';
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000b1');   -- sam gives consent
select gov.set_review_consent(test.w('nb'), true);
select test.login('00000000-0000-0000-0000-0000000000b3');   -- a prospect
select test.ok((select p ->> 'grade_label' = 'Not yet graded' and p ->> 'grade' is null from (select gov.public_supplier_profile(test.w('nb')) p) x),
  'test 1: a supplier with 2 contributing customers shows ''Not yet graded''');
reset role;
insert into gov.performance_snapshots (tenant_id, supplier_id, supplier_tenant_id, month, metrics)
select s.tenant_id, s.id, test.w('nb'), '2027-05-01', '{"sla_met": 9, "sla_breached": 1, "acceptances": 4, "first_time_acceptances": 4, "exceptions_opened": 1, "evidence_on_time_pct": 90}'
  from gov.suppliers s where s.supplier_tenant_id = test.w('nb') and s.tenant_id = test.w('rep');
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000b3');
select test.ok((select p ->> 'grade' = 'A' and not (p ? 'metrics') and not (p::text ~ 'sla_met|evidence_on_time|exceptions_opened') from (select gov.public_supplier_profile(test.w('nb')) p) x),
  'with 3 contributing customers the grade shows (A: 0.4×90 + 0.3×100 + 0.2×90 + 0.1×90 = 93)');
-- Reviews: Halden's eligible engagement, moderated by Collabov.
select test.login('00000000-0000-0000-0000-0000000000a2');   -- owen
set gov.today = '2027-03-01';
select test.expect_error(format($q$select gov.write_review(%L, 5, 'Great', 'Too new to review: only eight weeks in')$q$, test.w('cm')), 'active for more than 90 days');
set gov.today = '2027-06-01';
insert into s9 select 'rv', gov.write_review(test.w('cm'), 5, 'Calm, careful migration', 'The team moved wave one without a single priority 1 incident.')::text;
select test.ok((select status = 'pending' and moderation_due = '2027-06-08' from gov.supplier_reviews where id = test.w('rv')), 'a review waits for moderation within 5 business days');
select test.login('00000000-0000-0000-0000-0000000000c2');   -- Collabov moderator
select test.ok((select count(*) = 1 from gov.review_queue()), 'the moderator sees the queue');
select gov.moderate_review(test.w('rv'), true, null);
reset role;
insert into gov.supplier_reviews (tenant_id, supplier_id, supplier_tenant_id, engagement_id, author_user, author_first_name, rating, title, body, status, moderation_due)
select s.tenant_id, s.id, test.w('nb'), test.w('cm'), u, 'Pat', 4, 'Solid support', 'Reliable service desk and clear monthly reporting.', 'published', '2027-06-08'
  from gov.suppliers s, (values ('00000000-0000-0000-0000-00000000000b'::uuid), ('00000000-0000-0000-0000-0000000000e1'::uuid)) v(u)
 where s.supplier_tenant_id = test.w('nb') and s.tenant_id = case when u = '00000000-0000-0000-0000-00000000000b' then test.w('cov') else test.w('rep') end;
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000b3');
select test.ok((select jsonb_array_length(p -> 'reviews') = 3 and p -> 'reviews' -> 0 ->> 'first_name' is not null and not (p::text ~ 'owen|@')
                from (select gov.public_supplier_profile(test.w('nb')) p) x),
  'test 2: a prospect sees the grade and reviews (first names only), never delivery or ticket metrics');
select test.login('00000000-0000-0000-0000-0000000000b1');   -- sam responds once
select gov.respond_to_review(test.w('rv'), 'Thank you, it was a pleasure.');
select test.expect_error(format($q$select gov.respond_to_review(%L, 'Again')$q$, test.w('rv')), 'once');
select gov.set_review_consent(test.w('nb'), false);
select test.login('00000000-0000-0000-0000-0000000000b3');
select test.ok((select jsonb_array_length(p -> 'reviews') = 0 and p ->> 'grade' is null and p ->> 'grade_label' = 'Not published'
                from (select gov.public_supplier_profile(test.w('nb')) p) x),
  'test 3: a supplier without consent has no published reviews or grade');
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select (g ->> 'graded')::boolean and g ->> 'grade' = 'A' and not (g ->> 'consent')::boolean from (select gov.my_grade(test.w('nb')) g) x),
  'the supplier still sees its own grade');
select gov.challenge_grade(test.w('nb'), 'Our April SLA data was incomplete');
select test.ok((select due_date = '2027-06-15' from gov.grade_challenges where supplier_tenant_id = test.w('nb')), 'a grade challenge is due within 10 business days');

-- Outsiders.
select test.login('00000000-0000-0000-0000-00000000000d');   -- mallory
select test.ok((select count(*) = 0 from gov.supplier_incidents) and (select count(*) = 0 from gov.sourcing_events) and (select count(*) = 0 from gov.compliance_records)
               and (select count(*) = 0 from gov.licences) and (select count(*) = 0 from gov.renewals),
  'an outsider sees no incidents, sourcing, compliance, licences or renewals');
select test.expect_error(format($q$select gov.supplier_impact(%L)$q$, test.w('atlas')), 'not found');

reset role;
select test.login(null);
select test.ok((select gov.run_daily_all('2027-06-02') ?& array['compliance_alerts', 'renewal_briefs', 'rfx_closed']), 'the daily job runs the stage 9 rules');

\echo 'All stage 9 tests passed'
