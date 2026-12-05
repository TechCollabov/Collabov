import { supabase } from '../../lib/supabase';
import { gov } from '../workspace';
import { fail } from './api';

/* Communications (P1.21), reports and exports (P1.23), billing (P1.25),
 * privacy and support access (P1.26). */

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

/* -------------------------------- Messages -------------------------------- */

export type ThreadKind = 'direct' | 'group' | 'operational' | 'internal' | 'assistant';
export const THREAD_KIND: Record<ThreadKind, string> = {
  operational: 'On a record', internal: 'Internal note', direct: 'Direct', group: 'Group', assistant: 'Assistant',
};
export interface InboxThread {
  id: string; ref: string; kind: ThreadKind; title: string; entity: string | null; entity_id: string | null; engagement_id: string | null;
  engagement: string | null; customer: string; last_message_at: string; last_body: string | null; last_author: string | null; messages: number;
}
export interface Thread {
  id: string; tenant_id: string; ref: string; kind: ThreadKind; title: string; entity: string | null; entity_id: string | null;
  engagement_id: string | null; created_at: string; last_message_at: string;
}
export interface Message {
  id: string; author_id: string | null; author_name: string; author_side: 'customer' | 'supplier'; body: string; mentions: string[];
  ai_drafted: boolean; created_at: string; mine: boolean;
}
export interface ThreadPerson { user_id: string; name: string; side: 'customer' | 'supplier' }

export const inboxThreads = (tenant: string) => rpc<InboxThread[]>('inbox_threads', { p_tenant: tenant }).then(d => d ?? []);
export async function getThread(id: string): Promise<Thread> {
  const { data, error } = await gov.from('threads').select('*').eq('id', id).maybeSingle();
  if (error) fail(error);
  if (!data) throw new Error('Thread not found');
  return data as Thread;
}
export const recordThreads = (entity: string, id: string) =>
  rows<Thread>(gov.from('threads').select('*').eq('entity', entity).eq('entity_id', id).order('last_message_at', { ascending: false }));
export const threadMessages = (id: string) => rpc<Message[]>('thread_messages', { p_thread: id }).then(d => d ?? []);
export const threadPeople = (id: string) => rpc<ThreadPerson[]>('thread_people', { p_thread: id }).then(d => d ?? []);
export const threadRecipients = (id: string) => rpc<{ name: string; side: string }[]>('thread_recipients', { p_thread: id }).then(d => d ?? []);
export const postMessage = (thread: string, body: string, mentions: string[] = [], aiDrafted = false) =>
  rpc<string>('post_message', { p_thread: thread, p_body: body, p_mentions: mentions, p_ai_drafted: aiDrafted });
export const startThread = (t: { tenant: string; kind: ThreadKind; title: string; body: string; entity?: string | null; entityId?: string | null;
                                 engagement?: string | null; participants?: string[] }) =>
  rpc<string>('start_thread', {
    p_tenant: t.tenant, p_kind: t.kind, p_title: t.title, p_body: t.body, p_entity: t.entity ?? null, p_entity_id: t.entityId ?? null,
    p_engagement: t.engagement ?? null, p_participants: t.participants ?? [],
  });

/* --------------------------------- Reports -------------------------------- */

export interface ReportDef { key: string; name: string; formula: string; sources: string; inclusion: string; refresh: string; by_engagement: boolean }
export interface ReportResult {
  key: string; name: string; formula: string; from: string; to: string; generated_at: string; freshness: string | null;
  coverage: { engagements: number; with_data: number; pct: number | null } | null; rows: Record<string, unknown>[];
}
export interface ExportRow {
  id: string; report_key: string; format: 'csv' | 'xlsx' | 'pdf'; filters: Record<string, string>; requested_by: string | null;
  status: 'pending_approval' | 'approved' | 'refused' | 'downloaded'; created_at: string; downloaded_at: string | null; schedule_id: string | null;
}
export interface Schedule {
  id: string; report_key: string; format: string; cadence: 'weekly' | 'monthly'; recipients: string[]; next_run_on: string;
  status: 'pending_approval' | 'active' | 'paused' | 'refused'; created_by: string | null;
}
export const reportDefinitions = () => rpc<ReportDef[]>('report_definitions').then(d => d ?? []);
export const runReport = (tenant: string, key: string, from?: string, to?: string, engagement?: string | null) =>
  rpc<ReportResult>('run_report', { p_tenant: tenant, p_key: key, p_from: from || null, p_to: to || null, p_engagement: engagement || null });
export const requestExport = (tenant: string, key: string, format: string, filters: Record<string, string | null>) =>
  rpc<{ id: string; status: string }>('request_export', { p_tenant: tenant, p_key: key, p_format: format, p_filters: filters });
export const exportData = (id: string) => rpc<ReportResult & { format: 'csv' | 'xlsx' | 'pdf'; export_id: string }>('export_data', { p_export: id });
export const listExports = (tenant: string) =>
  rows<ExportRow>(gov.from('exports').select('*').eq('tenant_id', tenant).order('created_at', { ascending: false }).limit(50));
export const listSchedules = (tenant: string) =>
  rows<Schedule>(gov.from('report_schedules').select('*').eq('tenant_id', tenant).order('created_at', { ascending: false }));
export const scheduleReport = (tenant: string, key: string, format: string, cadence: string, recipients: string[]) =>
  rpc<string>('schedule_report', { p_tenant: tenant, p_key: key, p_format: format, p_cadence: cadence, p_recipients: recipients, p_first: null });
export const setScheduleStatus = (id: string, status: 'active' | 'paused') => rpc('set_schedule_status', { p_schedule: id, p_status: status });

const label = (k: string) => k.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const cell = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : String(v));
export const reportColumns = (r: ReportResult) => (r.rows[0] ? Object.keys(r.rows[0]) : []);

export function toCsv(r: ReportResult): string {
  const cols = reportColumns(r);
  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [cols.map(c => esc(label(c))).join(','), ...r.rows.map(row => cols.map(c => esc(cell(row[c]))).join(','))].join('\n');
}

/** SpreadsheetML 2003: opens in Excel and other spreadsheet apps without a library. */
export function toXls(r: ReportResult): string {
  const cols = reportColumns(r);
  const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const c = (v: unknown) => typeof v === 'number' ? `<Cell><Data ss:Type="Number">${v}</Data></Cell>` : `<Cell><Data ss:Type="String">${x(cell(v))}</Data></Cell>`;
  return `<?xml version="1.0"?>\n<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">`
    + `<Worksheet ss:Name="${x(r.name.slice(0, 31))}"><Table>`
    + `<Row>${cols.map(k => c(label(k))).join('')}</Row>`
    + r.rows.map(row => `<Row>${cols.map(k => c(row[k])).join('')}</Row>`).join('')
    + `</Table></Worksheet></Workbook>`;
}

export function printReport(r: ReportResult) {
  const cols = reportColumns(r);
  const x = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const w = window.open('', '_blank');
  if (!w) return;
  w.document.write(`<!doctype html><title>${x(r.name)}</title><style>body{font:13px system-ui;margin:24px}table{border-collapse:collapse;width:100%}`
    + `th,td{border:1px solid #ccc;padding:4px 6px;text-align:left}</style><h1>${x(r.name)}</h1><p>${r.from} to ${r.to}`
    + `${r.coverage?.pct != null ? ` · data coverage ${r.coverage.pct}%` : ''}</p><p><i>${x(r.formula)}</i></p><table><tr>${cols.map(k => `<th>${x(label(k))}</th>`).join('')}</tr>`
    + r.rows.map(row => `<tr>${cols.map(k => `<td>${x(cell(row[k]))}</td>`).join('')}</tr>`).join('') + '</table>');
  w.document.close();
  w.print();
}

export function download(r: ReportResult, format: 'csv' | 'xlsx' | 'pdf') {
  if (format === 'pdf') { printReport(r); return; }
  const body = format === 'csv' ? toCsv(r) : toXls(r);
  const blob = new Blob([body], { type: format === 'csv' ? 'text/csv' : 'application/vnd.ms-excel' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${r.key}-${r.from}-${r.to}.${format === 'csv' ? 'csv' : 'xls'}`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/* --------------------------------- Billing -------------------------------- */

export interface Plan { code: string; name: string; monthly_price: number | null; currency: string; suppliers_limit: number | null; ai_tokens: number; selectable: boolean; for_suppliers: boolean }
export interface Usage {
  plan: string; plan_name: string; status: 'trialing' | 'active' | 'past_due' | 'read_only' | 'cancelled'; billing_applies: boolean;
  trial_ends_on: string | null; period_end: string | null; cancel_at_period_end: boolean; cancelled_on: string | null; export_until: string | null;
  grace_until: string | null; read_only: boolean; read_only_reason: string | null; card_on_file: boolean;
  suppliers: { used: number; limit: number | null; ratio: number | null }; ai: { used: number; budget: number; ratio: number };
}
export const listPlans = () => rows<Plan>(gov.from('plans').select('*').order('sort'));
export const usageState = (tenant: string) => rpc<Usage>('usage_state', { p_tenant: tenant });
export const cancelSubscription = (tenant: string) => rpc<{ access_until: string; export_until: string }>('cancel_subscription', { p_tenant: tenant });
export const resumeSubscription = (tenant: string) => rpc('resume_subscription', { p_tenant: tenant });
/** Card checkout through the payment provider. Returns null when card payments are not set up yet. */
export async function startCheckout(tenant: string, plan: string): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke('gov-billing', { body: { action: 'checkout', tenant, plan, origin: window.location.origin } });
  if (error || !data?.url) return null;
  return data.url as string;
}
export async function openBillingPortal(tenant: string): Promise<string | null> {
  const { data, error } = await supabase.functions.invoke('gov-billing', { body: { action: 'portal', tenant, origin: window.location.origin } });
  if (error || !data?.url) return null;
  return data.url as string;
}

/* --------------------------------- Privacy -------------------------------- */

export interface SupportSession { id: string; staff_user: string; reason: string; starts_at: string; ends_at: string; revoked_at: string | null; granted_by: string }
export interface LegalHold { id: string; subject_user: string; reason: string; placed_at: string; released_at: string | null }
export interface DataRequest {
  id: string; ref: string; kind: 'access' | 'export' | 'erasure'; subject_email: string; subject_user: string | null; status: 'open' | 'completed' | 'refused';
  due_on: string; outcome: string | null; refused_reason: string | null; created_at: string; completed_at: string | null;
}
export const listSupportSessions = (tenant: string) =>
  rows<SupportSession>(gov.from('support_sessions').select('*').eq('tenant_id', tenant).order('created_at', { ascending: false }));
export const listSupportLog = (tenant: string) =>
  rows<{ id: number; session_id: string; what: string; at: string }>(gov.from('support_access_log').select('*').eq('tenant_id', tenant).order('at', { ascending: false }).limit(50));
export const grantSupport = (tenant: string, email: string, days: number, reason: string) =>
  rpc<string>('grant_support_session', { p_tenant: tenant, p_staff_email: email, p_days: days, p_reason: reason });
export const revokeSupport = (id: string) => rpc('revoke_support_session', { p_session: id });
export const listLegalHolds = (tenant: string) =>
  rows<LegalHold>(gov.from('legal_holds').select('*').eq('tenant_id', tenant).order('placed_at', { ascending: false }));
export const placeHold = (tenant: string, user: string, reason: string) => rpc('place_legal_hold', { p_tenant: tenant, p_user: user, p_reason: reason });
export const releaseHold = (id: string) => rpc('release_legal_hold', { p_hold: id });
export const listDataRequests = (tenant: string) =>
  rows<DataRequest>(gov.from('data_requests').select('*').eq('tenant_id', tenant).order('created_at', { ascending: false }));
export const createDataRequest = (tenant: string, kind: string, email: string) =>
  rpc<string>('create_data_request', { p_tenant: tenant, p_kind: kind, p_subject_email: email });
export const completeDataRequest = (id: string, note?: string) => rpc<'completed' | 'refused'>('complete_data_request', { p_request: id, p_note: note ?? null });
export const refuseDataRequest = (id: string, reason: string) => rpc('refuse_data_request', { p_request: id, p_reason: reason });
export const dataRequestExport = (id: string) => rpc<Record<string, unknown>>('data_request_export', { p_request: id });
export const mySupportSessions = () =>
  rpc<{ id: string; tenant_id: string; tenant: string; reason: string; ends_at: string; active: boolean }[]>('my_support_sessions').then(d => d ?? []);
export const supportOverview = (tenant: string) => rpc<Record<string, unknown>>('support_overview', { p_tenant: tenant });
export const platformRole = () => rpc<string | null>('platform_role');
