-- Live connectors: Jira Cloud and DocuSign (spec P1.20, M29-R01..R05,
-- Integrations table). Entra ID and Okta are covered by single sign-on and
-- SCIM (stage 10e).
--
-- * OAuth 2.0 authorisation-code grant, started by an org admin. The state
--   is single-use and expires in 15 minutes.
-- * Tokens live in Supabase Vault, never in a gov table; connectors.secret_ref
--   holds the vault secret's ID. Revoking a connector deletes the secret.
-- * Jira: issues linked to work items or added as evidence are fetched into a
--   read-only cache. Jira owns status, assignee and dates; a change after the
--   evidence was captured is flagged, never silently overwritten; a missing
--   issue marks the evidence "source no longer accessible".
-- * DocuSign: an approved change note is sent as an envelope; Collabov polls
--   (and listens to DocuSign Connect) for its status. The completed PDF comes
--   back as a signed document on the change. If DocuSign is down the step
--   stays queued ("signature pending - provider unavailable") and the change
--   status does not move. An expired or voided envelope needs a new send
--   approval before it is re-sent from the same approved version.
-- * The gov-connectors edge function does the HTTP work and reports back
--   through the service-only functions below.

-- -----------------------------------------------------------------------------
-- OAuth and secrets
-- -----------------------------------------------------------------------------
create table gov.connector_oauth_states (
  state text primary key,
  connector_id uuid not null references gov.connectors (id) on delete cascade,
  created_by uuid not null references auth.users (id),
  created_at timestamptz not null default now()
);
alter table gov.connector_oauth_states enable row level security;
revoke all on gov.connector_oauth_states from public, anon, authenticated;

-- An org admin starts connecting Jira or DocuSign. Returns the state to put
-- in the authorisation URL (the function builds the URL).
create function gov.start_connector_oauth(p_tenant uuid, p_kind text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  cid uuid;
  st text := encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not gov.has_role(p_tenant, array['org_admin']::gov.member_role[]) then
    raise exception 'Only an org admin connects a connector' using errcode = 'insufficient_privilege';
  end if;
  if p_kind not in ('jira', 'docusign') then
    raise exception 'Only Jira and DocuSign connect this way' using errcode = 'invalid_parameter_value';
  end if;
  select id into cid from gov.connectors where tenant_id = p_tenant and kind = p_kind;
  if cid is null then
    insert into gov.connectors (tenant_id, kind) values (p_tenant, p_kind) returning id into cid;
  end if;
  delete from gov.connector_oauth_states where created_at < now() - interval '15 minutes';
  insert into gov.connector_oauth_states (state, connector_id, created_by) values (st, cid, auth.uid());
  return jsonb_build_object('state', st, 'connector_id', cid);
end;
$$;

-- Service: takes the state back once (callback). Null when unknown or expired.
create function gov.take_connector_oauth_state(p_state text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  s gov.connector_oauth_states;
  c gov.connectors;
begin
  delete from gov.connector_oauth_states where state = p_state returning * into s;
  if s.state is null or s.created_at < now() - interval '15 minutes' then
    return null;
  end if;
  select * into c from gov.connectors where id = s.connector_id;
  if not exists (select 1 from gov.memberships m where m.tenant_id = c.tenant_id and m.user_id = s.created_by and m.role = 'org_admin') then
    return null;
  end if;
  return jsonb_build_object('connector_id', c.id, 'tenant_id', c.tenant_id, 'kind', c.kind, 'user_id', s.created_by);
end;
$$;

-- Service: stores the tokens in Vault and marks the connector Active.
create function gov.connector_connected(p_connector uuid, p_secret text, p_config jsonb, p_user uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c gov.connectors;
  sid uuid;
begin
  select * into c from gov.connectors where id = p_connector for update;
  if c.secret_ref is not null then
    perform vault.update_secret(c.secret_ref::uuid, p_secret);
    sid := c.secret_ref::uuid;
  else
    sid := vault.create_secret(p_secret, 'gov-connector-' || c.id::text, c.kind || ' tokens for tenant ' || c.tenant_id::text);
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.connectors set secret_ref = sid::text, config = coalesce(p_config, '{}'), status = 'active',
         authorised_by = p_user, authorised_at = now(), consecutive_failures = 0, last_error = null, last_error_at = null,
         last_success_at = now(), mapping_review = false
   where id = c.id;
  perform set_config('gov.deciding', 'off', true);
  if c.kind = 'jira' then
    update gov.evidence set inaccessible = false where tenant_id = c.tenant_id and source = 'jira' and inaccessible
      and source_ref not in (select issue_key from gov.jira_issues j where j.tenant_id = c.tenant_id and j.missing);
  end if;
end;
$$;

create function gov.connector_secret(p_connector uuid)
returns text language sql stable security definer set search_path = '' as $$
  select s.decrypted_secret from gov.connectors c join vault.decrypted_secrets s on s.id = c.secret_ref::uuid
   where c.id = p_connector and c.status not in ('revoked', 'selected');
$$;

create function gov.connector_update_secret(p_connector uuid, p_secret text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ref text;
begin
  select secret_ref into ref from gov.connectors where id = p_connector;
  if ref is not null then perform vault.update_secret(ref::uuid, p_secret); end if;
end;
$$;

-- Service: the provider refused the credentials (revoked in Jira/DocuSign).
-- History stays; Jira evidence is marked "source no longer accessible".
create function gov.connector_credentials_revoked(p_connector uuid, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c gov.connectors;
begin
  select * into c from gov.connectors where id = p_connector for update;
  if c.id is null or c.status = 'revoked' then return; end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.connectors set status = 'revoked', last_error = left(p_error, 300), last_error_at = now() where id = c.id;
  if c.kind = 'jira' then
    update gov.evidence set inaccessible = true where tenant_id = c.tenant_id and source = 'jira';
  end if;
  perform set_config('gov.deciding', 'off', true);
  insert into gov.tasks (tenant_id, user_id, title, link, source, source_id)
  select c.tenant_id, m.user_id, initcap(c.kind) || ' access was revoked: connect it again to keep it in step', '/app/settings/connectors', 'connector', c.id
    from gov.memberships m where m.tenant_id = c.tenant_id and m.role = 'org_admin';
end;
$$;

-- Revoking a connector deletes its tokens from Vault.
create function gov.connector_forget_secret()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'revoked' and old.status <> 'revoked' and old.secret_ref is not null then
    delete from vault.secrets where id = old.secret_ref::uuid;
    new.secret_ref := null;
  end if;
  return new;
end;
$$;
create trigger connectors_forget_secret before update of status on gov.connectors
  for each row execute function gov.connector_forget_secret();

-- -----------------------------------------------------------------------------
-- Jira
-- -----------------------------------------------------------------------------
create table gov.jira_issues (
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  issue_key text not null check (issue_key ~ '^[A-Z][A-Z0-9_]+-[0-9]+$'),
  summary text,
  status text,
  status_category text,
  assignee text,
  due_date date,
  source_updated_at timestamptz,
  url text,
  missing boolean not null default false,
  fetched_at timestamptz,
  primary key (tenant_id, issue_key)
);
alter table gov.jira_issues enable row level security;
create policy jira_issues_read on gov.jira_issues for select to authenticated using (gov.is_member(tenant_id));
revoke all on gov.jira_issues from public, anon, authenticated;
grant select on gov.jira_issues to authenticated;

-- Queues a fetch when the Jira connector is on. Never blocks the user's change.
create function gov.queue_jira_fetch(p_tenant uuid, p_key text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  k text := upper(btrim(coalesce(p_key, '')));
begin
  if k !~ '^[A-Z][A-Z0-9_]+-[0-9]+$' then return; end if;
  if not exists (select 1 from gov.connectors where tenant_id = p_tenant and kind = 'jira' and status in ('active', 'degraded')) then
    return;
  end if;
  insert into gov.jira_issues (tenant_id, issue_key) values (p_tenant, k) on conflict do nothing;
  perform gov.enqueue_connector_job(p_tenant, 'jira', 'fetch_issue', jsonb_build_object('key', k),
                                    'fetch:' || k || ':' || to_char(now(), 'YYYYMMDDHH24MI'));
exception when others then
  null;
end;
$$;

create function gov.jira_on_work_item()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.jira_key is not null and (tg_op = 'INSERT' or new.jira_key is distinct from old.jira_key) then
    perform gov.queue_jira_fetch(new.tenant_id, new.jira_key);
  end if;
  return new;
end;
$$;
create trigger work_items_jira after insert or update of jira_key on gov.work_items
  for each row execute function gov.jira_on_work_item();

create function gov.jira_on_evidence()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.source = 'jira' then
    perform gov.queue_jira_fetch(new.tenant_id, new.source_ref);
  end if;
  return new;
end;
$$;
create trigger evidence_jira after insert on gov.evidence
  for each row execute function gov.jira_on_evidence();

-- Service: the result of fetching one issue. p_issue null = not found (404).
-- Expected keys: summary, status, status_category, assignee, due_date, updated, url.
create function gov.jira_issue_fetched(p_tenant uuid, p_key text, p_issue jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  upd timestamptz := nullif(p_issue ->> 'updated', '')::timestamptz;
begin
  if p_issue is not null and not (p_issue ? 'status') then
    -- The issue came back without the fields we map: flag the mapping, change nothing.
    perform set_config('gov.deciding', 'on', true);
    update gov.connectors set mapping_review = true where tenant_id = p_tenant and kind = 'jira';
    perform set_config('gov.deciding', 'off', true);
    return;
  end if;
  insert into gov.jira_issues as j (tenant_id, issue_key, summary, status, status_category, assignee, due_date, source_updated_at, url, missing, fetched_at)
  values (p_tenant, p_key, left(p_issue ->> 'summary', 300), left(p_issue ->> 'status', 80), left(p_issue ->> 'status_category', 40),
          left(p_issue ->> 'assignee', 120), nullif(p_issue ->> 'due_date', '')::date, upd, left(p_issue ->> 'url', 300), p_issue is null, now())
  on conflict (tenant_id, issue_key) do update set
    summary = coalesce(excluded.summary, j.summary), status = coalesce(excluded.status, j.status),
    status_category = coalesce(excluded.status_category, j.status_category), assignee = excluded.assignee,
    due_date = excluded.due_date, source_updated_at = coalesce(excluded.source_updated_at, j.source_updated_at),
    url = coalesce(excluded.url, j.url), missing = excluded.missing, fetched_at = now();
  perform set_config('gov.deciding', 'on', true);
  if p_issue is null then
    update gov.evidence set inaccessible = true where tenant_id = p_tenant and source = 'jira' and source_ref = p_key;
  else
    -- Jira owns the status: mirror it on linked work items (their own status is Collabov's).
    update gov.work_items set jira_status = left(p_issue ->> 'status', 80)
     where tenant_id = p_tenant and jira_key = p_key and jira_status is distinct from left(p_issue ->> 'status', 80);
    update gov.evidence set inaccessible = false,
           source_changed = source_changed or (upd is not null and upd > captured_at)
     where tenant_id = p_tenant and source = 'jira' and source_ref = p_key;
  end if;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- Service: keys to refresh (linked to open work or evidence, not fetched for an hour).
create function gov.jira_keys_to_refresh(p_tenant uuid, p_limit integer default 50)
returns setof text language sql stable security definer set search_path = '' as $$
  select k from (
    select w.jira_key k from gov.work_items w
     where w.tenant_id = p_tenant and w.jira_key is not null and w.status not in ('accepted')
    union
    select e.source_ref from gov.evidence e where e.tenant_id = p_tenant and e.source = 'jira' and e.source_ref is not null
  ) x
  where k ~ '^[A-Z][A-Z0-9_]+-[0-9]+$'
    and not exists (select 1 from gov.jira_issues j where j.tenant_id = p_tenant and j.issue_key = x.k and j.fetched_at > now() - interval '1 hour')
  limit p_limit;
$$;

-- -----------------------------------------------------------------------------
-- DocuSign
-- -----------------------------------------------------------------------------
create table gov.signature_envelopes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  change_id uuid not null references gov.change_requests (id) on delete cascade,
  signature_request_id uuid references gov.approval_requests (id) on delete set null,
  document_id uuid references gov.documents (id) on delete set null,     -- what was sent (null = the change note text)
  signers jsonb not null,
  job_id uuid references gov.connector_jobs (id) on delete set null,
  envelope_id text,
  status text not null default 'queued' check (status in ('queued', 'sent', 'delivered', 'completed', 'declined', 'voided', 'expired', 'failed')),
  status_detail text,
  signed_document_id uuid references gov.documents (id) on delete set null,
  signed_by jsonb,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  completed_at timestamptz,
  checked_at timestamptz
);
create index signature_envelopes_change on gov.signature_envelopes (change_id, created_at desc);
create unique index signature_envelopes_one_open on gov.signature_envelopes (change_id) where status in ('queued', 'sent', 'delivered');
alter table gov.signature_envelopes enable row level security;
create policy signature_envelopes_read on gov.signature_envelopes for select to authenticated using (gov.is_member(tenant_id));
revoke all on gov.signature_envelopes from public, anon, authenticated;
grant select on gov.signature_envelopes to authenticated;

-- A contract manager sends an approved change note through DocuSign. The send
-- itself was approved (send_for_signature); this queues the envelope.
create function gov.send_change_with_docusign(p_change uuid, p_signers jsonb, p_document uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c gov.change_requests;
  s jsonb;
  n integer := 0;
  eid uuid;
  jid uuid;
begin
  select * into c from gov.change_requests where id = p_change for update;
  if c.id is null or not gov.has_role(c.tenant_id, array['org_admin', 'vendor_lead', 'contract_manager', 'legal']::gov.member_role[]) then
    raise exception 'Change not found' using errcode = 'no_data_found';
  end if;
  if c.status <> 'sent_for_signature' then
    raise exception 'Get the send-for-signature approval first' using errcode = 'check_violation';
  end if;
  if jsonb_typeof(p_signers) <> 'array' or jsonb_array_length(p_signers) not between 1 and 4 then
    raise exception 'Name one to four signers' using errcode = 'invalid_parameter_value';
  end if;
  for s in select * from jsonb_array_elements(p_signers) loop
    n := n + 1;
    if length(btrim(coalesce(s ->> 'name', ''))) < 2 or coalesce(s ->> 'email', '') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception 'Signer % needs a name and an email address', n using errcode = 'invalid_parameter_value';
    end if;
  end loop;
  if p_document is not null and not exists (select 1 from gov.documents d where d.id = p_document and d.tenant_id = c.tenant_id
                                               and d.mime_type = 'application/pdf' and d.scan_status = 'clean') then
    raise exception 'Choose a clean PDF from this organisation' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from gov.signature_envelopes e where e.change_id = c.id and e.status in ('queued', 'sent', 'delivered')) then
    raise exception 'This change is already out for signature' using errcode = 'check_violation';
  end if;
  insert into gov.signature_envelopes (tenant_id, change_id, signature_request_id, document_id, signers)
  values (c.tenant_id, c.id, c.signature_request_id, p_document,
          (select jsonb_agg(jsonb_build_object('name', btrim(x ->> 'name'), 'email', lower(btrim(x ->> 'email')))) from jsonb_array_elements(p_signers) x))
  returning id into eid;
  -- Queued even when DocuSign is down; the change status does not move.
  jid := gov.enqueue_connector_job(c.tenant_id, 'docusign', 'send_envelope', jsonb_build_object('envelope', eid), 'envelope:' || eid);
  update gov.signature_envelopes set job_id = jid where id = eid;
  return eid;
end;
$$;

-- What the change page shows about signing.
create function gov.change_signature_status(p_change uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  e gov.signature_envelopes;
  j gov.connector_jobs;
  c gov.connectors;
begin
  select * into e from gov.signature_envelopes where change_id = p_change and gov.is_member(tenant_id) order by created_at desc limit 1;
  select * into c from gov.connectors where kind = 'docusign' and tenant_id = (select tenant_id from gov.change_requests where id = p_change)
     and gov.is_member(tenant_id);
  if e.id is null then
    return jsonb_build_object('connector', c.status, 'envelope', null);
  end if;
  select * into j from gov.connector_jobs where id = e.job_id;
  return jsonb_build_object(
    'connector', c.status,
    'envelope', jsonb_build_object('id', e.id, 'status', e.status, 'detail', e.status_detail, 'signers', e.signers, 'signed_by', e.signed_by,
                                   'sent_at', e.sent_at, 'completed_at', e.completed_at, 'signed_document_id', e.signed_document_id),
    'label', case
      when e.status = 'queued' and (j.attempts > 0 or c.status in ('degraded', 'paused', 'revoked'))
        then 'Signature pending - provider unavailable'
      when e.status = 'queued' then 'Signature pending - sending to DocuSign'
      when e.status in ('sent', 'delivered') then 'Out for signature'
      when e.status = 'completed' then 'Signed'
      when e.status = 'declined' then 'A signer declined'
      when e.status in ('voided', 'expired') then 'The envelope expired or was voided: get a new send approval to re-send'
      else 'Sending failed' end,
    'needs_person', j.status = 'needs_person');
end;
$$;

-- Service: the envelope was created and sent.
create function gov.envelope_sent(p_envelope uuid, p_envelope_id text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update gov.signature_envelopes set envelope_id = p_envelope_id, status = 'sent', sent_at = now(), checked_at = now()
   where id = p_envelope and status = 'queued';
end;
$$;

-- Service: envelopes to check (sent, not checked for 10 minutes, or asked for by a webhook).
create function gov.envelopes_to_check(p_tenant uuid, p_limit integer default 20)
returns setof gov.signature_envelopes language sql stable security definer set search_path = '' as $$
  select * from gov.signature_envelopes
   where tenant_id = p_tenant and status in ('sent', 'delivered') and envelope_id is not null
     and (checked_at is null or checked_at < now() - interval '10 minutes')
   order by checked_at nulls first limit p_limit;
$$;

-- Service: DocuSign Connect said this envelope changed; check it on the next run.
create function gov.envelope_changed(p_envelope_id text)
returns uuid language sql security definer set search_path = '' as $$
  update gov.signature_envelopes set checked_at = null where envelope_id = p_envelope_id and status in ('sent', 'delivered')
  returning tenant_id;
$$;

-- Service: a status read from DocuSign. On completion p_document describes
-- the signed PDF already uploaded to storage.
create function gov.envelope_status(p_envelope uuid, p_status text, p_detail text default null,
                                    p_document jsonb default null, p_signed_by jsonb default null, p_completed_at timestamptz default null)
returns text language plpgsql security definer set search_path = '' as $$
declare
  e gov.signature_envelopes;
  ch gov.change_requests;
  did uuid;
  st text := case lower(p_status) when 'completed' then 'completed' when 'declined' then 'declined' when 'voided' then 'voided'
                                  when 'delivered' then 'delivered' when 'sent' then 'sent' when 'expired' then 'expired' else null end;
begin
  select * into e from gov.signature_envelopes where id = p_envelope for update;
  if e.id is null or e.status not in ('sent', 'delivered') then
    return coalesce(e.status, 'missing');
  end if;
  if st is null or st = e.status then
    update gov.signature_envelopes set checked_at = now() where id = e.id;
    return e.status;
  end if;
  select * into ch from gov.change_requests where id = e.change_id;
  if st = 'completed' then
    insert into gov.documents (tenant_id, doc_type, title, file_name, storage_path, mime_type, size_bytes, file_hash, signed,
                               scan_status, scan_detail, extraction_status, created_by)
    values (e.tenant_id, 'ccn', 'Signed change note ' || coalesce(ch.ref, ''), p_document ->> 'file_name', p_document ->> 'storage_path',
            'application/pdf', (p_document ->> 'size_bytes')::bigint, p_document ->> 'sha256', true,
            'clean', 'Completed document from DocuSign', 'not_started', e.created_by)
    returning id into did;
    update gov.signature_envelopes set status = 'completed', completed_at = coalesce(p_completed_at, now()), signed_by = p_signed_by,
           signed_document_id = did, checked_at = now(), status_detail = null
     where id = e.id;
    perform set_config('gov.deciding', 'on', true);
    update gov.change_requests set signed_document_id = did where id = ch.id;
    perform set_config('gov.deciding', 'off', true);
    perform gov.notify(e.tenant_id, null, array[e.created_by], 'change_signed', 'Change note ' || coalesce(ch.ref, '') || ' is signed',
                       'Every signer has signed in DocuSign. Execute the change to apply it to the SOW.', '/app/changes/' || ch.id, true);
  elsif st in ('declined', 'voided', 'expired') then
    update gov.signature_envelopes set status = st, status_detail = left(p_detail, 300), checked_at = now() where id = e.id;
    -- Re-sending needs a new send approval, from the same approved version.
    perform set_config('gov.deciding', 'on', true);
    update gov.change_requests set status = 'approved', signature_request_id = null where id = ch.id and status = 'sent_for_signature';
    perform set_config('gov.deciding', 'off', true);
    perform gov.notify(e.tenant_id, null, array[e.created_by], 'change_signature_' || st,
                       'Change note ' || coalesce(ch.ref, '') || ': signature ' || st,
                       coalesce(left(p_detail, 300), 'The envelope did not complete.') || ' Request a new send approval to send it again.',
                       '/app/changes/' || ch.id, true);
  else
    update gov.signature_envelopes set status = st, checked_at = now() where id = e.id;
  end if;
  return st;
end;
$$;

-- Service: what the worker needs to build an envelope.
create function gov.envelope_payload(p_envelope uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', e.id, 'tenant_id', e.tenant_id, 'signers', e.signers, 'change_ref', c.ref, 'title', c.title,
                            'ccn_text', coalesce(c.ccn_text, c.description), 'organisation', t.name,
                            'document', case when d.id is not null then jsonb_build_object('storage_path', d.storage_path, 'file_name', d.file_name) end)
    from gov.signature_envelopes e
    join gov.change_requests c on c.id = e.change_id
    join gov.tenants t on t.id = e.tenant_id
    left join gov.documents d on d.id = e.document_id
   where e.id = p_envelope and e.status = 'queued';
$$;

-- -----------------------------------------------------------------------------
-- Worker helpers
-- -----------------------------------------------------------------------------

-- Service: claims due jobs (optionally for one organisation) so two runs never
-- take the same job.
create function gov.claim_connector_jobs(p_tenant uuid default null, p_limit integer default 20)
returns table (id uuid, tenant_id uuid, connector_id uuid, kind text, action text, payload jsonb)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select j.id from gov.connector_jobs j
      join gov.connectors c on c.id = j.connector_id
     where j.status = 'pending' and j.next_attempt_at <= now() and c.status in ('active', 'degraded', 'authorised')
       and (p_tenant is null or j.tenant_id = p_tenant)
     order by j.next_attempt_at
     limit p_limit
     for update of j skip locked)
  update gov.connector_jobs j set next_attempt_at = now() + interval '5 minutes'   -- lease; the result sets the real time
    from due, gov.connectors c
   where j.id = due.id and c.id = j.connector_id
  returning j.id, j.tenant_id, j.connector_id, c.kind, j.action, j.payload;
end;
$$;

-- Service: organisations with a live Jira or DocuSign connector.
create function gov.live_connectors()
returns table (connector_id uuid, tenant_id uuid, kind text, config jsonb)
language sql stable security definer set search_path = '' as $$
  select id, tenant_id, kind, config from gov.connectors where kind in ('jira', 'docusign') and status in ('active', 'degraded');
$$;

-- Grants
revoke all on function gov.start_connector_oauth(uuid, text) from public;
grant execute on function gov.start_connector_oauth(uuid, text) to authenticated;
revoke all on function gov.send_change_with_docusign(uuid, jsonb, uuid) from public;
grant execute on function gov.send_change_with_docusign(uuid, jsonb, uuid) to authenticated;
revoke all on function gov.change_signature_status(uuid) from public;
grant execute on function gov.change_signature_status(uuid) to authenticated;

revoke all on function gov.take_connector_oauth_state(text) from public, anon, authenticated;
revoke all on function gov.connector_connected(uuid, text, jsonb, uuid) from public, anon, authenticated;
revoke all on function gov.connector_secret(uuid) from public, anon, authenticated;
revoke all on function gov.connector_update_secret(uuid, text) from public, anon, authenticated;
revoke all on function gov.connector_credentials_revoked(uuid, text) from public, anon, authenticated;
revoke all on function gov.queue_jira_fetch(uuid, text) from public, anon, authenticated;
revoke all on function gov.jira_issue_fetched(uuid, text, jsonb) from public, anon, authenticated;
revoke all on function gov.jira_keys_to_refresh(uuid, integer) from public, anon, authenticated;
revoke all on function gov.envelope_sent(uuid, text) from public, anon, authenticated;
revoke all on function gov.envelopes_to_check(uuid, integer) from public, anon, authenticated;
revoke all on function gov.envelope_changed(text) from public, anon, authenticated;
revoke all on function gov.envelope_status(uuid, text, text, jsonb, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function gov.envelope_payload(uuid) from public, anon, authenticated;
revoke all on function gov.claim_connector_jobs(uuid, integer) from public, anon, authenticated;
revoke all on function gov.live_connectors() from public, anon, authenticated;
