-- Stage 1 tests: organisations, roles, approvals, audit trail.
-- Run with scripts/test-db.sh (plain PostgreSQL + supabase_shim.sql).
-- Each check raises an exception on failure; psql stops at the first one.

\set ON_ERROR_STOP on
set client_min_messages = notice;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create schema test;
grant usage on schema test to authenticated, anon;
set search_path = test, public;

-- Run SQL and require it to fail with a message matching pattern.
create function test.expect_error(p_sql text, p_pattern text) returns void language plpgsql as $$
begin
  execute p_sql;
  raise exception 'Expected an error matching "%" but the statement succeeded: %', p_pattern, p_sql;
exception when others then
  if sqlerrm like 'Expected an error matching%' then raise; end if;
  if sqlerrm !~* p_pattern then
    raise exception 'Expected error matching "%", got "%" for: %', p_pattern, sqlerrm, p_sql;
  end if;
end;
$$;
create function test.ok(p_cond boolean, p_what text) returns void language plpgsql as $$
begin
  if p_cond is not true then raise exception 'FAILED: %', p_what; end if;
  raise notice 'ok - %', p_what;
end;
$$;
grant execute on all functions in schema test to authenticated, anon;

-- Act as a signed-in user (or anon when p_user is null).
create function test.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', p_user)::text, ''), false);
end;
$$;
grant execute on function test.login(uuid) to authenticated, anon;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000000a', 'alice@halden.example'),   -- org admin
  ('00000000-0000-0000-0000-00000000000b', 'bob@halden.example'),     -- finance
  ('00000000-0000-0000-0000-00000000000c', 'carol@halden.example'),   -- vendor lead
  ('00000000-0000-0000-0000-00000000000d', 'mallory@elsewhere.example'); -- outsider

-- Shared with later test files, which run in the same database.
create table test.ids (k text primary key, v text);
grant all on test.ids to authenticated;

-- ---------------------------------------------------------------------------
-- Organisations and membership
-- ---------------------------------------------------------------------------
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
insert into ids values ('tenant', gov.create_tenant('Halden Group'));

select test.ok((select count(*) = 1 from gov.tenants), 'creator sees the new organisation');
select test.ok(gov.has_role((select v::uuid from ids where k = 'tenant'), array['org_admin']::gov.member_role[]),
               'creator becomes org admin');
select test.ok((select count(*) = 3 from gov.doa_bands), 'customer organisation gets default authority bands A, B, C');

insert into gov.memberships (tenant_id, user_id, role)
select v::uuid, '00000000-0000-0000-0000-00000000000b', 'finance' from ids where k = 'tenant';
insert into gov.memberships (tenant_id, user_id, role)
select v::uuid, '00000000-0000-0000-0000-00000000000c', 'vendor_lead' from ids where k = 'tenant';
select test.ok((select count(*) = 3 from gov.memberships), 'org admin adds finance and vendor lead members');

-- Outsider sees nothing and cannot join.
select test.login('00000000-0000-0000-0000-00000000000d');
select test.ok((select count(*) = 0 from gov.tenants), 'outsider cannot see another organisation');
select test.ok((select count(*) = 0 from gov.memberships), 'outsider cannot see its members');
select test.expect_error(format(
  $q$insert into gov.memberships (tenant_id, user_id, role) values (%L, %L, 'org_admin')$q$,
  (select v from ids where k = 'tenant'), '00000000-0000-0000-0000-00000000000d'),
  'row-level security');

-- A non-admin member cannot manage members or bands.
select test.login('00000000-0000-0000-0000-00000000000b');
select test.ok((select count(*) = 1 from gov.tenants), 'member sees their organisation');
select test.expect_error(format(
  $q$insert into gov.memberships (tenant_id, user_id, role) values (%L, %L, 'org_admin')$q$,
  (select v from ids where k = 'tenant'), '00000000-0000-0000-0000-00000000000b'),
  'row-level security');
update gov.doa_bands set approver_role = 'finance' where code = 'A';
select test.ok((select approver_role = 'vendor_lead' from gov.doa_bands where code = 'A'),
               'non-admin cannot change authority bands (update silently filtered)');

-- The last org admin cannot be removed.
select test.login('00000000-0000-0000-0000-00000000000a');
select test.expect_error(format(
  $q$delete from gov.memberships where tenant_id = %L and user_id = %L and role = 'org_admin'$q$,
  (select v from ids where k = 'tenant'), '00000000-0000-0000-0000-00000000000a'),
  'at least one org admin');

-- Anonymous visitors get nothing.
reset role;
set role anon;
select test.expect_error('select count(*) from gov.tenants', 'permission denied');
reset role;
set role authenticated;

-- ---------------------------------------------------------------------------
-- Approvals
-- ---------------------------------------------------------------------------
-- Bob (finance) raises a £9,750 change request: band A, approved by a vendor lead.
select test.login('00000000-0000-0000-0000-00000000000b');
with r as (
  insert into gov.approval_requests (tenant_id, action_type, title, payload, amount)
  select v::uuid, 'change_request', 'CR-007 Intune migration support', '{"days":15,"rate":650}', 9750 from ids where k = 'tenant'
  returning id
)
insert into ids select 'cr', id::text from r;
select test.ok((select band_code = 'A' and approver_role = 'vendor_lead' from gov.approval_requests),
               '£9,750 routes to band A (vendor lead)');

-- The same amount flagged retrospective routes one band higher (spec P2.3).
insert into gov.approval_requests (tenant_id, action_type, title, payload, amount, escalate_one_level)
select v::uuid, 'change_request', 'CR-008 retrospective', '{"days":15}', 9750, true from ids where k = 'tenant';
select test.ok((select band_code = 'B' and approver_role = 'vendor_lead' and levels = array['vendor_lead', 'finance']::gov.member_role[]
                from gov.approval_requests where title = 'CR-008 retrospective'),
               'retrospective change routes one band higher (B: vendor lead, then finance)');

-- Bob cannot approve his own request, by function or by editing status.
select test.expect_error(format($q$select gov.decide_approval(%L, 'approved', %L)$q$,
  (select v from ids where k = 'cr'), (select payload_hash from gov.approval_requests where title like 'CR-007%')),
  'own request');
select test.expect_error(format($q$update gov.approval_requests set status = 'approved' where id = %L$q$,
  (select v from ids where k = 'cr')), 'decide_approval');
select test.expect_error(format($q$update gov.approval_requests set decided_by = %L where id = %L$q$,
  '00000000-0000-0000-0000-00000000000b', (select v from ids where k = 'cr')), 'decide_approval');

-- An approver must quote the hash of the version they reviewed.
select test.login('00000000-0000-0000-0000-00000000000c');
select test.expect_error(format($q$select gov.decide_approval(%L, 'approved', 'stale-hash')$q$,
  (select v from ids where k = 'cr')), 'changed since you opened it');

-- Rejection needs a reason.
select test.expect_error(format($q$select gov.decide_approval(%L, 'rejected', %L)$q$,
  (select v from ids where k = 'cr'), (select payload_hash from gov.approval_requests where title like 'CR-007%')),
  'Give a reason');

-- Carol (vendor lead) approves the exact version.
select gov.decide_approval((select v::uuid from ids where k = 'cr'), 'approved',
  (select payload_hash from gov.approval_requests where title like 'CR-007%'));
select test.ok((select status = 'approved' and decided_by = '00000000-0000-0000-0000-00000000000c'
                from gov.approval_requests where title like 'CR-007%'), 'vendor lead approves band A request');

-- Carol approves level 1 of the band-B request; level 2 needs finance, which
-- Carol lacks and Bob cannot use because he raised it.
select gov.decide_approval((select id from gov.approval_requests where title = 'CR-008 retrospective'), 'approved',
  (select payload_hash from gov.approval_requests where title = 'CR-008 retrospective'));
-- Bob is the only finance member and raised it, so level 2 routes to the org admin with a flag.
select test.ok((select status = 'pending' and level = 2 and approver_role = 'org_admin' and routed_to_admin
                from gov.approval_requests where title = 'CR-008 retrospective'),
               'level 1 approval moves to level 2; vacant finance routes to the org admin with a flag');
select test.expect_error(format($q$select gov.decide_approval(%L, 'approved', %L)$q$,
  (select id from gov.approval_requests where title = 'CR-008 retrospective'),
  (select payload_hash from gov.approval_requests where title = 'CR-008 retrospective')),
  'needs a decision from an org admin');

-- Changing an approved request voids the approval (spec: payload hash binding).
select test.login('00000000-0000-0000-0000-00000000000b');
update gov.approval_requests set payload = '{"days":20,"rate":650}' where title like 'CR-007%';
select test.ok((select status = 'invalidated' from gov.approval_requests where id = (select v::uuid from ids where k = 'cr')),
               'editing an approved request invalidates it');
select test.ok((select count(*) = 1 from gov.approval_requests where title like 'CR-007%' and status = 'pending' and payload ->> 'days' = '20'),
               'an invalidated request is raised again with the new details');

-- Requester may withdraw a pending request.
update gov.approval_requests set status = 'withdrawn' where title = 'CR-008 retrospective';
select test.ok((select status = 'withdrawn' from gov.approval_requests where title = 'CR-008 retrospective'),
               'requester withdraws a pending request');

-- Outsider cannot see or decide approvals.
select test.login('00000000-0000-0000-0000-00000000000d');
select test.ok((select count(*) = 0 from gov.approval_requests), 'outsider cannot see approvals');
select test.expect_error(format($q$select gov.decide_approval(%L, 'approved', 'x')$q$,
  (select v from ids where k = 'cr')), 'not found');

-- ---------------------------------------------------------------------------
-- Delegation
-- ---------------------------------------------------------------------------
-- Alice delegates finance to Carol only works if the delegator holds it: Alice
-- holds org_admin, not finance, so a finance delegation from Alice grants nothing.
select test.login('00000000-0000-0000-0000-00000000000a');
insert into gov.delegations (tenant_id, from_user, to_user, role, ends_at)
select v::uuid, '00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000c', 'finance', now() + interval '1 day'
from ids where k = 'tenant';
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok(not gov.has_role((select v::uuid from ids where k = 'tenant'), array['finance']::gov.member_role[]),
               'delegation from someone without the role grants nothing');
-- Bob (finance) delegates finance to Carol: now it counts.
select test.login('00000000-0000-0000-0000-00000000000a');
insert into gov.delegations (tenant_id, from_user, to_user, role, ends_at)
select v::uuid, '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c', 'finance', now() + interval '1 day'
from ids where k = 'tenant';
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok(gov.has_role((select v::uuid from ids where k = 'tenant'), array['finance']::gov.member_role[]),
               'active delegation from a finance member grants finance');

-- ---------------------------------------------------------------------------
-- Audit trail
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok((select count(*) >= 10 from gov.audit_events), 'org admin sees the audit trail');
select test.ok((select bool_and(action in ('insert', 'update', 'delete')) from gov.audit_events), 'events record the operation');
select test.ok(gov.verify_audit_chain((select v::uuid from ids where k = 'tenant')) is null, 'audit chain verifies');
select test.expect_error('update gov.audit_events set action = ''x''', 'permission denied|append-only');
select test.expect_error('delete from gov.audit_events', 'permission denied|append-only');

select test.login('00000000-0000-0000-0000-00000000000b');
select test.ok((select count(*) = 0 from gov.audit_events), 'finance member cannot read the audit trail');

-- Tampering (even by the database owner) is detected.
reset role;
alter table gov.audit_events disable trigger audit_events_no_update;
update gov.audit_events set data = '{"tampered":true}' where id = (select min(id) + 2 from gov.audit_events);
alter table gov.audit_events enable trigger audit_events_no_update;
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok(gov.verify_audit_chain((select v::uuid from ids where k = 'tenant')) is not null,
               'tampering with an event breaks the chain');
select test.expect_error('update gov.audit_events set action = ''x''', 'append-only');

\echo 'All stage 1 tests passed'
