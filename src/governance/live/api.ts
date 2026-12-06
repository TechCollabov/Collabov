import { useCallback, useEffect, useRef, useState } from 'react';
import { gov, type MemberRole } from '../workspace';

/* Shared data access for the live workspace screens. Row-level security in the
 * gov schema scopes every read and write to the caller's organisation; status
 * changes go through database functions so the rules hold for every client. */

export class LiveError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

export function fail(error: { message?: string; code?: string } | null | undefined): never {
  throw new LiveError(error?.message || 'Something went wrong. Try again.', error?.code);
}

/** Load data for a screen; reload() refetches, and stale responses are dropped. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const run = useCallback(fn, deps);
  const reload = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const v = await run();
      if (n === seq.current) { setData(v); setError(''); }
    } catch (e) {
      if (n === seq.current) setError(e instanceof Error ? e.message : 'Could not load this page');
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [run]);
  useEffect(() => { void reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

export const ROLE_LABEL: Record<MemberRole, string> = {
  org_admin: 'Org admin',
  vendor_lead: 'Vendor lead',
  contract_manager: 'Contract manager',
  legal: 'Legal',
  finance: 'Finance',
  risk_compliance: 'Risk and compliance',
  engagement_owner: 'Engagement owner',
  procurement: 'Procurement',
  viewer: 'Viewer',
};
export const ROLES = Object.keys(ROLE_LABEL) as MemberRole[];
/** In a supplier organisation org admin is the supplier admin and engagement owner the delivery lead. */
export const SUPPLIER_ROLE_LABEL: Partial<Record<MemberRole, string>> = { org_admin: 'Supplier admin', engagement_owner: 'Delivery lead', viewer: 'Viewer' };
export const rolesFor = (kind: string): MemberRole[] => (kind === 'supplier' ? ['org_admin', 'engagement_owner', 'viewer'] : ROLES);
export const roleName = (kind: string, r: MemberRole) => (kind === 'supplier' ? SUPPLIER_ROLE_LABEL[r] : undefined) ?? ROLE_LABEL[r];
export const roleLabel = (r: string) => ROLE_LABEL[r as MemberRole] ?? r.replace(/_/g, ' ');

export const fmtDate = (d: string | null | undefined) =>
  d ? new Date(d.length === 10 ? `${d}T12:00:00` : d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';
export const fmtDateTime = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
export const money = (n: number | null | undefined, currency = 'GBP') =>
  n == null ? '—' : new Intl.NumberFormat('en-GB', { style: 'currency', currency, maximumFractionDigits: n % 1 ? 2 : 0 }).format(n);
export const daysFromToday = (d: string) => {
  const t = new Date(); t.setHours(12, 0, 0, 0);
  return Math.round((new Date(`${d.slice(0, 10)}T12:00:00`).getTime() - t.getTime()) / 86400000);
};
export const ago = (d: string) => {
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
};

/* ----------------------------- People ----------------------------- */

export interface Member { user_id: string; email: string; full_name: string; roles: MemberRole[]; joined_at: string }
export interface Invitation { id: string; email: string; role: MemberRole; created_at: string; expires_at: string; accepted_at: string | null; revoked_at: string | null; invited_by: string }

export async function listMembers(tenant: string): Promise<Member[]> {
  const { data, error } = await gov.rpc('member_directory', { p_tenant: tenant });
  if (error) fail(error);
  return (data ?? []) as Member[];
}
export async function listInvitations(tenant: string): Promise<Invitation[]> {
  const { data, error } = await gov.from('invitations').select('id, email, role, created_at, expires_at, accepted_at, revoked_at, invited_by')
    .eq('tenant_id', tenant).order('created_at', { ascending: false }).limit(100);
  if (error) fail(error);
  return (data ?? []) as Invitation[];
}
export async function invite(tenant: string, email: string, role: MemberRole): Promise<{ id: string; token: string; expires_at: string }> {
  const { data, error } = await gov.rpc('create_invitation', { p_tenant: tenant, p_email: email, p_role: role, p_link_base: `${window.location.origin}` });
  if (error) fail(error);
  return (data as { id: string; token: string; expires_at: string }[])[0];
}
export const joinLink = (token: string) => `${window.location.origin}/join/${token}`;
export async function revokeInvitation(id: string) {
  const { error } = await gov.rpc('revoke_invitation', { p_invitation: id });
  if (error) fail(error);
}
export async function setMemberRoles(tenant: string, user: string, roles: MemberRole[]) {
  const { error } = await gov.rpc('set_member_roles', { p_tenant: tenant, p_user: user, p_roles: roles });
  if (error) fail(error);
}
export async function removeMember(tenant: string, user: string) {
  const { error } = await gov.rpc('remove_member', { p_tenant: tenant, p_user: user });
  if (error) fail(error);
}
export async function invitationPreview(token: string) {
  const { data, error } = await gov.rpc('invitation_preview', { p_token: token });
  if (error) fail(error);
  return ((data ?? []) as { organisation: string; role: MemberRole; email: string; status: 'open' | 'used' | 'revoked' | 'expired' }[])[0] ?? null;
}
export async function acceptInvitation(token: string): Promise<string> {
  const { data, error } = await gov.rpc('accept_invitation', { p_token: token });
  if (error) fail(error);
  return data as string;
}

/* ------------------------ Organisation settings ------------------------ */

export interface TenantSettings { id: string; name: string; data_residency: string; currency: string; key_date_buffer_days: number; approval_sla_days: number }
export interface Band { id: string; code: string; min_amount: number; max_amount: number | null; levels: MemberRole[] }
export interface Delegation { id: string; from_user: string; to_user: string; role: MemberRole; starts_at: string; ends_at: string }

export async function getSettings(tenant: string): Promise<TenantSettings> {
  const { data, error } = await gov.from('tenants').select('id, name, data_residency, currency, key_date_buffer_days, approval_sla_days').eq('id', tenant).single();
  if (error) fail(error);
  return data as TenantSettings;
}
export async function saveSettings(tenant: string, p: Partial<Pick<TenantSettings, 'name' | 'key_date_buffer_days' | 'approval_sla_days'>>) {
  const { error } = await gov.from('tenants').update(p).eq('id', tenant);
  if (error) fail(error);
}
export async function listBands(tenant: string): Promise<Band[]> {
  const { data, error } = await gov.from('doa_bands').select('id, code, min_amount, max_amount, levels').eq('tenant_id', tenant).order('min_amount');
  if (error) fail(error);
  return (data ?? []) as Band[];
}
/** Save a band; moving its upper limit moves the next band's lower limit with it. */
export async function saveBand(id: string, levels: MemberRole[], max: number | null, nextId?: string) {
  const { error } = await gov.from('doa_bands').update({ levels, max_amount: max }).eq('id', id);
  if (error) fail(error);
  if (nextId && max != null) {
    const r = await gov.from('doa_bands').update({ min_amount: max }).eq('id', nextId);
    if (r.error) fail(r.error);
  }
}
export async function listDelegations(tenant: string): Promise<Delegation[]> {
  const { data, error } = await gov.from('delegations').select('id, from_user, to_user, role, starts_at, ends_at').eq('tenant_id', tenant).gte('ends_at', new Date().toISOString()).order('starts_at');
  if (error) fail(error);
  return (data ?? []) as Delegation[];
}
export async function addDelegation(tenant: string, d: { from: string; to: string; role: MemberRole; starts: string; ends: string }) {
  const { error } = await gov.from('delegations').insert({ tenant_id: tenant, from_user: d.from, to_user: d.to, role: d.role, starts_at: d.starts, ends_at: d.ends });
  if (error) {
    if (/max_60_days/.test(error.message)) throw new LiveError('A delegation can last at most 60 days.');
    if (/not_self/.test(error.message)) throw new LiveError('Choose someone other than the person delegating.');
    fail(error);
  }
}
export async function endDelegation(id: string) {
  const { error } = await gov.from('delegations').delete().eq('id', id);
  if (error) fail(error);
}

/* ----------------------------- Approvals ----------------------------- */

export type ApprovalStatus = 'pending' | 'approved' | 'rejected' | 'changes_requested' | 'invalidated' | 'withdrawn';
export interface Approval {
  id: string; tenant_id: string; action_type: string; title: string; payload: Record<string, unknown>; payload_hash: string;
  amount: number | null; band_code: string | null; approver_role: MemberRole; levels: MemberRole[] | null; level: number;
  requested_by: string; status: ApprovalStatus; decided_by: string | null; decided_at: string | null; decision_note: string | null;
  created_at: string; due_at: string | null; escalated: boolean; routed_to_admin: boolean; entity: string | null; entity_id: string | null;
}
export interface ApprovalStep { id: string; level: number; role: MemberRole; decided_by: string; decision: ApprovalStatus; note: string | null; decided_at: string }

export const ACTION_LABEL: Record<string, string> = {
  external_invitation: 'Supplier invitation', demand_budget: 'Demand budget', exception_waiver: 'Exception waiver',
  risk_acceptance: 'Risk acceptance', sow_version: 'SOW version', change_request: 'Change request',
  send_for_signature: 'Send for signature', invoice_export: 'Invoice export', credit_claim: 'Service credit claim',
  dispute_step: 'Dispute step', notice: 'Formal notice', renewal_decision: 'Renewal decision', shortlist: 'Shortlist',
  award: 'Contract award', supplier_status: 'Supplier status', go_live: 'Go-live', byoc_invitation: 'Customer invitation', rfx_publish: 'Publish a sourcing event', other: 'Other',
};

const APPROVAL_COLS = 'id, tenant_id, action_type, title, payload, payload_hash, amount, band_code, approver_role, levels, level, requested_by, status, decided_by, decided_at, decision_note, created_at, due_at, escalated, routed_to_admin, entity, entity_id';

export async function listApprovals(tenant: string, scope: 'open' | 'all'): Promise<Approval[]> {
  let q = gov.from('approval_requests').select(APPROVAL_COLS).eq('tenant_id', tenant).order('created_at', { ascending: false }).limit(200);
  if (scope === 'open') q = q.eq('status', 'pending');
  const { data, error } = await q;
  if (error) fail(error);
  return (data ?? []) as Approval[];
}
export async function getApproval(id: string) {
  const [{ data, error }, steps, views] = await Promise.all([
    gov.from('approval_requests').select(APPROVAL_COLS).eq('id', id).maybeSingle(),
    gov.from('approval_steps').select('id, level, role, decided_by, decision, note, decided_at').eq('request_id', id).order('level'),
    gov.from('approval_views').select('payload_hash, viewed_at').eq('request_id', id).maybeSingle(),
  ]);
  if (error) fail(error);
  if (!data) throw new LiveError('This approval request was not found.');
  return { approval: data as Approval, steps: (steps.data ?? []) as ApprovalStep[], lastSeen: (views.data as { payload_hash: string; viewed_at: string } | null) };
}
export async function markViewed(id: string) {
  await gov.rpc('mark_approval_viewed', { p_request: id });
}
export async function decide(id: string, decision: 'approved' | 'rejected' | 'changes_requested', hash: string, note?: string) {
  const { data, error } = await gov.rpc('decide_approval', { p_request: id, p_decision: decision, p_expected_hash: hash, p_note: note ?? null });
  if (error) fail(error);
  return data as Approval;
}
export async function requestApproval(p: { tenant: string; action: string; title: string; payload: Record<string, unknown>; amount?: number | null; entity?: string; entityId?: string; escalate?: boolean }) {
  const { data, error } = await gov.from('approval_requests').insert({
    tenant_id: p.tenant, action_type: p.action, title: p.title, payload: p.payload, amount: p.amount ?? null,
    entity: p.entity ?? null, entity_id: p.entityId ?? null, escalate_one_level: p.escalate ?? false,
  }).select(APPROVAL_COLS).single();
  if (error) fail(error);
  return data as Approval;
}
export async function withdrawApproval(id: string) {
  const { error } = await gov.from('approval_requests').update({ status: 'withdrawn' }).eq('id', id);
  if (error) fail(error);
}

/* ----------------------------- Key dates ----------------------------- */

export interface KeyDate {
  id: string; document_id: string; agreement_id: string | null; agreement_title: string | null; supplier_name: string | null;
  contract_value: number | null; auto_renew: boolean | null; notice_method: string | null; label: string; date_type: string | null;
  key_date: string | null; notice_days: number | null; notice_months: number | null; buffer_days: number; action_by: string | null;
  owner_user: string | null; status: string; decision_note: string | null; decided_by: string | null; decided_at: string | null;
  page: number | null; anchor: string | null;
}
export const DATE_TYPE_LABEL: Record<string, string> = {
  renewal: 'Renewal', notice_deadline: 'Notice deadline', expiry: 'Expiry', price_review: 'Price review',
  review: 'Review', termination: 'Termination', other: 'Other',
};
export async function listKeyDates(tenant: string): Promise<KeyDate[]> {
  const { data, error } = await gov.from('key_dates').select('*').eq('tenant_id', tenant).order('action_by', { ascending: true, nullsFirst: false });
  if (error) fail(error);
  return (data ?? []) as KeyDate[];
}
export async function setKeyDate(id: string, owner: string | null, buffer: number | null) {
  const { error } = await gov.rpc('set_key_date', { p_item: id, p_owner: owner, p_buffer_days: buffer });
  if (error) fail(error);
}
export async function decideKeyDate(id: string, note: string) {
  const { error } = await gov.rpc('decide_key_date', { p_item: id, p_note: note });
  if (error) fail(error);
}
export async function updateAgreementTerms(id: string, p: { contract_value?: number | null; auto_renew?: boolean; notice_method?: string | null; owner_user?: string | null }) {
  const { error } = await gov.from('agreements').update(p).eq('id', id);
  if (error) fail(error);
}

/* ----------------------------- Exceptions ----------------------------- */

export type Severity = 'low' | 'medium' | 'high' | 'critical';
export type ExceptionStatus = 'detected' | 'triaged' | 'raised' | 'responded' | 'resolved' | 'closed' | 'waived';
export const EXCEPTION_STATUS: Record<ExceptionStatus, string> = {
  detected: 'Detected', triaged: 'Triaged', raised: 'Raised to supplier', responded: 'Supplier responded', resolved: 'Resolved', closed: 'Closed', waived: 'Waived',
};
export const OPEN_EXCEPTION: ExceptionStatus[] = ['detected', 'triaged', 'raised', 'responded', 'resolved'];
export interface ExceptionRow {
  id: string; ref: string; kind: string; severity: Severity; title: string; detail: string; owner_user: string | null;
  entity: string | null; entity_id: string | null; status: ExceptionStatus; due_at: string | null;
  created_at: string; closed_at: string | null; close_note: string | null; created_by: string | null;
  engagement_id: string | null; supplier_id: string | null; shared_with_supplier: boolean; escalation_level: number; raised_at: string | null;
  response_due: string | null; supplier_response: string | null; responded_at: string | null; resolution: string | null; resolved_at: string | null;
  impact_amount: number | null; waiver_reason: string | null; waiver_request_id: string | null; notice_request_id: string | null; triaged_at: string | null;
}
export const EXCEPTION_KIND: Record<string, string> = {
  key_date_unactioned: 'Key date not actioned', obligation_overdue: 'Obligation overdue', sla_breach: 'Service level breach',
  evidence_missing: 'Evidence missing', access_stale: 'Access needs review', issue: 'Issue',
  evidence_overdue: 'Evidence overdue', evidence_rejected: 'Evidence rejected', acceptance_overdue: 'Acceptance overdue',
  mobilisation_overdue: 'Mobilisation overdue', screening_match: 'Screening match', timesheet_variance: 'Timesheet variance',
  budget_variance: 'Budget variance', invoice_mismatch: 'Invoice mismatch', risk_threshold: 'Risk above appetite', other: 'Other',
};
const EX_COLS = 'id, ref, kind, severity, title, detail, owner_user, entity, entity_id, status, due_at, created_at, closed_at, close_note, created_by, '
  + 'engagement_id, supplier_id, shared_with_supplier, escalation_level, raised_at, response_due, supplier_response, responded_at, resolution, resolved_at, '
  + 'impact_amount, waiver_reason, waiver_request_id, notice_request_id, triaged_at';
export async function listExceptions(tenant: string, open = true): Promise<ExceptionRow[]> {
  let q = gov.from('exceptions').select(EX_COLS).eq('tenant_id', tenant).order('created_at', { ascending: false }).limit(300);
  if (open) q = q.in('status', OPEN_EXCEPTION);
  const { data, error } = await q;
  if (error) fail(error);
  return (data ?? []) as unknown as ExceptionRow[];
}
export async function listEngagementExceptions(engagement: string): Promise<ExceptionRow[]> {
  const { data, error } = await gov.from('exceptions').select(EX_COLS).eq('engagement_id', engagement).order('created_at', { ascending: false }).limit(200);
  if (error) fail(error);
  return (data ?? []) as unknown as ExceptionRow[];
}
export async function getException(id: string): Promise<ExceptionRow> {
  const { data, error } = await gov.from('exceptions').select(EX_COLS).eq('id', id).maybeSingle();
  if (error) fail(error);
  if (!data) throw new LiveError('This exception was not found.');
  return data as unknown as ExceptionRow;
}
export async function raiseException(tenant: string, p: { kind: string; severity: Severity; title: string; detail?: string; owner?: string | null; due?: string | null; entity?: string; entityId?: string; engagementId?: string | null; supplierId?: string | null; impact?: number | null }) {
  const { data, error } = await gov.from('exceptions').insert({
    tenant_id: tenant, kind: p.kind, severity: p.severity, title: p.title, detail: p.detail ?? '', owner_user: p.owner ?? null,
    due_at: p.due ?? null, entity: p.entity ?? null, entity_id: p.entityId ?? null, engagement_id: p.engagementId ?? null,
    supplier_id: p.supplierId ?? null, impact_amount: p.impact ?? null,
  }).select(EX_COLS).single();
  if (error) fail(error);
  return data as unknown as ExceptionRow;
}
export async function updateException(id: string, p: Partial<Pick<ExceptionRow, 'owner_user' | 'severity' | 'due_at' | 'impact_amount' | 'engagement_id' | 'detail'>>) {
  const { error } = await gov.from('exceptions').update(p).eq('id', id);
  if (error) fail(error);
}
const exRpc = async <T,>(fn: string, args: Record<string, unknown>) => {
  const { data, error } = await gov.rpc(fn, args);
  if (error) fail(error);
  return data as T;
};
export const moveException = (id: string, to: 'triaged' | 'resolved' | 'closed', note?: string | null) => exRpc('move_exception', { p_exception: id, p_to: to, p_note: note ?? null });
export const raiseToSupplier = (id: string, message: string | null) => exRpc<'raised' | 'pending_approval'>('raise_exception_to_supplier', { p_exception: id, p_message: message });
export const respondException = (id: string, response: string) => exRpc('respond_exception', { p_exception: id, p_response: response });
export const waiveException = (id: string, reason: string, impact: number | null) => exRpc<'waived' | 'pending_approval'>('waive_exception', { p_exception: id, p_reason: reason, p_impact: impact });

/* --------------------------- Notifications --------------------------- */

export interface Notification { id: string; kind: string; title: string; body: string; link: string | null; created_at: string; read_at: string | null }
export async function listNotifications(tenant: string): Promise<Notification[]> {
  const { data, error } = await gov.from('notifications').select('id, kind, title, body, link, created_at, read_at')
    .eq('tenant_id', tenant).order('created_at', { ascending: false }).limit(30);
  if (error) fail(error);
  return (data ?? []) as Notification[];
}
export async function markRead(ids?: string[]) {
  await gov.rpc('mark_notifications_read', { p_ids: ids ?? null });
}

/** Names for user ids, from the member directory (cached per organisation). */
const dirCache = new Map<string, Promise<Member[]>>();
export function membersCached(tenant: string, refresh = false) {
  if (refresh || !dirCache.has(tenant)) dirCache.set(tenant, listMembers(tenant).catch(e => { dirCache.delete(tenant); throw e; }));
  return dirCache.get(tenant)!;
}
export function useMembers(tenant: string) {
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    let live = true;
    membersCached(tenant).then(m => { if (live) setMembers(m); }).catch(() => {});
    return () => { live = false; };
  }, [tenant]);
  const name = useCallback((id: string | null | undefined) => {
    if (!id) return 'Unassigned';
    const m = members.find(x => x.user_id === id);
    return m ? m.full_name : 'Former member';
  }, [members]);
  return { members, name };
}
