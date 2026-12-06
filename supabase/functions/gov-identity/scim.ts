// SCIM 2.0 parsing (RFC 7643/7644) for the gov-identity function. Pure
// functions with no Deno or network imports, so the app's tests can run them.
// Covers what Entra ID and Okta send: filters on userName/externalId/
// displayName, PATCH with or without a path, and group member changes.

export interface UserFields {
  userName: string
  externalId: string | null
  givenName: string | null
  familyName: string | null
  email: string | null
  active: boolean
}

export interface PatchOp { op?: string; path?: string; value?: unknown }

export class ScimError extends Error {
  constructor(public status: number, message: string, public scimType?: string) {
    super(message)
  }
}

export const SCHEMA_USER = 'urn:ietf:params:scim:schemas:core:2.0:User'
export const SCHEMA_GROUP = 'urn:ietf:params:scim:schemas:core:2.0:Group'
export const SCHEMA_LIST = 'urn:ietf:params:scim:api:messages:2.0:ListResponse'
export const SCHEMA_ERROR = 'urn:ietf:params:scim:api:messages:2.0:Error'
export const SCHEMA_PATCH = 'urn:ietf:params:scim:api:messages:2.0:PatchOp'
const ENTERPRISE = 'urn:ietf:params:scim:schemas:extension:enterprise:2.0:User'

export function errorBody(status: number, detail: string, scimType?: string) {
  return { schemas: [SCHEMA_ERROR], status: String(status), detail, ...(scimType ? { scimType } : {}) }
}

/** Booleans arrive as true, "true" or "True" depending on the provider. */
export function bool(v: unknown, fallback = true): boolean {
  if (typeof v === 'boolean') return v
  if (typeof v === 'string') return v.trim().toLowerCase() !== 'false'
  return fallback
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** Supported filters: `<attr> eq "<value>"` on userName, externalId, displayName, emails.value. */
export function parseFilter(filter: string | null): { attr: 'userName' | 'externalId' | 'displayName' | 'email'; value: string } | null {
  if (!filter || !filter.trim()) return null
  const m = /^\s*([A-Za-z.[\]" ]+?)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(filter)
  if (!m) throw new ScimError(400, 'Only "<attribute> eq \\"value\\"" filters are supported', 'invalidFilter')
  const attr = m[1].replace(/\s+/g, '').toLowerCase()
  const value = m[2].replace(/\\(.)/g, '$1')
  if (attr === 'username') return { attr: 'userName', value }
  if (attr === 'externalid') return { attr: 'externalId', value }
  if (attr === 'displayname') return { attr: 'displayName', value }
  if (attr === 'emails.value' || attr === 'emails[type eq"work"].value' || attr === 'emails[typeeq"work"].value') return { attr: 'email', value }
  throw new ScimError(400, `Filtering on ${m[1].trim()} is not supported`, 'invalidFilter')
}

function primaryEmail(emails: unknown): string | null {
  if (!Array.isArray(emails)) return null
  const list = emails.filter((e): e is { value?: unknown; primary?: unknown; type?: unknown } => !!e && typeof e === 'object')
  const pick = list.find(e => bool(e.primary, false)) ?? list.find(e => e.type === 'work') ?? list[0]
  return pick ? str(pick.value) : null
}

/** A full User resource (POST or PUT) to the fields Collabov keeps. */
export function userFromResource(body: Record<string, unknown>): UserFields {
  const userName = str(body.userName)
  if (!userName) throw new ScimError(400, 'userName is required', 'invalidValue')
  const name = (body.name ?? {}) as Record<string, unknown>
  const email = primaryEmail(body.emails) ?? (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(userName) ? userName : null)
  return {
    userName,
    externalId: str(body.externalId),
    givenName: str(name.givenName),
    familyName: str(name.familyName),
    email: email ? email.toLowerCase() : null,
    active: bool(body.active, true),
  }
}

function setUserAttr(u: UserFields, path: string, value: unknown, remove: boolean) {
  const p = path.replace(/^urn:ietf:params:scim:schemas:core:2\.0:User:/i, '').replace(/\s+/g, '').toLowerCase()
  if (p.startsWith(ENTERPRISE.toLowerCase())) return             // department, manager: not kept
  switch (p) {
    case 'active': u.active = remove ? false : bool(value); return
    case 'username': if (!remove && str(value)) u.userName = str(value)!; return
    case 'externalid': u.externalId = remove ? null : str(value); return
    case 'name.givenname': u.givenName = remove ? null : str(value); return
    case 'name.familyname': u.familyName = remove ? null : str(value); return
    case 'name': {
      const n = (value ?? {}) as Record<string, unknown>
      u.givenName = remove ? null : str(n.givenName) ?? u.givenName
      u.familyName = remove ? null : str(n.familyName) ?? u.familyName
      return
    }
    case 'emails': u.email = remove ? null : primaryEmail(value)?.toLowerCase() ?? u.email; return
    case 'emails[typeeq"work"].value':
    case 'emails[primaryeqtrue].value': u.email = remove ? null : str(value)?.toLowerCase() ?? null; return
    default: return                                                // displayName, title, phone numbers: not kept
  }
}

/** Applies PATCH operations to a user. Unknown attributes are ignored, as RFC 7644 allows. */
export function applyUserPatch(current: UserFields, ops: PatchOp[]): UserFields {
  if (!Array.isArray(ops)) throw new ScimError(400, 'Operations must be a list', 'invalidSyntax')
  const u = { ...current }
  for (const o of ops) {
    const op = String(o.op ?? '').toLowerCase()
    if (!['add', 'replace', 'remove'].includes(op)) throw new ScimError(400, `Unknown operation ${o.op}`, 'invalidSyntax')
    if (o.path) {
      setUserAttr(u, o.path, o.value, op === 'remove')
    } else if (o.value && typeof o.value === 'object') {
      for (const [k, v] of Object.entries(o.value as Record<string, unknown>)) setUserAttr(u, k, v, op === 'remove')
    }
  }
  return u
}

export interface GroupChange {
  displayName: string | null
  externalId: string | null
  members: string[] | null      // full replacement
  add: string[]
  remove: string[]
}

const memberIds = (v: unknown): string[] =>
  (Array.isArray(v) ? v : v ? [v] : [])
    .map(m => (m && typeof m === 'object' ? str((m as { value?: unknown }).value) : str(m)))
    .filter((x): x is string => !!x)

/** A full Group resource (POST or PUT). */
export function groupFromResource(body: Record<string, unknown>): GroupChange {
  const displayName = str(body.displayName)
  if (!displayName) throw new ScimError(400, 'displayName is required', 'invalidValue')
  return { displayName, externalId: str(body.externalId), members: memberIds(body.members), add: [], remove: [] }
}

/** PATCH on a group: rename, or add, remove and replace members. */
export function groupPatch(ops: PatchOp[]): GroupChange {
  if (!Array.isArray(ops)) throw new ScimError(400, 'Operations must be a list', 'invalidSyntax')
  const g: GroupChange = { displayName: null, externalId: null, members: null, add: [], remove: [] }
  for (const o of ops) {
    const op = String(o.op ?? '').toLowerCase()
    const path = (o.path ?? '').replace(/\s+/g, ' ').trim()
    const filtered = /^members\[value eq "([^"]+)"\]$/i.exec(path)
    if (filtered) {
      if (op === 'remove') g.remove.push(filtered[1])
      else g.add.push(filtered[1])
    } else if (/^members$/i.test(path)) {
      if (op === 'add') g.add.push(...memberIds(o.value))
      else if (op === 'remove') {
        const ids = memberIds(o.value)
        if (ids.length) g.remove.push(...ids)
        else g.members = []
      } else if (op === 'replace') g.members = memberIds(o.value)
    } else if (/^displayName$/i.test(path)) {
      if (op !== 'remove') g.displayName = str(o.value)
    } else if (/^externalId$/i.test(path)) {
      if (op !== 'remove') g.externalId = str(o.value)
    } else if (!path && o.value && typeof o.value === 'object') {
      const v = o.value as Record<string, unknown>
      if ('displayName' in v) g.displayName = str(v.displayName)
      if ('externalId' in v) g.externalId = str(v.externalId)
      if ('members' in v) {
        if (op === 'add') g.add.push(...memberIds(v.members))
        else if (op === 'replace') g.members = memberIds(v.members)
      }
    } else if (!['add', 'replace', 'remove'].includes(op)) {
      throw new ScimError(400, `Unknown operation ${o.op}`, 'invalidSyntax')
    }
  }
  return g
}

/** startIndex is 1-based; count is capped. */
export function paging(params: URLSearchParams) {
  const start = Math.max(1, Number.parseInt(params.get('startIndex') ?? '1', 10) || 1)
  const raw = Number.parseInt(params.get('count') ?? '100', 10)
  const count = Math.min(200, Math.max(0, Number.isFinite(raw) ? raw : 100))
  return { start, count }
}

export function listResponse(resources: unknown[], total: number, start: number) {
  return { schemas: [SCHEMA_LIST], totalResults: total, startIndex: start, itemsPerPage: resources.length, Resources: resources }
}

export const SERVICE_PROVIDER_CONFIG = {
  schemas: ['urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig'],
  documentationUri: 'https://collabov.com/help/scim',
  patch: { supported: true },
  bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
  filter: { supported: true, maxResults: 200 },
  changePassword: { supported: false },
  sort: { supported: false },
  etag: { supported: false },
  authenticationSchemes: [{ type: 'oauthbearertoken', name: 'Bearer token', description: 'A token an org admin creates in Collabov', primary: true }],
}

export const RESOURCE_TYPES = [
  { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'User', name: 'User', endpoint: '/Users', schema: SCHEMA_USER },
  { schemas: ['urn:ietf:params:scim:schemas:core:2.0:ResourceType'], id: 'Group', name: 'Group', endpoint: '/Groups', schema: SCHEMA_GROUP },
]
