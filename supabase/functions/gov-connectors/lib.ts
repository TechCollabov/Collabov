// Provider details for the gov-connectors function. Pure functions with no
// Deno or network imports, so the app's tests can run them.

export type Kind = 'jira' | 'docusign'

export interface Tokens { access_token: string; refresh_token?: string; expires_at: number }

export const docusignHost = (env: string | undefined) =>
  (env ?? '').toLowerCase() === 'production' ? 'account.docusign.com' : 'account-d.docusign.com'

/** Where the org admin is sent to give consent. Least-privilege scopes (M29-R01). */
export function authorizeUrl(kind: Kind, o: { clientId: string; redirectUri: string; state: string; docusignEnv?: string }): string {
  if (kind === 'jira') {
    const q = new URLSearchParams({
      audience: 'api.atlassian.com', client_id: o.clientId, scope: 'read:jira-work offline_access',
      redirect_uri: o.redirectUri, state: o.state, response_type: 'code', prompt: 'consent',
    })
    return `https://auth.atlassian.com/authorize?${q}`
  }
  const q = new URLSearchParams({ response_type: 'code', scope: 'signature extended', client_id: o.clientId, redirect_uri: o.redirectUri, state: o.state })
  return `https://${docusignHost(o.docusignEnv)}/oauth/auth?${q}`
}

/** Normalises a token response; expires_in is seconds. */
export function toTokens(body: Record<string, unknown>, now = Date.now(), previous?: Tokens): Tokens {
  const access = typeof body.access_token === 'string' ? body.access_token : ''
  if (!access) throw new Error('The provider returned no access token')
  const expiresIn = Number(body.expires_in) > 0 ? Number(body.expires_in) : 3600
  return {
    access_token: access,
    refresh_token: typeof body.refresh_token === 'string' ? body.refresh_token : previous?.refresh_token,
    expires_at: now + expiresIn * 1000,
  }
}

export const needsRefresh = (t: Tokens, now = Date.now()) => t.expires_at - now < 60_000

/** Jira's issue JSON to the fields Collabov keeps. Without fields.status the mapping is flagged. */
export function mapJiraIssue(issue: Record<string, unknown>, site?: string): Record<string, unknown> {
  const f = (issue.fields ?? {}) as Record<string, unknown>
  const key = typeof issue.key === 'string' ? issue.key : ''
  if (!f.status || typeof f.status !== 'object') return { fields: 'missing' }
  const status = f.status as { name?: string; statusCategory?: { key?: string } }
  const assignee = f.assignee as { displayName?: string } | null | undefined
  return {
    summary: typeof f.summary === 'string' ? f.summary : null,
    status: status.name ?? null,
    status_category: status.statusCategory?.key ?? null,
    assignee: assignee?.displayName ?? null,
    due_date: typeof f.duedate === 'string' ? f.duedate : null,
    updated: typeof f.updated === 'string' ? f.updated : null,
    url: site && key ? `${site.replace(/\/+$/, '')}/browse/${key}` : null,
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))

export interface EnvelopeInput {
  change_ref: string | null
  title: string
  ccn_text: string
  organisation: string
  signers: { name: string; email: string }[]
}

/** The change note as an HTML document, with an anchor for each signer. */
export function changeNoteHtml(p: EnvelopeInput): string {
  const paras = p.ccn_text.split(/\n{2,}/).map(x => `<p>${esc(x).replace(/\n/g, '<br>')}</p>`).join('')
  const sigs = p.signers.map((s, i) =>
    `<p style="margin-top:36px">Signed for and on behalf of: ${esc(s.name)}<br><span style="color:white">/sig${i + 1}/</span><br>Date: <span style="color:white">/date${i + 1}/</span></p>`).join('')
  return `<!doctype html><html><body style="font-family:Arial,sans-serif;font-size:12pt">` +
    `<h1 style="font-size:16pt">Change control note ${esc(p.change_ref ?? '')}: ${esc(p.title)}</h1>` +
    `<p>${esc(p.organisation)}</p>${paras}${sigs}</body></html>`
}

/** DocuSign envelope definition, sent immediately; signers sign in order. */
export function envelopeDefinition(p: EnvelopeInput, doc: { base64: string; name: string; extension: 'html' | 'pdf' }) {
  const anchored = doc.extension === 'html'
  return {
    emailSubject: `Please sign: change note ${p.change_ref ?? ''} ${p.title}`.slice(0, 100),
    status: 'sent',
    documents: [{ documentBase64: doc.base64, name: doc.name, fileExtension: doc.extension, documentId: '1' }],
    recipients: {
      signers: p.signers.map((s, i) => ({
        email: s.email, name: s.name, recipientId: String(i + 1), routingOrder: String(i + 1),
        tabs: anchored
          ? {
              signHereTabs: [{ anchorString: `/sig${i + 1}/`, anchorUnits: 'pixels', anchorYOffset: '-8' }],
              dateSignedTabs: [{ anchorString: `/date${i + 1}/`, anchorUnits: 'pixels' }],
            }
          : { signHereTabs: [{ documentId: '1', pageNumber: '1', xPosition: String(60 + (i % 2) * 260), yPosition: String(640 + Math.floor(i / 2) * 70) }] },
      })),
    },
  }
}

/** Base64 of a UTF-8 string or bytes, in chunks (large PDFs). */
export function toBase64(input: string | Uint8Array): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(bin)
}

/** DocuSign marks an envelope voided when it expires; report that as expired. */
export function envelopeOutcome(env: { status?: string; voidedReason?: string }): { status: string; detail: string | null } {
  const s = (env.status ?? '').toLowerCase()
  if (s === 'voided' && /expir/i.test(env.voidedReason ?? '')) return { status: 'expired', detail: env.voidedReason ?? null }
  return { status: s, detail: env.voidedReason ?? null }
}
