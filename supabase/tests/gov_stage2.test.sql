-- Stage 2 tests: documents, contract import, review, conflicts, activation.
-- Runs after gov_stage1.test.sql in the same database (scripts/test-db.sh),
-- reusing its helpers, users and organisation:
--   alice  org admin (also acts as legal reviewer via org_admin)
--   bob    finance          (cannot manage contracts)
--   carol  vendor lead      (contract manager rights)
--   mallory outsider

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
-- Service-role steps (scan, extraction) run with no signed-in user, as in the
-- Edge Function. test.as_service() clears the identity; test.back() restores it.
create or replace function test.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', coalesce(json_build_object('sub', p_user)::text, ''), false);
  perform set_config('test.user', coalesce(p_user::text, ''), false);
end;
$$;
create function test.as_service() returns void language sql as $$
  select set_config('request.jwt.claims', '', false);
$$;
create function test.back() returns void language sql as $$
  select test.login(nullif(current_setting('test.user', true), '')::uuid);
$$;
grant execute on all functions in schema test to authenticated, anon;

set role authenticated;

create temp table s2 (k text primary key, v text);
grant all on s2 to authenticated;

-- Dan is the organisation's legal reviewer.
select test.as_service();
reset role;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000e1', 'dan@halden.example');
set role authenticated;
select test.back();
select test.login('00000000-0000-0000-0000-00000000000a');
insert into gov.memberships (tenant_id, user_id, role)
select v::uuid, '00000000-0000-0000-0000-0000000000e1', 'legal' from ids where k = 'tenant';

-- ---------------------------------------------------------------------------
-- Upload and document rules
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000c');   -- carol
with a as (
  insert into gov.agreements (tenant_id, title, supplier_name)
  select v::uuid, 'Northbridge MSA 2023', 'Northbridge IT Services Ltd' from ids where k = 'tenant'
  returning id
) insert into s2 select 'agreement', id::text from a;

select test.ok((select count(*) = 30 from gov.clause_types), 'clause taxonomy has 30 types');

-- Carol cannot fake a clean scan on upload.
with d as (
  insert into gov.documents (tenant_id, agreement_id, doc_type, title, file_name, mime_type, size_bytes, signed, scan_status, file_hash)
  select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s2 where k = 'agreement'),
         'msa', 'Master services agreement', 'MSA_Northbridge_2023_signed.pdf', 'application/pdf', 3100000, true, 'clean', 'fake'
  returning id
) insert into s2 select 'msa', id::text from d;
select test.ok((select scan_status = 'pending' and file_hash is null from gov.documents where id = (select v::uuid from s2 where k = 'msa')),
               'upload starts pending scan; users cannot set scan results');
select test.expect_error(format($q$update gov.documents set scan_status = 'clean' where id = %L$q$, (select v from s2 where k = 'msa')),
  'set by Collabov');

-- 60 MB file is rejected; unsupported type rejected.
select test.expect_error(format($q$insert into gov.documents (tenant_id, title, file_name, mime_type, size_bytes)
  values (%L, 'Big', 'big.pdf', 'application/pdf', 62914560)$q$, (select v from ids where k = 'tenant')), 'size_bytes');
select test.expect_error(format($q$insert into gov.documents (tenant_id, title, file_name, mime_type, size_bytes)
  values (%L, 'Exe', 'x.exe', 'application/x-msdownload', 100)$q$, (select v from ids where k = 'tenant')), 'mime_type');

-- Bob (finance) cannot upload contract documents; mallory cannot see any.
select test.login('00000000-0000-0000-0000-00000000000b');
select test.expect_error(format($q$insert into gov.documents (tenant_id, title, file_name, mime_type, size_bytes)
  values (%L, 'SOW', 'sow.pdf', 'application/pdf', 100)$q$, (select v from ids where k = 'tenant')), 'row-level security');
select test.login('00000000-0000-0000-0000-00000000000d');
select test.ok((select count(*) = 0 from gov.documents) and (select count(*) = 0 from gov.agreements),
               'outsider sees no agreements or documents');

select test.login('00000000-0000-0000-0000-00000000000c');   -- back to carol
-- The ingest function (service role) records a clean scan.
select test.as_service();
reset role;
update gov.documents set scan_status = 'clean', file_hash = repeat('a', 64), extraction_status = 'ready_for_review'
 where id = (select v::uuid from s2 where k = 'msa');
set role authenticated;
select test.back();

-- ---------------------------------------------------------------------------
-- Acceptance test 1: renewal 31 Mar 2027, 90-day notice → action by 1 Dec 2026
-- ---------------------------------------------------------------------------
select test.as_service();
reset role;   -- extraction inserts as the service role
insert into gov.extracted_items (tenant_id, document_id, kind, clause_type, label, value_text, page, anchor, confidence, key_date, notice_days, source)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s2 where k = 'msa'),
       'key_date', 'renewal', 'Initial term ends', 'Renews 31 March 2027 unless 90 days notice given', 3,
       'continues for an initial term ending on 31 March 2027', 0.93, '2027-03-31', 90, 'extraction';
set role authenticated;
select test.back();
select test.ok((select action_by = '2026-12-01' from gov.extracted_items where clause_type = 'renewal'),
               'action-by date = 31 Mar 2027 − 90 days notice − 30 days buffer = 1 Dec 2026');

-- A key date needs an owner before it is confirmed.
select test.login('00000000-0000-0000-0000-00000000000c');
select test.expect_error(format($q$select gov.review_item(%L, 'confirm')$q$,
  (select id from gov.extracted_items where clause_type = 'renewal')), 'needs a date and an owner');
select test.ok((select (gov.review_item((select id from gov.extracted_items where clause_type = 'renewal'), 'confirm',
                 p_owner => '00000000-0000-0000-0000-00000000000c')).status = 'confirmed'),
               'key date confirmed once it has an owner');

-- ---------------------------------------------------------------------------
-- Acceptance test 3: payment obligation at 0.95 still goes to review
-- ---------------------------------------------------------------------------
select test.as_service();
reset role;
insert into gov.extracted_items (tenant_id, document_id, kind, clause_type, label, value_text, page, anchor, confidence, source)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s2 where k = 'msa'), k, c, l, vt, 9, an, conf, 'extraction'
from (values
  ('obligation'::gov.item_kind, 'payment', 'Pay valid invoices', 'Within 30 days of receipt', 'pay each valid invoice within thirty (30) days', 0.95),
  ('obligation'::gov.item_kind, 'service_levels', 'Monthly service report', 'By the 5th business day', 'a monthly service report by the fifth Business Day', 0.91),
  ('obligation'::gov.item_kind, 'insurance', 'PI insurance £5m', 'Evidence annually', 'professional indemnity insurance of not less than £5,000,000', 0.86),
  ('clause'::gov.item_kind, 'confidentiality', 'Confidentiality', 'Mutual, 5 years', 'each party shall keep confidential', 0.62)
) as x(k, c, l, vt, an, conf);
set role authenticated;
select test.back();
select test.ok((select status = 'under_review' and always_review from gov.extracted_items where clause_type = 'payment'),
               'payment obligation at 0.95 confidence goes to review');
select test.ok((select status = 'extracted' from gov.extracted_items where clause_type = 'service_levels'),
               'non-sensitive item at 0.91 is eligible for bulk confirm');
select test.ok((select status = 'under_review' from gov.extracted_items where clause_type = 'confidentiality'),
               'low-confidence item goes to review');

-- Bulk confirm refuses payment or low-confidence items, accepts the rest.
select test.expect_error(format($q$select gov.bulk_confirm(array[%L, %L]::uuid[])$q$,
  (select id from gov.extracted_items where clause_type = 'service_levels'),
  (select id from gov.extracted_items where clause_type = 'payment')), 'one by one');
select test.ok(gov.bulk_confirm(array(select id from gov.extracted_items where clause_type in ('service_levels', 'insurance'))) = 2,
               'bulk confirm accepts high-confidence non-sensitive items');

-- Status and values change only through review.
select test.expect_error(format($q$update gov.extracted_items set status = 'active' where id = %L$q$,
  (select id from gov.extracted_items where clause_type = 'payment')), 'gov.review_item');
select test.expect_error(format($q$update gov.extracted_items set value_text = '60 days' where id = %L$q$,
  (select id from gov.extracted_items where clause_type = 'payment')), 'gov.review_item');

-- Edit keeps what the document said; reject needs a reason.
select gov.review_item((select id from gov.extracted_items where clause_type = 'payment'), 'edit',
  p_value_text => 'Within 30 days of receipt of a valid invoice', p_note => 'Clarified');
select test.ok((select status = 'confirmed' and edited and original_value ->> 'value_text' = 'Within 30 days of receipt'
                from gov.extracted_items where clause_type = 'payment'), 'edit confirms and keeps the original value');
select test.expect_error(format($q$select gov.review_item(%L, 'reject')$q$,
  (select id from gov.extracted_items where clause_type = 'confidentiality')), 'Give a reason');
select gov.review_item((select id from gov.extracted_items where clause_type = 'confidentiality'), 'reject', 'Not in this contract');

-- Finance cannot review contract items.
select test.login('00000000-0000-0000-0000-00000000000b');
select test.expect_error(format($q$select gov.review_item(%L, 'confirm')$q$,
  (select id from gov.extracted_items where clause_type = 'renewal')), 'cannot review');

-- Default precedence needs legal confirmation before activation.
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok((select count(*) = 1 from gov.document_flags where kind = 'default_precedence' and status = 'open'),
               'default order of precedence is flagged for legal confirmation');
select test.expect_error(format($q$select gov.activate_items(%L)$q$, (select v from s2 where k = 'msa')), 'default_precedence');
select test.expect_error(format($q$select gov.resolve_flag(%L, 'resolved', 'ok')$q$,
  (select id from gov.document_flags where kind = 'default_precedence')), 'legal reviewer');
select test.expect_error(format($q$update gov.agreements set precedence_confirmed_at = now() where id = %L$q$,
  (select v from s2 where k = 'agreement')), 'legal reviewer confirms');
select test.login('00000000-0000-0000-0000-0000000000e1');   -- dan, legal
select gov.resolve_flag((select id from gov.document_flags where kind = 'default_precedence'), 'resolved', 'MSA clause 1.4 states MSA > schedules > SOW');
select test.ok((select precedence_confirmed_by = '00000000-0000-0000-0000-0000000000e1' from gov.agreements),
               'legal confirms the order of precedence');

-- Never extracted → active: only confirmed items activate.
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok(gov.activate_items((select v::uuid from s2 where k = 'msa')) = 4, 'confirmed items on a signed, clean MSA become active');
select test.ok((select count(*) = 0 from gov.extracted_items where status = 'active' and reviewed_at is null),
               'no item reaches active without a review');
select test.ok((select status = 'rejected' from gov.extracted_items where clause_type = 'confidentiality'),
               'rejected item is not activated');

-- ---------------------------------------------------------------------------
-- Acceptance test 2: an unsigned SOW cannot activate obligations
-- ---------------------------------------------------------------------------
with d as (
  insert into gov.documents (tenant_id, agreement_id, doc_type, title, file_name, mime_type, size_bytes, signed)
  select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s2 where k = 'agreement'),
         'sow', 'SOW 4 Service desk', 'SOW4.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 200000, false
  returning id
) insert into s2 select 'sow', id::text from d;
select test.ok((select count(*) = 1 from gov.document_flags where kind = 'unsigned' and document_id = (select v::uuid from s2 where k = 'sow')),
               'unsigned SOW is flagged');
select test.as_service();
reset role;
update gov.documents set scan_status = 'clean', file_hash = repeat('b', 64) where id = (select v::uuid from s2 where k = 'sow');
insert into gov.extracted_items (tenant_id, document_id, kind, clause_type, label, value_text, value, page, anchor, confidence, source)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s2 where k = 'sow'),
       'rate_line', 'rate_card', 'Senior engineer', '£700 per day', '{"role":"Senior engineer","rate":700,"unit":"day"}', 2, 'Senior engineer £700/day', 0.9, 'extraction';
set role authenticated;
select test.back();
select gov.review_item((select id from gov.extracted_items where value ->> 'rate' = '700'), 'confirm');
select test.expect_error(format($q$select gov.activate_items(%L)$q$, (select v from s2 where k = 'sow')), 'unsigned document');

-- ---------------------------------------------------------------------------
-- Acceptance test 4: SOW £700 vs MSA rate card £650, SOW takes precedence
-- ---------------------------------------------------------------------------
select test.as_service();
reset role;
insert into gov.extracted_items (tenant_id, document_id, kind, clause_type, label, value_text, value, page, anchor, confidence, source)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s2 where k = 'msa'),
       'rate_line', 'rate_card', 'Senior engineer', '£650 per day', '{"role":"Senior engineer","rate":650,"unit":"day"}', 41, 'Senior engineer 650', 0.92, 'extraction';
set role authenticated;
select test.back();
select test.ok((select count(*) = 1 from gov.document_flags where kind = 'conflict' and status = 'open'),
               'rate conflict between SOW and MSA is flagged');
-- This agreement's contract says the SOW prevails for rates; carol records it, legal confirms.
update gov.agreements set precedence = array['sow', 'msa', 'schedule', 'sla_schedule', 'rate_card', 'dpa', 'order_form', 'ccn', 'other']::gov.document_type[],
       precedence_source = 'contract'
 where id = (select v::uuid from s2 where k = 'agreement');
select test.ok((select precedence_confirmed_at is null from gov.agreements), 'changing precedence clears the legal confirmation');
-- Carol (not legal) cannot decide the conflict.
select test.expect_error(format($q$select gov.resolve_flag(%L, 'resolved', 'SOW wins', %L)$q$,
  (select id from gov.document_flags where kind = 'conflict' and status = 'open'),
  (select id from gov.extracted_items where value ->> 'rate' = '700')), 'legal reviewer');
-- Activation is blocked while the conflict is open (on the signed MSA too).
select test.expect_error(format($q$select gov.activate_items(%L)$q$, (select v from s2 where k = 'msa')), 'conflict');

select test.login('00000000-0000-0000-0000-0000000000e1');   -- dan
select gov.resolve_flag((select id from gov.document_flags where kind = 'conflict' and status = 'open'), 'resolved',
  'SOW takes precedence for rates under clause 2.3', (select id from gov.extracted_items where value ->> 'rate' = '700'));
select test.ok((select status = 'superseded' from gov.extracted_items where value ->> 'rate' = '650')
           and (select status = 'confirmed' from gov.extracted_items where value ->> 'rate' = '700'),
               'after legal confirms, the SOW rate applies and the MSA rate is superseded');

-- Once signed (and legal has re-confirmed precedence), the SOW rate activates.
select test.login('00000000-0000-0000-0000-00000000000c');
update gov.documents set signed = true where id = (select v::uuid from s2 where k = 'sow');
select test.ok((select count(*) = 0 from gov.document_flags where kind = 'unsigned' and status = 'open'
                and document_id = (select v::uuid from s2 where k = 'sow')), 'signing clears the unsigned flag');
select gov.detect_conflicts((select v::uuid from s2 where k = 'agreement'));
select test.login('00000000-0000-0000-0000-0000000000e1');
select gov.resolve_flag(f.id, 'resolved', 'Contract states SOW > MSA') from gov.document_flags f
 where f.kind = 'default_precedence' and f.status = 'open';
select test.login('00000000-0000-0000-0000-00000000000c');
select test.ok(gov.activate_items((select v::uuid from s2 where k = 'sow')) = 1, 'SOW rate activates after conflict and signature are resolved');

-- ---------------------------------------------------------------------------
-- Executed versions, legal hold
-- ---------------------------------------------------------------------------
update gov.documents set executed = true where id = (select v::uuid from s2 where k = 'msa');
select test.expect_error(format($q$update gov.documents set title = 'Changed' where id = %L$q$, (select v from s2 where k = 'msa')),
  'read-only');
select test.expect_error(format($q$delete from gov.documents where id = %L$q$, (select v from s2 where k = 'msa')), 'cannot be deleted');
select test.expect_error(format($q$update gov.documents set legal_hold = true where id = %L$q$, (select v from s2 where k = 'sow')),
  'legal hold');
select test.login('00000000-0000-0000-0000-0000000000e1');
update gov.documents set legal_hold = true where id = (select v::uuid from s2 where k = 'sow');
select test.login('00000000-0000-0000-0000-00000000000c');
select test.expect_error(format($q$delete from gov.documents where id = %L$q$, (select v from s2 where k = 'sow')), 'legal hold');

-- ---------------------------------------------------------------------------
-- Edge cases: orphan amendment, competing latest versions, non-English
-- ---------------------------------------------------------------------------
with d as (
  insert into gov.documents (tenant_id, doc_type, title, file_name, mime_type, size_bytes, signed)
  select v::uuid, 'ccn', 'CCN-003', 'CCN003.pdf', 'application/pdf', 1000, true from ids where k = 'tenant'
  returning id
) insert into s2 select 'ccn', id::text from d;
select test.ok((select count(*) = 1 from gov.document_flags where kind = 'orphan_amendment' and status = 'open'),
               'amendment uploaded before its contract is held as an orphan');
update gov.documents set agreement_id = (select v::uuid from s2 where k = 'agreement') where id = (select v::uuid from s2 where k = 'ccn');
select test.ok((select count(*) = 0 from gov.document_flags where kind = 'orphan_amendment' and status = 'open'),
               'linking the amendment clears the orphan flag');

insert into gov.documents (tenant_id, supersedes_id, title, file_name, mime_type, size_bytes, signed, doc_type)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s2 where k = 'ccn'), 'CCN-003 v2a', 'a.pdf', 'application/pdf', 1000, true, 'ccn';
insert into gov.documents (tenant_id, supersedes_id, title, file_name, mime_type, size_bytes, signed, doc_type)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s2 where k = 'ccn'), 'CCN-003 v2b', 'b.pdf', 'application/pdf', 1000, true, 'ccn';
select test.ok((select version = 2 and agreement_id is not null from gov.documents where title = 'CCN-003 v2b'),
               'new version is numbered and inherits the agreement');
select test.ok((select count(*) = 1 from gov.document_flags where kind = 'competing_latest' and status = 'open'),
               'two documents claiming to be latest are both kept and flagged');
select gov.choose_latest((select id from gov.document_flags where kind = 'competing_latest'),
                         (select id from gov.documents where title = 'CCN-003 v2b'), 'Signed copy');
select test.ok((select superseded_at is not null from gov.documents where title = 'CCN-003 v2a')
           and (select superseded_at is null from gov.documents where title = 'CCN-003 v2b'),
               'choosing the latest marks the other superseded');

with d as (
  insert into gov.documents (tenant_id, agreement_id, doc_type, title, file_name, mime_type, size_bytes, signed, language)
  select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s2 where k = 'agreement'),
         'schedule', 'Anhang 5', 'anhang5.pdf', 'application/pdf', 1000, true, 'de'
  returning id
) insert into s2 select 'de', id::text from d;
select test.as_service();
reset role;
insert into gov.extracted_items (tenant_id, document_id, kind, clause_type, label, page, confidence, source)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s2 where k = 'de'), 'clause', 'governing_law', 'German law', 1, 0.95, 'extraction';
set role authenticated;
select test.back();
select test.ok((select confidence = 0.79 and status = 'under_review' from gov.extracted_items where clause_type = 'governing_law'),
               'non-English document: confidence lowered one band and item goes to review');

-- Manual entry works when AI is unavailable (degraded mode); AI rows cannot be forged.
insert into gov.extracted_items (tenant_id, document_id, kind, clause_type, label, value_text, source)
select (select v::uuid from ids where k = 'tenant'), (select v::uuid from s2 where k = 'ccn'), 'obligation', 'exit', 'Exit plan', 'Within 3 months', 'manual';
select test.ok((select status = 'under_review' from gov.extracted_items where clause_type = 'exit'), 'manual entry goes to review');
select test.expect_error(format($q$insert into gov.extracted_items (tenant_id, document_id, kind, label, source, confidence)
  values (%L, %L, 'clause', 'Fake', 'extraction', 0.99)$q$, (select v from ids where k = 'tenant'), (select v from s2 where k = 'ccn')),
  'row-level security');

-- ---------------------------------------------------------------------------
-- Isolation and audit
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000d');
select test.ok((select count(*) = 0 from gov.extracted_items) and (select count(*) = 0 from gov.document_flags),
               'outsider sees no items or flags');
select test.expect_error(format($q$select gov.review_item(%L, 'confirm')$q$,
  (select v from s2 where k = 'msa')), 'not found');
select test.ok(gov.detect_conflicts((select v::uuid from s2 where k = 'agreement')) = 0, 'outsider cannot trigger checks on another organisation');

select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok((select count(*) > 0 from gov.audit_events where entity = 'extracted_items'), 'review decisions are in the audit trail');
select test.ok(gov.verify_audit_chain((select v::uuid from ids where k = 'tenant')) is not null,
               'audit chain still reports the tampering from stage 1 tests');

\echo 'All stage 2 tests passed'
