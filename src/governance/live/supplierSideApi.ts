import { gov } from '../workspace';
import { fail } from './api';

/* The supplier side (P1.2 invitations, P1.3 BYOC, P1.6 directory). Links and
 * status changes go through database functions; the customer never holds a
 * supplier draft until it accepts it. */

/* ------------------------- Customer invites a supplier ------------------------- */

export interface SupplierInvitation {
  id: string; supplier_id: string; email: string; engagement_ids: string[]; message: string;
  status: 'pending_approval' | 'sent' | 'accepted' | 'declined' | 'revoked' | 'expired' | 'rejected';
  approval_request_id: string | null; sent_at: string | null; expires_at: string | null; accepted_at: string | null; decline_reason: string | null; created_at: string;
}
export async function latestSupplierInvitation(supplier: string): Promise<SupplierInvitation | null> {
  const { data, error } = await gov.from('supplier_invitations')
    .select('id, supplier_id, email, engagement_ids, message, status, approval_request_id, sent_at, expires_at, accepted_at, decline_reason, created_at')
    .eq('supplier_id', supplier).order('created_at', { ascending: false }).limit(1);
  if (error) fail(error);
  return ((data ?? [])[0] as SupplierInvitation) ?? null;
}
export async function inviteSupplier(supplier: string, email: string, engagements: string[], message: string): Promise<string> {
  const { data, error } = await gov.rpc('invite_supplier', { p_supplier: supplier, p_email: email, p_engagements: engagements, p_message: message });
  if (error) fail(error);
  return data as string;
}
export async function supplierInvitationLink(id: string): Promise<string | null> {
  const { data, error } = await gov.rpc('supplier_invitation_link', { p_invitation: id });
  if (error) fail(error);
  return data ? `${window.location.origin}${data as string}` : null;
}
export async function revokeSupplierInvitation(id: string) {
  const { error } = await gov.rpc('revoke_supplier_invitation', { p_invitation: id });
  if (error) fail(error);
}
export async function shareEngagement(id: string, share: boolean) {
  const { error } = await gov.rpc('share_engagement', { p_engagement: id, p_share: share });
  if (error) fail(error);
}

export interface SupplierInvitePreview { customer: string; supplier: string; email: string; engagements: string[]; message: string; status: string }
export async function supplierInvitePreview(token: string): Promise<SupplierInvitePreview | null> {
  const { data, error } = await gov.rpc('supplier_invitation_preview', { p_token: token });
  if (error) fail(error);
  return ((data ?? []) as SupplierInvitePreview[])[0] ?? null;
}
export async function acceptSupplierInvitation(token: string, supplierTenant: string) {
  const { error } = await gov.rpc('accept_supplier_invitation', { p_token: token, p_supplier_tenant: supplierTenant });
  if (error) fail(error);
}
export async function declineSupplierInvitation(token: string, reason: string | null) {
  const { error } = await gov.rpc('decline_supplier_invitation', { p_token: token, p_reason: reason });
  if (error) fail(error);
}

export async function createOrganisation(name: string, kind: 'customer' | 'supplier'): Promise<string> {
  const { data, error } = await gov.rpc('create_tenant', { p_name: name, p_kind: kind });
  if (error) fail(error);
  return data as string;
}

/* ------------------------------- Supplier portal ------------------------------- */

export interface SharedEngagement {
  id: string; ref: string; title: string; customer: string; customer_tenant: string; engagement_type: string; status: string;
  readiness: string; start_date: string | null; end_date: string | null; go_live_date: string | null;
}
export async function supplierEngagements(tenant: string): Promise<SharedEngagement[]> {
  const { data, error } = await gov.rpc('supplier_engagements', { p_supplier_tenant: tenant });
  if (error) fail(error);
  return (data ?? []) as SharedEngagement[];
}
/** One customer at a time (supplier-side tests 1 and 7). */
export type SupplierHomeKind = 'managed_services' | 'project' | 'resource' | 'general';
export interface SupplierHomeData {
  customer: { tenant: string; name: string };
  home: SupplierHomeKind;
  engagement_types: string[];
  engagements: { id: string; ref: string; title: string; type: string; status: string }[];
  exceptions: { id: string; ref: string; title: string; due: string | null; engagement: string; severity: string }[];
  evidence_due: { id: string; description: string; due: string; engagement: string }[];
  reports_due: { engagement: string; title: string; period: string; due: string }[];
  milestones: { engagement: string; ref: string; title: string; due: string | null; status: string }[];
  rejections: { id: string; engagement: string; reason: string | null; resubmit_by: string | null; decided_at: string }[];
  acceptance_pending: { id: string; engagement: string; deemed_on: string | null }[];
  timesheets_due: { id: string; period_start: string; status: string; engagement: string }[];
  onboarding_requests: { code: string; title: string; detail: string; due: string | null; status: string }[];
}
export async function supplierHome(tenant: string, customer: string): Promise<SupplierHomeData> {
  const { data, error } = await gov.rpc('supplier_home', { p_tenant: tenant, p_customer: customer });
  if (error) fail(error);
  return data as SupplierHomeData;
}

/** The customer a supplier is looking at, kept per workspace in this browser. */
const customerKey = (tenant: string) => `gv.supplierCustomer.${tenant}`;
export function readSupplierCustomer(tenant: string): string | null {
  try { return localStorage.getItem(customerKey(tenant)); } catch { return null; }
}
export function writeSupplierCustomer(tenant: string, customer: string) {
  try { localStorage.setItem(customerKey(tenant), customer); } catch { /* this visit only */ }
}

export async function supplierAcceptWorkOrder(id: string) {
  const { error } = await gov.rpc('supplier_accept_work_order', { p_order: id });
  if (error) fail(error);
}
export async function supplierCompleteAction(id: string, done: boolean) {
  const { error } = await gov.rpc('supplier_complete_action', { p_action: id, p_done: done });
  if (error) fail(error);
}

/* ------------------------------------ BYOC ------------------------------------ */

export interface ByocLine { ref: string; line_type: string; title: string; price_basis: 'fixed' | 'unit'; amount?: number | null; rate?: number | null; unit?: string | null; quantity?: number | null; acceptance_criteria?: string }
export type ByocSla = { name: string; target: string; measure?: string };
export type ByocContact = { name: string; email: string; role: string };
export type ByocTeam = { name: string; role: string };
export interface ByocSections { sow_lines: ByocLine[]; slas: ByocSla[]; contacts: ByocContact[]; team: ByocTeam[] }
export type ByocStatus = 'draft' | 'pending_approval' | 'sent' | 'accepted' | 'declined' | 'withdrawn' | 'expired';
export interface Byoc {
  id: string; supplier_tenant_id: string; customer_org_name: string; contact_email: string; contract_ref: string; start_date: string;
  engagement_type: string; title: string; sections: ByocSections; status: ByocStatus; submitted_by: string | null; submitted_at: string | null;
  approved_by: string | null; approved_at: string | null; sole_admin_confirmed: boolean; sent_at: string | null; expires_at: string | null;
  section_decisions: Record<string, boolean> | null; accepted_at: string | null; decline_reason: string | null; created_by: string; created_at: string;
}
export const EMPTY_SECTIONS: ByocSections = { sow_lines: [], slas: [], contacts: [], team: [] };
const BYOC_COLS = 'id, supplier_tenant_id, customer_org_name, contact_email, contract_ref, start_date, engagement_type, title, sections, status, submitted_by, submitted_at, approved_by, approved_at, sole_admin_confirmed, sent_at, expires_at, section_decisions, accepted_at, decline_reason, created_by, created_at';

export async function listByoc(tenant: string): Promise<Byoc[]> {
  const { data, error } = await gov.from('byoc_invitations').select(BYOC_COLS).eq('supplier_tenant_id', tenant).order('created_at', { ascending: false });
  if (error) fail(error);
  return (data ?? []) as Byoc[];
}
export async function getByoc(id: string): Promise<Byoc> {
  const { data, error } = await gov.from('byoc_invitations').select(BYOC_COLS).eq('id', id).single();
  if (error) fail(error);
  return data as Byoc;
}
export type ByocInput = Pick<Byoc, 'customer_org_name' | 'contact_email' | 'contract_ref' | 'start_date' | 'engagement_type' | 'title' | 'sections'>;
export async function saveByoc(tenant: string, id: string | null, b: ByocInput): Promise<string> {
  if (id) {
    const { error } = await gov.from('byoc_invitations').update(b).eq('id', id);
    if (error) fail(error);
    return id;
  }
  const { data, error } = await gov.from('byoc_invitations').insert({ supplier_tenant_id: tenant, ...b }).select('id').single();
  if (error) fail(error);
  return (data as { id: string }).id;
}
export async function deleteByoc(id: string) {
  const { error } = await gov.from('byoc_invitations').delete().eq('id', id);
  if (error) fail(error);
}
const rpc = async (fn: string, args: Record<string, unknown>) => {
  const { data, error } = await gov.rpc(fn, args);
  if (error) fail(error);
  return data;
};
export const submitByoc = (id: string) => rpc('submit_byoc', { p_invitation: id });
export const approveByoc = async (id: string, confirmSole: boolean) => `${window.location.origin}${await rpc('approve_byoc', { p_invitation: id, p_confirm_sole: confirmSole }) as string}`;
export const sendBackByoc = (id: string, note: string) => rpc('reject_byoc_submission', { p_invitation: id, p_note: note });
export const withdrawByoc = (id: string) => rpc('withdraw_byoc', { p_invitation: id });
export const reopenByoc = (id: string) => rpc('reopen_byoc', { p_invitation: id });
export async function byocLink(id: string): Promise<string | null> {
  const data = await rpc('byoc_link', { p_invitation: id });
  return data ? `${window.location.origin}${data as string}` : null;
}

export interface ByocPreview { supplier: string; customer_org_name: string; contact_email: string; title: string; contract_ref: string; start_date: string; engagement_type: string; status: string; expires_at: string | null }
export async function byocPreview(token: string): Promise<ByocPreview | null> {
  const { data, error } = await gov.rpc('byoc_preview', { p_token: token });
  if (error) fail(error);
  return ((data ?? []) as ByocPreview[])[0] ?? null;
}
export interface ByocReview { id: string; title: string; contract_ref: string; start_date: string; engagement_type: string; supplier: string; sections: ByocSections; has_document: boolean }
export const byocReview = async (token: string) => await rpc('byoc_review', { p_token: token }) as ByocReview;
export const acceptByoc = async (token: string, tenant: string, accept: Record<keyof ByocSections, boolean>) =>
  await rpc('accept_byoc', { p_token: token, p_tenant: tenant, p_accept: accept }) as string;
export const declineByoc = (token: string, reason: string | null, block: boolean) => rpc('decline_byoc', { p_token: token, p_reason: reason, p_block: block });

/* ------------------------------ Profiles and directory ------------------------------ */

export interface SupplierProfile {
  tenant_id: string; display_name: string; supplier_type: string; services: string[]; location: string | null; country: string;
  size_band: string | null; certifications: string[]; summary: string; website: string | null; company_number: string | null; discoverable: boolean;
}
export async function getProfile(tenant: string): Promise<SupplierProfile | null> {
  const { data, error } = await gov.from('supplier_profiles').select('*').eq('tenant_id', tenant).maybeSingle();
  if (error) fail(error);
  return (data as SupplierProfile) ?? null;
}
export async function saveProfile(p: SupplierProfile) {
  const { error } = await gov.from('supplier_profiles').upsert(p);
  if (error) fail(error);
}
export interface Verification { id: string; country: string; document_type: string; document_id: string | null; status: 'submitted' | 'approved' | 'rejected'; reviewer_name: string | null; reviewed_at: string | null; expires_on: string | null; note: string | null; created_at: string }
export async function listVerifications(tenant: string): Promise<Verification[]> {
  const { data, error } = await gov.from('supplier_verifications').select('id, country, document_type, document_id, status, reviewer_name, reviewed_at, expires_on, note, created_at')
    .eq('supplier_tenant_id', tenant).order('created_at', { ascending: false });
  if (error) fail(error);
  return (data ?? []) as Verification[];
}
export async function submitVerification(tenant: string, country: string, documentType: string, documentId: string | null) {
  const { error } = await gov.from('supplier_verifications').insert({ supplier_tenant_id: tenant, country, document_type: documentType, document_id: documentId });
  if (error) fail(error);
}
export async function verificationBadge(tenant: string): Promise<string | null> {
  return (await rpc('verification_badge', { p_supplier_tenant: tenant })) as string | null;
}

export interface DirectoryRow {
  source: 'yours' | 'directory'; supplier_id: string | null; supplier_tenant_id: string | null; name: string; supplier_type: string; services: string[];
  location: string | null; country: string; size_band: string | null; certifications: string[]; summary: string; badge: string | null; why: string[];
}
export async function searchDirectory(tenant: string, f: { type?: string; service?: string; location?: string; certification?: string; size?: string }) {
  return (await rpc('search_directory', {
    p_tenant: tenant, p_type: f.type || null, p_service: f.service || null, p_location: f.location || null, p_certification: f.certification || null, p_size: f.size || null,
  }) ?? []) as DirectoryRow[];
}

/* ------------------------------- Platform staff ------------------------------- */

export async function isPlatformAdmin(): Promise<boolean> {
  const { data } = await gov.rpc('is_platform_admin');
  return data === true;
}
export interface PendingVerification { id: string; supplier: string; supplier_tenant_id: string; country: string; document_type: string; document_path: string | null; file_name: string | null; created_at: string }
export const pendingVerifications = async () => (await rpc('pending_verifications', {}) ?? []) as PendingVerification[];
export const reviewVerification = (id: string, decision: 'approved' | 'rejected', expires: string | null, note: string | null) =>
  rpc('review_verification', { p_verification: id, p_decision: decision, p_expires: expires, p_note: note });
