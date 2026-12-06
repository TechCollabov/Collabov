import { gov } from '../workspace';
import { fail } from './api';

/* Support desk (tagged requests with response targets) and the status page. */

export type SupportType = 'bug' | 'question' | 'request';
export type Severity = 'S1' | 'S2' | 'S3' | 'S4';

export const SEVERITIES: { value: Severity; label: string; hint: string }[] = [
  { value: 'S1', label: 'Critical', hint: 'Service down, data exposed, or approvals not working. First reply within 1 business hour.' },
  { value: 'S2', label: 'High', hint: 'A core feature is broken for your organisation, with no workaround. Within 4 business hours.' },
  { value: 'S3', label: 'Normal', hint: 'Something is wrong but there is a workaround. Within 1 business day.' },
  { value: 'S4', label: 'Question', hint: 'How-to, feedback or an idea. Within 3 business days.' },
];
export const TYPES: { value: SupportType; label: string }[] = [
  { value: 'bug', label: 'Something is not working' },
  { value: 'question', label: 'A question' },
  { value: 'request', label: 'A feature request or idea' },
];

export interface SupportModule { code: string; name: string }

/** Guesses the module from the screen someone was on, so most requests need no extra choice. */
const MODULE_BY_PATH: [RegExp, string][] = [
  [/^\/app\/?$/, 'M00'], [/^\/app\/(start|settings\/(people|organisation))/, 'M01'], [/^\/app\/demands/, 'M02'], [/^\/app\/compass/, 'M03'],
  [/^\/app\/(directory|suppliers)/, 'M04'], [/^\/app\/sourcing/, 'M06'], [/^\/app\/contracts/, 'M09'], [/^\/app\/onboarding/, 'M10'],
  [/^\/app\/engagements\/[^/]+\/mobilisation/, 'M11'], [/^\/app\/engagements\/[^/]+\/(evidence|acceptance)/, 'M14'],
  [/^\/app\/engagements\/[^/]+\/service-levels/, 'M16'], [/^\/app\/engagements\/[^/]+\/governance/, 'M13'], [/^\/app\/engagements/, 'M12'],
  [/^\/app\/(exceptions|governance)/, 'M13'], [/^\/app\/changes/, 'M15'], [/^\/app\/invoices/, 'M17'], [/^\/app\/spend/, 'M18'],
  [/^\/app\/risks|^\/app\/incidents/, 'M19'], [/^\/app\/compliance/, 'M20'], [/^\/app\/disputes/, 'M21'], [/^\/app\/(key-dates|renewals)/, 'M22'],
  [/^\/app\/exit/, 'M23'], [/^\/app\/messages/, 'M25'], [/^\/app\/documents/, 'M26'], [/^\/app\/reports/, 'M27'], [/^\/app\/approvals/, 'M28'],
  [/^\/app\/(integrations|settings\/integrations)/, 'M29'], [/^\/app\/(billing|settings\/billing)/, 'M30'], [/^\/app\/settings/, 'M31'],
];
export function guessModule(path: string | null | undefined): string {
  if (!path) return 'M00';
  return MODULE_BY_PATH.find(([re]) => re.test(path))?.[1] ?? 'M00';
}

const LAST_SCREEN = 'gv.lastScreen';
export function rememberScreen(path: string) {
  if (path.startsWith('/app/help')) return;
  try { sessionStorage.setItem(LAST_SCREEN, path); } catch { /* ignore */ }
}
export function lastScreen(): string | null {
  try { return sessionStorage.getItem(LAST_SCREEN); } catch { return null; }
}

export async function listModules(): Promise<SupportModule[]> {
  const { data, error } = await gov.from('support_modules').select('code, name').order('code');
  if (error) fail(error);
  return data as SupportModule[];
}

export interface SupportRequestInput {
  tenant: string | null; module: string; type: SupportType; severity: Severity; subject: string; body: string; screen: string | null;
}
export async function submitSupportRequest(i: SupportRequestInput): Promise<{ ref: string; response_due: string }> {
  const { data, error } = await gov.rpc('submit_support_request', {
    p_tenant: i.tenant, p_module: i.module, p_type: i.type, p_severity: i.severity, p_subject: i.subject, p_body: i.body, p_screen: i.screen,
  });
  if (error) fail(error);
  return data as { ref: string; response_due: string };
}

export interface Reply { from_staff: boolean; body: string; at: string }
export interface MyRequest {
  id: string; ref: string; module: string; type: SupportType; severity: Severity; subject: string; status: 'open' | 'answered' | 'closed';
  created_at: string; response_due: string; first_response_at: string | null; replies: Reply[];
}
export async function mySupportRequests(): Promise<MyRequest[]> {
  const { data, error } = await gov.rpc('my_support_requests');
  if (error) fail(error);
  return (data ?? []) as MyRequest[];
}
export async function addToSupportRequest(ticket: string, body: string) {
  const { error } = await gov.rpc('add_to_support_request', { p_ticket: ticket, p_body: body });
  if (error) fail(error);
}

export interface QueueItem extends MyRequest { organisation: string | null; email: string; module_name: string; body: string; screen: string | null; overdue: boolean }
export async function supportQueue(status: 'open' | 'answered' | 'closed' | null): Promise<QueueItem[]> {
  const { data, error } = await gov.rpc('support_queue', { p_status: status });
  if (error) fail(error);
  return (data ?? []) as QueueItem[];
}
export async function answerSupportRequest(ticket: string, body: string, close: boolean, module?: string, type?: SupportType) {
  const { error } = await gov.rpc('answer_support_request', { p_ticket: ticket, p_body: body, p_close: close, p_module: module ?? null, p_type: type ?? null });
  if (error) fail(error);
}
export interface TagRow { module: string; module_name: string; type: SupportType; requests: number; open: number; met_target: number }
export async function supportTagSummary(days = 7): Promise<TagRow[]> {
  const { data, error } = await gov.rpc('support_tag_summary', { p_days: days });
  if (error) fail(error);
  return (data ?? []) as TagRow[];
}

/* ---------- Status page ---------- */

export type IncidentSeverity = 'critical' | 'major' | 'minor' | 'maintenance';
export interface StatusUpdate { status: string; message: string; at: string }
export interface Incident {
  id: string; severity: IncidentSeverity; title: string; components?: string[]; status?: string; started_at: string;
  scheduled_for?: string | null; resolved_at?: string | null; report_url?: string | null; updates: StatusUpdate[] | null;
}
export interface StatusOverview { checked_at: string; service: 'ok' | 'degraded' | 'down' | string; active: Incident[]; recent: Incident[] }

export async function statusOverview(): Promise<StatusOverview> {
  const { data, error } = await gov.rpc('status_overview');
  if (error) fail(error);
  return data as StatusOverview;
}
export async function postIncident(severity: IncidentSeverity, title: string, message: string, components: string[], scheduledFor: string | null) {
  const { data, error } = await gov.rpc('post_status_incident', {
    p_severity: severity, p_title: title, p_message: message, p_components: components, p_scheduled_for: scheduledFor,
  });
  if (error) fail(error);
  return data as string;
}
export async function updateIncident(id: string, status: string, message: string) {
  const { error } = await gov.rpc('update_status_incident', { p_incident: id, p_status: status, p_message: message });
  if (error) fail(error);
}
export async function publishIncidentReport(id: string, url: string) {
  const { error } = await gov.rpc('publish_incident_report', { p_incident: id, p_url: url });
  if (error) fail(error);
}
export interface ReportDue { id: string; severity: string; title: string; resolved_at: string; report_due: string; overdue: boolean }
export async function incidentReportsDue(): Promise<ReportDue[]> {
  const { data, error } = await gov.rpc('incident_reports_due');
  if (error) fail(error);
  return (data ?? []) as ReportDue[];
}
