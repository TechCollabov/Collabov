import { supabase } from '../../lib/supabase';
import { gov } from '../workspace';

/* Contract import and review against the gov schema. Row-level security scopes
 * every read and write to the signed-in user's organisation; status changes go
 * through the review functions so the database keeps what the document said. */

export type DocType = 'msa' | 'schedule' | 'sow' | 'order_form' | 'ccn' | 'dpa' | 'sla_schedule' | 'rate_card' | 'other';
export type ScanStatus = 'pending' | 'clean' | 'infected' | 'rejected';
export type ExtractionStatus = 'not_started' | 'queued' | 'running' | 'ready_for_review' | 'manual' | 'failed';
export type ItemKind = 'clause' | 'obligation' | 'key_date' | 'notice_term' | 'rate_line' | 'sla';
export type ItemStatus = 'extracted' | 'under_review' | 'confirmed' | 'rejected' | 'active' | 'superseded';
export type FlagKind =
  | 'missing_schedule' | 'unsigned' | 'expired' | 'conflict' | 'orphan_amendment'
  | 'competing_latest' | 'no_renewal_date' | 'non_english' | 'default_precedence';

export const DOC_TYPES: [DocType, string][] = [
  ['msa', 'Master services agreement'],
  ['schedule', 'Schedule'],
  ['sla_schedule', 'Service level schedule'],
  ['rate_card', 'Rate card'],
  ['sow', 'Statement of work'],
  ['order_form', 'Order form'],
  ['ccn', 'Amendment / change note'],
  ['dpa', 'Data processing agreement'],
  ['other', 'Other'],
];
export const docTypeLabel = (t: DocType | null | undefined) => DOC_TYPES.find(([k]) => k === t)?.[1] ?? 'Not set';

export const KIND_LABEL: Record<ItemKind, string> = {
  key_date: 'Key dates',
  notice_term: 'Notice',
  rate_line: 'Rates',
  sla: 'Service levels',
  obligation: 'Obligations',
  clause: 'Clauses',
};
export const KIND_ORDER: ItemKind[] = ['key_date', 'notice_term', 'rate_line', 'sla', 'obligation', 'clause'];

export const ACCEPTED_MIME: Record<string, string> = {
  'application/pdf': 'PDF',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'Word',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'Excel',
  'text/csv': 'CSV',
  'image/png': 'PNG',
  'image/jpeg': 'JPEG',
};
export const MAX_BYTES = 50 * 1024 * 1024;

export interface Agreement {
  id: string;
  title: string;
  supplier_name: string | null;
  created_at: string;
}

export interface DocumentRow {
  id: string;
  tenant_id: string;
  agreement_id: string | null;
  title: string;
  file_name: string;
  storage_path: string | null;
  mime_type: string;
  size_bytes: number;
  doc_type: DocType | null;
  proposed_type: DocType | null;
  signed: boolean;
  executed: boolean;
  language: string;
  scan_status: ScanStatus;
  scan_detail: string | null;
  extraction_status: ExtractionStatus;
  superseded_at: string | null;
  created_at: string;
  agreement?: { title: string; supplier_name: string | null } | null;
}

export interface Item {
  id: string;
  document_id: string;
  kind: ItemKind;
  clause_type: string | null;
  label: string;
  value_text: string;
  value: Record<string, unknown>;
  page: number | null;
  anchor: string | null;
  confidence: number | null;
  always_review: boolean;
  status: ItemStatus;
  owner_user: string | null;
  key_date: string | null;
  notice_days: number | null;
  action_by: string | null;
  edited: boolean;
  review_note: string | null;
  source: 'manual' | 'extraction' | 'connector' | 'ai_draft';
}

export interface ConflictCandidate {
  item_id: string;
  document_id: string;
  doc_type: string;
  value: string | null;
}

export interface Flag {
  id: string;
  agreement_id: string | null;
  document_id: string | null;
  kind: FlagKind;
  detail: string;
  data: { candidates?: ConflictCandidate[] | string[]; prevailing_item?: string };
  status: 'open' | 'resolved' | 'acknowledged';
  resolution_note: string | null;
}

/** Thrown with words a person can act on. */
export class GovError extends Error {}

function fail(error: { message?: string; code?: string } | null): never {
  const msg = error?.message ?? 'Something went wrong. Try again.';
  if (error?.code === 'PGRST106' || /schema must be one of/i.test(msg)) {
    throw new GovError('The workspace service is still being set up. Try again in a few minutes.');
  }
  if (error?.code === '42501' && /row-level security/i.test(msg)) {
    throw new GovError('Your role cannot do this. Ask an org admin or contract manager.');
  }
  throw new GovError(msg);
}

const DOC_COLUMNS =
  'id, tenant_id, agreement_id, title, file_name, storage_path, mime_type, size_bytes, doc_type, proposed_type, signed, executed, language, scan_status, scan_detail, extraction_status, superseded_at, created_at, agreement:agreements(title, supplier_name)';

export async function listAgreements(tenant: string): Promise<Agreement[]> {
  const { data, error } = await gov.from('agreements').select('id, title, supplier_name, created_at').eq('tenant_id', tenant).order('created_at', { ascending: false });
  if (error) fail(error);
  return (data ?? []) as Agreement[];
}

export async function createAgreement(tenant: string, title: string, supplier: string): Promise<Agreement> {
  const { data, error } = await gov
    .from('agreements')
    .insert({ tenant_id: tenant, title: title.trim(), supplier_name: supplier.trim() || null })
    .select('id, title, supplier_name, created_at')
    .single();
  if (error) fail(error);
  return data as Agreement;
}

export async function listDocuments(tenant: string): Promise<DocumentRow[]> {
  const { data, error } = await gov.from('documents').select(DOC_COLUMNS).eq('tenant_id', tenant).order('created_at', { ascending: false });
  if (error) fail(error);
  return (data ?? []) as unknown as DocumentRow[];
}

export async function getDocument(id: string): Promise<DocumentRow | null> {
  const { data, error } = await gov.from('documents').select(DOC_COLUMNS).eq('id', id).maybeSingle();
  if (error) fail(error);
  return (data as unknown as DocumentRow) ?? null;
}

/** Keeps the original name readable but safe as a storage key. */
export const safeFileName = (name: string) =>
  name.normalize('NFKD').replace(/[^\w.\- ]+/g, '').replace(/\s+/g, '_').replace(/^\.+/, '').slice(-120) || 'document';

/**
 * Creates the document record, uploads the file to the private bucket at
 * <tenant>/<document>/<file>, then asks gov-ingest to check it and propose items.
 * Returns the document id; follow progress with getDocument.
 */
export async function importDocument(opts: {
  tenant: string;
  agreementId: string | null;
  file: File;
  docType: DocType | null;
  signed: boolean;
  onStage?: (stage: 'uploading' | 'checking') => void;
}): Promise<{ id: string; scan?: { status: ScanStatus; detail?: string } }> {
  const { tenant, agreementId, file, docType, signed, onStage } = opts;
  if (!ACCEPTED_MIME[file.type]) throw new GovError('Use a PDF, Word, Excel, CSV, PNG or JPEG file.');
  if (file.size === 0) throw new GovError('This file is empty.');
  if (file.size > MAX_BYTES) throw new GovError('Files can be up to 50 MB.');

  const id = crypto.randomUUID();
  const path = `${tenant}/${id}/${safeFileName(file.name)}`;
  const { error: insertError } = await gov.from('documents').insert({
    id,
    tenant_id: tenant,
    agreement_id: agreementId,
    title: file.name.replace(/\.[^.]+$/, '') || file.name,
    file_name: file.name,
    storage_path: path,
    mime_type: file.type,
    size_bytes: file.size,
    doc_type: docType,
    signed,
  });
  if (insertError) fail(insertError);

  onStage?.('uploading');
  const { error: uploadError } = await supabase.storage.from('gov-documents').upload(path, file, { contentType: file.type, upsert: false });
  if (uploadError) {
    await gov.from('documents').delete().eq('id', id);
    throw new GovError(`Upload failed: ${uploadError.message}`);
  }

  onStage?.('checking');
  const { data, error } = await supabase.functions.invoke('gov-ingest', { body: { document_id: id } });
  if (error) {
    // 422 = the file failed the checks; the record keeps the result.
    const ctx = (error as { context?: Response }).context;
    if (ctx?.status === 422) {
      const body = await ctx.json().catch(() => ({}));
      return { id, scan: { status: body.scan_status ?? 'rejected', detail: body.detail } };
    }
    throw new GovError(`The file was uploaded but could not be checked yet: ${error.message}`);
  }
  return { id, scan: { status: (data?.scan_status as ScanStatus) ?? 'clean' } };
}

export async function signedFileUrl(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from('gov-documents').createSignedUrl(path, 60 * 10);
  return data?.signedUrl ?? null;
}

export async function listItems(document: string): Promise<Item[]> {
  const { data, error } = await gov
    .from('extracted_items')
    .select('id, document_id, kind, clause_type, label, value_text, value, page, anchor, confidence, always_review, status, owner_user, key_date, notice_days, action_by, edited, review_note, source')
    .eq('document_id', document)
    .order('page', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: true });
  if (error) fail(error);
  return (data ?? []) as Item[];
}

export async function listFlags(doc: DocumentRow): Promise<Flag[]> {
  let q = gov.from('document_flags').select('id, agreement_id, document_id, kind, detail, data, status, resolution_note').eq('status', 'open');
  q = doc.agreement_id
    ? q.or(`document_id.eq.${doc.id},and(agreement_id.eq.${doc.agreement_id},document_id.is.null)`)
    : q.eq('document_id', doc.id);
  const { data, error } = await q.order('created_at', { ascending: true });
  if (error) fail(error);
  return (data ?? []) as Flag[];
}

export async function reviewItem(p: {
  item: string;
  decision: 'confirm' | 'edit' | 'reject';
  note?: string;
  label?: string;
  valueText?: string;
  keyDate?: string | null;
  noticeDays?: number | null;
  owner?: string | null;
}) {
  const { error } = await gov.rpc('review_item', {
    p_item: p.item,
    p_decision: p.decision,
    p_note: p.note ?? null,
    p_label: p.label ?? null,
    p_value_text: p.valueText ?? null,
    p_value: null,
    p_key_date: p.keyDate ?? null,
    p_notice_days: p.noticeDays ?? null,
    p_owner: p.owner ?? null,
  });
  if (error) fail(error);
}

export async function bulkConfirm(items: string[]): Promise<number> {
  const { data, error } = await gov.rpc('bulk_confirm', { p_items: items });
  if (error) fail(error);
  return data as number;
}

export async function activateItems(document: string): Promise<number> {
  const { data, error } = await gov.rpc('activate_items', { p_document: document });
  if (error) fail(error);
  return data as number;
}

export async function resolveFlag(flag: string, status: 'resolved' | 'acknowledged', note: string, winningItem?: string) {
  const { error } = await gov.rpc('resolve_flag', { p_flag: flag, p_status: status, p_note: note, p_winning_item: winningItem ?? null });
  if (error) fail(error);
}

export async function chooseLatest(flag: string, document: string, note: string) {
  const { error } = await gov.rpc('choose_latest', { p_flag: flag, p_document: document, p_note: note });
  if (error) fail(error);
}

export async function updateDocument(id: string, patch: Partial<Pick<DocumentRow, 'doc_type' | 'signed' | 'title'>>) {
  const { error } = await gov.from('documents').update(patch).eq('id', id);
  if (error) fail(error);
}

/** Manual entry (degraded mode, or anything extraction missed). Goes to review like any item. */
export async function addManualItem(p: {
  tenant: string;
  document: string;
  kind: ItemKind;
  label: string;
  valueText: string;
  page?: number | null;
  keyDate?: string | null;
  noticeDays?: number | null;
  noticeMonths?: number | null;
  dateType?: string | null;
}) {
  const value: Record<string, unknown> = {};
  if (p.noticeMonths != null) value.notice_months = p.noticeMonths;
  if (p.dateType) value.date_type = p.dateType;
  const { error } = await gov.from('extracted_items').insert({
    value,
    tenant_id: p.tenant,
    document_id: p.document,
    kind: p.kind,
    label: p.label.trim(),
    value_text: p.valueText.trim(),
    page: p.page ?? null,
    key_date: p.keyDate || null,
    notice_days: p.noticeDays ?? null,
    status: 'under_review',
    source: 'manual',
  });
  if (error) fail(error);
}

/** Can this item go through bulk confirm? Mirrors gov.bulk_confirm's rules. */
export const bulkEligible = (i: Item) =>
  (i.status === 'extracted' || i.status === 'under_review') && !i.always_review && i.kind !== 'key_date' && (i.confidence ?? 0) >= 0.8;

export const confidenceBand = (c: number | null): 'High' | 'Medium' | 'Low' | null =>
  c == null ? null : c >= 0.8 ? 'High' : c >= 0.5 ? 'Medium' : 'Low';

export const isPending = (i: Item) => i.status === 'extracted' || i.status === 'under_review';
