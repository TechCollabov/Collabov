// gov-notify: sends the queued emails in gov.email_outbox (spec P1.21 M25-R05:
// email notifications are digests; replies are not captured, so every email
// says "reply in Collabov").
//
//   POST /functions/v1/gov-notify      (no body; safe to call repeatedly)
//
// First queues any onboarding emails that have fallen due, skips emails that no
// longer apply (decided approvals, anything over 3 days old), then picks up to
// 50 unsent emails with fewer than 5 attempts, sends each through
// Resend, and records sent_at or the error. Without RESEND_API_KEY it sends
// nothing and reports how many are waiting.
//
// Secrets: RESEND_API_KEY, MAIL_FROM (e.g. "Collabov <notifications@collabov.com>"),
// SITE_URL (links are made absolute with it).
import postgres from 'npm:postgres@3.4.5'

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 2 })
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

interface Mail { id: string; to_email: string; subject: string; body: string; link: string | null; organisation: string | null }

const esc = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

function render(m: Mail, site: string) {
  const url = m.link ? (m.link.startsWith('http') ? m.link : site.replace(/\/$/, '') + m.link) : site
  const org = m.organisation ? `${m.organisation} · Collabov` : 'Collabov'
  const text = `${org}\n\n${m.body}\n\nOpen in Collabov: ${url}\n\nPlease reply in Collabov; replies to this email are not read.`
  const html = `<div style="font-family:system-ui,sans-serif;font-size:15px;line-height:1.5;color:#1d1d1f">
<p style="color:#6e6e73;font-size:13px;margin:0 0 12px">${esc(org)}</p>
<p>${esc(m.body).replace(/\n/g, '<br>')}</p>
<p><a href="${esc(url)}" style="color:#0a66c2">Open in Collabov</a></p>
<p style="color:#6e6e73;font-size:13px">Please reply in Collabov; replies to this email are not read.</p></div>`
  return { text, html }
}

Deno.serve(async () => {
  // Onboarding emails that have fallen due (idempotent; see stage 10i).
  try {
    await sql`select gov.queue_onboarding_emails()`
  } catch (e) {
    console.error('queue_onboarding_emails failed', e)
  }
  const key = Deno.env.get('RESEND_API_KEY')
  if (!key) {
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from gov.email_outbox where sent_at is null and skipped_at is null and attempts < 5`
    return json(200, { sent: 0, waiting: n, note: 'RESEND_API_KEY is not set' })
  }
  const from = Deno.env.get('MAIL_FROM') ?? 'Collabov <notifications@collabov.com>'
  const site = Deno.env.get('SITE_URL') ?? 'https://collabov.onrender.com'

  // Skip emails that no longer apply, then claim a batch so overlapping runs
  // do not send twice (gov.next_email_batch, stage 10j).
  const batch = await sql<Mail[]>`select * from gov.next_email_batch(50)`
  let sent = 0
  for (const m of batch) {
    const { text, html } = render(m, site)
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': m.id },
        body: JSON.stringify({ from, to: [m.to_email], subject: m.subject, text, html }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
      await sql`update gov.email_outbox set sent_at = now(), last_error = null where id = ${m.id}`
      sent++
    } catch (e) {
      await sql`update gov.email_outbox set last_error = ${(e instanceof Error ? e.message : String(e)).slice(0, 500)} where id = ${m.id}`
    }
  }
  return json(200, { sent, failed: batch.length - sent })
})
