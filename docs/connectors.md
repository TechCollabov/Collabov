# Live connectors: Jira Cloud and DocuSign

Entra ID and Okta sign-in and provisioning are covered in [single-sign-on.md](single-sign-on.md).

## What they do

| Connector | Collabov reads or sends | The provider owns |
|---|---|---|
| Jira Cloud | Issues linked to work items or added as evidence. Their status is mirrored on the work item, with summary, assignee and due date. | Issue status, assignee and dates. "Done" in Jira never accepts work in Collabov. |
| DocuSign | Sends an approved change note, or a chosen clean PDF, to 1 to 4 signers in order. The completed PDF comes back and is filed on the change. | Signing status and the signed file. |

Rules (spec M29):
- An org admin connects each provider through its own consent screen (OAuth 2.0 authorisation code) with least-privilege scopes:
  - Jira: `read:jira-work offline_access`
  - DocuSign: `signature extended`
- Tokens are kept in Supabase Vault. Only the Vault secret's ID is stored on the connector. Revoking a connector deletes the tokens.
- Work goes through `gov.connector_jobs`. It is retried with exponential backoff, and the connector shows **Degraded** after 3 failures in a row. After 24 hours an org admin gets a task to retry or carry on manually.
- If DocuSign is down when a change is sent, the step stays queued, shows "Signature pending - provider unavailable", and the change status does not move (acceptance test 1).
- If Jira access is revoked, the connector becomes **Revoked**. Earlier Jira evidence stays, marked "source no longer accessible" (test 2).
- A Jira issue that changes after it was captured as evidence is flagged on that evidence. An issue that comes back without the mapped fields flags the mapping for review, and nothing is re-mapped silently.
- An expired or voided envelope returns the change to Approved. A new send approval is needed before it is re-sent from the same approved version.
- DocuSign Connect messages are used only as a prompt to check. The status is always read from DocuSign itself.

## One-off platform set-up (final stage)

Enter secrets in the Supabase dashboard under **Edge Functions → Secrets**, never in chat or the repository.

1. **Jira:** in the Atlassian developer console, create an OAuth 2.0 (3LO) app.
   - Permissions: Jira API, `read:jira-work`.
   - Callback URL: `https://wxaqktctykpmeeavocil.supabase.co/functions/v1/gov-connectors/oauth/callback`
   - Secrets: `JIRA_CLIENT_ID`, `JIRA_CLIENT_SECRET`.
2. **DocuSign:** in DocuSign Admin → Apps and Keys, create an app (integration key) with a secret key.
   - Redirect URI: same callback URL as Jira.
   - Secrets: `DOCUSIGN_CLIENT_ID`, `DOCUSIGN_CLIENT_SECRET`, and `DOCUSIGN_ENV=demo` until DocuSign approves go-live, then `production`.
   - Optional: in DocuSign Connect, point a configuration at `https://wxaqktctykpmeeavocil.supabase.co/functions/v1/gov-connectors/docusign/connect` (JSON, envelope events) for faster updates. Without it, envelopes are checked every 10 minutes.
3. `SITE_URL` (shared with email): `https://collabov.onrender.com`. The consent screen returns people there.
4. Schedule the worker every 5 minutes, alongside the `gov-notify` schedule. In the SQL editor, with the service role key held in Vault as `service_role_key`:
   ```sql
   select cron.schedule('gov-connectors', '*/5 * * * *', $$
     select net.http_post(
       url := 'https://wxaqktctykpmeeavocil.supabase.co/functions/v1/gov-connectors/run',
       headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'service_role_key'),
                                     'Content-Type', 'application/json'),
       body := '{}'::jsonb)
   $$);
   ```
   The app also nudges the worker for the signed-in organisation after sending a change, so a schedule is not needed for that first send.
