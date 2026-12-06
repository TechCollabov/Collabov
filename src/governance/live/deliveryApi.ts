import { gov } from '../workspace';
import { fail } from './api';

/* Running the engagement (P1.11 to P1.16): work, evidence, acceptance,
 * service levels, governance, risks, team and time. Status changes go
 * through database functions; these are thin wrappers. */

const rpc = async <T = unknown>(fn: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await gov.rpc(fn, args);
  if (error) fail(error);
  return data as T;
};
async function rows<T>(q: PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const { data, error } = await q;
  if (error) fail(error as never);
  return (data ?? []) as T[];
}

export type Side = 'customer' | 'supplier';
export type Health = 'green' | 'amber' | 'red' | 'unknown';
export const engagementHealth = (engagement: string) => rpc<Health | null>('engagement_health', { p_engagement: engagement });
export const HEALTH_LABEL: Record<Health, string> = { green: 'On track', amber: 'Needs attention', red: 'At risk', unknown: 'Health unknown' };
export const HEALTH_TONE: Record<Health, 'good' | 'warn' | 'bad' | 'neutral'> = { green: 'good', amber: 'warn', red: 'bad', unknown: 'neutral' };

/* ------------------------------- Work items ------------------------------- */

export type WorkStatus = 'planned' | 'in_progress' | 'blocked' | 'evidence_due' | 'review_required' | 'completed' | 'accepted' | 'rejected_corrective';
export const WORK_STATUS: Record<WorkStatus, string> = {
  planned: 'Planned', in_progress: 'In progress', blocked: 'Blocked', evidence_due: 'Evidence due', review_required: 'Review required',
  completed: 'Completed', accepted: 'Accepted', rejected_corrective: 'Corrective action',
};
export const WORK_TONE: Record<WorkStatus, 'neutral' | 'accent' | 'warn' | 'bad' | 'good'> = {
  planned: 'neutral', in_progress: 'accent', blocked: 'bad', evidence_due: 'warn', review_required: 'warn', completed: 'good', accepted: 'good', rejected_corrective: 'bad',
};
export interface WorkItem {
  id: string; tenant_id: string; engagement_id: string; ref: string; title: string; description: string; owner_user: string | null; owner_side: Side;
  due_date: string | null; priority: 'low' | 'medium' | 'high' | 'critical'; status: WorkStatus; sow_line_id: string | null; obligation_id: string | null;
  evidence_required: boolean; blocked_reason: string | null; rejection_reason: string | null; corrective_due: string | null; jira_key: string | null;
  jira_status: string | null; entered_by_customer: boolean; created_side: Side; created_at: string; completed_at: string | null; accepted_at: string | null;
}
export const listWorkItems = (engagement: string) =>
  rows<WorkItem>(gov.from('work_items').select('*').eq('engagement_id', engagement).order('created_at', { ascending: true }));
export async function addWorkItem(tenant: string, engagement: string, w: { title: string; description?: string; owner_user?: string | null; due_date?: string | null; priority?: string; sow_line_id?: string | null; evidence_required?: boolean }) {
  const { error } = await gov.from('work_items').insert({ tenant_id: tenant, engagement_id: engagement, ...w });
  if (error) fail(error);
}
export async function updateWorkItem(id: string, p: Partial<Pick<WorkItem, 'title' | 'description' | 'owner_user' | 'due_date' | 'priority' | 'jira_key' | 'jira_status'>>) {
  const { error } = await gov.from('work_items').update(p).eq('id', id);
  if (error) fail(error);
}
export const moveWorkItem = (id: string, to: WorkStatus, reason?: string | null, correctiveDue?: string | null) =>
  rpc<WorkItem>('move_work_item', { p_item: id, p_to: to, p_reason: reason ?? null, p_corrective_due: correctiveDue ?? null });
export const bulkComplete = (ids: string[]) => rpc<number>('bulk_complete_work_items', { p_items: ids });
export const lineInBaseline = (id: string) => rpc<boolean>('work_item_line_in_baseline', { p_item: id });
export interface WorkComment { id: string; work_item_id: string; body: string; author: string; author_side: Side; created_at: string }
export const listComments = (item: string) =>
  rows<WorkComment>(gov.from('work_item_comments').select('*').eq('work_item_id', item).order('created_at'));
export async function addComment(item: string, body: string) {
  const { error } = await gov.from('work_item_comments').insert({ work_item_id: item, body });
  if (error) fail(error);
}

/* -------------------------------- Evidence -------------------------------- */

export type ReviewStatus = 'submitted' | 'accepted' | 'insufficient' | 'rejected';
export const REVIEW_LABEL: Record<ReviewStatus, string> = { submitted: 'Waiting for review', accepted: 'Accepted as evidence', insufficient: 'Insufficient', rejected: 'Rejected' };
export const REVIEW_TONE: Record<ReviewStatus, 'warn' | 'good' | 'bad'> = { submitted: 'warn', accepted: 'good', insufficient: 'bad', rejected: 'bad' };
export const EVIDENCE_TYPE: Record<string, string> = {
  document: 'Document', test_report: 'Test report', screenshot: 'Screenshot', log: 'Log', service_report: 'Service report', sign_off: 'Sign-off', jira_issue: 'Jira issue', other: 'Other',
};
export interface Evidence {
  id: string; engagement_id: string; sow_version_id: string | null; sow_line_id: string | null; obligation_id: string | null; work_item_id: string | null;
  request_id: string | null; title: string; evidence_type: string; source: 'native' | 'upload' | 'jira' | 'message'; source_ref: string | null;
  document_id: string | null; file_hash: string | null; derivation: string; visibility: 'internal' | 'shared'; period_start: string | null; period_end: string | null;
  note: string; submitted_by: string; submitted_side: Side; captured_at: string; review_status: ReviewStatus; reviewed_by: string | null; reviewed_at: string | null;
  review_note: string | null; source_changed: boolean; inaccessible: boolean; conflicting: boolean; conflict_with: string | null; ai_summary: string | null;
}
export const evidenceStale = (e: Evidence) => e.source_changed || (!!e.period_start && e.captured_at.slice(0, 10) < e.period_start);
export const listEvidence = (engagement: string) =>
  rows<Evidence>(gov.from('evidence').select('*').eq('engagement_id', engagement).order('captured_at', { ascending: false }));
export async function addEvidence(tenant: string, engagement: string, e: {
  title: string; evidence_type: string; source: string; source_ref?: string | null; document_id?: string | null; work_item_id?: string | null;
  sow_line_id?: string | null; request_id?: string | null; visibility?: 'internal' | 'shared'; note?: string; period_start?: string | null; period_end?: string | null;
}) {
  const { error } = await gov.from('evidence').insert({ tenant_id: tenant, engagement_id: engagement, ...e });
  if (error) fail(error);
}
export const reviewEvidence = (id: string, decision: 'accepted' | 'insufficient' | 'rejected', note: string | null) =>
  rpc('review_evidence', { p_evidence: id, p_decision: decision, p_note: note });
export const relinkEvidence = (id: string, line: string | null, item: string | null, note: string | null) =>
  rpc('relink_evidence', { p_evidence: id, p_sow_line: line, p_work_item: item, p_obligation: null, p_note: note });
export const markConflict = (a: string, b: string) => rpc('mark_evidence_conflict', { p_evidence: a, p_other: b });
export const resolveConflict = (valid: string, note: string) => rpc('resolve_evidence_conflict', { p_valid: valid, p_note: note });

export interface EvidenceRequest { id: string; engagement_id: string; sow_line_id: string | null; work_item_id: string | null; description: string; evidence_type: string; due_date: string; status: 'open' | 'fulfilled' | 'cancelled'; created_at: string }
export const listEvidenceRequests = (engagement: string) =>
  rows<EvidenceRequest>(gov.from('evidence_requests').select('*').eq('engagement_id', engagement).order('due_date'));
export async function requestEvidence(tenant: string, engagement: string, r: { description: string; evidence_type: string; due_date: string; sow_line_id?: string | null; work_item_id?: string | null }) {
  const { error } = await gov.from('evidence_requests').insert({ tenant_id: tenant, engagement_id: engagement, ...r });
  if (error) fail(error);
}
export async function cancelEvidenceRequest(id: string) {
  const { error } = await gov.from('evidence_requests').update({ status: 'cancelled' }).eq('id', id);
  if (error) fail(error);
}

/* ------------------------------- Acceptance ------------------------------- */

export type AcceptanceStatus = 'submitted' | 'accepted' | 'conditionally_accepted' | 'rejected' | 'deemed' | 'withdrawn';
export const ACCEPTANCE_LABEL: Record<AcceptanceStatus, string> = {
  submitted: 'Waiting for decision', accepted: 'Accepted', conditionally_accepted: 'Conditionally accepted', rejected: 'Rejected', deemed: 'Deemed accepted', withdrawn: 'Withdrawn',
};
export const ACCEPTANCE_TONE: Record<AcceptanceStatus, 'warn' | 'good' | 'bad' | 'neutral'> = {
  submitted: 'warn', accepted: 'good', conditionally_accepted: 'good', rejected: 'bad', deemed: 'good', withdrawn: 'neutral',
};
export interface Acceptance {
  id: string; engagement_id: string; sow_version_id: string; sow_line_id: string; cycle: number; status: AcceptanceStatus; note: string;
  submitted_by: string; submitted_side: Side; submitted_on: string; deemed_on: string | null; decided_by: string | null; decided_at: string | null;
  decision_note: string | null; conditions: string | null; condition_due: string | null; issue_exception_id: string | null;
}
export const listAcceptance = (engagement: string) =>
  rows<Acceptance>(gov.from('acceptance_submissions').select('*').eq('engagement_id', engagement).order('created_at', { ascending: false }));
/** The customer's own note on a decision; never shared with the supplier (supplier-side test 4). */
export interface InternalNote { id: string; submission_id: string; note: string; created_by: string; created_at: string }
export const listInternalNotes = (submissions: string[]) => submissions.length === 0 ? Promise.resolve([] as InternalNote[])
  : rows<InternalNote>(gov.from('acceptance_internal_notes').select('*').in('submission_id', submissions).order('created_at'));
export const addInternalNote = async (submission: string, note: string) => {
  const { error } = await gov.from('acceptance_internal_notes').insert({ submission_id: submission, note });
  if (error) fail(error);
};
export const submitAcceptance = (line: string, note: string | null) => rpc<string>('submit_acceptance', { p_line: line, p_note: note });
export const decideAcceptance = (id: string, decision: 'accepted' | 'conditionally_accepted' | 'rejected', note: string | null, conditions?: string | null, due?: string | null) =>
  rpc('decide_acceptance', { p_submission: id, p_decision: decision, p_note: note, p_conditions: conditions ?? null, p_condition_due: due ?? null });
export const withdrawAcceptance = (id: string) => rpc('withdraw_acceptance', { p_submission: id });
export const confirmDeemed = (engagement: string, days: number | null) => rpc('confirm_deemed_acceptance', { p_engagement: engagement, p_days: days });

/* ------------------------------ Service levels ------------------------------ */

export interface SlaDefinition {
  id: string; engagement_id: string; metric_key: string; name: string; pattern: 'availability' | 'response_time' | 'resolution_time' | 'count' | 'other';
  target: number; unit: string; direction: 'at_least' | 'at_most'; measurement_window: 'monthly' | 'quarterly'; time_zone: string; priority: string | null;
  exclusions: string[]; data_source: string; active: boolean;
}
export const SLA_PATTERN: Record<SlaDefinition['pattern'], string> = {
  availability: 'Availability %', response_time: 'Response-time attainment %', resolution_time: 'Resolution-time attainment %', count: 'Count', other: 'Other (not calculable yet)',
};
export const listSlas = (engagement: string) => rows<SlaDefinition>(gov.from('sla_definitions').select('*').eq('engagement_id', engagement).order('name'));
export async function addSla(tenant: string, engagement: string, d: Pick<SlaDefinition, 'metric_key' | 'name' | 'pattern' | 'target' | 'unit' | 'direction' | 'measurement_window' | 'exclusions'>) {
  const { error } = await gov.from('sla_definitions').insert({ tenant_id: tenant, engagement_id: engagement, ...d });
  if (error) fail(error);
}
export async function setSlaActive(id: string, active: boolean) {
  const { error } = await gov.from('sla_definitions').update({ active }).eq('id', id);
  if (error) fail(error);
}
export type Outcome = 'met' | 'breached' | 'not_calculable' | 'not_supported' | 'interim' | 'disputed';
export const OUTCOME_LABEL: Record<Outcome, string> = { met: 'Met', breached: 'Missed', not_calculable: 'Not calculable', not_supported: 'Not calculable in this release', interim: 'Interim', disputed: 'Disputed' };
export const OUTCOME_TONE: Record<Outcome, 'good' | 'bad' | 'neutral' | 'warn'> = { met: 'good', breached: 'bad', not_calculable: 'neutral', not_supported: 'neutral', interim: 'neutral', disputed: 'warn' };
export interface Measurement { id: string; definition_id: string; period_start: string; period_end: string; calc_version: string; result: number | null; data_complete: boolean; outcome: Outcome; explanation: string; calculated_at: string }
export const listMeasurements = (engagement: string) =>
  rows<Measurement>(gov.from('sla_measurements').select('*').eq('engagement_id', engagement).order('period_start', { ascending: false }).limit(120));
export interface ServiceReport { id: string; period_start: string; uploaded_side: Side; on_behalf: boolean; status: 'current' | 'superseded' | 'disputed'; late: boolean; submitted_at: string }
export const listReports = (engagement: string) =>
  rows<ServiceReport>(gov.from('service_reports').select('id, period_start, uploaded_side, on_behalf, status, late, submitted_at').eq('engagement_id', engagement).order('period_start', { ascending: false }));
export interface ReportRow { metric_key: string; value?: number | null; numerator?: number | null; denominator?: number | null; exclusions?: Record<string, number>; period_start?: string; period_end?: string }
export const submitReport = (engagement: string, period: string, rowsIn: ReportRow[]) =>
  rpc<string>('submit_service_report', { p_engagement: engagement, p_period: period, p_rows: rowsIn, p_document: null });
export interface ReportIssue { row: number | null; metric_key?: string; field?: string; message: string }
/** Row-level check before anything is stored (supplier-side test 2). */
export const validateReport = (engagement: string, period: string, rowsIn: ReportRow[]) =>
  rpc<{ errors: ReportIssue[]; warnings: ReportIssue[] }>('validate_service_report', { p_engagement: engagement, p_period: period, p_rows: rowsIn });
export const resolveDispute = (report: string, note: string) => rpc('resolve_report_dispute', { p_report: report, p_note: note });
export const recalculate = (engagement: string, period: string) => rpc<number>('recalculate_sla', { p_engagement: engagement, p_period: period });

/** Template v1 CSV: metric_key, period (YYYY-MM), value, numerator, denominator, exclusions (key=amount;key=amount). */
export const REPORT_TEMPLATE = 'metric_key,period,value,numerator,denominator,exclusions\navailability,2026-11,,43170,43200,planned_maintenance=30\n';
export function parseReportCsv(text: string, period: string): { rows: ReportRow[]; errors: string[] } {
  const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const errors: string[] = [];
  const out: ReportRow[] = [];
  if (lines.length < 2) return { rows: [], errors: ['The file has no rows.'] };
  const head = lines[0].split(',').map(h => h.trim().toLowerCase());
  const col = (n: string) => head.indexOf(n);
  if (col('metric_key') < 0) return { rows: [], errors: ['The first line must be the template header (metric_key, period, value, numerator, denominator, exclusions).'] };
  const num = (s: string | undefined) => (s === undefined || s.trim() === '' ? null : Number(s));
  lines.slice(1).forEach((l, i) => {
    const c = l.split(',');
    const p = col('period') >= 0 ? (c[col('period')] ?? '').trim() : '';
    if (p && p !== period.slice(0, 7)) errors.push(`Row ${i + 1}: one period per row (${period.slice(0, 7)})`);
    const ex: Record<string, number> = {};
    const exText = col('exclusions') >= 0 ? (c[col('exclusions')] ?? '') : '';
    exText.split(';').map(x => x.trim()).filter(Boolean).forEach(x => { const [k, v] = x.split('='); if (k && v && !isNaN(Number(v))) ex[k.trim()] = Number(v); });
    const r: ReportRow = {
      metric_key: (c[col('metric_key')] ?? '').trim(), value: num(c[col('value')]), numerator: num(c[col('numerator')]), denominator: num(c[col('denominator')]), exclusions: ex,
    };
    if ([r.value, r.numerator, r.denominator].some(v => v !== null && v !== undefined && isNaN(v))) errors.push(`Row ${i + 1}: figures must be numbers`);
    out.push(r);
  });
  return { rows: out, errors };
}

/* -------------------------------- Governance -------------------------------- */

export interface Meeting {
  id: string; engagement_id: string; kind: 'monthly_service_review' | 'quarterly_business_review' | 'ad_hoc'; scheduled_for: string; window_end: string;
  status: 'scheduled' | 'held' | 'cancelled'; pack_status: 'not_started' | 'draft' | 'approved'; pack: Record<string, unknown> | null; notes: string;
  minutes: string | null; minutes_status: 'none' | 'draft' | 'approved'; minutes_approved_at: string | null; shared_with_supplier: boolean; rescheduled_from: string | null;
}
export const MEETING_KIND: Record<Meeting['kind'], string> = { monthly_service_review: 'Monthly service review', quarterly_business_review: 'Quarterly business review', ad_hoc: 'Meeting' };
export const listMeetings = (engagement: string) => rows<Meeting>(gov.from('governance_meetings').select('*').eq('engagement_id', engagement).order('scheduled_for'));
export const scheduleGovernance = (engagement: string, months = 3) => rpc<number>('schedule_governance', { p_engagement: engagement, p_months: months, p_from: null });
export const meetingAction = (id: string, action: 'draft_pack' | 'approve_pack' | 'held' | 'approve_minutes' | 'reschedule' | 'cancel', date?: string | null, note?: string | null) =>
  rpc<Meeting>('meeting_action', { p_meeting: id, p_action: action, p_date: date ?? null, p_note: note ?? null });
export async function saveMinutes(id: string, minutes: string) {
  const { error } = await gov.from('governance_meetings').update({ minutes }).eq('id', id);
  if (error) fail(error);
}
export interface SupplierMeeting { id: string; kind: Meeting['kind']; scheduled_for: string; status: string; minutes: string | null; minutes_approved_at: string | null }
export const supplierMeetings = (engagement: string) => rpc<SupplierMeeting[]>('supplier_meetings', { p_engagement: engagement }).then(d => d ?? []);
export interface GovAction { id: string; engagement_id: string; meeting_id: string | null; title: string; owner_user: string | null; owner_side: Side; due_date: string | null; status: 'open' | 'done'; shared: boolean }
export const listGovActions = (engagement: string) => rows<GovAction>(gov.from('governance_actions').select('*').eq('engagement_id', engagement).order('due_date'));
export async function addGovAction(tenant: string, engagement: string, a: { title: string; meeting_id?: string | null; owner_side: Side; owner_user?: string | null; due_date?: string | null }) {
  const { error } = await gov.from('governance_actions').insert({ tenant_id: tenant, engagement_id: engagement, ...a });
  if (error) fail(error);
}
export const completeGovAction = (id: string, done: boolean) => rpc('complete_governance_action', { p_action: id, p_done: done });

/* ----------------------------------- Risks ----------------------------------- */

export type Band = 'low' | 'moderate' | 'high' | 'critical' | 'unrated';
export const BAND_TONE: Record<Band, 'neutral' | 'warn' | 'bad'> = { low: 'neutral', moderate: 'warn', high: 'bad', critical: 'bad', unrated: 'neutral' };
export interface Risk {
  id: string; tenant_id: string; ref: string; supplier_id: string | null; engagement_id: string | null; title: string; description: string;
  likelihood: number | null; impact: number | null; score: number | null; band: Band; owner_user: string | null; mitigation: string; review_date: string;
  status: 'open' | 'accepted' | 'closed'; source_event_id: string | null; created_at: string;
  supplier?: { name: string } | null; engagement?: { ref: string; title: string } | null;
}
export const listRisks = (tenant: string, filter: { engagement?: string; supplier?: string } = {}) => {
  let q = gov.from('risks').select('*, supplier:suppliers(name), engagement:engagements(ref, title)').eq('tenant_id', tenant);
  if (filter.engagement) q = q.eq('engagement_id', filter.engagement);
  if (filter.supplier) q = q.eq('supplier_id', filter.supplier);
  return rows<Risk>(q.order('status').order('score', { ascending: false, nullsFirst: false }));
};
export async function saveRisk(tenant: string, id: string | null, r: Partial<Pick<Risk, 'supplier_id' | 'engagement_id' | 'title' | 'description' | 'likelihood' | 'impact' | 'owner_user' | 'mitigation' | 'review_date' | 'status'>>) {
  const { error } = id ? await gov.from('risks').update(r).eq('id', id) : await gov.from('risks').insert({ tenant_id: tenant, ...r });
  if (error) fail(error);
}
export function bandOf(l: number | null, i: number | null): Band {
  if (!l || !i) return 'unrated';
  const s = l * i;
  return s <= 4 ? 'low' : s <= 9 ? 'moderate' : s <= 16 ? 'high' : 'critical';
}

export interface SupplierEvent {
  id: string; supplier_id: string; event_type: string; event_date: string; source: 'screening' | 'manual'; title: string; detail: string;
  suggested_severity: string | null; severity: string | null; status: 'pending_review' | 'confirmed' | 'not_a_match' | 'dismissed'; report_count: number;
  decision_note: string | null; risk_id: string | null; created_at: string; supplier?: { name: string } | null;
}
export const EVENT_TYPE: Record<string, string> = {
  sanctions: 'Sanctions', pep: 'Politically exposed person', insolvency_rumour: 'Insolvency rumour', security_incident: 'Security incident', adverse_news: 'Adverse news', other: 'Other',
};
export const listSupplierEvents = (tenant: string) =>
  rows<SupplierEvent>(gov.from('supplier_events').select('*, supplier:suppliers(name)').eq('tenant_id', tenant).order('created_at', { ascending: false }));
export const recordSupplierEvent = (supplier: string, type: string, date: string, title: string, detail: string, severity: string | null) =>
  rpc<string>('record_supplier_event', { p_supplier: supplier, p_type: type, p_date: date, p_title: title, p_detail: detail, p_source: 'manual', p_suggested: severity, p_engagements: [] });
export const decideSupplierEvent = (id: string, decision: 'confirmed' | 'not_a_match' | 'dismissed', severity: string | null, note: string | null) =>
  rpc('decide_supplier_event', { p_event: id, p_decision: decision, p_severity: severity, p_note: note });

/* ------------------------------- Team and time ------------------------------- */

export interface Assignment {
  id: string; engagement_id: string; person_name: string; person_email: string | null; user_id: string | null; role: string; sow_line_id: string | null;
  rate: number | null; rate_unit: 'hour' | 'day'; location: string | null; start_date: string; end_date: string | null; key_personnel: boolean;
  booked_hours_per_week: number | null; status: 'pending_approval' | 'active' | 'ended' | 'rejected'; created_side: Side;
}
export const listAssignments = (engagement: string) => rows<Assignment>(gov.from('assignments').select('*').eq('engagement_id', engagement).order('person_name'));
export async function addAssignment(tenant: string, engagement: string, a: Partial<Assignment>) {
  const { error } = await gov.from('assignments').insert({ tenant_id: tenant, engagement_id: engagement, ...a });
  if (error) fail(error);
}
export async function endAssignment(id: string, end: string) {
  const { error } = await gov.from('assignments').update({ status: 'ended', end_date: end }).eq('id', id);
  if (error) fail(error);
}
export const changeRate = (id: string, rate: number, from: string) => rpc('change_assignment_rate', { p_assignment: id, p_rate: rate, p_from: from });
export interface Capacity { assignment_id: string; person_name: string; role: string; booked_hours: number; used_hours: number; absence_days: number }
export const teamCapacity = (engagement: string) => rpc<Capacity[]>('team_capacity', { p_engagement: engagement }).then(d => d ?? []);

export type TimesheetStatus = 'draft' | 'submitted' | 'approved' | 'rejected' | 'superseded';
export interface Timesheet {
  id: string; engagement_id: string; assignment_id: string; period_kind: 'weekly' | 'monthly'; period_start: string; period_end: string; status: TimesheetStatus;
  corrects_id: string | null; submitted_by: string | null; submitted_at: string | null; approved_by: string | null; decision_note: string | null; late: boolean; created_at: string;
}
export interface TimeEntry { id: string; timesheet_id: string; work_date: string; hours: number; absence_reason: string | null; note: string | null }
export const listTimesheets = (engagement: string) =>
  rows<Timesheet>(gov.from('timesheets').select('*').eq('engagement_id', engagement).order('period_start', { ascending: false }).limit(200));
export const listEntries = (timesheet: string) => rows<TimeEntry>(gov.from('timesheet_entries').select('*').eq('timesheet_id', timesheet).order('work_date'));
export async function newTimesheet(tenant: string, engagement: string, assignment: string, kind: 'weekly' | 'monthly', start: string): Promise<string> {
  const { data, error } = await gov.from('timesheets').insert({ tenant_id: tenant, engagement_id: engagement, assignment_id: assignment, period_kind: kind, period_start: start }).select('id').single();
  if (error) fail(error);
  return (data as { id: string }).id;
}
export async function saveEntry(timesheet: string, day: string, hours: number, absence: string | null, existing?: string) {
  const { error } = existing
    ? (hours === 0 && !absence ? await gov.from('timesheet_entries').delete().eq('id', existing)
      : await gov.from('timesheet_entries').update({ hours, absence_reason: absence }).eq('id', existing))
    : await gov.from('timesheet_entries').insert({ timesheet_id: timesheet, work_date: day, hours, absence_reason: absence });
  if (error) fail(error);
}
export const submitTimesheet = (id: string) => rpc('submit_timesheet', { p_timesheet: id });
export const decideTimesheet = (id: string, decision: 'approved' | 'rejected', note: string | null) => rpc('decide_timesheet', { p_timesheet: id, p_decision: decision, p_note: note });
export const correctTimesheet = (id: string) => rpc<string>('correct_timesheet', { p_timesheet: id });
export const timesheetValue = (id: string) => rpc<number>('timesheet_value', { p_timesheet: id });
export const isLocked = (t: Timesheet, today = new Date()) => {
  if (t.corrects_id) return false;
  let d = new Date(`${t.period_end}T00:00:00`); let n = 0;
  while (n < 5) { d = new Date(d.getTime() + 86400000); const w = d.getDay(); if (w !== 0 && w !== 6) n++; }
  const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  return t0 >= d;
};

/* ------------------------------- Attention ------------------------------- */

export interface AttentionItem { kind: string; ref: string | null; title: string; due: string | null; link: string }
export const myAttention = (tenant: string) => rpc<AttentionItem[]>('my_attention', { p_tenant: tenant }).then(d => d ?? []);
