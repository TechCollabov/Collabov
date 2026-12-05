// gov-ingest: checks an uploaded contract document, then proposes items for review.
//
// Called by the web app after it has created a gov.documents row and uploaded
// the file to storage at <tenant_id>/<document_id>/<file name>:
//
//   POST /functions/v1/gov-ingest   { "document_id": "<uuid>" }
//   Authorization: Bearer <the signed-in user's access token>
//
// 1. Confirms the caller is signed in and may manage contracts in the
//    document's organisation (row-level security does the check).
// 2. Downloads the file, runs the file checks (scan.ts), stores its SHA-256
//    and the result. Infected or rejected files stop here.
// 3. Answers 202, then runs AI extraction in the background (extract.ts) and
//    inserts the proposals; the database sends them to review. If AI is
//    switched off, unconfigured or fails, the document is set to manual entry
//    on the same review screen (spec "degraded mode": nothing waits on AI).
//
// Talks to Postgres directly (SUPABASE_DB_URL), so the gov schema does not
// need to be exposed through the REST API for this function.
//
// Secrets: ANTHROPIC_API_KEY (optional; without it, manual entry).
// Kill switch (spec A05): set GOV_AI_EXTRACTION=off to stop all extraction.
import postgres from 'npm:postgres@3.4.5'
import { createClient } from 'npm:@supabase/supabase-js@2.45.4'
import Anthropic from 'npm:@anthropic-ai/sdk@1.11.0'
import { scanFile, sha256Hex } from './scan.ts'
import { canExtract, extract, MODEL, SKILL, SKILL_VERSION } from './extract.ts'

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 3 })
const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false },
})
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface Doc {
  id: string
  tenant_id: string
  agreement_id: string | null
  storage_path: string | null
  file_name: string
  mime_type: string
  doc_type: string | null
  scan_status: string
  extraction_status: string
}

/** Load the document as the signed-in user, so row-level security applies. */
async function loadAsUser(userId: string, documentId: string): Promise<Doc | null> {
  return await sql.begin(async tx => {
    await tx`select set_config('request.jwt.claims', ${JSON.stringify({ sub: userId, role: 'authenticated' })}, true)`
    await tx`set local role authenticated`
    const rows = await tx<Doc[]>`
      select id, tenant_id, agreement_id, storage_path, file_name, mime_type, doc_type::text, scan_status::text, extraction_status::text
        from gov.documents
       where id = ${documentId} and gov.can_manage_contracts(tenant_id)`
    return rows[0] ?? null
  })
}

async function setExtraction(id: string, status: string) {
  await sql`update gov.documents set extraction_status = ${status}::gov.extraction_status where id = ${id}`
}

async function runExtraction(doc: Doc, bytes: Uint8Array) {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY')
  const off = (Deno.env.get('GOV_AI_EXTRACTION') ?? '').toLowerCase() === 'off'
  // Kill switch and monthly AI budget kept in the database (spec P1.19).
  const [gate] = await sql<{ state: string }[]>`select gov.ai_may_run(${doc.tenant_id}, ${SKILL}) as state`
  const reason = off || gate?.state === 'kill_switch' ? 'AI extraction is switched off'
    : gate && gate.state !== 'ok' ? 'The AI budget for this month is used up'
    : !apiKey ? 'AI extraction is not configured'
    : !canExtract(doc.mime_type) ? 'This file type is entered by hand'
    : null

  const [run] = await sql<{ id: string }[]>`
    insert into gov.ai_runs (tenant_id, skill, skill_version, model, document_id, status, error)
    values (${doc.tenant_id}, ${SKILL}, ${SKILL_VERSION}, ${reason ? null : MODEL}, ${doc.id},
            ${reason ? 'skipped' : 'running'}, ${reason})
    returning id`
  if (reason) {
    await sql`update gov.ai_runs set finished_at = now() where id = ${run.id}`
    await setExtraction(doc.id, 'manual')
    return
  }

  await setExtraction(doc.id, 'running')
  try {
    const clauseTypes = (await sql<{ code: string }[]>`select code from gov.clause_types order by code`).map(r => r.code)
    const { extraction, inputTokens, outputTokens } = await extract(new Anthropic({ apiKey }), {
      bytes, mime: doc.mime_type, fileName: doc.file_name, clauseTypes,
    })
    const d = extraction.document
    const items = extraction.items.filter(i => i.label?.trim())

    await sql.begin(async tx => {
      // Language and OCR first: the item trigger lowers confidence for them.
      await tx`
        update gov.documents
           set proposed_type = ${d.proposed_type}::gov.document_type,
               language = ${(d.language || 'en').slice(0, 8).toLowerCase()},
               ocr = ${d.scanned_image || doc.mime_type.startsWith('image/')}
         where id = ${doc.id}`
      for (const it of items) {
        await tx`
          insert into gov.extracted_items
            (tenant_id, document_id, kind, clause_type, label, value_text, value, page, anchor,
             confidence, key_date, notice_days, source, source_ref)
          values (${doc.tenant_id}, ${doc.id}, ${it.kind}::gov.item_kind, ${it.clause_type},
                  ${it.label.slice(0, 300)}, ${it.value_text ?? ''}, ${tx.json(it.value ?? {})},
                  ${it.page && it.page > 0 ? it.page : null}, ${it.anchor ?? null},
                  ${Math.max(0, Math.min(1, Number(it.confidence) || 0)).toFixed(2)},
                  ${/^\d{4}-\d{2}-\d{2}$/.test(it.key_date ?? '') ? it.key_date : null},
                  ${Number.isInteger(it.notice_days) && it.notice_days! >= 0 ? it.notice_days : null},
                  'extraction', ${run.id})`
      }
      for (const name of d.missing_schedules ?? []) {
        if (name.trim()) {
          await tx`select gov.raise_flag(${doc.tenant_id}, ${doc.agreement_id}, ${doc.id},
                     'missing_schedule', ${'Refers to ' + name.trim().slice(0, 200) + ', which was not uploaded'})`
        }
      }
      const type = doc.doc_type ?? d.proposed_type
      if (!d.renewal_found && ['msa', 'sow', 'order_form'].includes(type)) {
        await tx`select gov.raise_flag(${doc.tenant_id}, ${doc.agreement_id}, ${doc.id},
                   'no_renewal_date', 'No renewal or end date found; confirm or enter it')`
      }
      await tx`update gov.documents set extraction_status = 'ready_for_review' where id = ${doc.id}`
      await tx`
        update gov.ai_runs set status = 'succeeded', items_proposed = ${items.length},
               input_tokens = ${inputTokens}, output_tokens = ${outputTokens}, finished_at = now()
         where id = ${run.id}`
    })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    console.error('extraction failed', doc.id, message)
    await sql`update gov.ai_runs set status = 'failed', error = ${message.slice(0, 1000)}, finished_at = now() where id = ${run.id}`
    // Degraded mode: the review screen switches to manual entry.
    await setExtraction(doc.id, 'manual')
  }
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json(405, { error: 'Use POST' })

  const token = req.headers.get('Authorization')?.replace(/^Bearer\s+/i, '')
  if (!token) return json(401, { error: 'Sign in first' })
  const { data: auth, error: authError } = await admin.auth.getUser(token)
  if (authError || !auth.user) return json(401, { error: 'Sign in first' })

  let documentId = ''
  try {
    documentId = String((await req.json()).document_id ?? '')
  } catch { /* handled below */ }
  if (!UUID.test(documentId)) return json(400, { error: 'document_id is required' })

  const doc = await loadAsUser(auth.user.id, documentId)
  if (!doc) return json(404, { error: 'Document not found' })
  if (doc.scan_status !== 'pending') {
    return json(409, { error: `This document has already been checked (${doc.scan_status})` })
  }
  const prefix = `${doc.tenant_id}/${doc.id}/`
  if (!doc.storage_path?.startsWith(prefix)) return json(400, { error: 'The file is not stored where expected' })

  const { data: blob, error: dlError } = await admin.storage.from('gov-documents').download(doc.storage_path)
  if (dlError || !blob) return json(404, { error: 'Upload the file before asking for it to be checked' })
  const bytes = new Uint8Array(await blob.arrayBuffer())

  const scan = scanFile(bytes, doc.mime_type)
  const hash = await sha256Hex(bytes)
  await sql`
    update gov.documents
       set scan_status = ${scan.status}::gov.scan_status, scan_detail = ${scan.detail},
           file_hash = ${hash}, size_bytes = ${bytes.byteLength},
           extraction_status = ${scan.status === 'clean' ? 'queued' : 'not_started'}::gov.extraction_status
     where id = ${doc.id}`

  if (scan.status !== 'clean') {
    if (scan.status === 'infected') {
      // Quarantine: remove the file from the readable bucket; the row and its hash stay as the record.
      await admin.storage.from('gov-documents').remove([doc.storage_path])
    }
    return json(422, { scan_status: scan.status, detail: scan.detail })
  }

  const work = runExtraction(doc, bytes)
  if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(work)
  else await work
  return json(202, { scan_status: 'clean', file_hash: hash, extraction: 'queued' })
})
