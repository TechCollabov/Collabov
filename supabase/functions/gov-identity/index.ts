// gov-identity: single sign-on set-up and SCIM 2.0 provisioning.
//
// Org-admin actions (Authorization: Bearer <the signed-in user's access token>):
//   POST /gov-identity/verify-domain  { tenant_id, domain }
//        Looks up the TXT record _collabov.<domain> and marks the domain
//        verified when it holds collabov-verification=<token>.
//   POST /gov-identity/register-saml  { tenant_id, kind }
//        Registers the organisation's SAML identity provider with Supabase
//        Auth. Needs the SUPABASE_MANAGEMENT_TOKEN secret; without it the
//        set-up waits for Collabov staff, who register it by hand.
//
// SCIM 2.0 for Entra ID and Okta (Authorization: Bearer <SCIM token>):
//   /gov-identity/scim/v2/Users, /Groups, /ServiceProviderConfig, /ResourceTypes, /Schemas
//   The identity provider owns identity; Collabov owns roles (spec M29-R04).
//   Group -> role mappings are set by the org admin in Collabov.
//
// Talks to Postgres directly (SUPABASE_DB_URL); creates sign-in accounts
// through the Auth admin API (service role).
import postgres from 'npm:postgres@3.4.5'
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'
import {
  RESOURCE_TYPES, SCHEMA_GROUP, SCHEMA_USER, SERVICE_PROVIDER_CONFIG, ScimError, applyUserPatch, errorBody, groupFromResource,
  groupPatch, listResponse, paging, parseFilter, userFromResource, type UserFields,
} from './scim.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
}
const json = (status: number, body: unknown, type = 'application/json') =>
  new Response(body === null ? null : JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': type } })
const scim = (status: number, body: unknown) => json(status, body, 'application/scim+json')

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 })
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
})
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function sha256Hex(s: string) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/* ------------------------------ Org-admin actions ----------------------------- */

async function requireOrgAdmin(req: Request, tenant: string): Promise<string | Response> {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token) return json(401, { error: 'Sign in first' })
  const { data, error } = await admin.auth.getUser(token)
  if (error || !data.user) return json(401, { error: 'Sign in first' })
  if (!UUID.test(tenant)) return json(400, { error: 'tenant_id is required' })
  const ok = await sql.begin(async tx => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: data.user.id, role: 'authenticated' })}, true)`
    await tx`set local role authenticated`
    const [r] = await tx<{ ok: boolean }[]>`select gov.has_role(${tenant}::uuid, array['org_admin']::gov.member_role[]) as ok`
    return r.ok
  })
  return ok ? data.user.id : json(403, { error: 'Only an org admin manages sign-in and provisioning' })
}

async function verifyDomain(req: Request) {
  const { tenant_id, domain } = await req.json().catch(() => ({})) as { tenant_id?: string; domain?: string }
  const who = await requireOrgAdmin(req, tenant_id ?? '')
  if (who instanceof Response) return who
  const d = String(domain ?? '').trim().toLowerCase()
  const [row] = await sql<{ token: string; verified_at: string | null }[]>`
    select token, verified_at from gov.sso_domains where tenant_id = ${tenant_id!} and domain = ${d}`
  if (!row) return json(404, { error: 'Add the domain first' })
  if (row.verified_at) return json(200, { verified: true })
  let records: string[][] = []
  try {
    records = await Deno.resolveDns(`_collabov.${d}`, 'TXT')
  } catch {
    records = []
  }
  const expected = `collabov-verification=${row.token}`
  if (!records.some(chunks => chunks.join('').trim() === expected)) {
    return json(200, { verified: false, error: `No TXT record _collabov.${d} with ${expected} yet. DNS changes can take up to an hour.` })
  }
  const [r] = await sql<{ ok: boolean }[]>`select gov.mark_sso_domain_verified(${tenant_id!}::uuid, ${d}) as ok`
  return json(200, r.ok ? { verified: true } : { verified: false, error: 'Another organisation has verified this domain' })
}

async function registerSaml(req: Request) {
  const { tenant_id, kind } = await req.json().catch(() => ({})) as { tenant_id?: string; kind?: string }
  const who = await requireOrgAdmin(req, tenant_id ?? '')
  if (who instanceof Response) return who
  const [s] = await sql<{ connector_id: string; metadata_url: string | null; provider_ref: string | null }[]>`
    select s.connector_id, s.metadata_url, s.provider_ref from gov.sso_settings s
      join gov.connectors c on c.id = s.connector_id
     where s.tenant_id = ${tenant_id!} and c.kind = ${kind ?? ''} and s.protocol = 'saml'`
  if (!s) return json(404, { error: 'Save the SAML settings first' })
  if (s.provider_ref) return json(200, { status: 'registered' })
  const domains = (await sql<{ domain: string }[]>`
    select domain from gov.sso_domains where tenant_id = ${tenant_id!} and verified_at is not null order by domain`).map(r => r.domain)
  if (!domains.length) return json(400, { error: 'Verify at least one email domain first' })
  const mgmt = Deno.env.get('SUPABASE_MANAGEMENT_TOKEN')
  if (!mgmt) return json(202, { status: 'waiting_for_collabov' })
  const ref = new URL(Deno.env.get('SUPABASE_URL')!).hostname.split('.')[0]
  const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/config/auth/sso/providers`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${mgmt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'saml', metadata_url: s.metadata_url, domains }),
  })
  const body = await res.json().catch(() => ({})) as { id?: string; message?: string }
  if (!res.ok || !body.id) {
    return json(502, { error: `The identity provider could not be registered: ${body.message ?? res.status}` })
  }
  await sql`select gov.set_sso_provider_ref(${s.connector_id}::uuid, ${body.id})`
  return json(200, { status: 'registered' })
}

/* ------------------------------------ SCIM ----------------------------------- */

interface ScimUserRow {
  id: string; user_id: string; user_name: string; external_id: string | null
  given_name: string | null; family_name: string | null; email: string | null; active: boolean
}

const rowFields = (r: ScimUserRow): UserFields => ({
  userName: r.user_name, externalId: r.external_id, givenName: r.given_name, familyName: r.family_name, email: r.email, active: r.active,
})

async function loadUser(tenant: string, id: string) {
  if (!UUID.test(id)) return null
  const [r] = await sql<ScimUserRow[]>`select * from gov.scim_users where tenant_id = ${tenant} and id = ${id}`
  return r ?? null
}

/** The sign-in account for this email: existing, or created without a password (they sign in with SSO). */
async function authUserFor(u: UserFields): Promise<string> {
  const email = u.email ?? u.userName
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ScimError(400, 'A work email is required', 'invalidValue')
  const [found] = await sql<{ id: string }[]>`select id from auth.users where lower(email) = lower(${email}) limit 1`
  if (found) return found.id
  const { data, error } = await admin.auth.admin.createUser({
    email, email_confirm: true,
    user_metadata: { full_name: [u.givenName, u.familyName].filter(Boolean).join(' ') || undefined, provisioned_by: 'scim' },
  })
  if (error || !data.user) throw new ScimError(500, `Could not create the account: ${error?.message ?? 'unknown error'}`)
  return data.user.id
}

async function putUser(tenant: string, id: string | null, u: UserFields, authUser: string | null) {
  const [r] = await sql<{ j: unknown }[]>`
    select gov.scim_put_user(${tenant}::uuid, ${id}::uuid, ${authUser}::uuid, ${u.userName}, ${u.externalId},
                             ${u.givenName}, ${u.familyName}, ${u.email}, ${u.active}) as j`
  return r.j
}

async function users(req: Request, tenant: string, id: string | null, url: URL) {
  if (req.method === 'GET' && !id) {
    const f = parseFilter(url.searchParams.get('filter'))
    const { start, count } = paging(url.searchParams)
    const col = f?.attr === 'externalId' ? sql`external_id` : f?.attr === 'email' ? sql`email` : sql`lower(user_name)`
    const val = f ? (f.attr === 'externalId' ? f.value : f.value.toLowerCase()) : null
    if (f?.attr === 'displayName') return scim(200, listResponse([], 0, start))
    const where = f ? sql`and ${col} = ${val}` : sql``
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from gov.scim_users where tenant_id = ${tenant} ${where}`
    const rows = await sql<{ j: unknown }[]>`
      select gov.scim_user_json(id) as j from gov.scim_users where tenant_id = ${tenant} ${where}
       order by created_at, id offset ${start - 1} limit ${count}`
    return scim(200, listResponse(rows.map(r => r.j), n, start))
  }
  if (req.method === 'POST' && !id) {
    const u = userFromResource(await req.json())
    return scim(201, await putUser(tenant, null, u, await authUserFor(u)))
  }
  const row = id ? await loadUser(tenant, id) : null
  if (!row) throw new ScimError(404, 'User not found')
  switch (req.method) {
    case 'GET': {
      const [r] = await sql<{ j: unknown }[]>`select gov.scim_user_json(${row.id}::uuid) as j`
      return scim(200, r.j)
    }
    case 'PUT': {
      const u = userFromResource(await req.json())
      const authUser = u.email && u.email !== row.email ? await authUserFor(u) : null
      return scim(200, await putUser(tenant, row.id, u, authUser))
    }
    case 'PATCH': {
      const body = await req.json() as { Operations?: unknown }
      const u = applyUserPatch(rowFields(row), body.Operations as never)
      const authUser = u.email && u.email !== row.email ? await authUserFor(u) : null
      return scim(200, await putUser(tenant, row.id, u, authUser))
    }
    case 'DELETE':
      await sql`select gov.scim_delete_user(${tenant}::uuid, ${row.id}::uuid)`
      return new Response(null, { status: 204, headers: cors })
  }
  throw new ScimError(405, 'Method not allowed')
}

const uuids = (ids: string[] | null) => (ids === null ? null : ids.filter(x => UUID.test(x)))

async function groups(req: Request, tenant: string, id: string | null, url: URL) {
  const noMembers = /members/i.test(url.searchParams.get('excludedAttributes') ?? '')
  const shape = (j: Record<string, unknown>) => (noMembers ? { ...j, members: undefined } : j)
  if (req.method === 'GET' && !id) {
    const f = parseFilter(url.searchParams.get('filter'))
    const { start, count } = paging(url.searchParams)
    if (f && f.attr !== 'displayName' && f.attr !== 'externalId') return scim(200, listResponse([], 0, start))
    const where = !f ? sql`` : f.attr === 'displayName' ? sql`and lower(display_name) = ${f.value.toLowerCase()}` : sql`and external_id = ${f.value}`
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from gov.scim_groups where tenant_id = ${tenant} ${where}`
    const rows = await sql<{ j: Record<string, unknown> }[]>`
      select gov.scim_group_json(id) as j from gov.scim_groups where tenant_id = ${tenant} ${where}
       order by created_at, id offset ${start - 1} limit ${count}`
    return scim(200, listResponse(rows.map(r => shape(r.j)), n, start))
  }
  if (req.method === 'POST' && !id) {
    const g = groupFromResource(await req.json())
    const [r] = await sql<{ j: unknown }[]>`
      select gov.scim_put_group(${tenant}::uuid, null, ${g.displayName}, ${g.externalId}, ${uuids(g.members)}::uuid[]) as j`
    return scim(201, r.j)
  }
  const [exists] = id && UUID.test(id) ? await sql`select 1 from gov.scim_groups where tenant_id = ${tenant} and id = ${id}` : []
  if (!exists) throw new ScimError(404, 'Group not found')
  switch (req.method) {
    case 'GET': {
      const [r] = await sql<{ j: Record<string, unknown> }[]>`select gov.scim_group_json(${id}::uuid) as j`
      return scim(200, shape(r.j))
    }
    case 'PUT': {
      const g = groupFromResource(await req.json())
      const [r] = await sql<{ j: unknown }[]>`
        select gov.scim_put_group(${tenant}::uuid, ${id}::uuid, ${g.displayName}, ${g.externalId}, ${uuids(g.members)}::uuid[]) as j`
      return scim(200, r.j)
    }
    case 'PATCH': {
      const body = await req.json() as { Operations?: unknown }
      const g = groupPatch(body.Operations as never)
      const [r] = await sql<{ j: unknown }[]>`
        select gov.scim_put_group(${tenant}::uuid, ${id}::uuid, ${g.displayName}, ${g.externalId}, ${uuids(g.members)}::uuid[],
                                  ${uuids(g.add)}::uuid[], ${uuids(g.remove)}::uuid[]) as j`
      return scim(200, r.j)
    }
    case 'DELETE':
      await sql`select gov.scim_delete_group(${tenant}::uuid, ${id}::uuid)`
      return new Response(null, { status: 204, headers: cors })
  }
  throw new ScimError(405, 'Method not allowed')
}

async function handleScim(req: Request, rest: string, url: URL) {
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  const [t] = token ? await sql<{ tenant: string | null }[]>`select gov.scim_auth(${await sha256Hex(token)}) as tenant` : [{ tenant: null }]
  if (!t?.tenant) return scim(401, errorBody(401, 'A valid SCIM token is required'))
  const [resource, id = null, extra] = rest.split('/').filter(Boolean)
  if (extra) throw new ScimError(404, 'Not found')
  switch (resource) {
    case 'Users': return await users(req, t.tenant, id, url)
    case 'Groups': return await groups(req, t.tenant, id, url)
    case 'ServiceProviderConfig': return scim(200, SERVICE_PROVIDER_CONFIG)
    case 'ResourceTypes': return scim(200, listResponse(RESOURCE_TYPES, RESOURCE_TYPES.length, 1))
    case 'Schemas': return scim(200, listResponse([{ id: SCHEMA_USER }, { id: SCHEMA_GROUP }], 2, 1))
  }
  throw new ScimError(404, 'Not found')
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  const url = new URL(req.url)
  const path = url.pathname.replace(/^.*?\/gov-identity/, '') || '/'
  try {
    if (path.startsWith('/scim/v2')) return await handleScim(req, path.slice('/scim/v2'.length), url)
    if (req.method === 'POST' && path === '/verify-domain') return await verifyDomain(req)
    if (req.method === 'POST' && path === '/register-saml') return await registerSaml(req)
    return json(404, { error: 'Not found' })
  } catch (e) {
    if (e instanceof ScimError) return scim(e.status, errorBody(e.status, e.message, e.scimType))
    const code = (e as { code?: string }).code
    const message = (e as Error).message ?? 'Error'
    if (path.startsWith('/scim/v2')) {
      if (code === '23505') return scim(409, errorBody(409, message, 'uniqueness'))
      if (code === 'P0002') return scim(404, errorBody(404, message))
      if (code === '22023' || code === '22P02') return scim(400, errorBody(400, message, 'invalidValue'))
      if (e instanceof SyntaxError) return scim(400, errorBody(400, 'The body is not valid JSON', 'invalidSyntax'))
      console.error('scim', e)
      return scim(500, errorBody(500, 'Something went wrong'))
    }
    console.error('gov-identity', e)
    return json(500, { error: 'Something went wrong' })
  }
})
