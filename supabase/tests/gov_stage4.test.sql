-- Stage 4 tests: invitations, roles, multi-level approvals, delegation limits,
-- notifications, key dates (months, buffer, decisions), the daily run.
-- Runs after the stage 1 and 2 tests in the same database:
--   alice org admin · bob finance · carol vendor lead · dan legal · mallory outsider

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'erin@halden.example'),
  ('00000000-0000-0000-0000-0000000000f2', 'frank@halden.example');
create temp table s4 (k text primary key, v text);
grant all on s4 to authenticated;
set role authenticated;

-- ---------------------------------------------------------------------------
-- Invitations (P1.1 acceptance tests 1 and 2)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol, vendor lead
select test.expect_error(format($q$select * from gov.create_invitation(%L, 'erin@halden.example', 'org_admin')$q$,
  (select v from ids where k = 'tenant')), 'role you hold');
select test.expect_error(format($q$select * from gov.create_invitation(%L, 'erin@halden.example', 'finance')$q$,
  (select v from ids where k = 'tenant')), 'role you hold');
insert into s4 select 'carol_invite', token from gov.create_invitation((select v::uuid from ids where k = 'tenant'), 'Erin@Halden.example', 'vendor_lead');
select test.ok((select count(*) = 1 from gov.invitations where email = 'erin@halden.example'), 'a member invites with a role they hold; email stored lower-case');
select test.expect_error(format($q$select * from gov.create_invitation(%L, 'bob@halden.example', 'viewer')$q$,
  (select v from ids where k = 'tenant')), 'already a member');

-- The invitee must sign in with the invited email.
select test.login('00000000-0000-0000-0000-0000000000f2');   -- frank
select test.ok((select status = 'open' and organisation = 'Halden Group' from gov.invitation_preview((select v from s4 where k = 'carol_invite'))),
               'the join page shows the organisation and an open invitation');
select test.expect_error(format($q$select gov.accept_invitation(%L)$q$, (select v from s4 where k = 'carol_invite')), 'Sign in with that email');

select test.login('00000000-0000-0000-0000-0000000000f1');   -- erin
select gov.accept_invitation((select v from s4 where k = 'carol_invite'));
select test.ok(gov.has_role((select v::uuid from ids where k = 'tenant'), array['vendor_lead']::gov.member_role[]), 'erin joins as vendor lead');
select test.expect_error(format($q$select gov.accept_invitation(%L)$q$, (select v from s4 where k = 'carol_invite')), 'already been used');

-- Expiry: an invitation sent 1 Dec and opened 9 Dec is expired.
select test.login('00000000-0000-0000-0000-00000000000a');
insert into s4 select 'frank_invite', token from gov.create_invitation((select v::uuid from ids where k = 'tenant'), 'frank@halden.example', 'viewer');
reset role;
update gov.invitations set created_at = now() - interval '8 days', expires_at = now() - interval '1 day' where email = 'frank@halden.example';
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000f2');
select test.ok((select status = 'expired' from gov.invitation_preview((select v from s4 where k = 'frank_invite'))), 'an invitation opened after 7 days shows expired');
select test.expect_error(format($q$select gov.accept_invitation(%L)$q$, (select v from s4 where k = 'frank_invite')), 'expired');

-- A new link replaces the old one; the old one is withdrawn.
select test.login('00000000-0000-0000-0000-00000000000a');
insert into s4 select 'frank_invite2', token from gov.create_invitation((select v::uuid from ids where k = 'tenant'), 'frank@halden.example', 'viewer');
select test.ok((select count(*) = 1 from gov.invitations where email = 'frank@halden.example' and revoked_at is null and accepted_at is null),
               'only the newest invitation stays open');
reset role;
select test.ok((select count(*) = 2 from gov.email_outbox where to_email = 'frank@halden.example'), 'each invitation queues an email');
set role authenticated;
select test.expect_error('select * from gov.email_outbox', 'permission denied');

-- Outsiders see no invitations; non-admins only their own.
select test.login('00000000-0000-0000-0000-00000000000d');
select test.ok((select count(*) = 0 from gov.invitations), 'outsider sees no invitations');
select test.login('00000000-0000-0000-0000-00000000000b');
select test.ok((select count(*) = 0 from gov.invitations), 'a member who sent none sees none');

-- Roles: only org admins change them; an organisation keeps an org admin.
select test.expect_error(format($q$select gov.set_member_roles(%L, %L, array['org_admin']::gov.member_role[])$q$,
  (select v from ids where k = 'tenant'), '00000000-0000-0000-0000-00000000000b'), 'Only an org admin');
select test.login('00000000-0000-0000-0000-00000000000a');
select gov.set_member_roles((select v::uuid from ids where k = 'tenant'), '00000000-0000-0000-0000-0000000000f1',
  array['vendor_lead', 'contract_manager']::gov.member_role[]);
select test.ok((select roles = array['vendor_lead', 'contract_manager']::gov.member_role[]
                from gov.member_directory((select v::uuid from ids where k = 'tenant')) where user_id = '00000000-0000-0000-0000-0000000000f1'),
               'org admin sets a member''s roles');
select test.expect_error(format($q$select gov.set_member_roles(%L, %L, array['viewer']::gov.member_role[])$q$,
  (select v from ids where k = 'tenant'), '00000000-0000-0000-0000-00000000000a'), 'keep at least one org admin');
select test.ok((select count(*) >= 5 and bool_and(email like '%@halden.example') from gov.member_directory((select v::uuid from ids where k = 'tenant'))),
               'member directory lists colleagues with emails');
select test.login('00000000-0000-0000-0000-00000000000d');
select test.ok((select count(*) = 0 from gov.member_directory((select v::uuid from ids where k = 'tenant'))), 'outsider gets an empty directory');

-- ---------------------------------------------------------------------------
-- Approvals (P1.24 acceptance tests 1 and 3)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol requests £48,000
with r as (
  insert into gov.approval_requests (tenant_id, action_type, title, payload, amount)
  select v::uuid, 'sow_version', 'SOW v2 Azure landing zone', '{"lines":3}', 48000 from ids where k = 'tenant'
  returning id
) insert into s4 select 'sow', id::text from r;
select test.ok((select band_code = 'B' and level = 1 and levels = array['vendor_lead', 'finance']::gov.member_role[] and due_at > now()
                from gov.approval_requests where id = (select v::uuid from s4 where k = 'sow')),
               '£48,000 routes to band B with two levels and a due date');
select test.ok((select approver_role = 'vendor_lead' from gov.approval_requests where id = (select v::uuid from s4 where k = 'sow')),
               'level 1 goes to a vendor lead other than the requester (erin)');

-- Erin (vendor lead) is notified; carol (requester) is not.
select test.login('00000000-0000-0000-0000-0000000000f1');
select test.ok((select count(*) = 1 from gov.notifications where kind = 'approval_waiting' and link like '%' || (select v from s4 where k = 'sow')),
               'the level 1 approver is notified in-app');
select gov.mark_approval_viewed((select v::uuid from s4 where k = 'sow'));
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok((select count(*) = 0 from gov.notifications where kind = 'approval_waiting' and link like '%' || (select v from s4 where k = 'sow')),
               'the requester is not notified of their own request');

-- The amount changes to £52,000: the request is invalidated and raised again.
update gov.approval_requests set amount = 52000 where id = (select v::uuid from s4 where k = 'sow');
select test.ok((select status = 'invalidated' from gov.approval_requests where id = (select v::uuid from s4 where k = 'sow')),
               '£48,000 approval becomes invalid when the amount changes to £52,000');
insert into s4 select 'sow2', id::text from gov.approval_requests where title = 'SOW v2 Azure landing zone' and status = 'pending';
select test.ok((select amount = 52000 and level = 1 from gov.approval_requests where id = (select v::uuid from s4 where k = 'sow2')),
               'a new request routes again for £52,000');

-- Erin approves level 1, then cannot approve level 2 as well (she lacks finance anyway).
select test.login('00000000-0000-0000-0000-0000000000f1');
select gov.decide_approval((select v::uuid from s4 where k = 'sow2'), 'approved',
  (select payload_hash from gov.approval_requests where id = (select v::uuid from s4 where k = 'sow2')));
select test.ok((select level = 2 and approver_role = 'finance' and status = 'pending' and not routed_to_admin
                from gov.approval_requests where id = (select v::uuid from s4 where k = 'sow2')), 'level 2 goes to finance');
select test.ok((select count(*) = 1 from gov.approval_steps where request_id = (select v::uuid from s4 where k = 'sow2')), 'each level is recorded as a step');
select test.expect_error(format($q$select gov.decide_approval(%L, 'approved', %L)$q$,
  (select v from s4 where k = 'sow2'), (select payload_hash from gov.approval_requests where id = (select v::uuid from s4 where k = 'sow2'))),
  'needs a decision from a finance');

-- An org admin who already approved level 1 cannot approve level 2 too.
select test.login('00000000-0000-0000-0000-00000000000b');   -- bob, finance
select gov.decide_approval((select v::uuid from s4 where k = 'sow2'), 'approved',
  (select payload_hash from gov.approval_requests where id = (select v::uuid from s4 where k = 'sow2')));
select test.ok((select status = 'approved' and decided_by = '00000000-0000-0000-0000-00000000000b'
                from gov.approval_requests where id = (select v::uuid from s4 where k = 'sow2')), 'finance approves the last level');
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok((select count(*) = 1 from gov.notifications where kind = 'approval_approved'), 'the requester hears the outcome');

-- Same person cannot approve two levels (alice approves level 1 of a 3-level request).
with r as (
  insert into gov.approval_requests (tenant_id, action_type, title, payload, amount)
  select v::uuid, 'award', 'Award managed service', '{"supplier":"Northbridge"}', 400000 from ids where k = 'tenant'
  returning id
) insert into s4 select 'award', id::text from r;
select test.login('00000000-0000-0000-0000-00000000000a');
select gov.decide_approval((select v::uuid from s4 where k = 'award'), 'approved',
  (select payload_hash from gov.approval_requests where id = (select v::uuid from s4 where k = 'award')));
select test.ok((select level = 2 from gov.approval_requests where id = (select v::uuid from s4 where k = 'award')), 'org admin may decide level 1');
select test.expect_error(format($q$select gov.decide_approval(%L, 'approved', %L)$q$,
  (select v from s4 where k = 'award'), (select payload_hash from gov.approval_requests where id = (select v::uuid from s4 where k = 'award'))),
  'already approved an earlier level');

-- Delegation of 61 days is refused; 60 is fine.
select test.expect_error(format($q$insert into gov.delegations (tenant_id, from_user, to_user, role, ends_at) values (%L, %L, %L, 'finance', now() + interval '61 days')$q$,
  (select v from ids where k = 'tenant'), '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000f1'), 'delegations_max_60_days');
insert into gov.delegations (tenant_id, from_user, to_user, role, starts_at, ends_at)
select v::uuid, '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-0000000000f1', 'finance', now(), now() + interval '60 days' from ids where k = 'tenant';
select test.ok(true, 'a 60-day delegation is accepted');

-- Overdue requests escalate to the org admin in the daily run.
reset role;
update gov.approval_requests set due_at = now() - interval '1 hour' where id = (select v::uuid from s4 where k = 'award');
select test.ok((gov.run_daily() ->> 'escalated')::int >= 1, 'the daily run escalates overdue requests');
select test.ok((select escalated and approver_role = 'org_admin' from gov.approval_requests where id = (select v::uuid from s4 where k = 'award')),
               'an overdue request goes to the org admin');
set role authenticated;

-- ---------------------------------------------------------------------------
-- Key dates (P1.17 acceptance tests 1 to 4)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok((select action_by = '2026-12-01' from gov.extracted_items where clause_type = 'renewal'),
               'renewal 31 Mar 2027 with 90 days notice and a 30-day buffer: act by 1 Dec 2026');

-- Notice of 3 calendar months before 31 Mar 2027 is 31 Dec 2026.
insert into gov.extracted_items (tenant_id, document_id, kind, clause_type, label, value_text, value, key_date, source)
select tenant_id, id, 'key_date', 'termination_convenience', 'Notice deadline', '3 months before 31 March 2027',
       '{"notice_months":3,"date_type":"notice_deadline"}', '2027-03-31', 'manual'
from gov.documents where doc_type = 'msa' order by created_at limit 1;
select test.ok((select notice_months = 3 and date_type = 'notice_deadline' and buffer_days = 30 and action_by = '2026-12-01'
                from gov.extracted_items where clause_type = 'termination_convenience'),
               '3 months notice is calendar months (31 Dec 2026), minus the 30-day buffer');
select gov.set_key_date((select id from gov.extracted_items where clause_type = 'termination_convenience'), null, 0);
select test.ok((select action_by = '2026-12-31' from gov.extracted_items where clause_type = 'termination_convenience'),
               'with no buffer the notice deadline is 31 Dec 2026');

-- A key date without an owner cannot be confirmed (acceptance test 4).
select test.expect_error(format($q$select gov.review_item(%L, 'confirm')$q$,
  (select id from gov.extracted_items where clause_type = 'termination_convenience')), 'needs a date and an owner');

-- The organisation's buffer applies to new key dates.
update gov.tenants set key_date_buffer_days = 45 where id = (select v::uuid from ids where k = 'tenant');
insert into gov.extracted_items (tenant_id, document_id, kind, clause_type, label, key_date, source)
select tenant_id, id, 'key_date', 'price_review', 'Annual price review', '2027-06-30', 'manual'
from gov.documents where doc_type = 'msa' order by created_at limit 1;
select test.ok((select buffer_days = 45 from gov.extracted_items where clause_type = 'price_review'), 'new key dates take the organisation buffer');
select test.expect_error(format($q$update gov.tenants set data_residency = 'eu' where id = %L$q$, (select v from ids where k = 'tenant')),
  'cannot change');

-- An auto-renewing agreement whose action-by date passes undecided raises a critical exception.
update gov.agreements set auto_renew = true, contract_value = 180000, notice_method = 'Email to legal@northbridge.example'
 where id = (select agreement_id from gov.documents where doc_type = 'msa' order by created_at limit 1);
select test.ok((select count(*) >= 1 from gov.key_dates), 'the renewal pipeline view lists key dates');
reset role;
-- Make the renewal live for the test (activation itself is covered in stage 2).
set gov.deciding = 'on';
update gov.extracted_items set status = 'active' where clause_type = 'renewal';
set gov.deciding = 'off';
select test.ok((gov.run_daily('2026-12-02') ->> 'exceptions')::int = 1, 'the daily run raises one exception');
select test.ok((select severity = 'critical' and kind = 'key_date_unactioned' and status = 'detected' from gov.exceptions),
               'critical key_date_unactioned exception');
select test.ok((gov.run_daily('2026-12-03') ->> 'exceptions')::int = 0, 'it is raised only once');
select test.ok((select count(*) >= 1 from gov.notifications n join gov.memberships m on m.user_id = n.user_id and m.role = 'vendor_lead'
                where n.kind = 'exception_raised'), 'vendor leads are told about the critical exception');
set role authenticated;

select test.ok(gov.business_days_between('2026-11-17', '2026-12-01') = 10, 'business days skip weekends');

-- The owner records the decision; the exception closes.
select test.login('00000000-0000-0000-0000-00000000000d');
select test.expect_error(format($q$select gov.decide_key_date(%L, 'Renew')$q$, (select v from ids where k = 'tenant')), 'not found');
select test.login('00000000-0000-0000-0000-00000000000a');
select test.expect_error(format($q$select gov.decide_key_date(%L, ' ')$q$, (select id from gov.extracted_items where clause_type = 'renewal')), 'what was decided');
select gov.decide_key_date((select id from gov.extracted_items where clause_type = 'renewal'), 'Renew for 12 months at the current rate card');
select test.ok((select decided_at is not null from gov.key_dates where id = (select id from gov.extracted_items where clause_type = 'renewal')),
               'the decision is recorded on the key date');
select test.ok((select status = 'closed' and close_note like 'Decision recorded%' from gov.exceptions where kind = 'key_date_unactioned'),
               'recording the decision closes the exception');

-- Exceptions need a note to close; viewers cannot raise them.
insert into gov.exceptions (tenant_id, kind, severity, title, owner_user)
select v::uuid, 'other', 'low', 'Weekly report late', '00000000-0000-0000-0000-00000000000c' from ids where k = 'tenant';
select test.ok((select ref like 'EX-%' from gov.exceptions where title = 'Weekly report late'), 'exceptions get a reference');
select test.expect_error($q$update gov.exceptions set status = 'closed' where title = 'Weekly report late'$q$, 'how the exception was resolved');

-- Notifications are private and can be marked read.
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok((select count(*) > 0 and bool_and(user_id = '00000000-0000-0000-0000-00000000000c') from gov.notifications), 'each person sees only their notifications');
select test.ok(gov.mark_notifications_read() > 0, 'marking all as read');
select test.ok((select count(*) = 0 from gov.notifications where read_at is null), 'nothing unread afterwards');

select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok(gov.verify_audit_chain((select v::uuid from ids where k = 'tenant')) is not null,
               'audit chain still reports the tampering from stage 1 tests');

\echo 'All stage 4 tests passed'
