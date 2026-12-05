-- Stage 5b tests: supplier invitations and shared engagements (BYOV), BYOC
-- drafts and section-by-section acceptance, directory and verification.
-- Customer Halden (tenant from stage 1): alice org admin · bob finance ·
-- carol / erin vendor leads · owen engagement owner.
-- Supplier organisations: Northbridge (sam SA, sid SD), Lone Wolf (lou, sole SA).

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000b1', 'sam@northbridge-it.example'),
  ('00000000-0000-0000-0000-0000000000b2', 'sid@northbridge-it.example'),
  ('00000000-0000-0000-0000-0000000000b3', 'lou@lonewolf.example'),
  ('00000000-0000-0000-0000-0000000000b4', 'cfo@newcustomer.example'),
  ('00000000-0000-0000-0000-0000000000b5', 'pm@collabov.example');
insert into gov.platform_admins (user_id) values ('00000000-0000-0000-0000-0000000000b5');
create temp table s5b (k text primary key, v text);
grant all on s5b to authenticated, anon;
set role authenticated;

-- Supplier organisations.
select test.login('00000000-0000-0000-0000-0000000000b1');
insert into s5b select 'nb_t', gov.create_tenant('Northbridge IT Services Ltd', 'supplier');
insert into gov.memberships (tenant_id, user_id, role) select v::uuid, '00000000-0000-0000-0000-0000000000b2', 'engagement_owner' from s5b where k = 'nb_t';
select test.login('00000000-0000-0000-0000-0000000000b3');
insert into s5b select 'lw_t', gov.create_tenant('Lone Wolf Consulting', 'supplier');

-- ---------------------------------------------------------------------------
-- BYOV invitation (M01-R05/R06)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol
insert into s5b select 'sup', id::text from gov.suppliers where name = 'Northbridge IT Services Ltd';
insert into s5b select 'eng', id::text from gov.engagements where title = 'Managed IT services';
insert into s5b select 'inv', gov.invite_supplier((select v::uuid from s5b where k = 'sup'), 'Sam@Northbridge-IT.example',
                                                  array[(select v::uuid from s5b where k = 'eng')], 'Welcome aboard');
select test.ok((select status = 'pending_approval' from gov.supplier_invitations where id = (select v::uuid from s5b where k = 'inv')),
               'sending a supplier invitation waits for approval');
select test.ok((select participation = 'invited' from gov.suppliers where id = (select v::uuid from s5b where k = 'sup')), 'the supplier shows as invited');
reset role;
select test.ok((select count(*) = 0 from gov.email_outbox where to_email = 'sam@northbridge-it.example'), 'nothing is sent before approval');
set role authenticated;
select test.ok(gov.supplier_invitation_link((select v::uuid from s5b where k = 'inv')) is null, 'no link before approval');
select test.expect_error($q$update gov.supplier_invitations set status = 'sent'$q$, 'permission denied');

select test.login('00000000-0000-0000-0000-0000000000f1');   -- erin approves
select gov.decide_approval((select approval_request_id from gov.supplier_invitations where id = (select v::uuid from s5b where k = 'inv')), 'approved',
                           (select payload_hash from gov.approval_requests where entity_id = (select v::uuid from s5b where k = 'inv')));
select test.ok((select status = 'sent' and expires_at > now() + interval '13 days' from gov.supplier_invitations where id = (select v::uuid from s5b where k = 'inv')),
               'approval sends it, valid for 14 days');
select test.login('00000000-0000-0000-0000-00000000000c');
insert into s5b select 'inv_tok', substr(gov.supplier_invitation_link((select v::uuid from s5b where k = 'inv')), 18);
select test.ok((select length(v) = 48 from s5b where k = 'inv_tok'), 'the inviter can copy the single-use link');
reset role;
select test.ok((select count(*) = 1 from gov.email_outbox where to_email = 'sam@northbridge-it.example' and link like '/supplier-invite/%'), 'the invitation email is queued');
set role anon;
select test.ok((select customer is not null and status = 'open' from gov.supplier_invitation_preview((select v from s5b where k = 'inv_tok'))), 'anyone with the link sees who invited them');
set role authenticated;

-- Before acceptance, the supplier sees nothing of the customer.
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select count(*) = 0 from gov.engagements), 'before accepting, the supplier sees no engagement');
select test.login('00000000-0000-0000-0000-0000000000b3');   -- wrong person
select test.expect_error(format($q$select gov.accept_supplier_invitation(%L, %L)$q$, (select v from s5b where k = 'inv_tok'), (select v from s5b where k = 'lw_t')), 'Sign in with that email');
select test.login('00000000-0000-0000-0000-0000000000b2');   -- right domain, wrong person
select test.expect_error(format($q$select gov.accept_supplier_invitation(%L, %L)$q$, (select v from s5b where k = 'inv_tok'), (select v from s5b where k = 'nb_t')), 'Sign in with that email');
select test.login('00000000-0000-0000-0000-0000000000b1');
select gov.accept_supplier_invitation((select v from s5b where k = 'inv_tok'), (select v::uuid from s5b where k = 'nb_t'));
select test.expect_error(format($q$select gov.accept_supplier_invitation(%L, %L)$q$, (select v from s5b where k = 'inv_tok'), (select v from s5b where k = 'nb_t')), 'not valid|accepted');
select test.ok((select count(*) = 1 from gov.engagements), 'after accepting, the supplier sees exactly the shared engagement');
select test.ok((select count(*) = 1 from gov.supplier_engagements((select v::uuid from s5b where k = 'nb_t'))), 'its customers page lists it');
select test.ok((select count(*) = 0 from gov.suppliers) and (select count(*) = 0 from gov.exceptions) and (select count(*) = 0 from gov.key_dates),
               'it sees nothing else of the customer');
select test.ok((select count(*) >= 1 from gov.sow_lines), 'it sees the approved SOW lines');
select test.ok((select count(*) = 0 from gov.sow_versions where status = 'draft'), 'but not draft SOW versions');

-- Work orders: a supplier on Collabov accepts in its own workspace.
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok((select participation = 'full_account' from gov.suppliers where id = (select v::uuid from s5b where k = 'sup')), 'the supplier has a full account');
reset role;
-- Make room under the SOW cap for a new order.
update gov.work_orders set status = 'cancelled' where ref = 'WO-1';
set role authenticated;
insert into gov.work_orders (tenant_id, engagement_id, sow_version_id, ref, title, value, status)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s5b where k = 'eng'),
       (select id from gov.sow_versions where engagement_id = (select v::uuid from s5b where k = 'eng') and status = 'approved'), 'WO-2', 'Year 2', 50000, 'issued';
select test.expect_error($q$update gov.work_orders set status = 'accepted' where ref = 'WO-2'$q$, 'accepts work orders in its own workspace');
select test.login('00000000-0000-0000-0000-0000000000b1');
select gov.supplier_accept_work_order((select id from gov.work_orders where ref = 'WO-2'));
select test.ok((select status = 'accepted' and supplier_accepted_at is not null from gov.work_orders where ref = 'WO-2'), 'the supplier accepts its work order');
select test.login('00000000-0000-0000-0000-0000000000a2');
select test.ok((select count(*) = 1 from gov.notifications where kind = 'work_order_accepted'), 'the engagement owner hears about it');

-- Stop sharing: the supplier loses sight of it at once.
select test.login('00000000-0000-0000-0000-00000000000c');
select gov.share_engagement((select v::uuid from s5b where k = 'eng'), false);
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select count(*) = 0 from gov.engagements), 'unshared engagements disappear for the supplier');
select test.login('00000000-0000-0000-0000-00000000000c');
select gov.share_engagement((select v::uuid from s5b where k = 'eng'), true);

-- Declining keeps the engagement going as non-participating.
insert into s5b select 'inv2', gov.invite_supplier((select id from gov.suppliers where name = 'Pixel Forge Ltd'), 'hello@pixelforge.example');
select test.login('00000000-0000-0000-0000-0000000000f1');
select gov.decide_approval((select approval_request_id from gov.supplier_invitations where id = (select v::uuid from s5b where k = 'inv2')), 'rejected',
                           (select payload_hash from gov.approval_requests where entity_id = (select v::uuid from s5b where k = 'inv2')), 'Not yet');
select test.ok((select status = 'rejected' from gov.supplier_invitations where id = (select v::uuid from s5b where k = 'inv2'))
               and (select participation = 'non_participating' from gov.suppliers where name = 'Pixel Forge Ltd'), 'a rejected invitation is never sent');

-- ---------------------------------------------------------------------------
-- BYOC (M01-R09..R11)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000b2');   -- sid, delivery lead
with b as (
  insert into gov.byoc_invitations (supplier_tenant_id, customer_org_name, contact_email, contract_ref, start_date, engagement_type, title, sections)
  select v::uuid, 'New Customer plc', 'CFO@newcustomer.example', 'NB-MSA-2024-17', '2024-06-01', 'managed_service', 'Managed desktop',
         '{"sow_lines": [{"ref": "S1", "line_type": "service", "title": "Service desk", "price_basis": "unit", "rate": 9000, "unit": "month", "quantity": 12},
                         {"ref": "D1", "line_type": "deliverable", "title": "Asset register", "amount": 4000, "acceptance_criteria": ""}],
           "slas": [{"name": "Availability", "target": "99.5%"}],
           "contacts": [{"name": "Jane Doe", "email": "jane@newcustomer.example", "role": "IT manager"}],
           "team": [{"name": "Sid", "role": "Service delivery manager"}]}'::jsonb
  from s5b where k = 'nb_t' returning id
) insert into s5b select 'byoc', id::text from b;
select test.expect_error(format($q$select gov.submit_byoc(%L)$q$, (select v from s5b where k = 'byoc')), 'needs acceptance criteria');
update gov.byoc_invitations set sections = jsonb_set(sections, '{sow_lines,1,acceptance_criteria}', '"Every device listed with owner"') where id = (select v::uuid from s5b where k = 'byoc');
select gov.submit_byoc((select v::uuid from s5b where k = 'byoc'));
select test.expect_error(format($q$update gov.byoc_invitations set title = 'Changed' where id = %L$q$, (select v from s5b where k = 'byoc')), 'withdraw it to make changes');
select test.expect_error(format($q$select gov.approve_byoc(%L)$q$, (select v from s5b where k = 'byoc')), 'Only a supplier admin');
select test.login('00000000-0000-0000-0000-0000000000b1');   -- sam, SA
insert into s5b select 'byoc_tok', substr(gov.approve_byoc((select v::uuid from s5b where k = 'byoc')), 7);
select test.ok((select status = 'sent' and expires_at::date = current_date + 14 from gov.byoc_invitations where id = (select v::uuid from s5b where k = 'byoc')),
               'approved by the supplier admin, the invitation is sent and valid 14 days');

-- (1) Before acceptance, the customer has no data from it.
select test.login('00000000-0000-0000-0000-0000000000b4');
insert into s5b select 'cust_t', gov.create_tenant('New Customer plc', 'customer');
select test.ok((select count(*) = 0 from gov.suppliers) and (select count(*) = 0 from gov.engagements), 'before acceptance, the customer holds nothing from the invitation');
select test.ok((select count(*) = 0 from gov.byoc_invitations), 'the customer cannot read the supplier draft table');
select test.ok((select (gov.byoc_review((select v from s5b where k = 'byoc_tok')) -> 'sections' -> 'sow_lines') ->> 0 is not null), 'the invited contact can review the draft');
select test.login('00000000-0000-0000-0000-00000000000d');
select test.expect_error(format($q$select gov.byoc_review(%L)$q$, (select v from s5b where k = 'byoc_tok')), 'Sign in with that email');

-- (2) Accept the SOW lines, reject the SLA section → only SOW lines arrive.
select test.login('00000000-0000-0000-0000-0000000000b4');
insert into s5b select 'cust_eng', gov.accept_byoc((select v from s5b where k = 'byoc_tok'), (select v::uuid from s5b where k = 'cust_t'),
                                                   '{"sow_lines": true, "slas": false, "contacts": true, "team": false}');
select test.ok((select count(*) = 2 and bool_and(supplier_provided) from gov.sow_lines), 'the accepted SOW lines are copied, tagged supplier-provided');
select test.ok((select not (supplier_provided ? 'slas') and supplier_provided ? 'contacts' and not (supplier_provided ? 'team')
                from gov.engagements where id = (select v::uuid from s5b where k = 'cust_eng')), 'the rejected SLA section is not copied');
select test.ok((select status = 'active' and existing and shared_with_supplier from gov.engagements where id = (select v::uuid from s5b where k = 'cust_eng')),
               'the customer owns an active engagement shared with the supplier');
select test.ok((select status = 'active' and participation = 'full_account' and fast_track from gov.suppliers), 'the supplier is added as an existing relationship with a full account');
select test.ok((select status = 'draft' from gov.sow_versions), 'the SOW arrives as a draft for the customer to approve');
select test.login('00000000-0000-0000-0000-0000000000b1');
select test.ok((select count(*) = 1 from gov.supplier_engagements((select v::uuid from s5b where k = 'nb_t')) where customer = 'New Customer plc'), 'the supplier now sees the customer engagement');
select test.ok((select count(*) = 0 from gov.sow_lines l join gov.sow_versions v on v.id = l.sow_version_id where v.tenant_id = (select v::uuid from s5b where k = 'cust_t')),
               'but not the customer''s draft SOW');

-- (3) An 11th pending invitation is refused.
select test.login('00000000-0000-0000-0000-0000000000b2');
insert into gov.byoc_invitations (supplier_tenant_id, customer_org_name, contact_email, contract_ref, start_date, engagement_type, title)
select (select v::uuid from s5b where k = 'nb_t'), 'Customer ' || g, 'it@customer' || g || '.example', 'REF-' || g, '2025-01-01', 'project', 'Project ' || g
from generate_series(1, 11) g;
select gov.submit_byoc(id) from gov.byoc_invitations where title in ('Project 1', 'Project 2', 'Project 3', 'Project 4', 'Project 5',
                                                                     'Project 6', 'Project 7', 'Project 8', 'Project 9', 'Project 10');
select test.ok(gov.byoc_pending_count((select v::uuid from s5b where k = 'nb_t')) = 10, 'ten pending invitations');
select test.expect_error($q$select gov.submit_byoc(id) from gov.byoc_invitations where title = 'Project 11'$q$, 'already have 10 pending');
select gov.withdraw_byoc(id) from gov.byoc_invitations where title = 'Project 1';
select gov.submit_byoc(id) from gov.byoc_invitations where title = 'Project 11';
select test.ok(gov.byoc_pending_count((select v::uuid from s5b where k = 'nb_t')) = 10, 'withdrawing one frees a slot');

-- A future relationship is not BYOC.
select gov.reopen_byoc(id) from gov.byoc_invitations where title = 'Project 1';
update gov.byoc_invitations set start_date = current_date + 90 where title = 'Project 1';
select test.expect_error($q$select gov.submit_byoc(id) from gov.byoc_invitations where title = 'Project 1'$q$, 'existing relationship');

-- Decline and block.
select test.login('00000000-0000-0000-0000-0000000000b1');
select gov.approve_byoc(id) from gov.byoc_invitations where title = 'Project 2';
reset role;
update auth.users set email = 'it@customer2.example' where id = '00000000-0000-0000-0000-0000000000b4';
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000b4');
select test.login('00000000-0000-0000-0000-0000000000b2');
insert into s5b select 'p2_tok', substr(gov.byoc_link(id), 7) from gov.byoc_invitations where title = 'Project 2';
select test.login('00000000-0000-0000-0000-0000000000b4');
select gov.decline_byoc((select v from s5b where k = 'p2_tok'), 'We do not use this supplier', true);
select test.login('00000000-0000-0000-0000-0000000000b2');
select test.ok((select status = 'declined' from gov.byoc_invitations where title = 'Project 2'), 'the customer declines');
update gov.byoc_invitations set start_date = '2025-01-01', contact_email = 'cio@customer2.example' where title = 'Project 1';
select test.expect_error($q$select gov.submit_byoc(id) from gov.byoc_invitations where title = 'Project 1'$q$, 'asked not to receive');

-- One-person supplier: SA approves its own with a recorded confirmation.
select test.login('00000000-0000-0000-0000-0000000000b3');
insert into gov.byoc_invitations (supplier_tenant_id, customer_org_name, contact_email, contract_ref, start_date, engagement_type, title)
select v::uuid, 'Solo Client Ltd', 'ops@soloclient.example', 'LW-1', '2025-03-01', 'consultancy', 'Advisory retainer' from s5b where k = 'lw_t';
select gov.submit_byoc(id) from gov.byoc_invitations where title = 'Advisory retainer';
select test.expect_error($q$select gov.approve_byoc(id) from gov.byoc_invitations where title = 'Advisory retainer'$q$, 'Confirm that you are approving your own');
select gov.approve_byoc(id, true) from gov.byoc_invitations where title = 'Advisory retainer';
select test.ok((select sole_admin_confirmed and status = 'sent' from gov.byoc_invitations where title = 'Advisory retainer'), 'sole admin approval is recorded');

-- Expiry and one reminder.
reset role;
select test.ok((gov.run_daily_invitations(current_date + 7) ->> 'byoc_reminded')::int >= 1, 'a reminder goes at day 7');
select test.ok((gov.run_daily_invitations(current_date + 8) ->> 'byoc_reminded')::int = 0, 'only one reminder');
select test.ok((gov.run_daily_invitations(current_date + 15) ->> 'byoc_expired')::int >= 1, 'unanswered invitations expire after 14 days');
select test.ok((select status = 'expired' from gov.byoc_invitations where title = 'Advisory retainer'), 'the expired draft stays in the supplier workspace');
set role authenticated;

-- PM can suspend BYOC for a supplier.
reset role;
update gov.tenants set byoc_suspended = true where id = (select v::uuid from s5b where k = 'lw_t');
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000000b3');
select gov.reopen_byoc(id) from gov.byoc_invitations where title = 'Advisory retainer';
select test.expect_error($q$select gov.submit_byoc(id) from gov.byoc_invitations where title = 'Advisory retainer'$q$, 'suspended');

-- ---------------------------------------------------------------------------
-- Profiles, verification and the directory (P1.6)
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-0000000000b1');
insert into gov.supplier_profiles (tenant_id, display_name, supplier_type, services, location, size_band, certifications, discoverable)
select v::uuid, 'Northbridge IT Services', 'msp', array['Service Desk', 'Azure'], 'Leeds', 'medium', array['ISO 27001', 'Cyber Essentials Plus'], true
from s5b where k = 'nb_t';
select test.login('00000000-0000-0000-0000-0000000000b3');
insert into gov.supplier_profiles (tenant_id, display_name, supplier_type, services, location, size_band, discoverable)
select v::uuid, 'Lone Wolf Consulting', 'consultancy', array['azure', 'strategy'], 'Manchester', 'micro', true from s5b where k = 'lw_t';
insert into gov.supplier_verifications (supplier_tenant_id, country, document_type)
select v::uuid, 'GB', 'Companies House certificate of incorporation' from s5b where k = 'lw_t';
select test.expect_error($q$update gov.supplier_verifications set status = 'approved'$q$, 'permission denied');
select test.expect_error($q$select gov.review_verification(id, 'approved', '2027-12-31') from gov.supplier_verifications$q$, 'Only Collabov platform staff');

-- Unverified profiles do not appear in other customers' searches.
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok((select count(*) = 0 from gov.search_directory((select v::uuid from ids where k = 'tenant'), null, 'azure') where name = 'Lone Wolf Consulting'),
               'unverified suppliers are not discoverable');

select test.login('00000000-0000-0000-0000-0000000000b5');   -- PM
select test.ok((select count(*) = 1 from gov.pending_verifications()), 'PM sees the verification queue');
select test.expect_error($q$select gov.review_verification(id, 'approved') from gov.supplier_verifications$q$, 'expires');
select gov.review_verification(id, 'approved', '2027-12-31') from gov.supplier_verifications;
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok((select badge like 'Document-reviewed on % by pm@collabov.example (Companies House certificate of incorporation, GB, expires 31 Dec 2027)'
                and badge not ilike '%registry check%' and 'Service: azure' = any (why)
                from gov.search_directory((select v::uuid from ids where k = 'tenant'), null, 'azure') where name = 'Lone Wolf Consulting'),
               'verified profile appears with a document-reviewed badge and why it matched');
select test.ok((select source = 'yours' from gov.search_directory((select v::uuid from ids where k = 'tenant'), null, 'service desk') where name = 'Northbridge IT Services Ltd'),
               'your own suppliers come first, enriched by their profile');
select test.ok((select count(*) = 0 from gov.search_directory((select v::uuid from ids where k = 'tenant'), 'hardware')), 'filters narrow the results');

-- Opting out: gone from new searches at once, still in existing customers' lists.
select test.login('00000000-0000-0000-0000-0000000000b1');
update gov.supplier_profiles set discoverable = false;
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok((select count(*) = 1 from gov.search_directory((select v::uuid from ids where k = 'tenant')) where supplier_tenant_id = (select v::uuid from s5b where k = 'nb_t')),
               'an opted-out supplier stays in its existing customer''s list');
select test.login('00000000-0000-0000-0000-0000000000b3');
update gov.supplier_profiles set discoverable = false;
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok((select count(*) = 0 from gov.search_directory((select v::uuid from ids where k = 'tenant')) where name = 'Lone Wolf Consulting'),
               'and disappears from other customers'' searches');

-- Expired verification changes the badge.
reset role;
update gov.supplier_verifications set expires_on = current_date - 1 where true and (select set_config('gov.deciding', 'on', true)) is not null;
select set_config('gov.deciding', 'off', true);
select test.ok(gov.verification_badge((select v::uuid from s5b where k = 'lw_t')) = 'Verification expired', 'an expired document shows verification expired');
set role authenticated;

-- Outsiders and other supplier organisations see none of it.
select test.login('00000000-0000-0000-0000-0000000000b3');
select test.ok((select count(*) = 0 from gov.byoc_invitations where supplier_tenant_id = (select v::uuid from s5b where k = 'nb_t')), 'suppliers cannot see each other''s drafts');
select test.ok((select count(*) = 0 from gov.engagements), 'or each other''s customers');

\echo 'All stage 5b tests passed'
