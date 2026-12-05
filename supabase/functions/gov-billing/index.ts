// gov-billing: Collabov's own fees through Stripe (spec P1.25 M30-R02). No
// customer-to-supplier money ever passes through here, and card details never
// reach Collabov: Stripe Checkout and the Stripe billing portal collect them.
//
//   POST /functions/v1/gov-billing  { action: 'checkout', tenant, plan, origin }   (signed-in org admin)
//   POST /functions/v1/gov-billing  { action: 'portal', tenant, origin }           (signed-in org admin)
//   POST /functions/v1/gov-billing  (Stripe webhook, with a Stripe-Signature header)
//
// Secrets: STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, and one price per plan:
// STRIPE_PRICE_STARTER, STRIPE_PRICE_GROWTH, STRIPE_PRICE_SCALE (or gov.plans.psp_price_id).
// Without STRIPE_SECRET_KEY, checkout answers 503 and the app says card
// payments are not set up yet.
import postgres from 'npm:postgres@3.4.5'
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 2 })
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const ALLOWED_ORIGINS = [Deno.env.get('SITE_URL') ?? 'https://collabov.onrender.com', 'https://collabov.com', 'https://www.collabov.com', 'http://localhost:5173']

async function stripe(path: string, params: Record<string, string>): Promise<Record<string, unknown>> {
  const res = await fetch(`https://api.stripe.com/v1/${path}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${Deno.env.get('STRIPE_SECRET_KEY')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  })
  const body = await res.json()
  if (!res.ok) throw new Error(body?.error?.message ?? `Stripe error ${res.status}`)
  return body
}

async function isOrgAdmin(userId: string, tenant: string): Promise<boolean> {
  const [r] = await sql<{ ok: boolean }[]>`
    select exists (select 1 from gov.memberships where tenant_id = ${tenant} and user_id = ${userId} and role = 'org_admin') as ok`
  return !!r?.ok
}

function origin(o: unknown): string {
  const s = typeof o === 'string' ? o.replace(/\/$/, '') : ''
  return ALLOWED_ORIGINS.includes(s) ? s : ALLOWED_ORIGINS[0]
}

async function checkout(userId: string, b: Record<string, unknown>) {
  const tenant = String(b.tenant ?? '')
  const plan = String(b.plan ?? '')
  if (!UUID.test(tenant)) return json(400, { error: 'Unknown organisation' })
  if (!(await isOrgAdmin(userId, tenant))) return json(403, { error: 'Only an org admin can choose a plan' })
  const [p] = await sql<{ code: string; psp_price_id: string | null; selectable: boolean }[]>`select code, psp_price_id, selectable from gov.plans where code = ${plan}`
  if (!p?.selectable) return json(400, { error: 'Unknown plan' })
  const price = p.psp_price_id ?? Deno.env.get(`STRIPE_PRICE_${plan.toUpperCase()}`)
  if (!price) return json(503, { error: 'Card payments are not set up for this plan yet' })
  const [s] = await sql<{ psp_customer_id: string | null }[]>`select psp_customer_id from gov.subscriptions where tenant_id = ${tenant}`
  const o = origin(b.origin)
  const params: Record<string, string> = {
    mode: 'subscription',
    'line_items[0][price]': price,
    'line_items[0][quantity]': '1',
    client_reference_id: tenant,
    'metadata[tenant]': tenant,
    'metadata[plan]': plan,
    'subscription_data[metadata][tenant]': tenant,
    'subscription_data[metadata][plan]': plan,
    success_url: `${o}/app/settings/billing?checkout=done`,
    cancel_url: `${o}/app/settings/billing?checkout=cancelled`,
  }
  if (s?.psp_customer_id) params.customer = s.psp_customer_id
  const session = await stripe('checkout/sessions', params)
  return json(200, { url: session.url })
}

async function portal(userId: string, b: Record<string, unknown>) {
  const tenant = String(b.tenant ?? '')
  if (!UUID.test(tenant)) return json(400, { error: 'Unknown organisation' })
  if (!(await isOrgAdmin(userId, tenant))) return json(403, { error: 'Only an org admin manages billing' })
  const [s] = await sql<{ psp_customer_id: string | null }[]>`select psp_customer_id from gov.subscriptions where tenant_id = ${tenant}`
  if (!s?.psp_customer_id) return json(404, { error: 'No card on file' })
  const session = await stripe('billing_portal/sessions', { customer: s.psp_customer_id, return_url: `${origin(b.origin)}/app/settings/billing` })
  return json(200, { url: session.url })
}

// Stripe signs webhooks: t=<timestamp>,v1=<hex hmac-sha256 of "t.payload">.
async function verify(payload: string, header: string, secret: string): Promise<boolean> {
  const parts = Object.fromEntries(header.split(',').map(kv => kv.split('=') as [string, string]))
  const t = Number(parts.t)
  if (!t || Math.abs(Date.now() / 1000 - t) > 300 || !parts.v1) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${t}.${payload}`)))
  const hex = Array.from(sig, b => b.toString(16).padStart(2, '0')).join('')
  if (hex.length !== parts.v1.length) return false
  let diff = 0
  for (let i = 0; i < hex.length; i++) diff |= hex.charCodeAt(i) ^ parts.v1.charCodeAt(i)
  return diff === 0
}

const day = (unix: unknown) => (typeof unix === 'number' ? new Date(unix * 1000).toISOString().slice(0, 10) : null)

async function webhook(req: Request) {
  const secret = Deno.env.get('STRIPE_WEBHOOK_SECRET')
  if (!secret) return json(503, { error: 'Webhook secret not set' })
  const payload = await req.text()
  if (!(await verify(payload, req.headers.get('Stripe-Signature') ?? '', secret))) return json(400, { error: 'Bad signature' })
  const evt = JSON.parse(payload) as { type: string; data: { object: Record<string, any> } }
  const o = evt.data.object
  const tenant: string | undefined = o.metadata?.tenant ?? o.client_reference_id ?? o.subscription_details?.metadata?.tenant
    ?? o.parent?.subscription_details?.metadata?.tenant
  if (!tenant || !UUID.test(tenant)) return json(200, { ignored: evt.type })
  const call = (event: string, data: Record<string, unknown>) => sql`select gov.billing_event(${tenant}, ${event}, ${sql.json(data)})`
  switch (evt.type) {
    case 'checkout.session.completed':
      await call('checkout_completed', { plan: o.metadata?.plan, customer: o.customer, subscription: o.subscription })
      break
    case 'invoice.paid':
      await call('payment_succeeded', { period_end: day(o.lines?.data?.[0]?.period?.end ?? o.period_end) })
      break
    case 'invoice.payment_failed':
      await call('payment_failed', {})
      break
    case 'customer.subscription.deleted':
      await call('subscription_deleted', {})
      break
    default:
      return json(200, { ignored: evt.type })
  }
  return json(200, { ok: true })
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json(405, { error: 'Use POST' })
  try {
    if (req.headers.get('Stripe-Signature')) return await webhook(req)
    if (!Deno.env.get('STRIPE_SECRET_KEY')) return json(503, { error: 'Card payments are not set up yet' })
    const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
    const { data } = token ? await admin.auth.getUser(token) : { data: { user: null } }
    const userId = data.user?.id
    if (!userId) return json(401, { error: 'Sign in first' })
    const b = await req.json().catch(() => ({})) as Record<string, unknown>
    if (b.action === 'checkout') return await checkout(userId, b)
    if (b.action === 'portal') return await portal(userId, b)
    return json(400, { error: 'Unknown action' })
  } catch (e) {
    return json(500, { error: e instanceof Error ? e.message : 'Billing failed' })
  }
})
