// gov-connectors: Jira Cloud and DocuSign, connected by an org admin with
// OAuth 2.0 and worked by a queue (spec P1.20, M29-R01..R05).
//
//   POST /gov-connectors/oauth/start   { tenant_id, kind }   (org admin's token)
//        -> { url } to send the browser to the provider's consent screen.
//   GET  /gov-connectors/oauth/callback?code&state
//        Exchanges the code, keeps the tokens in Vault, marks the connector
//        Active and returns the browser to Settings, Connectors.
//   POST /gov-connectors/run           (service role key, or a member's token)
//        Works due jobs: fetch Jira issues, send DocuSign envelopes; checks
//        envelopes out for signature; refreshes linked Jira issues hourly.
//        Schedule every 5 minutes (see docs/connectors.md). With a member's
//        token it works only that organisation's jobs, so the app can nudge it.
//   POST /gov-connectors/docusign/connect
//        DocuSign Connect messages. Only the envelope ID is used: the status is
//        then read from DocuSign itself, so a forged message cannot fake one.
//
// Secrets: JIRA_CLIENT_ID, JIRA_CLIENT_SECRET, DOCUSIGN_CLIENT_ID,
// DOCUSIGN_CLIENT_SECRET, DOCUSIGN_ENV (demo|production), SITE_URL.
import postgres from 'npm:postgres@3.4.5'
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'
import {
  authorizeUrl, changeNoteHtml, docusignHost, envelopeDefinition, envelopeOutcome, mapJiraIssue, needsRefresh, toBase64, toTokens,
  type EnvelopeInput, type Kind, type Tokens,
} from './lib.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 })
const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } })
const REDIRECT = `${SUPABASE_URL}/functions/v1/gov-connectors/oauth/callback`
const SITE = (Deno.env.get('SITE_URL') ?? 'https://collabov.onrender.com').replace(/\/+$/, '')
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** A provider answered "these credentials are no good": the connector is revoked. */
class Revoked extends Error {}

function app(kind: Kind) {
  const id = Deno.env.get(kind === 'jira' ? 'JIRA_CLIENT_ID' : 'DOCUSIGN_CLIENT_ID')
  const secret = Deno.env.get(kind === 'jira' ? 'JIRA_CLIENT_SECRET' : 'DOCUSIGN_CLIENT_SECRET')
  return id && secret ? { id, secret } : null
}

async function tokenCall(kind: Kind, params: Record<string, string>): Promise<Record<string, unknown>> {
  const a = app(kind)
  if (!a) throw new Error(`${kind === 'jira' ? 'Jira' : 'DocuSign'} app credentials are not configured`)
  const res = kind === 'jira'
    ? await fetch('https://auth.atlassian.com/oauth/token', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...params, client_id: a.id, client_secret: a.secret }),
      })
    : await fetch(`https://${docusignHost(Deno.env.get('DOCUSIGN_ENV'))}/oauth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Authorization: `Basic ${btoa(`${a.id}:${a.secret}`)}` },
        body: new URLSearchParams(params),
      })
  const body = await res.json().catch(() => ({})) as Record<string, unknown>
  if (res.status === 400 || res.status === 401) {
    if (String(body.error ?? '') === 'invalid_grant' || res.status === 401) throw new Revoked(String(body.error ?? 'invalid_grant'))
  }
  if (!res.ok) throw new Error(`Token request failed: HTTP ${res.status}`)
  return body
}

/** A current access token for the connector, refreshed and saved when it is about to expire. */
async function accessToken(connectorId: string, kind: Kind): Promise<string> {
  const [row] = await sql<{ s: string | null }[]>`select gov.connector_secret(${connectorId}::uuid) as s`
  if (!row?.s) throw new Revoked('No credentials')
  let t = JSON.parse(row.s) as Tokens
  if (needsRefresh(t)) {
    if (!t.refresh_token) throw new Revoked('Expired without a refresh token')
    t = toTokens(await tokenCall(kind, { grant_type: 'refresh_token', refresh_token: t.refresh_token }), Date.now(), t)
    await sql`select gov.connector_update_secret(${connectorId}::uuid, ${JSON.stringify(t)})`
  }
  return t.access_token
}

/* ----------------------------------- OAuth ----------------------------------- */

async function startOAuth(req: Request) {
  const { tenant_id, kind } = await req.json().catch(() => ({})) as { tenant_id?: string; kind?: Kind }
  if (kind !== 'jira' && kind !== 'docusign') return json(400, { error: 'kind must be jira or docusign' })
  const a = app(kind)
  if (!a) return json(503, { error: `Collabov has not finished setting up the ${kind === 'jira' ? 'Jira' : 'DocuSign'} app yet. Try again later.` })
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  const { data } = token ? await admin.auth.getUser(token) : { data: { user: null } }
  if (!data.user || !UUID.test(tenant_id ?? '')) return json(401, { error: 'Sign in first' })
  try {
    const started = await sql.begin(async tx => {
      await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: data.user!.id, role: 'authenticated' })}, true)`
      await tx`set local role authenticated`
      const [r] = await tx<{ s: { state: string } }[]>`select gov.start_connector_oauth(${tenant_id!}::uuid, ${kind}) as s`
      return r.s
    })
    return json(200, { url: authorizeUrl(kind, { clientId: a.id, redirectUri: REDIRECT, state: started.state, docusignEnv: Deno.env.get('DOCUSIGN_ENV') }) })
  } catch (e) {
    return json(403, { error: (e as Error).message })
  }
}

async function oauthCallback(url: URL) {
  const back = (q: string) => Response.redirect(`${SITE}/app/settings/connectors?${q}`, 302)
  const state = url.searchParams.get('state') ?? ''
  const code = url.searchParams.get('code')
  const [row] = await sql<{ s: { connector_id: string; kind: Kind; user_id: string } | null }[]>`select gov.take_connector_oauth_state(${state}) as s`
  const s = row?.s
  if (!s) return back('error=expired')
  if (!code) return back(`error=${encodeURIComponent(url.searchParams.get('error') ?? 'denied')}&kind=${s.kind}`)
  try {
    const t = toTokens(await tokenCall(s.kind, { grant_type: 'authorization_code', code, redirect_uri: REDIRECT }))
    let config: Record<string, unknown>
    if (s.kind === 'jira') {
      const res = await fetch('https://api.atlassian.com/oauth/token/accessible-resources', { headers: { Authorization: `Bearer ${t.access_token}` } })
      const sites = await res.json() as { id: string; url: string; name: string }[]
      if (!res.ok || !sites.length) return back('error=no_jira_site&kind=jira')
      config = { cloud_id: sites[0].id, site: sites[0].url, site_name: sites[0].name }
    } else {
      const res = await fetch(`https://${docusignHost(Deno.env.get('DOCUSIGN_ENV'))}/oauth/userinfo`, { headers: { Authorization: `Bearer ${t.access_token}` } })
      const info = await res.json() as { accounts?: { account_id: string; is_default: boolean; base_uri: string; account_name: string }[] }
      const acc = info.accounts?.find(x => x.is_default) ?? info.accounts?.[0]
      if (!res.ok || !acc) return back('error=no_docusign_account&kind=docusign')
      config = { account_id: acc.account_id, base_uri: acc.base_uri, account_name: acc.account_name }
    }
    await sql`select gov.connector_connected(${s.connector_id}::uuid, ${JSON.stringify(t)}, ${sql.json(config)}, ${s.user_id}::uuid)`
    return back(`connected=${s.kind}`)
  } catch (e) {
    console.error('oauth callback', e)
    return back(`error=exchange_failed&kind=${s.kind}`)
  }
}

/* ------------------------------------ Jobs ----------------------------------- */

interface Job { id: string; tenant_id: string; connector_id: string; kind: Kind; action: string; payload: Record<string, unknown> }

async function connectorConfig(id: string) {
  const [c] = await sql<{ config: Record<string, string> }[]>`select config from gov.connectors where id = ${id}`
  return c?.config ?? {}
}

async function fetchJiraIssue(job: { tenant_id: string; connector_id: string }, key: string) {
  const cfg = await connectorConfig(job.connector_id)
  const token = await accessToken(job.connector_id, 'jira')
  const res = await fetch(
    `https://api.atlassian.com/ex/jira/${cfg.cloud_id}/rest/api/3/issue/${encodeURIComponent(key)}?fields=summary,status,assignee,duedate,updated`,
    { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' } })
  if (res.status === 401) throw new Revoked('Jira refused the token')
  if (res.status === 404 || res.status === 403) {
    await sql`select gov.jira_issue_fetched(${job.tenant_id}::uuid, ${key}, null)`
    return { key, found: false }
  }
  if (!res.ok) throw new Error(`Jira answered HTTP ${res.status}`)
  const issue = mapJiraIssue(await res.json(), cfg.site)
  await sql`select gov.jira_issue_fetched(${job.tenant_id}::uuid, ${key}, ${sql.json(issue)})`
  return { key, found: true }
}

function docusignApi(cfg: Record<string, string>) {
  return `${cfg.base_uri.replace(/\/+$/, '')}/restapi/v2.1/accounts/${cfg.account_id}`
}

async function sendEnvelope(job: Job) {
  const envelope = String(job.payload.envelope ?? '')
  const [row] = await sql<{ p: (EnvelopeInput & { document: { storage_path: string; file_name: string } | null }) | null }[]>`
    select gov.envelope_payload(${envelope}::uuid) as p`
  const p = row?.p
  if (!p) return { skipped: 'not queued' }
  let doc: { base64: string; name: string; extension: 'html' | 'pdf' }
  if (p.document) {
    const { data, error } = await admin.storage.from('gov-documents').download(p.document.storage_path)
    if (error || !data) throw new Error('The document to sign could not be read')
    doc = { base64: toBase64(new Uint8Array(await data.arrayBuffer())), name: p.document.file_name, extension: 'pdf' }
  } else {
    doc = { base64: toBase64(changeNoteHtml(p)), name: `Change note ${p.change_ref ?? ''}`.trim(), extension: 'html' }
  }
  const cfg = await connectorConfig(job.connector_id)
  const token = await accessToken(job.connector_id, 'docusign')
  const res = await fetch(`${docusignApi(cfg)}/envelopes`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(envelopeDefinition(p, doc)),
  })
  if (res.status === 401) throw new Revoked('DocuSign refused the token')
  const body = await res.json().catch(() => ({})) as { envelopeId?: string; message?: string }
  if (!res.ok || !body.envelopeId) throw new Error(`DocuSign answered HTTP ${res.status}${body.message ? `: ${body.message}` : ''}`)
  await sql`select gov.envelope_sent(${envelope}::uuid, ${body.envelopeId})`
  return { envelope: body.envelopeId }
}

async function checkEnvelope(c: { tenant_id: string; connector_id: string; config: Record<string, string> }, e: { id: string; envelope_id: string; change_id: string }) {
  const token = await accessToken(c.connector_id, 'docusign')
  const base = docusignApi(c.config)
  const res = await fetch(`${base}/envelopes/${e.envelope_id}`, { headers: { Authorization: `Bearer ${token}` } })
  if (res.status === 401) throw new Revoked('DocuSign refused the token')
  if (!res.ok) throw new Error(`DocuSign answered HTTP ${res.status}`)
  const env = await res.json() as { status?: string; voidedReason?: string; completedDateTime?: string }
  const out = envelopeOutcome(env)
  if (out.status !== 'completed') {
    await sql`select gov.envelope_status(${e.id}::uuid, ${out.status}::text, ${out.detail}::text)`
    return
  }
  const pdf = await fetch(`${base}/envelopes/${e.envelope_id}/documents/combined`, { headers: { Authorization: `Bearer ${token}` } })
  if (!pdf.ok) throw new Error(`DocuSign answered HTTP ${pdf.status} for the signed document`)
  const bytes = new Uint8Array(await pdf.arrayBuffer())
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('')
  const fileName = `signed-${e.envelope_id}.pdf`
  const path = `${c.tenant_id}/signed/${e.change_id}/${fileName}`
  const up = await admin.storage.from('gov-documents').upload(path, bytes, { contentType: 'application/pdf', upsert: true })
  if (up.error) throw new Error(`Could not store the signed document: ${up.error.message}`)
  const rec = await fetch(`${base}/envelopes/${e.envelope_id}/recipients`, { headers: { Authorization: `Bearer ${token}` } })
  const recipients = rec.ok ? await rec.json() as { signers?: { name: string; signedDateTime?: string }[] } : {}
  const signedBy = (recipients.signers ?? []).map(s => ({ name: s.name, signed_at: s.signedDateTime ?? null }))
  await sql`select gov.envelope_status(${e.id}::uuid, 'completed', null,
              ${sql.json({ file_name: fileName, storage_path: path, size_bytes: bytes.length, sha256: hash })},
              ${sql.json(signedBy)}, ${env.completedDateTime ?? null}::timestamptz)`
}

async function runJob(job: Job) {
  if (job.kind === 'jira' && job.action === 'fetch_issue') return await fetchJiraIssue(job, String(job.payload.key ?? ''))
  if (job.kind === 'docusign' && job.action === 'send_envelope') return await sendEnvelope(job)
  throw new Error(`Unknown action ${job.action}`)
}

async function run(tenant: string | null) {
  const done: Record<string, number> = { jobs: 0, failed: 0, envelopes: 0, jira_refreshed: 0, revoked: 0 }
  const jobs = await sql<Job[]>`select * from gov.claim_connector_jobs(${tenant}::uuid, 20)`
  for (const job of jobs) {
    try {
      const result = await runJob(job)
      await sql`select gov.connector_job_result(${job.id}::uuid, true, null, ${sql.json(result ?? {})})`
      done.jobs++
    } catch (e) {
      if (e instanceof Revoked) {
        await sql`select gov.connector_credentials_revoked(${job.connector_id}::uuid, ${e.message})`
        done.revoked++
      }
      await sql`select gov.connector_job_result(${job.id}::uuid, false, ${(e as Error).message.slice(0, 300)})`
      done.failed++
    }
  }
  const live = (await sql<{ connector_id: string; tenant_id: string; kind: Kind; config: Record<string, string> }[]>`
    select * from gov.live_connectors()`).filter(c => !tenant || c.tenant_id === tenant)
  for (const c of live) {
    try {
      if (c.kind === 'docusign') {
        const due = await sql<{ id: string; envelope_id: string; change_id: string }[]>`
          select id, envelope_id, change_id from gov.envelopes_to_check(${c.tenant_id}::uuid, 20)`
        for (const e of due) { await checkEnvelope(c, e); done.envelopes++ }
      } else {
        const keys = await sql<{ k: string }[]>`select k from gov.jira_keys_to_refresh(${c.tenant_id}::uuid, 25) k`
        for (const { k } of keys) { await fetchJiraIssue(c, k); done.jira_refreshed++ }
      }
    } catch (e) {
      if (e instanceof Revoked) {
        await sql`select gov.connector_credentials_revoked(${c.connector_id}::uuid, ${e.message})`
        done.revoked++
      } else {
        console.error('connector refresh', c.kind, (e as Error).message)
      }
    }
  }
  return done
}

/** The service role key runs everything; a member's token runs their organisation only. */
async function runScope(req: Request): Promise<{ tenant: string | null } | null> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  if (token && token === SERVICE_KEY) return { tenant: null }
  const { tenant_id } = await req.clone().json().catch(() => ({})) as { tenant_id?: string }
  if (!token || !UUID.test(tenant_id ?? '')) return null
  const { data } = await admin.auth.getUser(token)
  if (!data.user) return null
  const [m] = await sql`select 1 from gov.memberships where tenant_id = ${tenant_id!} and user_id = ${data.user.id} limit 1`
  return m ? { tenant: tenant_id! } : null
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const url = new URL(req.url)
  const path = url.pathname.replace(/^.*?\/gov-connectors/, '') || '/'
  try {
    if (req.method === 'POST' && path === '/oauth/start') return await startOAuth(req)
    if (req.method === 'GET' && path === '/oauth/callback') return await oauthCallback(url)
    if (req.method === 'POST' && path === '/run') {
      const scope = await runScope(req)
      if (!scope) return json(401, { error: 'Not allowed' })
      return json(200, await run(scope.tenant))
    }
    if (req.method === 'POST' && path === '/docusign/connect') {
      const body = await req.json().catch(() => ({})) as { data?: { envelopeId?: string }; envelopeId?: string }
      const id = body.data?.envelopeId ?? body.envelopeId
      if (id && /^[0-9a-f-]{36}$/i.test(id)) {
        const [r] = await sql<{ t: string | null }[]>`select gov.envelope_changed(${id}) as t`
        if (r?.t) await run(r.t)
      }
      return new Response(null, { status: 200, headers: cors })
    }
    return json(404, { error: 'Not found' })
  } catch (e) {
    console.error('gov-connectors', e)
    return json(500, { error: 'Something went wrong' })
  }
})
