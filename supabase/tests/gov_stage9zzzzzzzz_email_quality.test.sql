-- Email quality: clear approval emails, one email per person per request,
-- and stale emails skipped before sending.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;

insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-0000000071a1', 'rita@mailco.example', '{"full_name": "Rita Requester"}'),
  ('00000000-0000-0000-0000-0000000071a2', 'alex@mailco.example', '{}'),
  ('00000000-0000-0000-0000-0000000071a3', 'fiona@mailco.example', '{"full_name": "Fiona Finance"}');
insert into gov.tenants (id, name, kind, created_by) values
  ('00000000-0000-0000-0000-0000000071b1', 'Mailco', 'customer', '00000000-0000-0000-0000-0000000071a1');
insert into gov.memberships (tenant_id, user_id, role) values
  ('00000000-0000-0000-0000-0000000071b1', '00000000-0000-0000-0000-0000000071a1', 'org_admin'),
  ('00000000-0000-0000-0000-0000000071b1', '00000000-0000-0000-0000-0000000071a2', 'vendor_lead'),
  ('00000000-0000-0000-0000-0000000071b1', '00000000-0000-0000-0000-0000000071a2', 'finance'),
  ('00000000-0000-0000-0000-0000000071b1', '00000000-0000-0000-0000-0000000071a3', 'finance');

-- Rita asks for a two-level approval: vendor lead, then finance.
select test.login('00000000-0000-0000-0000-0000000071a1');
insert into gov.approval_requests (id, tenant_id, action_type, title, payload, amount, requested_by, levels)
values ('00000000-0000-0000-0000-0000000071c1', '00000000-0000-0000-0000-0000000071b1', 'sow_version', 'SOW v3 Service desk', '{"lines":2}', 12500,
        '00000000-0000-0000-0000-0000000071a1', array['vendor_lead', 'finance']::gov.member_role[]);

select test.ok((select subject = 'Approval waiting (level 1 of 2): SOW v3 Service desk' from gov.email_outbox where to_email = 'alex@mailco.example'),
  'a multi-level approval email says which level it is');
select test.ok((select body like 'Rita Requester asked for your approval.%' and body like '%Type: SOW version%'
                   and body like '%Amount: £12,500.00%' and body like '%Decide by: %'
                from gov.email_outbox where to_email = 'alex@mailco.example'),
  'the approval email says who asked, the type, the amount and the decide-by date');
select test.ok(not exists (select 1 from gov.email_outbox where to_email = 'rita@mailco.example'),
  'the requester is not asked to approve their own request');

-- Alex approves level 1. Level 2 goes to finance: Fiona, but not Alex again.
select test.login('00000000-0000-0000-0000-0000000071a2');
select gov.decide_approval('00000000-0000-0000-0000-0000000071c1', 'approved',
  (select payload_hash from gov.approval_requests where id = '00000000-0000-0000-0000-0000000071c1'));
select test.ok(exists (select 1 from gov.email_outbox where to_email = 'fiona@mailco.example'
                         and subject = 'Approval waiting (level 2 of 2): SOW v3 Service desk' and body like '%earlier levels are approved%'),
  'the next level''s approver is asked');
select test.ok((select count(*) = 1 from gov.email_outbox where to_email = 'alex@mailco.example'),
  'someone who approved an earlier level is not asked again for a later one');

-- An email queued 4 days ago, and an invitation-style email with no kind.
reset role;
insert into gov.email_outbox (tenant_id, to_email, subject, body, kind, created_at) values
  ('00000000-0000-0000-0000-0000000071b1', 'fiona@mailco.example', 'Old news', 'x', 'key_date_warning', now() - interval '4 days'),
  ('00000000-0000-0000-0000-0000000071b1', 'fiona@mailco.example', 'Invitation', 'x', null, now() - interval '4 days');

select test.login(null);
create temp table batch as select * from gov.next_email_batch(100000);
select test.ok((select skipped_reason = 'The approval is no longer at this step' from gov.email_outbox where to_email = 'alex@mailco.example'),
  'an approval email for a step that has been decided is skipped');
select test.ok((select skipped_reason = 'More than 3 days old' from gov.email_outbox where subject = 'Old news'),
  'a notification email more than 3 days old is skipped');
select test.ok(exists (select 1 from batch where subject = 'Invitation'),
  'an invitation from 4 days ago is still sent (its link is valid for longer)');
select test.ok(exists (select 1 from batch where to_email = 'fiona@mailco.example' and subject like 'Approval waiting (level 2 of 2)%' and organisation = 'Mailco'),
  'the current approval email is sent, with the organisation''s name');
select test.ok(not exists (select 1 from batch b join gov.email_outbox o on o.id = b.id where o.skipped_at is not null),
  'skipped emails are not sent');
select test.ok((select bool_and(o.attempts = 1) from batch b join gov.email_outbox o on o.id = b.id where o.subject = 'Invitation'),
  'each claim counts as an attempt, so a failing email stops after 5 tries');

-- Fiona rejects: Rita hears who decided and why.
select test.login('00000000-0000-0000-0000-0000000071a3');
select gov.decide_approval('00000000-0000-0000-0000-0000000071c1', 'rejected',
  (select payload_hash from gov.approval_requests where id = '00000000-0000-0000-0000-0000000071c1'), 'Budget not confirmed');
reset role;
select test.ok((select body like 'Fiona Finance rejected your request.%' and body like '%Reason: Budget not confirmed%'
                from gov.email_outbox where to_email = 'rita@mailco.example' and subject = 'Rejected: SOW v3 Service desk'),
  'a decision email says who decided and why');

update gov.email_outbox set sent_at = now() where subject = 'Invitation';
update gov.email_outbox set created_at = now() - interval '30 days' where subject = 'Old news';
select test.ok(((gov.health() ->> 'email_queue_oldest_minutes')::numeric)
               = round(coalesce((select extract(epoch from now() - min(created_at)) / 60 from gov.email_outbox
                                  where sent_at is null and skipped_at is null and attempts < 5), 0), 1),
  'the health check ignores skipped emails when measuring the queue');

\echo 'All email quality tests passed'
