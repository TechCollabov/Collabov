-- Onboarding journey: set-up checklists, timed emails, opt-out.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000061a1', 'olive@newco.example'),
  ('00000000-0000-0000-0000-0000000061a2', 'oscar@quietco.example'),
  ('00000000-0000-0000-0000-0000000061a3', 'sally@supplyco.example'),
  ('00000000-0000-0000-0000-0000000061a4', 'otto@oldco.example');
insert into gov.tenants (id, name, kind, created_at, created_by) values
  ('00000000-0000-0000-0000-0000000061b1', 'Newco', 'customer', now() - interval '1 day 1 hour', '00000000-0000-0000-0000-0000000061a1'),
  ('00000000-0000-0000-0000-0000000061b2', 'Quietco', 'customer', now() - interval '1 hour', '00000000-0000-0000-0000-0000000061a2'),
  ('00000000-0000-0000-0000-0000000061b3', 'Supplyco', 'supplier', now() - interval '1 hour', '00000000-0000-0000-0000-0000000061a3'),
  ('00000000-0000-0000-0000-0000000061b4', 'Oldco', 'customer', now() - interval '60 days', '00000000-0000-0000-0000-0000000061a4');
insert into gov.memberships (tenant_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000061b1', '00000000-0000-0000-0000-0000000061a1', 'org_admin'),
  ('00000000-0000-0000-0000-0000000061b2', '00000000-0000-0000-0000-0000000061a2', 'org_admin'),
  ('00000000-0000-0000-0000-0000000061b3', '00000000-0000-0000-0000-0000000061a3', 'org_admin'),
  ('00000000-0000-0000-0000-0000000061b4', '00000000-0000-0000-0000-0000000061a4', 'org_admin');

-- Oscar switches set-up emails off.
select test.login('00000000-0000-0000-0000-0000000061a2');
set role authenticated;
select gov.set_email_preferences(false);
select test.ok((gov.my_email_preferences() ->> 'onboarding_emails')::boolean = false, 'a person can switch set-up emails off');
reset role;

select test.login(null);
select gov.queue_onboarding_emails() >= 3 as queued;
select test.ok((select count(*) = 2 from gov.email_outbox where to_email = 'olive@newco.example'
                and subject in ('Welcome to Collabov: your first week', 'Upload your first contract')),
  'a day-old customer gets the welcome and, with no contract yet, the day-1 reminder');
select test.ok((select count(*) = 1 from gov.email_outbox where to_email = 'sally@supplyco.example' and subject like '%what your customer will see%'),
  'a new supplier gets the welcome with what their customer will see');
select test.ok(not exists (select 1 from gov.email_outbox where to_email = 'oscar@quietco.example'),
  'someone who switched set-up emails off gets none');
select test.ok(not exists (select 1 from gov.email_outbox where to_email = 'otto@oldco.example'),
  'organisations created long ago are not sent a backlog');
select test.ok((select body like '%switch them off%' from gov.email_outbox where to_email = 'olive@newco.example' limit 1),
  'every set-up email says how to switch them off');
select test.ok(gov.queue_onboarding_emails() = 0, 'running again sends nothing twice');

-- Day 7 with no confirmed engagement: the founder's check-in.
update gov.tenants set created_at = now() - interval '7 days 1 hour' where id = '00000000-0000-0000-0000-0000000061b1';
select gov.queue_onboarding_emails();
select test.ok(exists (select 1 from gov.email_outbox where to_email = 'olive@newco.example' and subject = 'Is your first engagement set up?'),
  'at day 7 without a confirmed engagement, an import session is offered');

-- Checklists.
select test.login('00000000-0000-0000-0000-0000000061a1');
set role authenticated;
select test.ok((select (c ->> 'total')::int = 4 and (c ->> 'done')::int = 0 and c ->> 'kind' = 'customer' from (select gov.setup_checklist('00000000-0000-0000-0000-0000000061b1') c) x),
  'a new customer sees four set-up steps, none done');
reset role;
insert into gov.suppliers (tenant_id, name) values ('00000000-0000-0000-0000-0000000061b1', 'Acme Managed IT');
insert into gov.invitations (tenant_id, email, role, token_hash, invited_by)
values ('00000000-0000-0000-0000-0000000061b1', 'colleague@newco.example', 'finance', 'onboarding-test-hash', '00000000-0000-0000-0000-0000000061a1');
set role authenticated;
select test.ok((select (c ->> 'done')::int = 2 from (select gov.setup_checklist('00000000-0000-0000-0000-0000000061b1') c) x),
  'adding a supplier and inviting a colleague tick their steps by themselves');
select gov.dismiss_setup_checklist('00000000-0000-0000-0000-0000000061b1');
select test.ok((gov.setup_checklist('00000000-0000-0000-0000-0000000061b1') ->> 'dismissed')::boolean, 'an org admin can hide the checklist');
do $$ begin
  perform gov.setup_checklist('00000000-0000-0000-0000-0000000061b3');
  raise exception 'FAILED: read another organisation''s checklist';
exception when insufficient_privilege then raise notice 'ok - nobody sees another organisation''s checklist';
end $$;
reset role;

select test.login('00000000-0000-0000-0000-0000000061a3');
set role authenticated;
select test.ok((select (c ->> 'total')::int = 3 and c ->> 'kind' = 'supplier' from (select gov.setup_checklist('00000000-0000-0000-0000-0000000061b3') c) x),
  'a supplier sees its own three steps: profile, onboarding requests, first delivery');
reset role;
\echo All onboarding tests passed
