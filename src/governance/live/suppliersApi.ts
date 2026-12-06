import { gov } from '../workspace';
import { fail } from './api';

/* Suppliers, onboarding, engagements, SOWs, work orders, mobilisation and
 * access (P1.2, P1.8, P1.9, P1.10). Status changes go through database
 * functions; the triggers in the gov schema enforce the rules. */

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ');

export type SupplierStatus = 'onboarding' | 'active' | 'conditional' | 'rejected' | 'offboarded' | 'prospective' | 'exited';
export type Screening = 'not_run' | 'clear' | 'possible_match' | 'cleared' | 'confirmed_match';
export interface Supplier {
  id: string; tenant_id: string; name: string; company_number: string | null; vat_number: string | null; domain: string | null;
  supplier_type: string; services: string[]; location: string | null; country: string; risk_tier: 'low' | 'medium' | 'high' | 'critical';
  personal_data: boolean; status: SupplierStatus; control_status?: 'normal' | 'monitor' | 'restricted' | 'suspended'; participation: string; relationship_since: string | null; fast_track: boolean;
  screening_status: Screening; screening_note: string | null; screened_at: string | null; decision_note: string | null; decided_at: string | null;
  contact_name: string | null; contact_email: string | null; owner_user: string | null; created_at: string;
  ai_training_use?: 'yes' | 'no' | 'unknown' | null; ai_training_reviewed_at?: string | null; ai_training_review_note?: string | null;
}
export interface OnboardingItem {
  id: string; supplier_id: string; code: string | null; title: string; detail: string; mandatory: boolean; due_date: string | null;
  status: 'open' | 'received' | 'accepted' | 'waived' | 'expired'; expires_on: string | null; note: string | null; updated_at: string;
}

export const SUPPLIER_TYPE: Record<string, string> = {
  msp: 'Managed service provider', mssp: 'Managed security provider', saas: 'Software (SaaS)', ai_provider: 'AI provider',
  consultancy: 'Consultancy', agency: 'Agency', contractor: 'Contractor', hardware: 'Hardware', telecoms: 'Telecoms', other: 'Other',
};
export const SCREENING_LABEL: Record<Screening, string> = {
  not_run: 'Not run', clear: 'Clear', possible_match: 'Possible match', cleared: 'Cleared after review', confirmed_match: 'Confirmed match',
};
export const STATUS_TONE: Record<string, 'neutral' | 'good' | 'warn' | 'bad' | 'accent'> = {
  onboarding: 'accent', active: 'good', conditional: 'warn', rejected: 'bad', offboarded: 'neutral', prospective: 'accent', exited: 'neutral',
  draft: 'neutral', mobilising: 'accent', closed: 'neutral', cancelled: 'bad',
  not_started: 'neutral', in_progress: 'accent', ready: 'good', blocked: 'bad',
  submitted: 'accent', approved: 'good', superseded: 'neutral',
};

const SUPPLIER_COLS = 'id, tenant_id, name, company_number, vat_number, domain, supplier_type, services, location, country, risk_tier, personal_data, status, control_status, participation, relationship_since, fast_track, screening_status, screening_note, screened_at, decision_note, decided_at, contact_name, contact_email, owner_user, created_at, ai_training_use, ai_training_reviewed_at, ai_training_review_note';

export async function listSuppliers(tenant: string): Promise<Supplier[]> {
  const { data, error } = await gov.from('suppliers').select(SUPPLIER_COLS).eq('tenant_id', tenant).order('name').limit(500);
  if (error) fail(error);
  return (data ?? []) as Supplier[];
}
export async function getSupplier(id: string) {
  const [s, items] = await Promise.all([
    gov.from('suppliers').select(SUPPLIER_COLS).eq('id', id).single(),
    gov.from('onboarding_items').select('id, supplier_id, code, title, detail, mandatory, due_date, status, expires_on, note, updated_at').eq('supplier_id', id).order('created_at'),
  ]);
  if (s.error) fail(s.error);
  if (items.error) fail(items.error);
  return { supplier: s.data as Supplier, items: (items.data ?? []) as OnboardingItem[] };
}
export async function findDuplicates(tenant: string, p: { companyNumber?: string; vat?: string; domain?: string; name?: string }) {
  const { data, error } = await gov.rpc('find_duplicate_suppliers', {
    p_tenant: tenant, p_company_number: p.companyNumber || null, p_vat: p.vat || null, p_domain: p.domain || null, p_name: p.name || null,
  });
  if (error) fail(error);
  return (data ?? []) as { id: string; name: string; matched_on: string }[];
}
export interface NewSupplier {
  name: string; company_number?: string | null; vat_number?: string | null; domain?: string | null; supplier_type: string; risk_tier: string;
  personal_data: boolean; relationship_since?: string | null; contact_name?: string | null; contact_email?: string | null; owner_user?: string | null;
  services?: string[]; location?: string | null;
}
export async function addSupplier(tenant: string, s: NewSupplier): Promise<Supplier> {
  const { data, error } = await gov.from('suppliers').insert({ tenant_id: tenant, ...s }).select(SUPPLIER_COLS).single();
  if (error) fail(error);
  return data as Supplier;
}
export async function updateSupplier(id: string, p: Partial<Pick<Supplier, 'contact_name' | 'contact_email' | 'owner_user' | 'services' | 'location' | 'risk_tier' | 'personal_data'>>) {
  const { error } = await gov.from('suppliers').update(p).eq('id', id);
  if (error) fail(error);
}
export async function recordScreening(id: string, result: Screening, note?: string) {
  const { error } = await gov.rpc('record_screening', { p_supplier: id, p_result: result, p_note: note ?? null });
  if (error) fail(error);
}
export async function decideOnboarding(id: string, decision: 'approved' | 'conditional' | 'rejected', note?: string) {
  const { error } = await gov.rpc('decide_onboarding', { p_supplier: id, p_decision: decision, p_note: note ?? null });
  if (error) fail(error);
}
export async function updateOnboardingItem(id: string, p: Partial<Pick<OnboardingItem, 'status' | 'due_date' | 'expires_on' | 'note'>>) {
  const { error } = await gov.from('onboarding_items').update(p).eq('id', id);
  if (error) fail(error);
}
export async function addOnboardingItem(tenant: string, supplier: string, title: string, mandatory: boolean, due: string | null) {
  const { error } = await gov.from('onboarding_items').insert({ tenant_id: tenant, supplier_id: supplier, title, mandatory, due_date: due });
  if (error) fail(error);
}

/* ----------------------------- Engagements ----------------------------- */

export interface Engagement {
  id: string; tenant_id: string; ref: string | null; title: string; supplier_id: string; agreement_id: string | null; engagement_type: string;
  owner_user: string | null; status: 'draft' | 'mobilising' | 'active' | 'closed' | 'cancelled';
  readiness: 'not_started' | 'in_progress' | 'ready' | 'blocked'; readiness_reason: string | null; existing: boolean;
  no_contract_ack_at: string | null; start_date: string | null; end_date: string | null; go_live_date: string | null; currency: string;
  created_at: string; shared_with_supplier: boolean; personal_data?: boolean; deemed_acceptance_days?: number | null; deemed_confirmed_at?: string | null; supplier?: { name: string; status: SupplierStatus; participation: string } | null;
}
export const ENGAGEMENT_TYPE: Record<string, string> = {
  managed_service: 'Managed service', project: 'Project', staff_augmentation: 'Staff augmentation', saas: 'Software subscription',
  consultancy: 'Consultancy', other: 'Other',
};
const ENG_COLS = 'id, tenant_id, ref, title, supplier_id, agreement_id, engagement_type, owner_user, status, readiness, readiness_reason, existing, no_contract_ack_at, start_date, end_date, go_live_date, currency, created_at, shared_with_supplier, personal_data, deemed_acceptance_days, deemed_confirmed_at, supplier:suppliers(name, status, participation)';

export async function listEngagements(tenant: string, supplier?: string): Promise<Engagement[]> {
  let q = gov.from('engagements').select(ENG_COLS).eq('tenant_id', tenant);
  if (supplier) q = q.eq('supplier_id', supplier);
  const { data, error } = await q.order('created_at', { ascending: false }).limit(500);
  if (error) fail(error);
  return (data ?? []) as unknown as Engagement[];
}
export async function getEngagement(id: string): Promise<Engagement> {
  const { data, error } = await gov.from('engagements').select(ENG_COLS).eq('id', id).single();
  if (error) fail(error);
  return data as unknown as Engagement;
}
export async function addEngagement(tenant: string, e: { title: string; supplier_id: string; engagement_type: string; owner_user?: string | null; existing: boolean; start_date?: string | null; end_date?: string | null; go_live_date?: string | null; agreement_id?: string | null }): Promise<Engagement> {
  const { data, error } = await gov.from('engagements').insert({ tenant_id: tenant, ...e }).select(ENG_COLS).single();
  if (error) fail(error);
  return data as unknown as Engagement;
}
export async function updateEngagement(id: string, p: Partial<Pick<Engagement, 'title' | 'owner_user' | 'start_date' | 'end_date' | 'go_live_date' | 'agreement_id' | 'personal_data'>>) {
  const { error } = await gov.from('engagements').update(p).eq('id', id);
  if (error) fail(error);
}
export async function acknowledgeNoContract(id: string) {
  const { error } = await gov.rpc('acknowledge_no_contract', { p_engagement: id });
  if (error) fail(error);
}
export async function requestGoLive(id: string): Promise<string> {
  const { data, error } = await gov.rpc('request_go_live', { p_engagement: id });
  if (error) fail(error);
  return data as string;
}

/* --------------------------------- SOWs --------------------------------- */

export interface SowVersion {
  id: string; engagement_id: string; version: number; status: 'draft' | 'submitted' | 'approved' | 'superseded'; objective: string; in_scope: string;
  out_of_scope: string; customer_responsibilities: string; supplier_responsibilities: string; acceptance_window_days: number;
  invoicing_cadence: string | null; cap_amount: number | null; executed: boolean; approval_request_id: string | null; approved_at: string | null; created_at: string;
}
export type LineType = 'deliverable' | 'milestone' | 'service' | 'role' | 'capacity';
export interface SowLine {
  id: string; sow_version_id: string; ref: string; line_type: LineType; title: string; description: string; price_basis: 'fixed' | 'rate_line' | 'unit';
  amount: number | null; rate: number | null; unit: string | null; quantity: number | null; acceptance_criteria: string | null;
  planned_start: string | null; planned_end: string | null; depends_on: string[]; allow_conditional?: boolean;
}
export const LINE_TYPE: Record<LineType, string> = { deliverable: 'Deliverable', milestone: 'Milestone', service: 'Service', role: 'Role', capacity: 'Capacity' };
export const lineValue = (l: Pick<SowLine, 'price_basis' | 'amount' | 'rate' | 'quantity'>) =>
  l.price_basis === 'fixed' ? Number(l.amount ?? 0) : Number(l.rate ?? 0) * Number(l.quantity ?? 0);

const SOW_COLS = 'id, engagement_id, version, status, objective, in_scope, out_of_scope, customer_responsibilities, supplier_responsibilities, acceptance_window_days, invoicing_cadence, cap_amount, executed, approval_request_id, approved_at, created_at';
const LINE_COLS = 'id, sow_version_id, ref, line_type, title, description, price_basis, amount, rate, unit, quantity, acceptance_criteria, planned_start, planned_end, depends_on, allow_conditional';

export async function listSowVersions(engagement: string): Promise<SowVersion[]> {
  const { data, error } = await gov.from('sow_versions').select(SOW_COLS).eq('engagement_id', engagement).order('version', { ascending: false });
  if (error) fail(error);
  return (data ?? []) as SowVersion[];
}
export async function listSowLines(version: string): Promise<SowLine[]> {
  const { data, error } = await gov.from('sow_lines').select(LINE_COLS).eq('sow_version_id', version).order('created_at');
  if (error) fail(error);
  return (data ?? []) as SowLine[];
}
export async function newSowVersion(engagement: string): Promise<string> {
  const { data, error } = await gov.rpc('new_sow_version', { p_engagement: engagement });
  if (error) fail(error);
  return data as string;
}
export async function updateSow(id: string, p: Partial<Omit<SowVersion, 'id' | 'engagement_id' | 'version' | 'status' | 'approval_request_id' | 'approved_at' | 'created_at'>>) {
  const { error } = await gov.from('sow_versions').update(p).eq('id', id);
  if (error) fail(error);
}
export async function submitSow(id: string): Promise<string> {
  const { data, error } = await gov.rpc('submit_sow', { p_version: id });
  if (error) fail(error);
  return data as string;
}
export type LineInput = Omit<SowLine, 'id' | 'sow_version_id'>;
export async function addSowLine(tenant: string, version: string, l: LineInput) {
  const { error } = await gov.from('sow_lines').insert({ tenant_id: tenant, sow_version_id: version, ...l });
  if (error) fail(error);
}
export async function updateSowLine(id: string, l: Partial<LineInput>) {
  const { error } = await gov.from('sow_lines').update(l).eq('id', id);
  if (error) fail(error);
}
export async function deleteSowLine(id: string) {
  const { error } = await gov.from('sow_lines').delete().eq('id', id);
  if (error) fail(error);
}

/* ------------------------- Work orders, mobilisation, access ------------------------- */

export interface WorkOrder { id: string; engagement_id: string; sow_version_id: string; ref: string; title: string; value: number; start_date: string | null; status: string; supplier_accepted_at: string | null; created_at: string }
export async function listWorkOrders(engagement: string): Promise<WorkOrder[]> {
  const { data, error } = await gov.from('work_orders').select('id, engagement_id, sow_version_id, ref, title, value, start_date, status, supplier_accepted_at, created_at')
    .eq('engagement_id', engagement).order('created_at');
  if (error) fail(error);
  return (data ?? []) as WorkOrder[];
}
export async function addWorkOrder(tenant: string, w: { engagement_id: string; sow_version_id: string; ref: string; title: string; value: number; start_date?: string | null }) {
  const { error } = await gov.from('work_orders').insert({ tenant_id: tenant, ...w });
  if (error) fail(error);
}
export async function setWorkOrderStatus(id: string, status: string) {
  const { error } = await gov.from('work_orders').update({ status }).eq('id', id);
  if (error) fail(error);
}

export interface MobAction { id: string; engagement_id: string; title: string; owner_user: string; due_date: string; mandatory: boolean; for_supplier: boolean; status: 'open' | 'done' | 'blocked'; done_at: string | null }
export async function listMobilisation(engagement: string): Promise<MobAction[]> {
  const { data, error } = await gov.from('mobilisation_actions').select('id, engagement_id, title, owner_user, due_date, mandatory, for_supplier, status, done_at')
    .eq('engagement_id', engagement).order('due_date');
  if (error) fail(error);
  return (data ?? []) as MobAction[];
}
export async function addMobilisation(tenant: string, a: { engagement_id: string; title: string; owner_user: string; due_date: string; mandatory: boolean; for_supplier: boolean }) {
  const { error } = await gov.from('mobilisation_actions').insert({ tenant_id: tenant, ...a });
  if (error) fail(error);
}
export async function setMobilisationStatus(id: string, status: MobAction['status']) {
  const { error } = await gov.from('mobilisation_actions').update({ status }).eq('id', id);
  if (error) fail(error);
}

export interface AccessGrant { id: string; engagement_id: string; person_name: string; person_email: string | null; system_name: string; system_owner: string; status: string; provisioned_on: string | null; review_due: string | null; note: string | null }
export async function listAccess(engagement: string): Promise<AccessGrant[]> {
  const { data, error } = await gov.from('access_grants').select('id, engagement_id, person_name, person_email, system_name, system_owner, status, provisioned_on, review_due, note')
    .eq('engagement_id', engagement).order('created_at');
  if (error) fail(error);
  return (data ?? []) as AccessGrant[];
}
export async function addAccess(tenant: string, a: { engagement_id: string; person_name: string; person_email?: string | null; system_name: string; system_owner: string; existing?: boolean; provisioned_on?: string | null }) {
  const { existing, ...rest } = a;
  const { error } = await gov.from('access_grants').insert({ tenant_id: tenant, ...rest, status: existing ? 'provisioned' : 'requested' });
  if (error) fail(error);
}
export async function setAccessStatus(id: string, status: string) {
  const { error } = await gov.from('access_grants').update({ status }).eq('id', id);
  if (error) fail(error);
}

/** Supplier-side test 6: the DDQ answer on training use, and the RC review. */
export async function setAiTrainingUse(id: string, answer: 'yes' | 'no' | 'unknown' | null) {
  const { error } = await gov.from('suppliers').update({ ai_training_use: answer }).eq('id', id);
  if (error) fail(error);
}
export async function reviewAiTraining(id: string, note: string) {
  const { error } = await gov.rpc('review_ai_training', { p_supplier: id, p_note: note });
  if (error) fail(error);
}
