-- Live connectors: OAuth state, Vault-held tokens, Jira issue sync, DocuSign envelopes.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
select test.login(null);
create table cx (k text primary key, v text);
grant all on cx to authenticated;
create function test.cx(p text) returns uuid language sql as $$ select v::uuid from test.cx where k = p $$;
grant execute on function test.cx(text) to authenticated;
insert into cx values ('tenant', (select v from ids where k = 'tenant'));

-- ---------------------------------------------------------------------------
-- Connecting: org admin only, single-use state, tokens in Vault
-- ---------------------------------------------------------------------------
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000b');   -- finance
select test.expect_error($q$select gov.start_connector_oauth(test.cx('tenant'), 'docusign')$q$, 'Only an org admin');
select test.login('00000000-0000-0000-0000-00000000000a');   -- org admin
select test.expect_error($q$select gov.start_connector_oauth(test.cx('tenant'), 'okta')$q$, 'Only Jira and DocuSign');
insert into cx values ('ds_state', gov.start_connector_oauth(test.cx('tenant'), 'docusign') ->> 'state');
insert into cx values ('jira_state', gov.start_connector_oauth(test.cx('tenant'), 'jira') ->> 'state');
select test.expect_error($q$select count(*) from gov.connector_oauth_states$q$, 'permission denied');
select test.expect_error($q$select gov.connector_secret((select id from gov.connectors where kind = 'docusign'))$q$, 'permission denied');
-- A revoked connector cannot be switched back on by hand; it needs new consent.
select test.expect_error($q$select gov.set_connector_status((select id from gov.connectors where kind = 'jira'), 'authorised')$q$, 'cannot move');

reset role;
select test.login(null);
select test.ok((select s ->> 'kind' = 'docusign' and s ->> 'user_id' = '00000000-0000-0000-0000-00000000000a'
                from (select gov.take_connector_oauth_state((select v from cx where k = 'ds_state')) s) x),
  'the callback recovers who started connecting which connector');
select test.ok(gov.take_connector_oauth_state((select v from cx where k = 'ds_state')) is null, 'a state works once');
select test.ok(gov.take_connector_oauth_state('made-up') is null, 'an unknown state is refused');

select gov.connector_connected((select id from gov.connectors where tenant_id = test.cx('tenant') and kind = 'docusign'),
  '{"access_token": "ds-a", "refresh_token": "ds-r"}', '{"account_id": "acc-1", "base_uri": "https://demo.docusign.net"}',
  '00000000-0000-0000-0000-00000000000a');
select test.ok((select status = 'active' and secret_ref is not null and config ->> 'account_id' = 'acc-1' and not (config::text ~ 'ds-a')
                from gov.connectors where tenant_id = test.cx('tenant') and kind = 'docusign'),
  'DocuSign is active; the tokens are not in the connector row');
select test.ok(gov.connector_secret((select id from gov.connectors where tenant_id = test.cx('tenant') and kind = 'docusign')) like '%ds-r%',
  'the tokens are held in Vault for the worker');

-- The Jira connector was revoked earlier (stage 7): new consent brings it back.
select test.ok((select status = 'revoked' from gov.connectors where tenant_id = test.cx('tenant') and kind = 'jira'), 'Jira starts revoked');
select gov.take_connector_oauth_state((select v from cx where k = 'jira_state'));
select gov.connector_connected((select id from gov.connectors where tenant_id = test.cx('tenant') and kind = 'jira'),
  '{"access_token": "j-a", "refresh_token": "j-r"}', '{"cloud_id": "cloud-1", "site": "https://halden.atlassian.net"}',
  '00000000-0000-0000-0000-00000000000a');
select test.ok((select status = 'active' from gov.connectors where tenant_id = test.cx('tenant') and kind = 'jira'),
  'reconnecting a revoked Jira connector makes it active again');

-- ---------------------------------------------------------------------------
-- Jira: linking queues a fetch; Jira owns status; changes and removals are flagged
-- ---------------------------------------------------------------------------
insert into cx values ('wi', (select w.id::text from gov.work_items w where w.tenant_id = test.cx('tenant') order by w.created_at limit 1));
insert into cx select 'wi_status', status from gov.work_items where id = test.cx('wi');
select set_config('gov.deciding', 'on', false);
update gov.work_items set jira_key = 'OPS-77', jira_status = null where id = test.cx('wi');
select set_config('gov.deciding', 'off', false);
select test.ok(exists (select 1 from gov.connector_jobs j join gov.connectors c on c.id = j.connector_id
                       where c.kind = 'jira' and j.action = 'fetch_issue' and j.payload ->> 'key' = 'OPS-77' and j.status = 'pending'),
  'linking a work item to a Jira issue queues a fetch');

set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
insert into gov.evidence (tenant_id, engagement_id, work_item_id, title, evidence_type, source, source_ref)
select tenant_id, engagement_id, id, 'Jira OPS-77', 'jira_issue', 'jira', 'OPS-77' from gov.work_items where id = test.cx('wi');
reset role;
select test.login(null);
insert into cx values ('ev', (select id::text from gov.evidence where source_ref = 'OPS-77' order by captured_at desc limit 1));

select gov.jira_issue_fetched(test.cx('tenant'), 'OPS-77',
  jsonb_build_object('summary', 'Migrate mailboxes', 'status', 'In Progress', 'status_category', 'indeterminate',
                     'assignee', 'Sam B', 'due_date', '2027-02-01', 'updated', now() - interval '1 day', 'url', 'https://halden.atlassian.net/browse/OPS-77'));
select test.ok((select jira_status = 'In Progress' from gov.work_items where id = test.cx('wi'))
               and (select summary = 'Migrate mailboxes' and not missing from gov.jira_issues where issue_key = 'OPS-77'),
  'Jira''s status is mirrored on the work item and the issue is cached');
select test.ok((select not source_changed and not inaccessible from gov.evidence where id = test.cx('ev')),
  'an issue last changed before the evidence was captured is unchanged');
select gov.jira_issue_fetched(test.cx('tenant'), 'OPS-77', jsonb_build_object('status', 'Done', 'updated', now() + interval '1 minute'));
select test.ok((select source_changed from gov.evidence where id = test.cx('ev')) and (select jira_status = 'Done' from gov.work_items where id = test.cx('wi'))
               and (select status = v from gov.work_items, cx where id = test.cx('wi') and k = 'wi_status'),
  'a later change in Jira flags the evidence; Done in Jira does not accept the work in Collabov');
select gov.jira_issue_fetched(test.cx('tenant'), 'OPS-77', '{"fields": "renamed"}');
select test.ok((select mapping_review from gov.connectors where tenant_id = test.cx('tenant') and kind = 'jira')
               and (select jira_status = 'Done' from gov.work_items where id = test.cx('wi')),
  'an issue without the mapped fields flags the mapping for review and changes nothing');
select gov.jira_issue_fetched(test.cx('tenant'), 'OPS-77', null);
select test.ok((select inaccessible from gov.evidence where id = test.cx('ev')) and (select missing from gov.jira_issues where issue_key = 'OPS-77'),
  'a deleted issue marks the evidence "source no longer accessible", keeping it');

-- Revoked in Jira: connector Revoked, tokens deleted, history kept.
insert into cx values ('jira_secret', (select secret_ref from gov.connectors where tenant_id = test.cx('tenant') and kind = 'jira'));
select gov.connector_credentials_revoked((select id from gov.connectors where tenant_id = test.cx('tenant') and kind = 'jira'), 'invalid_grant');
select test.ok((select status = 'revoked' and secret_ref is null from gov.connectors where tenant_id = test.cx('tenant') and kind = 'jira')
               and not exists (select 1 from vault.secrets where id = test.cx('jira_secret')),
  'revoked credentials revoke the connector and delete its tokens from Vault');
select test.ok(exists (select 1 from gov.evidence where id = test.cx('ev'))
               and exists (select 1 from gov.tasks where source = 'connector' and title like 'Jira access was revoked%' and done_at is null),
  'Jira evidence stays and an org admin is asked to reconnect');

-- ---------------------------------------------------------------------------
-- DocuSign: queued while the provider is down; completion files the signed PDF
-- ---------------------------------------------------------------------------
select set_config('gov.deciding', 'on', false);
insert into gov.change_requests (tenant_id, engagement_id, title, description, status, ccn_text, raised_by, raised_side)
select tenant_id, id, 'Out-of-hours support', 'Add weekend cover', 'sent_for_signature', 'CCN: add weekend cover from March.',
       '00000000-0000-0000-0000-00000000000a', 'customer'
  from gov.engagements where tenant_id = test.cx('tenant') order by created_at limit 1;
insert into gov.change_requests (tenant_id, engagement_id, title, description, status, ccn_text, raised_by, raised_side)
select tenant_id, id, 'Extra licences', 'Ten more seats', 'sent_for_signature', 'CCN: ten seats.', '00000000-0000-0000-0000-00000000000a', 'customer'
  from gov.engagements where tenant_id = test.cx('tenant') order by created_at limit 1;
select set_config('gov.deciding', 'off', false);
insert into cx select 'cr', id::text from gov.change_requests where title = 'Out-of-hours support';
insert into cx select 'cr2', id::text from gov.change_requests where title = 'Extra licences';

set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000b');   -- finance cannot send
select test.expect_error($q$select gov.send_change_with_docusign(test.cx('cr'), '[{"name": "Bob", "email": "bob@halden.example"}]')$q$, 'Change not found');
select test.login('00000000-0000-0000-0000-00000000000a');
select test.expect_error($q$select gov.send_change_with_docusign(test.cx('cr'), '[{"name": "B", "email": "nope"}]')$q$, 'needs a name and an email');
select test.expect_error($q$select gov.send_change_with_docusign(test.cx('cr'), '[]')$q$, 'one to four signers');
insert into cx values ('env', gov.send_change_with_docusign(test.cx('cr'),
  '[{"name": "Alice Admin", "email": "Alice@Halden.example"}, {"name": "Sam Supplier", "email": "sam@northbridge.example"}]'));
select test.expect_error($q$select gov.send_change_with_docusign(test.cx('cr'), '[{"name": "Bob", "email": "bob@halden.example"}]')$q$, 'already out for signature');
select test.ok(gov.change_signature_status(test.cx('cr')) ->> 'label' = 'Signature pending - sending to DocuSign', 'the envelope is queued');

-- Acceptance test 1: DocuSign unavailable -> step queued, "provider unavailable", change status unchanged.
reset role;
select test.login(null);
select gov.connector_job_result((select job_id from gov.signature_envelopes where id = test.cx('env')), false, 'HTTP 503');
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok(gov.change_signature_status(test.cx('cr')) ->> 'label' = 'Signature pending - provider unavailable'
               and (select status = 'sent_for_signature' from gov.change_requests where id = test.cx('cr'))
               and (select status = 'pending' from gov.connector_jobs where id = (select job_id from gov.signature_envelopes where id = test.cx('env'))),
  'P1.20 test 1: with DocuSign down the step stays queued, shows "provider unavailable" and the change status does not move');
select test.expect_error($q$select count(*) from gov.signature_envelopes where status = 'x' and gov.envelope_sent(id, 'x') is null$q$, 'permission denied');

reset role;
select test.login(null);
update gov.connector_jobs set next_attempt_at = now() - interval '1 minute' where id = (select job_id from gov.signature_envelopes where id = test.cx('env'));
select test.ok((select count(*) = 1 from gov.claim_connector_jobs(test.cx('tenant')) where action = 'send_envelope'), 'the worker claims the due job');
select test.ok((select count(*) = 0 from gov.claim_connector_jobs(test.cx('tenant')) where action = 'send_envelope'), 'a claimed job is not handed out twice');
select test.ok((select p ->> 'ccn_text' = 'CCN: add weekend cover from March.' and jsonb_array_length(p -> 'signers') = 2
                       and p -> 'signers' -> 0 ->> 'email' = 'alice@halden.example'
                from (select gov.envelope_payload(test.cx('env')) p) x), 'the worker gets the approved change note text and signers');
select gov.envelope_sent(test.cx('env'), 'ds-env-1');
select gov.connector_job_result((select job_id from gov.signature_envelopes where id = test.cx('env')), true, null, '{"envelope": "ds-env-1"}');
select test.ok((select count(*) = 0 from gov.envelopes_to_check(test.cx('tenant'))), 'a just-sent envelope is checked again after 10 minutes');
update gov.signature_envelopes set checked_at = now() - interval '11 minutes' where id = test.cx('env');
select test.ok((select count(*) = 1 from gov.envelopes_to_check(test.cx('tenant'))), 'after 10 minutes the worker checks it');
select test.ok(gov.envelope_status(test.cx('env'), 'sent') = 'sent', 'an unchanged status is recorded as checked');
select test.ok((select count(*) = 0 from gov.envelopes_to_check(test.cx('tenant'))), 'an unchanged status waits another 10 minutes');
select test.ok(gov.envelope_changed('ds-env-1') = test.cx('tenant'), 'a DocuSign Connect message names the organisation');
select test.ok((select count(*) = 1 from gov.envelopes_to_check(test.cx('tenant'))), 'and makes the next run check it straight away');
select test.ok(gov.envelope_status(test.cx('env'), 'completed', null,
  jsonb_build_object('file_name', 'CR-signed.pdf', 'storage_path', test.cx('tenant') || '/x/CR-signed.pdf', 'size_bytes', 12345, 'sha256', repeat('a', 64)),
  '[{"name": "Alice Admin", "signed_at": "2027-01-10T10:00:00Z"}]', '2027-01-10T11:00:00Z') = 'completed', 'completion is recorded');
select test.ok((select d.signed and d.doc_type = 'ccn' and d.scan_status = 'clean' and c.signed_document_id = d.id and c.status = 'sent_for_signature'
                from gov.change_requests c join gov.documents d on d.id = c.signed_document_id where c.id = test.cx('cr')),
  'the signed PDF is filed on the change, ready for the contract manager to execute it');
select test.ok(exists (select 1 from gov.notifications where kind = 'change_signed' and user_id = '00000000-0000-0000-0000-00000000000a'),
  'whoever sent it is told it is signed');

-- Expired envelope: back to Approved; re-sending needs a new send approval.
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
insert into cx values ('env2', gov.send_change_with_docusign(test.cx('cr2'), '[{"name": "Bob Finance", "email": "bob@halden.example"}]'));
reset role;
select test.login(null);
select gov.envelope_sent(test.cx('env2'), 'ds-env-2');
select gov.envelope_status(test.cx('env2'), 'voided', 'Envelope expired after 30 days');
select test.ok((select status = 'approved' and signature_request_id is null from gov.change_requests where id = test.cx('cr2'))
               and (select status = 'voided' from gov.signature_envelopes where id = test.cx('env2')),
  'an expired envelope returns the change to Approved, so a new send approval is needed');

\echo 'All connector tests passed'
