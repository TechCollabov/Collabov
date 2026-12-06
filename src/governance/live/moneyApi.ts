import { gov } from '../workspace';
import { fail } from './api';

/* Phase 2 money and change: commitments (P2.1), service credits and
 * performance (P2.2), change control (P2.3), invoices and finance handoff
 * (P2.4), spend and value (P2.5), disputes (P2.6). Collabov checks, records
 * and exports; it never pays, holds or moves money. */

const rpc = async <T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await gov.rpc(fn, args);
  if (error) fail(error);
  return data as T;
};
async function rows<T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await q;
  if (error) fail(error as never);
  return (data ?? []) as T[];
}
async function one<T>(q: PromiseLike<{ data: unknown; error: unknown }>, what: string): Promise<T> {
  const { data, error } = await q;
  if (error) fail(error as never);
  if (!data) throw new Error(`${what} not found`);
  return data as T;
}

/* ------------------------------- Commitments ------------------------------ */

export type Rag = 'green' | 'amber' | 'red' | 'unknown';
export interface Commitment {
  sow_line_id: string; ref: string; title: string; line_type: string; sow_version: number; amount: number | null; acceptance_criteria: string | null;
  baseline_date: string | null; forecast_date: string | null; actual_date: string | null;
  status: 'accepted' | 'awaiting_acceptance' | 'rejected' | 'blocked' | 'late' | 'on_track';
  variance_days: number | null; rag: Rag; cause: 'customer_dependency' | 'supplier' | null; customer_dependency: string | null;
  customer_dependency_late_days: number; evidence_requested: number; evidence_accepted: number; evidence_pct: number | null; receipted: number;
  owner_user: string | null; next_decision: string | null; blocked: boolean; open_flags: number; baseline_changed: boolean;
}
export interface SlippageFlag { id: string; sow_line_id: string; reason: string; evidence: { kind?: string; title?: string }[]; source: string; created_at: string; dismissed_at: string | null }
export const COMMITMENT_STATUS: Record<Commitment['status'], string> = {
  accepted: 'Accepted', awaiting_acceptance: 'Awaiting acceptance', rejected: 'Rejected', blocked: 'Blocked', late: 'Late', on_track: 'On track',
};
export const RAG_TONE = { green: 'good', amber: 'warn', red: 'bad', unknown: 'neutral' } as const;
export const commitments = (engagement: string) => rpc<Commitment[]>('commitments', { p_engagement: engagement }).then(d => d ?? []);
export const listSlippageFlags = (lines: string[]) =>
  lines.length ? rows<SlippageFlag>(gov.from('slippage_flags').select('*').in('sow_line_id', lines).is('dismissed_at', null).order('created_at', { ascending: false })) : Promise.resolve([]);
export const updateCommitment = (line: string, p: { forecast?: string | null; owner?: string | null; nextDecision?: string | null;
                                                    dependency?: string | null; dependencyDue?: string | null; dependencyDone?: string | null }) =>
  rpc('update_commitment', {
    p_line: line, p_forecast: p.forecast || null, p_owner: p.owner || null, p_next_decision: p.nextDecision || null,
    p_dependency: p.dependency || null, p_dependency_due: p.dependencyDue || null, p_dependency_done: p.dependencyDone || null,
  });
export const dismissSlippageFlag = (id: string) => rpc('dismiss_slippage_flag', { p_flag: id });

/* ----------------------------- Service credits ---------------------------- */

export type CreditStatus = 'draft' | 'pending_approval' | 'approved' | 'sent' | 'received' | 'withdrawn';
export interface CreditClaim {
  id: string; tenant_id: string; ref: string; engagement_id: string; definition_id: string; amount: number;
  calc: { shortfall?: number; steps?: number; percent?: number; monthly_charge?: number; credit_before_cap?: number; cap_applied?: boolean; credit?: number };
  letter: string; status: CreditStatus; sent_at: string | null; received_amount: number | null; received_at: string | null; created_at: string;
  engagement?: { ref: string | null; title: string; currency: string } | null; definition?: { name: string } | null;
}
export const CREDIT_LABEL: Record<CreditStatus, string> = {
  draft: 'Draft', pending_approval: 'Awaiting approval', approved: 'Approved to send', sent: 'Sent', received: 'Received', withdrawn: 'Withdrawn',
};
export const CREDIT_TONE = { draft: 'neutral', pending_approval: 'warn', approved: 'accent', sent: 'accent', received: 'good', withdrawn: 'neutral' } as const;
const CC_COLS = '*, engagement:engagements(ref, title, currency), definition:sla_definitions(name)';
export const listCreditClaims = (tenant: string, engagement?: string) => {
  let q = gov.from('credit_claims').select(CC_COLS).eq('tenant_id', tenant);
  if (engagement) q = q.eq('engagement_id', engagement);
  return rows<CreditClaim>(q.order('created_at', { ascending: false }));
};
export const updateCreditLetter = async (id: string, letter: string) => {
  const { error } = await gov.from('credit_claims').update({ letter }).eq('id', id);
  if (error) fail(error);
};
export const submitCreditClaim = (id: string) => rpc<string>('submit_credit_claim', { p_claim: id });
export const markCreditSent = (id: string) => rpc('mark_credit_sent', { p_claim: id });
export const markCreditReceived = (id: string, amount: number, on?: string) => rpc('mark_credit_received', { p_claim: id, p_amount: amount, p_on: on || null });

export interface PerformanceSnapshot { id: string; supplier_id: string; month: string; metrics: Record<string, number | null>; frozen: boolean }
export const listSnapshots = (supplier: string) =>
  rows<PerformanceSnapshot>(gov.from('performance_snapshots').select('*').eq('supplier_id', supplier).order('month', { ascending: false }).limit(12));
export const mySnapshots = (supplierTenant: string) =>
  rows<PerformanceSnapshot & { tenant_id: string }>(gov.from('performance_snapshots').select('*').eq('supplier_tenant_id', supplierTenant).order('month', { ascending: false }).limit(24));
export const cohortBenchmark = (supplierTenant: string, month: string) =>
  rpc<{ published: boolean; message?: string; own: Record<string, number>; cohort?: Record<string, number>; suppliers?: number; customers?: number }>(
    'cohort_benchmark', { p_supplier_tenant: supplierTenant, p_month: month });

/* ------------------------------ Change control ---------------------------- */

export type ChangeStatus = 'draft' | 'submitted' | 'impact_assessment' | 'awaiting_approval' | 'approved' | 'sent_for_signature' | 'executed' | 'rejected' | 'withdrawn';
export interface ChangeRequest {
  id: string; tenant_id: string; ref: string; engagement_id: string; title: string; description: string; reason: string;
  raised_side: 'customer' | 'supplier' | 'rules'; detection_rule: string | null; status: ChangeStatus; retrospective: boolean;
  cost_impact: number | null; schedule_days: number | null; affected_lines: string[]; affected_slas: string[]; risk_note: string | null;
  supplier_response: 'accepted' | 'counter_proposed' | 'rejected' | null; supplier_response_note: string | null; response_due: string | null;
  counter_version: number; ccn_text: string | null; approval_request_id: string | null; signature_request_id: string | null;
  new_sow_version_id: string | null; effective_date: string | null; created_at: string; submitted_at: string | null; executed_at: string | null;
  engagement?: { ref: string | null; title: string; currency: string } | null;
}
export interface ChangeLine {
  id: string; change_id: string; action: 'add' | 'modify' | 'remove'; sow_line_id: string | null; title: string; line_type: string;
  quantity: number | null; unit: string | null; rate: number | null; rate_line_id: string | null; amount: number | null; schedule_days: number;
  acceptance_criteria: string | null; counter_version: number;
}
export const CHANGE_LABEL: Record<ChangeStatus, string> = {
  draft: 'Draft', submitted: 'Submitted', impact_assessment: 'Impact assessment', awaiting_approval: 'Awaiting approval', approved: 'Approved',
  sent_for_signature: 'Out for signature', executed: 'Executed', rejected: 'Rejected', withdrawn: 'Withdrawn',
};
export const CHANGE_TONE = {
  draft: 'neutral', submitted: 'accent', impact_assessment: 'accent', awaiting_approval: 'warn', approved: 'good', sent_for_signature: 'warn',
  executed: 'good', rejected: 'bad', withdrawn: 'neutral',
} as const;
const CR_COLS = '*, engagement:engagements(ref, title, currency)';
export const listChanges = (tenant: string, engagement?: string) => {
  let q = gov.from('change_requests').select(CR_COLS).eq('tenant_id', tenant);
  if (engagement) q = q.eq('engagement_id', engagement);
  return rows<ChangeRequest>(q.order('created_at', { ascending: false }).limit(300));
};
export const getChange = (id: string) => one<ChangeRequest>(gov.from('change_requests').select(CR_COLS).eq('id', id).maybeSingle(), 'Change');
export const listChangeLines = (change: string) =>
  rows<ChangeLine>(gov.from('change_lines').select('*').eq('change_id', change).order('counter_version').order('created_at'));
export async function raiseChange(c: { engagement: string; title: string; description: string; reason: string; retrospective: boolean }) {
  const { data, error } = await gov.from('change_requests')
    .insert({ engagement_id: c.engagement, title: c.title, description: c.description, reason: c.reason, retrospective: c.retrospective })
    .select('id').single();
  if (error) fail(error);
  return (data as { id: string }).id;
}
export async function addChangeLine(change: string, l: Partial<ChangeLine> & { title: string; action: ChangeLine['action'] }) {
  const { error } = await gov.from('change_lines').insert({ change_id: change, ...l });
  if (error) fail(error);
}
export async function removeChangeLine(id: string) {
  const { error } = await gov.from('change_lines').delete().eq('id', id);
  if (error) fail(error);
}
export const assessChange = (id: string, risk?: string) =>
  rpc<{ cost_impact: number; schedule_days: number; affected_lines: string[] }>('assess_change', { p_change: id, p_risk_note: risk || null });
export const submitChange = (id: string) => rpc<string>('submit_change', { p_change: id });
export const respondChange = (id: string, response: 'accepted' | 'counter_proposed' | 'rejected', note?: string) =>
  rpc('respond_change', { p_change: id, p_response: response, p_note: note || null });
export const requestChangeApproval = (id: string, ccn?: string) => rpc<string>('request_change_approval', { p_change: id, p_ccn: ccn || null });
export const sendChangeForSignature = (id: string) => rpc<string>('send_change_for_signature', { p_change: id });
export const executeChange = (id: string, effective: string, document?: string | null) =>
  rpc<string>('execute_change', { p_change: id, p_effective: effective, p_document: document || null });
export const withdrawChange = (id: string, reason: string) => rpc('withdraw_change', { p_change: id, p_reason: reason });
export const changeLineCost = (l: Pick<ChangeLine, 'action' | 'amount' | 'quantity' | 'rate'>) =>
  (l.amount != null ? l.amount : (l.quantity ?? 0) * (l.rate ?? 0)) * (l.action === 'remove' ? -1 : 1);

/* --------------------------------- Invoices -------------------------------- */

export type InvoiceStatus = 'received' | 'checking' | 'approved' | 'partially_approved' | 'rejected' | 'held' | 'superseded';
export type LineDecision = 'pending' | 'approved' | 'rejected' | 'held';
export type LineResult = 'matched' | 'exception' | 'insufficient_evidence' | 'out_of_scope';
export interface Invoice {
  id: string; tenant_id: string; ref: string; supplier_id: string; engagement_id: string | null; invoice_number: string; invoice_date: string;
  due_date: string | null; currency: string; net_total: number | null; tax_total: number | null; gross_total: number | null; po_number: string | null;
  credit_note: boolean; credits_invoice_id: string | null; supersedes_id: string | null; source: string; submitted_side: 'customer' | 'supplier'; risk_review?: 'pending' | 'cleared' | null;
  status: InvoiceStatus; payment_status: 'unpaid' | 'scheduled' | 'paid' | 'part_paid'; paid_on: string | null; business_unit: string | null;
  created_by: string | null; created_at: string;
  supplier?: { name: string } | null; engagement?: { ref: string | null; title: string; currency: string } | null;
}
export interface InvoiceCheck {
  check: string; status: 'pass' | 'fail' | 'insufficient' | 'not_applicable'; detail: string; citation?: string; variance?: number; flag?: string; rule_version?: string;
}
export interface InvoiceLine {
  id: string; invoice_id: string; line_no: number; description: string; quantity: number | null; unit: string | null; unit_price: number | null;
  amount: number; tax_rate: number | null; tax_amount: number | null; engagement_id: string | null; sow_line_id: string | null; rate_line_id: string | null;
  work_order_id: string | null; credits_line_id: string | null; period_start: string | null; period_end: string | null; mapping_confidence: number | null;
  checks: InvoiceCheck[]; result: LineResult | null; checked_at: string | null; decision: LineDecision; decision_note: string | null; decided_at: string | null;
  hold_dispute_id: string | null; category: string | null; category_suggestion: string | null; category_confidence: number | null; exported_at: string | null;
}
export const INVOICE_LABEL: Record<InvoiceStatus, string> = {
  received: 'Received', checking: 'Checking', approved: 'Approved', partially_approved: 'Partially approved', rejected: 'Rejected', held: 'Held', superseded: 'Superseded',
};
export const INVOICE_TONE = { received: 'neutral', checking: 'accent', approved: 'good', partially_approved: 'warn', rejected: 'bad', held: 'warn', superseded: 'neutral' } as const;
export const RESULT_LABEL: Record<LineResult, string> = {
  matched: 'Matched', exception: 'Exception', insufficient_evidence: 'Insufficient evidence', out_of_scope: 'Out of scope for automated comparison',
};
export const RESULT_TONE = { matched: 'good', exception: 'bad', insufficient_evidence: 'warn', out_of_scope: 'neutral' } as const;
export const DECISION_TONE = { pending: 'neutral', approved: 'good', rejected: 'bad', held: 'warn' } as const;
export const CHECK_LABEL: Record<string, string> = {
  mapping: 'Mapping', rate: 'Rate', quantity: 'Quantity', po: 'Purchase order', acceptance: 'Acceptance', timesheet: 'Timesheet', cap: 'Cap',
  credit: 'Service credits', indexation: 'Indexation', tax: 'VAT', duplicate: 'Duplicate', fx: 'Currency',
};
export const CHECK_TONE = { pass: 'good', fail: 'bad', insufficient: 'warn', not_applicable: 'neutral' } as const;
const INV_COLS = '*, supplier:suppliers(name), engagement:engagements(ref, title, currency)';
export const listInvoices = (tenant: string, engagement?: string) => {
  let q = gov.from('invoices').select(INV_COLS).eq('tenant_id', tenant);
  if (engagement) q = q.eq('engagement_id', engagement);
  return rows<Invoice>(q.order('invoice_date', { ascending: false }).limit(300));
};
export const getInvoice = (id: string) => one<Invoice>(gov.from('invoices').select(INV_COLS).eq('id', id).maybeSingle(), 'Invoice');
export async function engagementSupplierId(engagement: string) {
  const { data, error } = await gov.from('engagements').select('supplier_id').eq('id', engagement).maybeSingle();
  if (error) fail(error);
  return (data as { supplier_id: string } | null)?.supplier_id ?? null;
}
export const listInvoiceLines = (invoice: string) => rows<InvoiceLine>(gov.from('invoice_lines').select('*').eq('invoice_id', invoice).order('line_no'));
export interface NewInvoiceLine {
  description: string; quantity?: number | null; unit?: string | null; unit_price?: number | null; amount: number; tax_rate?: number | null;
  sow_line_id?: string | null; rate_line_id?: string | null; work_order_id?: string | null; period_start?: string | null; period_end?: string | null;
  credits_line_id?: string | null;
}
export async function addInvoice(inv: {
  tenant: string; supplier: string; engagement?: string | null; number: string; date: string; due?: string | null; currency: string; po?: string | null;
  creditNote?: boolean; creditsInvoice?: string | null; businessUnit?: string | null; fileHash?: string | null; documentId?: string | null;
  source?: 'upload' | 'inbox' | 'portal';
}, lines: NewInvoiceLine[]) {
  const net = lines.reduce((s, l) => s + Number(l.amount || 0), 0);
  const tax = lines.reduce((s, l) => s + Number(l.amount || 0) * Number(l.tax_rate ?? 0) / 100, 0);
  const { data, error } = await gov.from('invoices').insert({
    tenant_id: inv.tenant, supplier_id: inv.supplier, engagement_id: inv.engagement || null, invoice_number: inv.number.trim(), invoice_date: inv.date,
    due_date: inv.due || null, currency: inv.currency, po_number: inv.po || null, credit_note: !!inv.creditNote, credits_invoice_id: inv.creditsInvoice || null,
    business_unit: inv.businessUnit || null, file_hash: inv.fileHash || null, document_id: inv.documentId || null, source: inv.source ?? 'upload',
    net_total: Math.round(net * 100) / 100, tax_total: Math.round(tax * 100) / 100, gross_total: Math.round((net + tax) * 100) / 100,
  }).select('id').single();
  if (error) fail(error);
  const id = (data as { id: string }).id;
  if (lines.length) {
    const { error: e2 } = await gov.from('invoice_lines').insert(lines.map((l, i) => ({
      invoice_id: id, line_no: i + 1, ...l,
      tax_amount: l.tax_rate != null ? Math.round(Number(l.amount) * Number(l.tax_rate)) / 100 : null,
      mapping_confidence: l.sow_line_id || l.rate_line_id || l.work_order_id ? 1 : null,
    })));
    if (e2) fail(e2);
  }
  return id;
}
export async function mapInvoiceLine(id: string, p: { sow_line_id?: string | null; rate_line_id?: string | null; work_order_id?: string | null }) {
  const { error } = await gov.from('invoice_lines').update({ ...p, mapping_confidence: 1, mapped_by: 'person' }).eq('id', id);
  if (error) fail(error);
}
export const checkInvoice = (id: string) => rpc<Record<string, number>>('check_invoice', { p_invoice: id });
export const decideInvoiceLine = (id: string, decision: LineDecision, note?: string) =>
  rpc<InvoiceStatus>('decide_invoice_line', { p_line: id, p_decision: decision, p_note: note || null });
export const supersedeInvoice = (id: string) => rpc('supersede_invoice', { p_original: id, p_number_suffix: null });
export const setPaymentStatus = (id: string, status: Invoice['payment_status'], paidOn?: string) =>
  rpc('set_payment_status', { p_invoice: id, p_status: status, p_paid_on: paidOn || null });
export async function fileHash(file: File) {
  const buf = await file.arrayBuffer();
  const h = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(h), b => b.toString(16).padStart(2, '0')).join('');
}

/* ----------------------------- Finance handoff ----------------------------- */

export type ExportLayout = 'generic' | 'xero' | 'quickbooks' | 'sage';
export interface FinanceExport {
  id: string; tenant_id: string; layout: ExportLayout; format: 'csv' | 'xlsx'; line_ids: string[]; total: number; duplicate: boolean;
  duplicate_confirmed_by: string | null; status: 'awaiting_confirmation' | 'pending_approval' | 'approved' | 'refused' | 'downloaded';
  requested_by: string | null; created_at: string; downloaded_at: string | null;
}
export const LAYOUT_LABEL: Record<ExportLayout, string> = { generic: 'Generic', xero: 'Xero import', quickbooks: 'QuickBooks import', sage: 'Sage import' };
export const FX_LABEL = {
  awaiting_confirmation: 'Duplicate: needs finance confirmation', pending_approval: 'Awaiting approval', approved: 'Ready to download', refused: 'Not approved', downloaded: 'Downloaded',
} as const;
export const FX_TONE = { awaiting_confirmation: 'bad', pending_approval: 'warn', approved: 'good', refused: 'bad', downloaded: 'neutral' } as const;
export const listFinanceExports = (tenant: string) =>
  rows<FinanceExport>(gov.from('finance_exports').select('*').eq('tenant_id', tenant).order('created_at', { ascending: false }).limit(100));
export const requestFinanceExport = (tenant: string, layout: ExportLayout, format: 'csv' | 'xlsx', lines?: string[] | null) =>
  rpc<{ id: string; lines: number; total: number; duplicate: boolean }>('request_finance_export', { p_tenant: tenant, p_layout: layout, p_format: format, p_lines: lines ?? null });
export const confirmDuplicateExport = (id: string) => rpc('confirm_duplicate_export', { p_export: id });
export const financeExportRows = (id: string) =>
  rpc<{ layout: ExportLayout; format: 'csv' | 'xlsx'; duplicate: boolean; rows: Record<string, unknown>[] }>('finance_export_rows', { p_export: id });

export function downloadRows(rws: Record<string, unknown>[], name: string, format: 'csv' | 'xlsx') {
  const cols = rws[0] ? Object.keys(rws[0]) : [];
  const cell = (v: unknown) => (v === null || v === undefined ? '' : String(v));
  let body: string;
  if (format === 'csv') {
    const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
    body = [cols.map(esc).join(','), ...rws.map(r => cols.map(c => esc(cell(r[c]))).join(','))].join('\n');
  } else {
    const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    const c = (v: unknown) => typeof v === 'number' ? `<Cell><Data ss:Type="Number">${v}</Data></Cell>` : `<Cell><Data ss:Type="String">${x(cell(v))}</Data></Cell>`;
    body = `<?xml version="1.0"?>\n<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">`
      + `<Worksheet ss:Name="Invoices"><Table><Row>${cols.map(k => c(k)).join('')}</Row>`
      + rws.map(r => `<Row>${cols.map(k => c(r[k])).join('')}</Row>`).join('') + '</Table></Worksheet></Workbook>';
  }
  const blob = new Blob([body], { type: format === 'csv' ? 'text/csv' : 'application/vnd.ms-excel' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${name}.${format === 'csv' ? 'csv' : 'xls'}`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Parse a payment-run CSV with headers payee, amount, paid_on (and optionally invoice_number, currency). */
export function parsePaymentCsv(text: string): { payee: string; amount: number; paid_on: string; invoice_number?: string; currency?: string }[] {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const split = (l: string) => l.match(/("([^"]|"")*"|[^,]*)(,|$)/g)?.map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"').trim()) ?? [];
  const head = split(lines[0]).map(h => h.toLowerCase().replace(/\s+/g, '_'));
  const idx = (k: string) => head.indexOf(k);
  if (idx('payee') < 0 || idx('amount') < 0 || idx('paid_on') < 0) throw new Error('The file needs columns payee, amount and paid_on');
  return lines.slice(1).map(split).filter(c => c.length > 1 && c[idx('payee')]).map(c => ({
    payee: c[idx('payee')], amount: Number(c[idx('amount')].replace(/[£,]/g, '')), paid_on: c[idx('paid_on')],
    invoice_number: idx('invoice_number') >= 0 ? c[idx('invoice_number')] || undefined : undefined,
    currency: idx('currency') >= 0 ? c[idx('currency')] || undefined : undefined,
  }));
}
export const importPayments = (tenant: string, data: ReturnType<typeof parsePaymentCsv>) =>
  rpc<{ rows: number; matched: number; unmanaged: number }>('import_payments', { p_tenant: tenant, p_rows: data });

export interface Budget { tenant_id: string; business_unit: string; period: string; amount: number }
export const listBudgets = (tenant: string) => rows<Budget>(gov.from('budgets').select('*').eq('tenant_id', tenant).order('period', { ascending: false }));
export async function saveBudget(tenant: string, businessUnit: string, period: string, amount: number) {
  const { error } = await gov.from('budgets').upsert({ tenant_id: tenant, business_unit: businessUnit, period, amount });
  if (error) fail(error);
}
export const budgetVariance = (tenant: string, from: string, to: string) =>
  rpc<{ business_unit: string; period: string; budget: number | null; spend: number; variance: number }[]>('budget_variance', { p_tenant: tenant, p_from: from, p_to: to }).then(d => d ?? []);
export const moneyAtRisk = (tenant: string) =>
  rpc<{ exceptions: number; unclaimed_credits: number; held_lines: number; total: number }>('money_at_risk', { p_tenant: tenant });

/* ------------------------------ Spend and value ---------------------------- */

export type SpendGroup = 'supplier' | 'category' | 'business_unit' | 'engagement';
export const spendView = (tenant: string, from: string, to: string, group: SpendGroup) =>
  rpc<{ grp: string; period: string; amount: number; lines: number }[]>('spend_view', { p_tenant: tenant, p_from: from, p_to: to, p_group: group }).then(d => d ?? []);
export interface SpendLine {
  line_id: string; invoice_id: string; invoice_ref: string; invoice_number: string; invoice_date: string; supplier: string; engagement: string | null;
  description: string; amount: number; currency: string; amount_gbp: number | null; category: string | null; category_suggestion: string | null;
  business_unit: string | null; credit_note: boolean;
}
export const spendLines = (tenant: string, from: string, to: string) =>
  rpc<SpendLine[]>('spend_lines', { p_tenant: tenant, p_from: from, p_to: to }).then(d => d ?? []);
export const spendCoverage = (tenant: string, from: string, to: string) =>
  rpc<{ governed: number; unmanaged: number; coverage: number | null; unmanaged_payees: { payee: string; amount: number; payments: number }[] }>(
    'spend_coverage', { p_tenant: tenant, p_from: from, p_to: to });
export const setLineCategory = (line: string, category: string) => rpc('set_line_category', { p_line: line, p_category: category });

export type ValueKind = 'leakage_recovered' | 'credit' | 'cost_avoided' | 'hard_saving';
export interface ValueEntry {
  id: string; tenant_id: string; kind: ValueKind; amount: number; currency: string; description: string; engagement_id: string | null; supplier_id: string | null;
  source_entity: 'invoice_line' | 'credit_claim' | 'dispute' | 'renewal' | 'change_request' | 'other'; source_id: string | null; baseline: number | null;
  entry_date: string; status: 'pending_validation' | 'validated' | 'rejected'; validated_by: string | null; validation_note: string | null; created_by: string | null;
}
export const VALUE_KIND: Record<ValueKind, string> = {
  leakage_recovered: 'Leakage recovered', credit: 'Service credit', cost_avoided: 'Cost avoided', hard_saving: 'Hard saving',
};
export const VALUE_SOURCE: Record<ValueEntry['source_entity'], string> = {
  invoice_line: 'Invoice line', credit_claim: 'Credit claim', dispute: 'Dispute settlement', renewal: 'Renewal decision', change_request: 'Change', other: 'Other record',
};
export const listValueEntries = (tenant: string) =>
  rows<ValueEntry>(gov.from('value_entries').select('*').eq('tenant_id', tenant).order('entry_date', { ascending: false }).limit(300));
export async function addValueEntry(v: { tenant: string; kind: ValueKind; amount: number; description: string; source: ValueEntry['source_entity']; sourceId?: string | null; baseline?: number | null; engagement?: string | null }) {
  const { error } = await gov.from('value_entries').insert({
    tenant_id: v.tenant, kind: v.kind, amount: v.amount, description: v.description, source_entity: v.source, source_id: v.sourceId || null,
    baseline: v.baseline ?? null, engagement_id: v.engagement || null,
  });
  if (error) fail(error);
}
export const validateValueEntry = (id: string, valid: boolean, note?: string) =>
  rpc('validate_value_entry', { p_entry: id, p_valid: valid, p_note: note || null });
export const valueSummary = (tenant: string, from: string, to: string) =>
  rpc<{ leakage_recovered: number; credits_claimed: number; credits_received: number; cost_avoided: number; hard_savings: number; total: number; pending_validation: number }>(
    'value_summary', { p_tenant: tenant, p_from: from, p_to: to });

/* --------------------------------- Disputes -------------------------------- */

export type DisputeStage = 'issue' | 'allegation' | 'potential_breach' | 'evidenced_breach' | 'dispute';
export type DisputeStatus = 'open' | 'negotiation' | 'adr' | 'resolved' | 'settled' | 'withdrawn';
export interface Dispute {
  id: string; tenant_id: string; ref: string; engagement_id: string; title: string; statement: string; stage: DisputeStage; status: DisputeStatus;
  clause_item_id: string | null; clause_ref: string | null; evidence_ids: string[]; amount_in_question: number | null; pending_stage_request_id: string | null;
  settlement_terms: string | null; settlement_credit: number | null; owner_user: string | null; created_at: string; closed_at: string | null;
  engagement?: { ref: string | null; title: string; currency: string; supplier_id: string } | null;
}
export interface DisputeStep { id: string; kind: string; from_value: string | null; to_value: string | null; reason: string; actor: string | null; occurred_at: string }
export interface ChronologyEntry { id: string; event_date: string; summary: string; clause_ref: string | null; source_entity: string | null; ai_drafted: boolean; confirmed_by: string | null }
export interface DisputeNotice {
  id: string; dispute_id: string; body: string; notice_address: string; notice_method: string; status: 'pending_approval' | 'approved' | 'refused' | 'sent';
  sent_at: string | null; proof_note: string | null; created_at: string;
}
export interface DisputeBundle { id: string; sha256: string; created_at: string; content: Record<string, unknown> }
export const STAGES: DisputeStage[] = ['issue', 'allegation', 'potential_breach', 'evidenced_breach', 'dispute'];
export const STAGE_LABEL: Record<DisputeStage, string> = {
  issue: 'Issue', allegation: 'Allegation', potential_breach: 'Potential breach', evidenced_breach: 'Evidenced breach', dispute: 'Formal dispute',
};
export const DISPUTE_LABEL: Record<DisputeStatus, string> = {
  open: 'Open', negotiation: 'Negotiation', adr: 'ADR', resolved: 'Resolved', settled: 'Settled', withdrawn: 'Withdrawn',
};
export const DISPUTE_TONE = { open: 'warn', negotiation: 'accent', adr: 'accent', resolved: 'good', settled: 'good', withdrawn: 'neutral' } as const;
const DS_COLS = '*, engagement:engagements(ref, title, currency, supplier_id)';
export const listDisputes = (tenant: string) =>
  rows<Dispute>(gov.from('disputes').select(DS_COLS).eq('tenant_id', tenant).order('created_at', { ascending: false }));
export const getDispute = (id: string) => one<Dispute>(gov.from('disputes').select(DS_COLS).eq('id', id).maybeSingle(), 'Dispute');
export async function openDispute(tenant: string, engagement: string, title: string, statement: string) {
  const { data, error } = await gov.from('disputes').insert({ tenant_id: tenant, engagement_id: engagement, title, statement }).select('id').single();
  if (error) fail(error);
  return (data as { id: string }).id;
}
export const listDisputeSteps = (id: string) => rows<DisputeStep>(gov.from('dispute_steps').select('*').eq('dispute_id', id).order('occurred_at'));
export const listChronology = (id: string) => rows<ChronologyEntry>(gov.from('dispute_chronology').select('*').eq('dispute_id', id).order('event_date'));
export const listDisputeNotices = (id: string) => rows<DisputeNotice>(gov.from('dispute_notices').select('*').eq('dispute_id', id).order('created_at'));
export const listBundles = (id: string) => rows<DisputeBundle>(gov.from('dispute_bundles').select('*').eq('dispute_id', id).order('created_at', { ascending: false }));
export const heldLines = (dispute: string) =>
  rows<InvoiceLine & { invoice?: { invoice_number: string; ref: string } | null }>(
    gov.from('invoice_lines').select('*, invoice:invoices(invoice_number, ref)').eq('hold_dispute_id', dispute).order('line_no'));
export const advanceDispute = (id: string, stage: DisputeStage, reason: string, clauseRef?: string | null, evidence?: string[] | null) =>
  rpc<string>('advance_dispute', { p_dispute: id, p_stage: stage, p_reason: reason, p_clause: null, p_clause_ref: clauseRef || null, p_evidence: evidence?.length ? evidence : null });
export const setDisputeStatus = (id: string, status: DisputeStatus, reason: string) => rpc('set_dispute_status', { p_dispute: id, p_status: status, p_reason: reason });
export const holdInvoiceLines = (id: string, lines: string[], reason: string) => rpc<number>('hold_invoice_lines', { p_dispute: id, p_lines: lines, p_reason: reason });
export const releaseHold = (line: string, reject: boolean, note: string) => rpc('release_hold', { p_line: line, p_reject: reject, p_note: note });
export const requestCreditNote = (id: string, line: string, note: string) => rpc('request_credit_note', { p_dispute: id, p_line: line, p_note: note });
export const draftChronology = (id: string) => rpc<number>('draft_chronology', { p_dispute: id });
export const confirmChronology = (id: string) => rpc<number>('confirm_chronology', { p_dispute: id });
export const buildEvidenceBundle = (id: string) => rpc<{ id: string; sha256: string; content: Record<string, unknown> }>('build_evidence_bundle', { p_dispute: id });
export const requestDisputeNotice = (id: string, body: string) => rpc<string>('request_dispute_notice', { p_dispute: id, p_body: body });
export const recordNoticeSent = (id: string, note: string) => rpc('record_notice_sent', { p_notice: id, p_proof_document: null, p_note: note });
export const settleDispute = (id: string, terms: string, credit?: number | null) =>
  rpc<string | null>('settle_dispute', { p_dispute: id, p_terms: terms, p_credit: credit ?? null, p_document: null });
export async function setNoticeAddress(agreement: string, address: string) {
  const { error } = await gov.from('agreements').update({ notice_address: address }).eq('id', agreement);
  if (error) fail(error);
}
