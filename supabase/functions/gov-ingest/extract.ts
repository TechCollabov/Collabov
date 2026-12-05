// AI extraction of contract items (spec M09-R01, R02, R05): proposes the
// document type, and clauses, obligations, key dates, notice terms, rate lines
// and SLAs with page anchors and confidence. Everything it returns is a
// proposal: the database sends it to review, and a person confirms it.
import Anthropic from 'npm:@anthropic-ai/sdk@1.11.0'
import { unzipSync, strFromU8 } from 'npm:fflate@0.8.2'

export const SKILL = 'contract.extract'
export const SKILL_VERSION = '1'
export const MODEL = 'claude-opus-5-5'

const DOC_TYPES = ['msa', 'schedule', 'sow', 'order_form', 'ccn', 'dpa', 'sla_schedule', 'rate_card', 'other']
const KINDS = ['clause', 'obligation', 'key_date', 'notice_term', 'rate_line', 'sla']

const nullable = (type: string) => ({ type: [type, 'null'] })

export interface ExtractedItem {
  kind: string
  clause_type: string | null
  label: string
  value_text: string
  value: Record<string, string | number | null>
  page: number | null
  anchor: string
  confidence: number
  key_date: string | null
  notice_days: number | null
}
export interface Extraction {
  document: {
    proposed_type: string
    language: string
    scanned_image: boolean
    missing_schedules: string[]
    renewal_found: boolean
  }
  items: ExtractedItem[]
}

function schema(clauseTypes: string[]) {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['document', 'items'],
    properties: {
      document: {
        type: 'object',
        additionalProperties: false,
        required: ['proposed_type', 'language', 'scanned_image', 'missing_schedules', 'renewal_found'],
        properties: {
          proposed_type: { type: 'string', enum: DOC_TYPES },
          language: { type: 'string', description: 'ISO 639-1 code of the main language, e.g. en' },
          scanned_image: { type: 'boolean', description: 'True when the text had to be read from scanned page images' },
          missing_schedules: {
            type: 'array', items: { type: 'string' },
            description: 'Schedules, annexes or documents the text relies on that are not included in this file',
          },
          renewal_found: { type: 'boolean', description: 'True when the document states an end, renewal or expiry date' },
        },
      },
      items: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'clause_type', 'label', 'value_text', 'value', 'page', 'anchor', 'confidence', 'key_date', 'notice_days'],
          properties: {
            kind: { type: 'string', enum: KINDS },
            clause_type: { anyOf: [{ type: 'string', enum: clauseTypes }, { type: 'null' }] },
            label: { type: 'string', description: 'Short name, e.g. "Monthly service report"' },
            value_text: { type: 'string', description: 'The value in plain words, e.g. "By the 5th business day of each month"' },
            value: {
              type: 'object',
              additionalProperties: false,
              required: ['role', 'rate', 'unit', 'currency', 'amount', 'metric', 'target', 'period'],
              properties: {
                role: nullable('string'),
                rate: nullable('number'),
                unit: nullable('string'),
                currency: nullable('string'),
                amount: nullable('number'),
                metric: nullable('string'),
                target: nullable('string'),
                period: nullable('string'),
              },
            },
            page: nullable('integer'),
            anchor: { type: 'string', description: 'Exact quote from the document that supports this item' },
            confidence: { type: 'number', description: '0 to 1: how sure you are this item is correct and complete' },
            key_date: { anyOf: [{ type: 'string', description: 'YYYY-MM-DD' }, { type: 'null' }] },
            notice_days: nullable('integer'),
          },
        },
      },
    },
  }
}

const INSTRUCTIONS = `You read IT services contracts for a UK customer's contract manager.
Extract what the customer must track from this document: clauses, obligations (who must do what, by when),
key dates (term end, renewal, review, expiry), notice terms, rate lines (role, rate, unit, currency) and service levels.

Rules:
- Quote the exact supporting text in "anchor" and give the 1-based page number when the document has pages; otherwise null.
- Only extract what the document says. Do not infer values that are not written down, and do not give legal advice.
- For a key date, set key_date (YYYY-MM-DD) and notice_days when a notice period applies to it (convert months to days: 1 month = 30 days).
- For a notice term, set notice_days. For a rate line, fill value.role, value.rate, value.unit (hour, day, month, fixed) and value.currency.
- For a service level, fill value.metric, value.target and value.period.
- Use the clause_type from the list that fits best, or null when none fits.
- Set confidence honestly: below 0.8 when wording is ambiguous, values conflict within the document, or text was hard to read.
- List referenced schedules or annexes that are not in this file under missing_schedules, by their name as written.`

export interface ExtractInput {
  bytes: Uint8Array
  mime: string
  fileName: string
  clauseTypes: string[]
}

export interface ExtractOutput {
  extraction: Extraction
  inputTokens: number
  outputTokens: number
}

function docxText(bytes: Uint8Array): string {
  const files = unzipSync(bytes, { filter: f => f.name === 'word/document.xml' })
  const xml = files['word/document.xml']
  if (!xml) throw new Error('The Word file has no document body')
  return strFromU8(xml)
    .replace(/<\/w:p>/g, '\n')
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
}

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** True when this file type can be sent for extraction. Spreadsheets go to manual entry. */
export function canExtract(mime: string): boolean {
  return ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'text/csv', 'image/png', 'image/jpeg'].includes(mime)
}

export async function extract(client: Anthropic, input: ExtractInput): Promise<ExtractOutput> {
  let source: Anthropic.Beta.BetaContentBlockParam
  if (input.mime === 'application/pdf') {
    source = { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: toBase64(input.bytes) } }
  } else if (input.mime === 'image/png' || input.mime === 'image/jpeg') {
    source = { type: 'image', source: { type: 'base64', media_type: input.mime, data: toBase64(input.bytes) } }
  } else {
    const text = input.mime === 'text/csv' ? new TextDecoder().decode(input.bytes) : docxText(input.bytes)
    source = { type: 'document', source: { type: 'text', media_type: 'text/plain', data: text }, title: input.fileName }
  }

  const stream = client.beta.messages.stream({
    model: MODEL,
    max_tokens: 64000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    thinking: { type: 'adaptive' },
    output_config: {
      effort: 'high',
      format: { type: 'json_schema', schema: schema(input.clauseTypes) },
    },
    system: INSTRUCTIONS,
    messages: [{
      role: 'user',
      content: [source, { type: 'text', text: `File name: ${input.fileName}. Extract the items.` }],
    }],
  })
  const message = await stream.finalMessage()

  if (message.stop_reason === 'refusal') throw new Error('The model declined to process this document')
  if (message.stop_reason === 'max_tokens') throw new Error('The document produced more items than one pass can return')
  const text = message.content.flatMap(b => (b.type === 'text' ? [b.text] : [])).join('')
  const extraction = JSON.parse(text) as Extraction
  return {
    extraction,
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
  }
}
