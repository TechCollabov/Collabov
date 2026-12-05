// gov-assist: the Phase 1 assistant skills (spec P1.19).
//
//   POST /functions/v1/gov-assist   { "task": "...", ... }
//   Authorization: Bearer <the signed-in user's access token>  (optional for compass_explain)
//
// Tasks
//   capture_demand   A01 intake.capture_demand + decompose_requirements: turns
//                    the conversation into a proposed brief. Nothing is saved;
//                    the person reviews it and every AI fact stays labelled.
//   compass_explain  A01 decision.make_or_buy_explain: plain-language reasons
//                    for a Decision Compass result. The database rejects an
//                    explanation quoting a figure that is not a calculated score.
//   ask              A12 assistant.answer_with_citations: answers from the
//                    contract items the user may see, citing them; says so when
//                    no accessible document answers.
//   summary          A12 reporting.narrative: changes since the last visit,
//                    one sentence per change, each linked to its record.
//
// Every run is recorded in gov.ai_runs. Without ANTHROPIC_API_KEY, with a
// kill switch on, over budget or on any failure, the task falls back to a
// deterministic answer (spec: "AI is delayed; you can continue manually").
import postgres from 'npm:postgres@3.4.5'
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'
import Anthropic from 'npm:@anthropic-ai/sdk@1.11.0'

const MODEL = 'claude-opus-5-5'
const VERSION = '1'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 })
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { persistSession: false } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Row = Record<string, unknown>

/** Run queries as the signed-in user so row-level security decides what they see. */
async function asUser<T>(userId: string, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T> {
  return await sql.begin(async tx => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true)`
    await tx`set local role authenticated`
    return await fn(tx)
  }) as T
}

async function gate(tenant: string | null, skill: string): Promise<string> {
  if (!Deno.env.get('ANTHROPIC_API_KEY')) return 'not_configured'
  if (!tenant) {
    const [s] = await sql<{ ok: boolean }[]>`select gov.ai_skill_enabled(${skill}) as ok`
    return s?.ok ? 'ok' : 'kill_switch'
  }
  const [s] = await sql<{ state: string }[]>`select gov.ai_may_run(${tenant}, ${skill}) as state`
  return s?.state ?? 'unknown_skill'
}

async function startRun(tenant: string | null, skill: string, userId: string | null, input: unknown) {
  if (!tenant) return null
  const [r] = await sql<{ id: string }[]>`
    insert into gov.ai_runs (tenant_id, skill, skill_version, model, status, user_id, prompt_version, input)
    values (${tenant}, ${skill}, ${VERSION}, ${MODEL}, 'running', ${userId}, ${VERSION}, ${sql.json(input as Row)})
    returning id`
  return r.id
}
async function endRun(id: string | null, status: string, out: { output?: unknown; error?: string; usage?: { input_tokens: number; output_tokens: number }; confidence?: number }) {
  if (!id) return
  await sql`
    update gov.ai_runs set status = ${status}, output = ${out.output === undefined ? null : sql.json(out.output as Row)},
           error = ${out.error ?? null}, input_tokens = ${out.usage?.input_tokens ?? null}, output_tokens = ${out.usage?.output_tokens ?? null},
           confidence = ${out.confidence ?? null}, finished_at = now()
     where id = ${id}`
}

/** One structured call; throws on refusal, truncation or bad JSON. */
async function structured<T>(system: string, user: string, schema: Row, maxTokens = 4000) {
  const client = new Anthropic({ apiKey: Deno.env.get('ANTHROPIC_API_KEY')! })
  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: maxTokens,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'low', format: { type: 'json_schema', schema } },
    system,
    messages: [{ role: 'user', content: user }],
  } as never)
  const message = await stream.finalMessage()
  if (message.stop_reason === 'refusal') throw new Error('The model declined')
  if (message.stop_reason === 'max_tokens') throw new Error('The answer was cut off')
  const text = message.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('')
  return { data: JSON.parse(text) as T, usage: message.usage }
}

/** The schema is validated twice before a fallback (spec: "fails its schema twice → manual"). */
async function twice<T>(f: () => Promise<{ data: T; usage: { input_tokens: number; output_tokens: number } }>, ok: (d: T) => boolean) {
  let last: unknown
  for (let i = 0; i < 2; i++) {
    try {
      const r = await f()
      if (ok(r.data)) return r
      last = new Error('The output did not match its schema')
    } catch (e) { last = e }
  }
  throw last
}

/* ------------------------------- capture_demand ------------------------------- */

const CATEGORIES = ['managed_it_services', 'cloud_infrastructure', 'application_development', 'it_support', 'cybersecurity',
  'data_analytics', 'software_licensing', 'it_consulting', 'staff_augmentation', 'network_telecoms']
const REQ_KINDS = ['functional', 'service_level', 'location', 'security', 'commercial']
const nul = (t: string) => ({ type: [t, 'null'] })

const DEMAND_SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['out_of_scope', 'title', 'business_unit', 'need_by', 'category', 'budget_mode', 'budget_min', 'budget_max', 'requirements', 'next_question', 'confidence'],
  properties: {
    out_of_scope: { type: 'boolean', description: 'True when the need is not an IT service (e.g. office cleaning, catering)' },
    title: nul('string'), business_unit: nul('string'),
    need_by: { anyOf: [{ type: 'string', description: 'YYYY-MM-DD' }, { type: 'null' }] },
    category: { anyOf: [{ type: 'string', enum: CATEGORIES }, { type: 'null' }] },
    budget_mode: { type: 'string', enum: ['fixed', 'range', 'unknown'] },
    budget_min: nul('number'), budget_max: nul('number'),
    requirements: {
      type: 'array', items: {
        type: 'object', additionalProperties: false, required: ['kind', 'text', 'hard', 'stated'],
        properties: {
          kind: { type: 'string', enum: REQ_KINDS }, text: { type: 'string' }, hard: { type: 'boolean' },
          stated: { type: 'boolean', description: 'True only when the user said it in so many words; false when you inferred it' },
        },
      },
    },
    next_question: { anyOf: [{ type: 'string' }, { type: 'null' }], description: 'One question whose answer changes the next step, or null' },
    confidence: { type: 'number' },
  },
}
const DEMAND_SYSTEM = `You turn a requester's description of an IT need into a structured brief for Collabov.
Rules: Collabov release 1 covers IT services only; if the need is not an IT service set out_of_scope true and leave the rest empty.
Never invent a budget, date or supplier fact: leave a field null and budget_mode "unknown" unless the user gave it.
A budget given as one figure is "fixed" (put it in budget_min and budget_max); "between X and Y" is "range".
Requirements: functional, service level, location, security or commercial; "must" means hard, "nice to have" means soft.
Mark a requirement stated=true only if the user said it; anything you infer is stated=false.
Ask at most one question, and only one whose answer changes what happens next (submitting needs title, business unit, need-by date and category).
Today is ${new Date().toISOString().slice(0, 10)}.`

interface Demand {
  out_of_scope: boolean; title: string | null; business_unit: string | null; need_by: string | null; category: string | null
  budget_mode: string; budget_min: number | null; budget_max: number | null
  requirements: { kind: string; text: string; hard: boolean; stated: boolean }[]; next_question: string | null; confidence: number
}

async function captureDemand(userId: string, body: Row) {
  const tenant = String(body.tenant_id ?? '')
  const messages = Array.isArray(body.messages) ? (body.messages as { role: string; text: string }[]).slice(-30) : []
  if (!UUID.test(tenant) || messages.length === 0) return json(400, { error: 'tenant_id and messages are required' })
  const member = await asUser(userId, tx => tx`select gov.is_member(${tenant}) as ok`)
  if (!member[0]?.ok) return json(403, { error: 'Not a member of this organisation' })
  const state = await gate(tenant, 'intake.capture_demand')
  if (state !== 'ok') return json(200, { fallback: true, reason: state, message: 'AI is delayed; you can continue manually.' })
  const transcript = messages.map(m => `${m.role === 'assistant' ? 'Assistant' : 'Requester'}: ${String(m.text).slice(0, 4000)}`).join('\n')
  const run = await startRun(tenant, 'intake.capture_demand', userId, { messages: messages.length })
  try {
    const r = await twice(() => structured<Demand>(DEMAND_SYSTEM, transcript, DEMAND_SCHEMA),
      d => typeof d.out_of_scope === 'boolean' && Array.isArray(d.requirements) && ['fixed', 'range', 'unknown'].includes(d.budget_mode))
    const d = r.data
    // Classify-intent rule: below 0.70 confidence, ask a clarifying question rather than guess.
    if (d.confidence < 0.7 && !d.next_question) d.next_question = 'Could you say a little more about what you need and by when?'
    if (d.need_by && !/^\d{4}-\d{2}-\d{2}$/.test(d.need_by)) d.need_by = null
    if (d.category && !CATEGORIES.includes(d.category)) d.category = null
    await endRun(run, 'succeeded', { output: d, usage: r.usage, confidence: d.confidence })
    return json(200, { run_id: run, brief: d })
  } catch (e) {
    await endRun(run, 'failed', { error: e instanceof Error ? e.message : String(e) })
    return json(200, { fallback: true, reason: 'failed', message: 'AI is delayed; you can continue manually.' })
  }
}

/* ------------------------------- compass_explain ------------------------------- */

const OPTION = { in_house: 'In-house', staff_augmentation: 'Staff augmentation', dedicated_team: 'Dedicated team',
  managed_service: 'Managed service', project_outsourcing: 'Project outsourcing' } as Record<string, string>
const QUESTION = { outcome_clarity: 'how clear the outcome is', duration: 'how long the need lasts', internal_skills: 'your internal skills',
  management_capacity: 'your capacity to manage the work', control_need: 'how much direct control you need', scope_stability: 'how stable the scope is',
  volume: 'the size of the team needed', strategic: 'how strategic the work is', budget_model: 'your preferred budget model',
  urgency: 'how soon you need it', knowledge_retention: 'whether you must keep the knowledge', hiring_ability: 'how easy it is to hire' } as Record<string, string>

interface CompassResult { complete: boolean; scores: Record<string, number>; ranking: string[]; close_call: boolean; drivers: Record<string, string[]> }

function templateExplanation(r: CompassResult, answers: Record<string, string>) {
  const [a, b] = r.ranking
  const why = (o: string) => (r.drivers[o] ?? []).map(q => `${QUESTION[q] ?? q} (${String(answers[q] ?? '').replace(/_/g, ' ')})`).join(', ')
  const lead = r.close_call
    ? `${OPTION[a]} (${r.scores[a]}) and ${OPTION[b]} (${r.scores[b]}) are a close call.`
    : `${OPTION[a]} scores highest at ${r.scores[a]}, ahead of ${OPTION[b]} at ${r.scores[b]}.`
  return `${lead} ${OPTION[a]} is driven mostly by ${why(a)}. ${OPTION[b]} is driven by ${why(b)}. ` +
    'Changing those answers would change the result. This is not a guarantee of savings or legal suitability.'
}

async function compassExplain(userId: string | null, body: Row) {
  const id = String(body.result_id ?? '')
  const token = body.token ? String(body.token) : null
  if (!UUID.test(id)) return json(400, { error: 'result_id is required' })
  const [c] = await sql<{ tenant_id: string | null; anon_token: string | null; answers: Record<string, string>; result: CompassResult }[]>`
    select tenant_id, anon_token, answers, result from gov.compass_results where id = ${id} and (expires_at is null or expires_at > now())`
  if (!c) return json(404, { error: 'Result not found' })
  if (c.tenant_id) {
    if (!userId) return json(401, { error: 'Sign in first' })
    const m = await asUser(userId, tx => tx`select gov.is_member(${c.tenant_id}) as ok`)
    if (!m[0]?.ok) return json(404, { error: 'Result not found' })
  } else if (!token || token !== c.anon_token) {
    return json(404, { error: 'Result not found' })
  }
  if (!c.result.complete) return json(400, { error: 'Answer every question first' })
  const fallback = templateExplanation(c.result, c.answers)
  const state = await gate(c.tenant_id, 'decision.make_or_buy_explain')
  let text = fallback
  let source = 'template'
  if (state === 'ok') {
    const run = await startRun(c.tenant_id, 'decision.make_or_buy_explain', userId, { result_id: id })
    try {
      const r = await structured<{ explanation: string }>(
        'Explain a Decision Compass result in plain English (4 to 6 sentences). The scores are fixed: never change, round or invent a number; ' +
        'quote only the scores given. Cite the answers that drove the ranking. Name what would change the result. ' +
        'End with: "This is not a guarantee of savings or legal suitability."',
        JSON.stringify({ scores: c.result.scores, ranking: c.result.ranking, close_call: c.result.close_call, drivers: c.result.drivers, answers: c.answers }),
        { type: 'object', additionalProperties: false, required: ['explanation'], properties: { explanation: { type: 'string' } } }, 2000)
      text = r.data.explanation
      source = 'ai'
      await endRun(run, 'succeeded', { output: r.data, usage: r.usage })
    } catch (e) {
      await endRun(run, 'failed', { error: e instanceof Error ? e.message : String(e) })
    }
  }
  const [{ ok }] = await sql<{ ok: boolean }[]>`select gov.set_compass_explanation(${id}, ${text}, ${source}) as ok`
  if (!ok) {
    // The AI quoted a figure that is not a calculated score: use the template.
    await sql`select gov.set_compass_explanation(${id}, ${fallback}, 'template')`
    return json(200, { explanation: fallback, source: 'template' })
  }
  return json(200, { explanation: text, source })
}

/* ------------------------------------ ask ------------------------------------ */

interface Hit { id: string; document_id: string; document: string; label: string; value_text: string; page: number | null; anchor: string | null }

async function ask(userId: string, body: Row) {
  const tenant = String(body.tenant_id ?? '')
  const question = String(body.question ?? '').trim().slice(0, 1000)
  if (!UUID.test(tenant) || question.length < 3) return json(400, { error: 'tenant_id and question are required' })
  // Only what this user may see: row-level security applies inside asUser.
  const hits = await asUser(userId, tx => tx<Hit[]>`
    select i.id, i.document_id, d.title as document, i.label, i.value_text, i.page, i.anchor
      from gov.search_contracts(${tenant}, ${question}) s
      join gov.extracted_items i on i.id = s.item_id
      join gov.documents d on d.id = i.document_id
     order by s.rank desc limit 12`)
  if (hits.length === 0) return json(200, { answer: 'No accessible document answers this.', citations: [] })
  const citations = hits.map((h, n) => ({ n: n + 1, item_id: h.id, document_id: h.document_id, document: h.document, page: h.page, anchor: h.anchor, label: h.label }))
  const listing = hits.map((h, n) => `[${n + 1}] ${h.document}${h.page ? `, page ${h.page}` : ''} — ${h.label}: ${h.value_text}${h.anchor ? ` ("${h.anchor.slice(0, 400)}")` : ''}`).join('\n')
  const state = await gate(tenant, 'assistant.answer_with_citations')
  if (state !== 'ok') {
    return json(200, { answer: 'These passages match your question:', citations, fallback: true, reason: state })
  }
  const run = await startRun(tenant, 'assistant.answer_with_citations', userId, { question })
  try {
    const r = await structured<{ answered: boolean; answer: string; cited: number[] }>(
      'Answer the question using only the numbered contract passages. Cite each fact with its number in square brackets, e.g. [2]. ' +
      'If the passages do not answer it, set answered=false and say "No accessible document answers this." Do not use outside knowledge.',
      `Question: ${question}\n\nPassages:\n${listing}`,
      { type: 'object', additionalProperties: false, required: ['answered', 'answer', 'cited'],
        properties: { answered: { type: 'boolean' }, answer: { type: 'string' }, cited: { type: 'array', items: { type: 'integer' } } } }, 3000)
    // Citation check: every cited number must be one of the passages given.
    const cited = (r.data.cited ?? []).filter(n => n >= 1 && n <= hits.length)
    const valid = r.data.answered ? cited.length > 0 && [...r.data.answer.matchAll(/\[(\d+)\]/g)].every(m => Number(m[1]) >= 1 && Number(m[1]) <= hits.length) : true
    await endRun(run, valid ? 'succeeded' : 'failed', { output: r.data, usage: r.usage, error: valid ? undefined : 'invalid citations' })
    if (!valid) return json(200, { answer: 'These passages match your question:', citations, fallback: true, reason: 'invalid_citations' })
    if (!r.data.answered) return json(200, { answer: 'No accessible document answers this.', citations: [], run_id: run })
    return json(200, { answer: r.data.answer, citations: citations.filter(c => cited.includes(c.n)), run_id: run })
  } catch (e) {
    await endRun(run, 'failed', { error: e instanceof Error ? e.message : String(e) })
    return json(200, { answer: 'These passages match your question:', citations, fallback: true, reason: 'failed' })
  }
}

/* ---------------------------------- summary ---------------------------------- */

interface Change { at: string; entity: string; action: string; label: string; link: string }
const NOUN: Record<string, string> = { exceptions: 'Exception', engagements: 'Engagement', suppliers: 'Supplier', approval_requests: 'Approval',
  demands: 'Demand', risks: 'Risk', work_items: 'Work item', evidence: 'Evidence', acceptance_submissions: 'Acceptance', service_reports: 'Service report' }
const VERB: Record<string, string> = { insert: 'added', update: 'updated', delete: 'removed' }

async function summary(userId: string, body: Row) {
  const tenant = String(body.tenant_id ?? '')
  if (!UUID.test(tenant)) return json(400, { error: 'tenant_id is required' })
  const [t] = await asUser(userId, tx => tx<{ enabled: boolean; since: string | null }[]>`
    select (select ai_summary_enabled from gov.tenants where id = ${tenant}) as enabled,
           (select previous_seen_at from gov.user_visits where tenant_id = ${tenant} and user_id = ${userId}) as since`)
  if (!t?.enabled) return json(200, { enabled: false, sentences: [] })
  const changes = await asUser(userId, tx => tx<Change[]>`select * from gov.changes_since(${tenant}, ${t.since})`)
  // Group repeated changes to one record into one sentence.
  const seen = new Map<string, Change & { n: number }>()
  for (const c of changes) {
    const k = c.link + c.entity
    const prev = seen.get(k)
    if (prev) prev.n++
    else seen.set(k, { ...c, n: 1 })
  }
  const items = [...seen.values()].slice(0, 12)
  const plain = items.map(c => ({ text: `${NOUN[c.entity] ?? c.entity} ${c.label.trim() || ''} ${VERB[c.action] ?? c.action}${c.n > 1 ? ` (${c.n} changes)` : ''}.`.replace(/\s+/g, ' '), link: c.link }))
  if (plain.length === 0) return json(200, { enabled: true, sentences: [] })
  const state = await gate(tenant, 'reporting.narrative')
  if (state !== 'ok') return json(200, { enabled: true, sentences: plain, source: 'template' })
  const run = await startRun(tenant, 'reporting.narrative', userId, { changes: plain.length })
  try {
    const r = await structured<{ sentences: { text: string; index: number }[] }>(
      'Rewrite each numbered change as one short plain-English sentence. Keep every reference and name exactly; add nothing that is not in the change. ' +
      'Return one sentence per change with its index.',
      plain.map((p, i) => `${i}: ${p.text}`).join('\n'),
      { type: 'object', additionalProperties: false, required: ['sentences'],
        properties: { sentences: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['text', 'index'],
          properties: { text: { type: 'string' }, index: { type: 'integer' } } } } } }, 2000)
    // Each sentence must map to one change, so its link is the record's.
    const out = r.data.sentences.filter(s => s.index >= 0 && s.index < plain.length).map(s => ({ text: s.text, link: plain[s.index].link }))
    await endRun(run, 'succeeded', { output: r.data, usage: r.usage })
    return json(200, { enabled: true, sentences: out.length === plain.length ? out : plain, source: out.length === plain.length ? 'ai' : 'template' })
  } catch (e) {
    await endRun(run, 'failed', { error: e instanceof Error ? e.message : String(e) })
    return json(200, { enabled: true, sentences: plain, source: 'template' })
  }
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json(405, { error: 'Use POST' })
  let body: Row = {}
  try { body = await req.json() } catch { return json(400, { error: 'Send JSON' }) }

  let userId: string | null = null
  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (token) {
    const { data } = await admin.auth.getUser(token)
    userId = data.user?.id ?? null
  }
  try {
    switch (body.task) {
      case 'compass_explain': return await compassExplain(userId, body)
      case 'capture_demand': return userId ? await captureDemand(userId, body) : json(401, { error: 'Sign in first' })
      case 'ask': return userId ? await ask(userId, body) : json(401, { error: 'Sign in first' })
      case 'summary': return userId ? await summary(userId, body) : json(401, { error: 'Sign in first' })
      default: return json(400, { error: 'Unknown task' })
    }
  } catch (e) {
    console.error('gov-assist', body.task, e)
    return json(500, { error: 'Something went wrong; you can continue manually.' })
  }
})
