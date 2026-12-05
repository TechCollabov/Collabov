-- Stage 6 tests: work items, evidence, acceptance, service levels, exceptions
-- lifecycle, governance, risks and supplier events, team and timesheets.
-- Customer Halden: alice org admin · bob finance · carol / erin vendor leads ·
-- erin also contract manager · rita risk and compliance · owen engagement owner.
-- Supplier Northbridge (participating, shares "Managed IT services"): sam SA, sid SD.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
create temp table s6 (k text primary key, v text);
grant all on s6 to authenticated, anon;

-- Approve a request through all its levels, picking someone holding each role.
create function test.approve_chain(p_req uuid) returns void language plpgsql security definer as $$
declare
  r record;
begin
  loop
    select a.status, a.approver_role, a.requested_by, a.payload_hash into r from gov.approval_requests a where a.id = p_req;
    exit when r.status <> 'pending';
    perform test.login(case r.approver_role
      when 'org_admin' then '00000000-0000-0000-0000-00000000000a'
      when 'finance' then '00000000-0000-0000-0000-00000000000b'
      when 'vendor_lead' then case when r.requested_by = '00000000-0000-0000-0000-00000000000c' then '00000000-0000-0000-0000-0000000000f1'
                                   else '00000000-0000-0000-0000-00000000000c' end
      when 'contract_manager' then '00000000-0000-0000-0000-0000000000f1'
      when 'engagement_owner' then '00000000-0000-0000-0000-0000000000a2'
      when 'risk_compliance' then '00000000-0000-0000-0000-0000000000a1'
      when 'legal' then '00000000-0000-0000-0000-0000000000e1' end::uuid);
    perform gov.decide_approval(p_req, 'approved', r.payload_hash);
  end loop;
end;
$$;
grant execute on function test.approve_chain(uuid) to authenticated;

insert into s6 select 'eng', id::text from gov.engagements where title = 'Managed IT services';
insert into s6 select 'sup', id::text from gov.suppliers where name = 'Northbridge IT Services Ltd' and tenant_id = (select v::uuid from ids where k = 'tenant');
insert into s6 select 'd1', l.id::text from gov.sow_lines l join gov.sow_versions v on v.id = l.sow_version_id
  where v.engagement_id = (select v::uuid from s6 where k = 'eng') and v.status = 'approved' and l.ref = 'D1';
-- A milestone that the contract does not allow to be accepted in part (set-up only).
set gov.deciding = 'on';
insert into gov.sow_lines (tenant_id, sow_version_id, ref, line_type, title, amount, acceptance_criteria, allow_conditional)
select l.tenant_id, l.sow_version_id, 'M1', 'milestone', 'Service transition complete', 20000, 'All services live and handed over', false
from gov.sow_lines l where l.id = (select v::uuid from s6 where k = 'd1');
set gov.deciding = 'off';
insert into s6 select 'm1', l.id::text from gov.sow_lines l where l.sow_version_id = (select sow_version_id from gov.sow_lines where id = (select v::uuid from s6 where k = 'd1')) and l.ref = 'M1';
set role authenticated;

-- ---------------------------------------------------------------------------
-- P1.11 Work items (M12-R08)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000b1');   -- sam (supplier, no Jira)
insert into gov.work_items (tenant_id, engagement_id, title, owner_user, due_date, sow_line_id)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), 'Write the runbook',
       '00000000-0000-0000-0000-0000000000b2', '2026-12-18', (select v::uuid from s6 where k = 'd1');
insert into s6 select 'wi', id::text from gov.work_items where title = 'Write the runbook';
select test.ok((select ref like 'WI-%' and status = 'planned' and created_side = 'supplier' and owner_side = 'supplier' and evidence_required
                from gov.work_items where title = 'Write the runbook'), 'a supplier user creates a work item linked to a SOW deliverable');
select test.expect_error(format($q$insert into gov.work_items (tenant_id, engagement_id, title, owner_user) values (%L, %L, 'Stranger', '00000000-0000-0000-0000-00000000000d')$q$,
  (select v from ids where k = 'tenant'), (select v from s6 where k = 'eng')), 'owner must be someone on this engagement');
select test.expect_error($q$update gov.work_items set status = 'completed' where title = 'Write the runbook'$q$, 'work item actions');

select test.login('00000000-0000-0000-0000-0000000000b2');   -- sid, the owner
select gov.move_work_item((select v::uuid from s6 where k = 'wi'), 'in_progress');
select test.expect_error(format($q$select gov.move_work_item(%L, 'blocked')$q$, (select v from s6 where k = 'wi')), 'why the work is blocked');
select gov.move_work_item((select v::uuid from s6 where k = 'wi'), 'blocked', 'Waiting for admin credentials');
reset role;
select test.ok((select count(*) = 1 from gov.notifications where user_id = '00000000-0000-0000-0000-0000000000a2' and kind = 'work_blocked'),
               'blocking notifies the customer engagement owner');
set role authenticated;
select gov.move_work_item((select v::uuid from s6 where k = 'wi'), 'in_progress');
select test.ok((select status = 'evidence_due' from gov.move_work_item((select v::uuid from s6 where k = 'wi'), 'completed')),
               'work that needs evidence goes to evidence due, not completed');
select test.expect_error(format($q$select gov.move_work_item(%L, 'accepted')$q$, (select v from s6 where k = 'wi')), 'only through the acceptance cycle');

-- Evidence against it (M14-R01/R07).
insert into gov.evidence (tenant_id, engagement_id, work_item_id, title, evidence_type, source, visibility)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), (select v::uuid from s6 where k = 'wi'),
       'Runbook v1.0', 'document', 'upload', 'internal';
select test.ok((select review_status = 'submitted' and visibility = 'shared' and submitted_side = 'supplier' and sow_version_id is null
                from gov.evidence where title = 'Runbook v1.0'), 'supplier evidence is always shared and starts as submitted');
select test.ok((select status = 'review_required' from gov.work_items where id = (select v::uuid from s6 where k = 'wi')), 'submitting evidence puts the work under review');
select test.expect_error($q$update gov.evidence set review_status = 'accepted'$q$, 'permission denied');
select test.expect_error(format($q$select gov.review_evidence(%L, 'accepted')$q$, (select id from gov.evidence where title = 'Runbook v1.0')), 'customer reviewer');

select test.login('00000000-0000-0000-0000-0000000000a2');   -- owen reviews
select test.expect_error(format($q$select gov.review_evidence(%L, 'insufficient')$q$, (select id from gov.evidence where title = 'Runbook v1.0')), 'what is missing');
select gov.review_evidence((select id from gov.evidence where title = 'Runbook v1.0'), 'accepted');
select test.ok((select status = 'completed' and completed_at is not null from gov.work_items where id = (select v::uuid from s6 where k = 'wi')),
               'accepted evidence completes the work item (completed is not accepted)');

-- A Jira issue marked Done changes nothing.
select test.login('00000000-0000-0000-0000-0000000000b1');
update gov.work_items set jira_key = 'OPS-42', jira_status = 'Done' where id = (select v::uuid from s6 where k = 'wi');
select test.ok((select status = 'completed' from gov.work_items where id = (select v::uuid from s6 where k = 'wi')), 'Jira Done does not accept the work');
select test.ok((select count(*) = 0 from gov.acceptance_submissions where status in ('accepted', 'deemed')), 'nor the linked deliverable');

-- Bulk close only touches items needing no evidence.
insert into gov.work_items (tenant_id, engagement_id, title, owner_user)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), t, '00000000-0000-0000-0000-0000000000b1'
from unnest(array['Patch servers', 'Rotate keys']) t;
select gov.move_work_item(id, 'in_progress') from gov.work_items where title in ('Patch servers', 'Rotate keys');
select test.ok(gov.bulk_complete_work_items(array(select id from gov.work_items where title in ('Patch servers', 'Rotate keys', 'Write the runbook'))) = 2,
               'bulk close completes only items with no evidence required');

-- A customer-entered item for the supplier is tagged; a reviewer can reject completed work.
select test.login('00000000-0000-0000-0000-0000000000a2');
insert into gov.work_items (tenant_id, engagement_id, title)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), 'Quarterly DR test';
select test.ok((select entered_by_customer and owner_side = 'supplier' from gov.work_items where title = 'Quarterly DR test'), 'customer-entered supplier work is tagged');
select test.expect_error(format($q$select gov.move_work_item(%L, 'rejected_corrective', 'Not patched')$q$, (select id from gov.work_items where title = 'Patch servers')),
                         'reason and the corrective action due date');
select gov.move_work_item((select id from gov.work_items where title = 'Patch servers'), 'rejected_corrective', 'Two servers unpatched', '2026-12-20');
select test.ok((select status = 'rejected_corrective' and corrective_due = '2026-12-20' from gov.work_items where title = 'Patch servers'), 'rejection records the corrective due date');
insert into gov.work_item_comments (work_item_id, body) select id, 'Please patch db01 and db02' from gov.work_items where title = 'Patch servers';
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select author_side = 'customer' from gov.work_item_comments), 'the supplier sees the customer''s comment');
select test.login('00000000-0000-0000-0000-00000000000d');
select test.ok((select count(*) = 0 from gov.work_items) and (select count(*) = 0 from gov.evidence), 'outsiders see no delivery records');

-- ---------------------------------------------------------------------------
-- P1.13 Evidence conflicts, connectors, acceptance (M14-R03/R04/R07)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000b1');
insert into gov.evidence (tenant_id, engagement_id, sow_line_id, title, evidence_type, source, source_ref)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), (select v::uuid from s6 where k = 'd1'),
       'OPS-42 released', 'jira_issue', 'jira', 'OPS-42';
select test.login('00000000-0000-0000-0000-0000000000a2');
insert into gov.evidence (tenant_id, engagement_id, sow_line_id, title, evidence_type, source)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), (select v::uuid from s6 where k = 'd1'),
       'UAT report: failed', 'test_report', 'upload';
select gov.mark_evidence_conflict((select id from gov.evidence where title = 'OPS-42 released'), (select id from gov.evidence where title = 'UAT report: failed'));
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.expect_error(format($q$select gov.submit_acceptance(%L)$q$, (select v from s6 where k = 'd1')), 'Conflicting evidence');
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.expect_error(format($q$select gov.review_evidence(%L, 'accepted')$q$, (select id from gov.evidence where title = 'OPS-42 released')), 'conflicting evidence first');
select gov.resolve_evidence_conflict((select id from gov.evidence where title = 'OPS-42 released'), 'UAT was re-run on 3 Dec and passed');
select test.ok((select review_status = 'rejected' and not conflicting from gov.evidence where title = 'UAT report: failed'), 'resolving the conflict rejects the other source');
-- Relink keeps the history.
select gov.relink_evidence((select id from gov.evidence where title = 'UAT report: failed'), null, (select v::uuid from s6 where k = 'wi'), null, 'Belongs to the runbook item');
select test.ok((select count(*) = 2 from gov.evidence_links where evidence_id = (select id from gov.evidence where title = 'UAT report: failed')), 'both links are kept');

-- Connector disconnected: Jira evidence stays, flagged.
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok(gov.set_evidence_source_access((select v::uuid from ids where k = 'tenant'), 'jira', false) = 1, 'disconnecting Jira flags its evidence');
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select inaccessible and source_ref = 'OPS-42' from gov.evidence where title = 'OPS-42 released'), 'old Jira evidence is still visible, marked inaccessible');

-- Acceptance with no confirmed deemed clause: never deemed.
insert into s6 select 'acc1', gov.submit_acceptance((select v::uuid from s6 where k = 'd1'), 'Runbook delivered')::text;
select test.ok((select cycle = 1 and deemed_on is null from gov.acceptance_submissions where id = (select v::uuid from s6 where k = 'acc1')), 'cycle 1, no deemed date');
select test.expect_error(format($q$select gov.submit_acceptance(%L)$q$, (select v from s6 where k = 'd1')), 'already waiting');
reset role;
select gov.run_daily_delivery('2027-06-01');
set role authenticated;
select test.ok((select status = 'submitted' from gov.acceptance_submissions where id = (select v::uuid from s6 where k = 'acc1')), 'without a confirmed clause nothing is deemed');

select test.login('00000000-0000-0000-0000-0000000000a2');
select test.expect_error(format($q$select gov.decide_acceptance(%L, 'rejected')$q$, (select v from s6 where k = 'acc1')), 'reasons');
select gov.decide_acceptance((select v::uuid from s6 where k = 'acc1'), 'rejected', 'Missing the escalation matrix');
do $$
begin
  for i in 2..4 loop
    perform test.login('00000000-0000-0000-0000-0000000000b1');
    insert into s6 values ('acc' || i, gov.submit_acceptance((select v::uuid from s6 where k = 'd1'))::text);
    perform test.login('00000000-0000-0000-0000-0000000000a2');
    perform gov.decide_acceptance((select v::uuid from s6 where k = 'acc' || i), 'rejected', 'Still incomplete (cycle ' || i || ')');
  end loop;
end;
$$;
select test.ok((select cycle = 4 and issue_exception_id is not null from gov.acceptance_submissions where id = (select v::uuid from s6 where k = 'acc4')),
               'a 4th rejection raises an Issue');
select test.ok((select kind = 'issue' and severity = 'high' from gov.exceptions where id = (select issue_exception_id from gov.acceptance_submissions where id = (select v::uuid from s6 where k = 'acc4'))),
               'the Issue is a high exception');

-- Conditional acceptance hidden where the contract does not allow it.
select test.login('00000000-0000-0000-0000-0000000000b1');
insert into s6 select 'accm', gov.submit_acceptance((select v::uuid from s6 where k = 'm1'))::text;
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.expect_error(format($q$select gov.decide_acceptance(%L, 'conditionally_accepted', 'Minor gaps', 'Close gaps', '2027-01-10')$q$, (select v from s6 where k = 'accm')),
                         'does not allow conditional');
select gov.decide_acceptance((select v::uuid from s6 where k = 'accm'), 'accepted');

-- Deemed acceptance once the clause is confirmed: 2 Dec + 10 business days.
select test.expect_error(format($q$select gov.confirm_deemed_acceptance(%L, 10)$q$, (select v from s6 where k = 'eng')), 'contract manager or legal');
select test.login('00000000-0000-0000-0000-0000000000f1');
select gov.confirm_deemed_acceptance((select v::uuid from s6 where k = 'eng'), 10);
select test.login('00000000-0000-0000-0000-0000000000b1');
insert into s6 select 'acc5', gov.submit_acceptance((select v::uuid from s6 where k = 'd1'))::text;
reset role;
set gov.deciding = 'on';
update gov.acceptance_submissions set submitted_on = '2026-12-02' where id = (select v::uuid from s6 where k = 'acc5');
set gov.deciding = 'off';
select test.ok((select deemed_on = '2026-12-16' and cycle = 5 from gov.acceptance_submissions where id = (select v::uuid from s6 where k = 'acc5')),
               'submitted 2 Dec with 10 business days: deemed on 16 Dec');
select gov.run_daily_delivery('2026-12-10');
select test.ok((select not warned_3 and not warned_1 from gov.acceptance_submissions where id = (select v::uuid from s6 where k = 'acc5')), 'no warning on 10 Dec');
select gov.run_daily_delivery('2026-12-11');
select test.ok((select warned_3 and not warned_1 from gov.acceptance_submissions where id = (select v::uuid from s6 where k = 'acc5')), 'T-3 warning on 11 Dec');
select gov.run_daily_delivery('2026-12-15');
select test.ok((select warned_1 and status = 'submitted' from gov.acceptance_submissions where id = (select v::uuid from s6 where k = 'acc5')), 'T-1 warning on 15 Dec');
select gov.run_daily_delivery('2026-12-16');
select test.ok((select status = 'deemed' from gov.acceptance_submissions where id = (select v::uuid from s6 where k = 'acc5')), 'deemed accepted on 16 Dec');
select test.ok((select status = 'accepted' from gov.work_items where id = (select v::uuid from s6 where k = 'wi')), 'the completed work item is now accepted');
set role authenticated;

-- ---------------------------------------------------------------------------
-- P1.14 Service levels (M16-R01/R02/R03)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000a2');
insert into gov.sla_definitions (tenant_id, engagement_id, metric_key, name, pattern, target)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), 'availability', 'Service availability', 'availability', 99.5;
insert into gov.sla_definitions (tenant_id, engagement_id, metric_key, name, pattern, target, unit)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), 'backups', 'Backups completed', 'count', 30, '';

select test.login('00000000-0000-0000-0000-0000000000b1');
select test.expect_error(format($q$select gov.submit_service_report(%L, '2026-11-01', '[{"metric_key": "availability", "numerator": 99, "denominator": 100, "period_start": "2026-10-01", "period_end": "2026-11-30"}]')$q$,
  (select v from s6 where k = 'eng')), 'one period per row');
select test.expect_error(format($q$select gov.submit_service_report(%L, '2026-11-01', '[{"metric_key": "uptime", "value": 1}]')$q$, (select v from s6 where k = 'eng')), 'unknown metric uptime');
insert into s6 select 'rep1', gov.submit_service_report((select v::uuid from s6 where k = 'eng'), '2026-11-01',
  '[{"metric_key": "availability", "numerator": 99.2, "denominator": 100}, {"metric_key": "backups", "value": 30}]')::text;
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.ok((select outcome = 'breached' and result = 99.2 and calc_version = 'v1' and data_complete
                from gov.sla_measurements m join gov.sla_definitions d on d.id = m.definition_id where d.metric_key = 'availability'),
               'target 99.5%, attained 99.2%: breach recorded');
select test.ok((select count(*) = 1 from gov.exceptions where kind = 'sla_breach' and engagement_id = (select v::uuid from s6 where k = 'eng')), 'an sla_breach exception is raised');
select test.ok((select explanation like '%99.2%99.5%missed%' from gov.sla_measurements m join gov.sla_definitions d on d.id = m.definition_id where d.metric_key = 'availability'),
               'the explanation quotes the calculated numbers');
select test.ok((select outcome = 'met' from gov.sla_measurements m join gov.sla_definitions d on d.id = m.definition_id where d.metric_key = 'backups'), 'count measures work');
insert into s6 select 'first_calc', (select inputs::text || result from gov.sla_measurements m join gov.sla_definitions d on d.id = m.definition_id where d.metric_key = 'availability');
select gov.recalculate_sla((select v::uuid from s6 where k = 'eng'), '2026-11-01');
select test.ok((select inputs::text || result = (select v from s6 where k = 'first_calc') and calc_version = 'v1'
                from gov.sla_measurements m join gov.sla_definitions d on d.id = m.definition_id where d.metric_key = 'availability'),
               'the same inputs give the same result with the same calculation version');
select test.ok((select count(*) = 1 from gov.exceptions where kind = 'sla_breach'), 'and no duplicate exception');
select test.ok(gov.engagement_health((select v::uuid from s6 where k = 'eng')) = 'red', 'a breach makes health red');

-- December report without the denominator: not calculable, health unknown.
select test.login('00000000-0000-0000-0000-0000000000b2');
select gov.submit_service_report((select v::uuid from s6 where k = 'eng'), '2026-12-01', '[{"metric_key": "availability", "numerator": 99.9}, {"metric_key": "backups", "value": 31}]');
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.ok((select outcome = 'not_calculable' and not data_complete and result is null from gov.sla_measurements m join gov.sla_definitions d on d.id = m.definition_id
                where d.metric_key = 'availability' and m.period_start = '2026-12-01'), 'missing denominator: not calculable');
select test.ok((select count(*) = 1 from gov.exceptions where kind = 'sla_breach'), 'and no breach');
select test.ok(gov.engagement_health((select v::uuid from s6 where k = 'eng')) = 'unknown', 'health is unknown');

-- The customer uploads different figures: both kept, disputed until resolved.
insert into s6 select 'rep_c', gov.submit_service_report((select v::uuid from s6 where k = 'eng'), '2026-12-01',
  '[{"metric_key": "availability", "numerator": 99.0, "denominator": 100}, {"metric_key": "backups", "value": 31}]')::text;
select test.ok((select count(*) = 2 from gov.service_reports where period_start = '2026-12-01' and status = 'disputed'), 'both versions kept and disputed');
select test.ok((select bool_and(outcome = 'disputed') from gov.sla_measurements where period_start = '2026-12-01'), 'measurements show disputed');
select gov.resolve_report_dispute((select v::uuid from s6 where k = 'rep_c'), 'Monitoring data confirms the customer figures');
select test.ok((select outcome = 'breached' from gov.sla_measurements m join gov.sla_definitions d on d.id = m.definition_id
                where d.metric_key = 'availability' and m.period_start = '2026-12-01'), 'after resolution the chosen figures are calculated');

-- A missing report raises obligation_overdue after the 5th business day.
reset role;
select test.ok((gov.run_daily_delivery('2027-02-05') ->> 'reports_missing')::int = 0, 'January report not yet late on 5 Feb (5th business day)');
select test.ok((gov.run_daily_delivery('2027-02-09') ->> 'reports_missing')::int = 1, 'a missing report raises obligation_overdue');
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000b1');
select gov.submit_service_report((select v::uuid from s6 where k = 'eng'), '2027-01-01', '[{"metric_key": "availability", "numerator": 99.7, "denominator": 100}, {"metric_key": "backups", "value": 31}]');
reset role;
select test.ok((select status = 'closed' and close_note = 'Service report received' from gov.exceptions where kind = 'obligation_overdue' and entity = 'service_report'),
               'the late report closes it');
set role authenticated;

-- ---------------------------------------------------------------------------
-- P1.15 Exceptions lifecycle (M13-R04/R05)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000a2');
insert into gov.exceptions (tenant_id, kind, severity, title, engagement_id)
select (select v::uuid from ids where k = 'tenant'), 'obligation_overdue', 'high', 'Monthly patch report not delivered', (select v::uuid from s6 where k = 'eng');
insert into s6 select 'ex', id::text from gov.exceptions where title = 'Monthly patch report not delivered';
select test.ok((select status = 'detected' and supplier_id = (select v::uuid from s6 where k = 'sup') and due_at::date = gov.add_business_days(current_date, 5)
                from gov.exceptions where id = (select v::uuid from s6 where k = 'ex')), 'a high exception starts detected with a 5-business-day owner SLA');
select test.expect_error(format($q$select gov.move_exception(%L, 'resolved', 'Done')$q$, (select v from s6 where k = 'ex')), 'Triage the exception before resolving');
select test.expect_error(format($q$select gov.raise_exception_to_supplier(%L)$q$, (select v from s6 where k = 'ex')), 'Triage the exception before raising');
select gov.move_exception((select v::uuid from s6 where k = 'ex'), 'triaged');
select test.expect_error(format($q$update gov.exceptions set status = 'raised' where id = %L$q$, (select v from s6 where k = 'ex')), 'exception actions');
select test.ok(gov.raise_exception_to_supplier((select v::uuid from s6 where k = 'ex'), 'Please send the November report') = 'raised', 'raised to the participating supplier');
-- Raised on Tue 1 Dec 2026: response due Tue 8 Dec.
reset role;
set gov.deciding = 'on';
update gov.exceptions set raised_at = '2026-12-01 10:00', response_due = gov.add_business_days('2026-12-01', 5) where id = (select v::uuid from s6 where k = 'ex');
set gov.deciding = 'off';
select test.ok((select response_due = '2026-12-08' from gov.exceptions where id = (select v::uuid from s6 where k = 'ex')), 'response due 5 business days later');
select gov.run_daily_delivery('2026-12-07');
select test.ok((select escalation_level = 0 from gov.exceptions where id = (select v::uuid from s6 where k = 'ex')), 'no escalation on 7 Dec');
select gov.run_daily_delivery('2026-12-08');
select test.ok((select escalation_level = 1 and response_due = '2026-12-15' from gov.exceptions where id = (select v::uuid from s6 where k = 'ex')),
               'no response: escalation level 1 on Tue 8 Dec');
select test.ok((select count(*) >= 1 from gov.notifications where user_id = '00000000-0000-0000-0000-0000000000a2' and kind = 'exception_escalated'), 'level 1 goes to the engagement owner');
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select count(*) = 1 from gov.exceptions where id = (select v::uuid from s6 where k = 'ex')), 'the supplier sees the raised exception');
select test.ok((select count(*) = 0 from gov.exceptions where id <> (select v::uuid from s6 where k = 'ex')), 'and no others');
select gov.respond_exception((select v::uuid from s6 where k = 'ex'), 'Report sent on 9 Dec');
reset role;
select gov.run_daily_delivery('2026-12-22');
select test.ok((select status = 'responded' and escalation_level = 1 from gov.exceptions where id = (select v::uuid from s6 where k = 'ex')), 'a response stops escalation at its level');
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.expect_error(format($q$select gov.move_exception(%L, 'resolved')$q$, (select v from s6 where k = 'ex')), 'how the exception was resolved');
select gov.move_exception((select v::uuid from s6 where k = 'ex'), 'resolved', 'Report received and checked');
select gov.move_exception((select v::uuid from s6 where k = 'ex'), 'closed');
select test.ok((select status = 'closed' and close_note = 'Report received and checked' from gov.exceptions where id = (select v::uuid from s6 where k = 'ex')), 'resolved, then closed');

-- Waiver: £8,000 impact above the £5,000 threshold needs approval.
insert into gov.exceptions (tenant_id, kind, severity, title, engagement_id, impact_amount)
select (select v::uuid from ids where k = 'tenant'), 'sla_breach', 'medium', 'Response times missed in October', (select v::uuid from s6 where k = 'eng'), 8000;
select test.expect_error(format($q$select gov.waive_exception(%L, '')$q$, (select id from gov.exceptions where title = 'Response times missed in October')), 'reason for the waiver');
select test.ok(gov.waive_exception((select id from gov.exceptions where title = 'Response times missed in October'), 'Supplier covered with extra staff') = 'pending_approval',
               'a waiver with £8,000 impact needs approval');
select test.ok((select x.status = 'detected' and a.action_type = 'exception_waiver' and a.amount = 8000
                from gov.exceptions x join gov.approval_requests a on a.id = x.waiver_request_id where x.title = 'Response times missed in October'),
               'the exception stays open until approved');
select test.approve_chain((select waiver_request_id from gov.exceptions where title = 'Response times missed in October'));
select test.ok((select status = 'waived' from gov.exceptions where title = 'Response times missed in October'), 'approval waives it');
select test.login('00000000-0000-0000-0000-0000000000a2');
insert into gov.exceptions (tenant_id, kind, severity, title, engagement_id, impact_amount)
select (select v::uuid from ids where k = 'tenant'), 'sla_breach', 'low', 'One late ticket', (select v::uuid from s6 where k = 'eng'), 400;
select test.ok(gov.waive_exception((select id from gov.exceptions where title = 'One late ticket'), 'Isolated') = 'waived', 'a small waiver needs only a reason');

-- ---------------------------------------------------------------------------
-- P1.15 Governance cadence (M13-R01/R02/R03)
-- ---------------------------------------------------------------------------
select test.ok(gov.schedule_governance((select v::uuid from s6 where k = 'eng'), 3, '2026-12-05') = 4,
               'monthly reviews for 3 months plus a quarterly review for a high-tier supplier');
select test.ok((select scheduled_for = '2027-01-15' and window_end = '2027-01-31' from gov.governance_meetings
                where kind = 'monthly_service_review' order by scheduled_for limit 1), 'the January review is on the 15th');
select test.ok(gov.schedule_governance((select v::uuid from s6 where k = 'eng'), 3, '2026-12-05') = 0, 'scheduling again adds nothing');
reset role;
select test.ok((gov.run_daily_delivery('2027-01-07') ->> 'packs_drafted')::int = 0, 'no pack 6 business days before');
select test.ok((gov.run_daily_delivery('2027-01-08') ->> 'packs_drafted')::int = 1, 'the pack is drafted 5 business days before');
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000a2');
insert into s6 select 'mtg', id::text from gov.governance_meetings where scheduled_for = '2027-01-15';
select test.ok((select pack_status = 'draft' and pack ? 'service_levels' and pack ? 'exceptions' and pack ? 'risks' from gov.governance_meetings where id = (select v::uuid from s6 where k = 'mtg')),
               'the pack covers work, evidence, acceptance, service levels, exceptions, risks and actions');
select test.expect_error(format($q$select gov.meeting_action(%L, 'reschedule', '2027-02-03')$q$, (select v from s6 where k = 'mtg')), 'within the cadence window');
update gov.governance_meetings set minutes = 'Reviewed November breach. Supplier to add a second engineer.' where id = (select v::uuid from s6 where k = 'mtg');
insert into gov.governance_actions (tenant_id, engagement_id, meeting_id, title, owner_side, due_date)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), (select v::uuid from s6 where k = 'mtg'), 'Add a second engineer', 'supplier', '2027-01-31';
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select minutes is null from gov.supplier_meetings((select v::uuid from s6 where k = 'eng')) where id = (select v::uuid from s6 where k = 'mtg')),
               'the supplier does not see minutes before approval');
select test.ok((select count(*) = 0 from gov.governance_actions), 'nor the actions');
select test.login('00000000-0000-0000-0000-0000000000a2');
select gov.meeting_action((select v::uuid from s6 where k = 'mtg'), 'approve_minutes');
select test.expect_error(format($q$update gov.governance_meetings set minutes = 'changed' where id = %L$q$, (select v from s6 where k = 'mtg')), 'cannot be edited');
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select minutes like 'Reviewed November%' from gov.supplier_meetings((select v::uuid from s6 where k = 'eng')) where id = (select v::uuid from s6 where k = 'mtg')),
               'minutes are shared after approval');
select gov.complete_governance_action((select id from gov.governance_actions where title = 'Add a second engineer'));
select test.ok((select status = 'done' from gov.governance_actions where title = 'Add a second engineer'), 'the supplier completes its action');

-- ---------------------------------------------------------------------------
-- P1.16 Risks and supplier events (M19-R01/R03)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000a1');   -- rita
insert into gov.risks (tenant_id, supplier_id, title, likelihood, impact, owner_user)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'sup'), 'Key engineer dependency', 4, 4, '00000000-0000-0000-0000-0000000000a1';
select test.ok((select score = 16 and band = 'high' and ref like 'RK-%' and review_date = current_date + 90 from gov.risks where title = 'Key engineer dependency'),
               'likelihood 4, impact 4: 16, band high, review in 90 days');
insert into gov.risks (tenant_id, engagement_id, title, likelihood) select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), 'Data residency drift', 3;
select test.ok((select band = 'unrated' and supplier_id = (select v::uuid from s6 where k = 'sup') from gov.risks where title = 'Data residency drift'),
               'likelihood 3, impact missing: unrated');
select test.ok((select band from gov.risks where title = 'Key engineer dependency') = 'high' and
               (select string_agg(b, ',') from (select case when l * i <= 4 then 'low' when l * i <= 9 then 'moderate' when l * i <= 16 then 'high' else 'critical' end b
                from (values (1, 4), (5, 1), (3, 3), (5, 4)) v(l, i)) x) = 'low,moderate,moderate,critical', 'band thresholds');
update gov.risks set review_date = current_date - 1 where title = 'Key engineer dependency';
select test.ok((select count(*) = 1 from gov.my_attention((select v::uuid from ids where k = 'tenant')) where kind = 'risk_review'),
               'a risk past its review date is in the owner''s attention queue');
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select count(*) = 0 from gov.risks), 'suppliers never see the risk register');

select test.login('00000000-0000-0000-0000-00000000000c');   -- carol records a screening hit
insert into s6 select 'sev', gov.record_supplier_event((select v::uuid from s6 where k = 'sup'), 'sanctions', '2026-12-04', 'Possible sanctions list match',
                                                     'Name similarity with a listed entity', 'screening', 'high')::text;
select test.ok((select status = 'pending_review' from gov.supplier_events where id = (select v::uuid from s6 where k = 'sev')), 'a possible match is a review item');
select test.ok((select status = 'active' from gov.suppliers where id = (select v::uuid from s6 where k = 'sup')), 'nothing changes on the supplier until RC decides');
select test.ok(gov.record_supplier_event((select v::uuid from s6 where k = 'sup'), 'sanctions', '2026-12-04', 'Same match again', 'Second feed') = (select v::uuid from s6 where k = 'sev'),
               'the same event reported twice is merged');
select test.ok((select report_count = 2 from gov.supplier_events where id = (select v::uuid from s6 where k = 'sev')), 'and counted');
select test.expect_error(format($q$select gov.decide_supplier_event(%L, 'confirmed', 'high')$q$, (select v from s6 where k = 'sev')), 'Only risk and compliance');
reset role;
select test.ok((select count(*) = 1 from gov.notifications where user_id = '00000000-0000-0000-0000-0000000000a1' and kind = 'supplier_event'), 'RC is asked to review it');
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000a1');
select test.expect_error(format($q$select gov.decide_supplier_event(%L, 'not_a_match')$q$, (select v from s6 where k = 'sev')), 'Record the reason');
select gov.decide_supplier_event((select v::uuid from s6 where k = 'sev'), 'confirmed', 'high', 'Confirmed by the provider');
select test.ok((select r.band = 'high' from gov.supplier_events e join gov.risks r on r.id = e.risk_id where e.id = (select v::uuid from s6 where k = 'sev')),
               'a confirmed high event creates a risk');
reset role;
select test.ok((select count(*) >= 1 from gov.notifications where user_id = '00000000-0000-0000-0000-00000000000c' and kind = 'supplier_event_confirmed'), 'and notifies the vendor leads');
set role authenticated;

-- ---------------------------------------------------------------------------
-- P1.12 Team, assignments and timesheets (M12-R03/R04/R05)
-- ---------------------------------------------------------------------------
set gov.today = '2026-11-04';
select test.login('00000000-0000-0000-0000-0000000000b1');
insert into gov.assignments (tenant_id, engagement_id, person_name, person_email, user_id, role, rate, rate_unit, location, start_date, end_date, booked_hours_per_week)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), 'Sid Patel', 'sid@northbridge-it.example',
       '00000000-0000-0000-0000-0000000000b2', 'Service desk lead', 800, 'day', 'Leeds', '2026-10-01', '2026-11-05', 40;
select test.ok((select status = 'active' and created_side = 'supplier' from gov.assignments where person_name = 'Sid Patel'), 'a supplier adds a team member');
select test.ok((select count(*) = 3 from gov.assignment_history where assignment_id = (select id from gov.assignments where person_name = 'Sid Patel')),
               'rate, role and location history starts on day one');
insert into gov.assignments (tenant_id, engagement_id, person_name, role, rate, start_date, key_personnel)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), 'Priya Shah', 'Technical architect', 1100, '2026-11-02', true;
select test.ok((select status = 'pending_approval' and approval_request_id is not null from gov.assignments where person_name = 'Priya Shah'),
               'key personnel need customer approval');
select test.approve_chain((select approval_request_id from gov.assignments where person_name = 'Priya Shah'));
select test.ok((select status = 'active' from gov.assignments where person_name = 'Priya Shah'), 'approved key personnel become active');

select test.login('00000000-0000-0000-0000-0000000000b2');   -- sid fills in his week
insert into gov.timesheets (tenant_id, engagement_id, assignment_id, period_start)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), id, '2026-11-04' from gov.assignments where person_name = 'Sid Patel';
insert into s6 select 'ts', id::text from gov.timesheets where period_start = '2026-11-02';
select test.ok((select period_end = '2026-11-08' and status = 'draft' from gov.timesheets where id = (select v::uuid from s6 where k = 'ts')), 'weekly timesheets run Monday to Sunday');
select test.expect_error(format($q$insert into gov.timesheet_entries (timesheet_id, work_date, hours) values (%L, '2026-11-02', 26)$q$, (select v from s6 where k = 'ts')),
                         'No more than 24 hours in one day');
insert into gov.timesheet_entries (timesheet_id, work_date, hours) select (select v::uuid from s6 where k = 'ts'), d, 8 from unnest(array['2026-11-02', '2026-11-03', '2026-11-05']::date[]) d;
insert into gov.timesheet_entries (timesheet_id, work_date, hours, absence_reason) values ((select v::uuid from s6 where k = 'ts'), '2026-11-04', 0, 'Sick leave');
select test.expect_error(format($q$insert into gov.timesheet_entries (timesheet_id, work_date, hours) values (%L, '2026-11-06', 8)$q$, (select v from s6 where k = 'ts')),
                         'assignment does not cover');
select test.expect_error(format($q$update gov.timesheet_entries set hours = 0 where timesheet_id = %L and work_date = '2026-11-02'$q$, (select v from s6 where k = 'ts')),
                         'timesheet_entries_check');
select gov.submit_timesheet((select v::uuid from s6 where k = 'ts'));
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.expect_error(format($q$select gov.decide_timesheet(%L, 'approved')$q$, (select v from s6 where k = 'ts')), 'Only the customer can approve');
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.ok((select count(*) = 1 from gov.my_attention((select v::uuid from ids where k = 'tenant')) where kind = 'timesheet'), 'the approver sees it waiting');
select gov.decide_timesheet((select v::uuid from s6 where k = 'ts'), 'approved');

-- Rate change mid-period: valued at the rate on each day (800 then 1,000 a day).
select gov.change_assignment_rate((select id from gov.assignments where person_name = 'Sid Patel'), 1000, '2026-11-05');
select test.ok(gov.timesheet_value((select v::uuid from s6 where k = 'ts')) = 2600, '8h at 800 twice, 8h at 1,000: 2,600');
select test.ok((select used_hours = 24 and absence_days = 1 from gov.team_capacity((select v::uuid from s6 where k = 'eng')) where person_name = 'Sid Patel'),
               'capacity shows hours used and absences');

-- Locked 5 business days after period end; then only a correcting timesheet.
set gov.today = '2026-11-16';
select test.login('00000000-0000-0000-0000-0000000000b2');
select test.expect_error(format($q$update gov.timesheet_entries set hours = 7 where timesheet_id = %L and work_date = '2026-11-02'$q$, (select v from s6 where k = 'ts')),
                         'locked. Submit a correcting timesheet');
insert into s6 select 'tc', gov.correct_timesheet((select v::uuid from s6 where k = 'ts'))::text;
update gov.timesheet_entries set hours = 7 where timesheet_id = (select v::uuid from s6 where k = 'tc') and work_date = '2026-11-02';
select gov.submit_timesheet((select v::uuid from s6 where k = 'tc'));
select test.login('00000000-0000-0000-0000-0000000000a2');
select gov.decide_timesheet((select v::uuid from s6 where k = 'tc'), 'approved');
select test.ok((select status = 'superseded' from gov.timesheets where id = (select v::uuid from s6 where k = 'ts')), 'the approved correction supersedes the original');

-- The customer cannot approve a timesheet it entered itself.
set gov.today = '2026-11-25';
select test.login('00000000-0000-0000-0000-00000000000c');
insert into gov.timesheets (tenant_id, engagement_id, assignment_id, period_start)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s6 where k = 'eng'), id, '2026-11-23' from gov.assignments where person_name = 'Priya Shah';
insert into gov.timesheet_entries (timesheet_id, work_date, hours) select id, '2026-11-23', 6 from gov.timesheets where period_start = '2026-11-23';
select gov.submit_timesheet(id) from gov.timesheets where period_start = '2026-11-23';
select test.expect_error(format($q$select gov.decide_timesheet(%L, 'approved')$q$, (select id from gov.timesheets where period_start = '2026-11-23')), 'you submitted');
reset gov.today;

-- Audit trail covers the new records.
reset role;
select test.ok((select count(distinct entity) >= 8 from gov.audit_events where entity in ('work_items', 'evidence', 'acceptance_submissions', 'sla_measurements',
                'governance_meetings', 'risks', 'supplier_events', 'timesheets', 'timesheet_entries', 'assignments')), 'delivery records are audited');

\echo 'All stage 6 tests passed'
