import { gov } from '../workspace';
import { fail } from './api';

/* Phase 2 risk, compliance and lifecycle: supplier incidents and risk
 * acceptance (P2.7), compliance (P2.8), licences (P2.9), renewals, exit,
 * re-sourcing and hypercare (P2.10), sourcing (P2.11), reviews and grade
 * (P2.12). Every consequential step is a person's decision; Collabov drafts,
 * checks and records. */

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

/* ------------------------- Risk acceptance (P2.7) ------------------------- */

export interface RiskAcceptance { id: string; risk_id: string; rationale: string; residual_band: string; review_date: string; status: string; approval_request_id: string | null; created_at: string }
export const listRiskAcceptances = (tenant: string) =>
  rows<RiskAcceptance>(gov.from('risk_acceptances').select('*').eq('tenant_id', tenant).order('created_at', { ascending: false }));
export const requestRiskAcceptance = (risk: string, rationale: string, band: string, review: string) =>
  rpc<string>('request_risk_acceptance', { p_risk: risk, p_rationale: rationale, p_residual_band: band, p_review_date: review });

/* ---------------------------- Incidents (P2.7) ---------------------------- */

export type ControlStatus = 'normal' | 'monitor' | 'restricted' | 'suspended';
export type IncidentDecision = 'monitor' | 'restrict' | 'suspend' | 'step_in' | 'exit';
export type IncidentStatus = 'open' | 'facts_confirmed' | 'assessed' | 'pending_approval' | 'decided' | 'reversal_pending' | 'reversed' | 'closed';
export interface Incident {
  id: string; tenant_id: string; ref: string; supplier_id: string; subcontractor_link_id: string | null; event_id: string | null; source: string;
  title: string; facts: string; facts_confirmed_by: string | null; facts_confirmed_at: string | null; impact: Impact | null; impact_note: string | null;
  assessed_at: string | null; proposed_decision: IncidentDecision | null; decision: IncidentDecision | null; decision_reason: string | null;
  approval_request_id: string | null; status: IncidentStatus; notified_at: string | null; created_at: string;
  supplier?: { name: string; control_status: ControlStatus } | null;
}
export interface Impact {
  supplier: { id: string; name: string; status: string; control_status: ControlStatus; risk_tier: string | null; personal_data: boolean };
  subcontractor: { id: string; name: string } | null;
  engagements: { id: string; ref: string; title: string; status: string; owner_user: string | null; currency: string; supplier: string; contract_value: number | null; agreement: string | null; end_date: string | null }[];
  contract_value: number; open_invoice_value: number; open_invoice_lines: number;
  unaccepted_milestones: { id: string; ref: string; title: string; engagement_id: string; planned_end: string | null }[];
  access: { id: string; system: string; person: string; status: string; engagement_id: string }[];
  data_access: boolean;
  subcontractors: { id: string; name: string; data_access: boolean; services: string }[];
  key_dates: { id: string; label: string; date_type: string; key_date: string; action_by: string | null }[];
  owners: string[];
}
export interface IncidentStep { id: string; step: string; note: string; actor: string | null; occurred_at: string }
export interface SubcontractorLink { id: string; supplier_id: string; name: string; subcontractor_supplier_id: string | null; services: string; data_access: boolean; engagement_ids: string[] }
export const INCIDENT_STATUS: Record<IncidentStatus, string> = {
  open: 'Facts to confirm', facts_confirmed: 'Facts confirmed', assessed: 'Assessed', pending_approval: 'Decision awaiting approval',
  decided: 'Decided', reversal_pending: 'Reversal awaiting approval', reversed: 'Reversed', closed: 'Closed',
};
export const INCIDENT_TONE: Record<IncidentStatus, 'warn' | 'bad' | 'accent' | 'good' | 'neutral'> = {
  open: 'bad', facts_confirmed: 'warn', assessed: 'warn', pending_approval: 'accent', decided: 'accent', reversal_pending: 'accent', reversed: 'neutral', closed: 'good',
};
export const DECISION_LABEL: Record<IncidentDecision, string> = {
  monitor: 'Monitor', restrict: 'Restrict new work', suspend: 'Suspend', step_in: 'Step in', exit: 'Exit the supplier',
};
export const CONTROL_LABEL: Record<ControlStatus, string> = { normal: 'Normal', monitor: 'Monitored', restricted: 'Restricted', suspended: 'Suspended' };
export const CONTROL_TONE: Record<ControlStatus, 'neutral' | 'warn' | 'bad'> = { normal: 'neutral', monitor: 'warn', restricted: 'bad', suspended: 'bad' };
const INC_COLS = '*, supplier:suppliers!supplier_incidents_supplier_id_fkey(name, control_status)';
export const listIncidents = (tenant: string) =>
  rows<Incident>(gov.from('supplier_incidents').select(INC_COLS).eq('tenant_id', tenant).order('created_at', { ascending: false }));
export const getIncident = (id: string) => one<Incident>(gov.from('supplier_incidents').select(INC_COLS).eq('id', id).maybeSingle(), 'Incident');
export const listIncidentSteps = (id: string) =>
  rows<IncidentStep>(gov.from('incident_steps').select('*').eq('incident_id', id).order('occurred_at'));
export const listSubcontractors = (tenant: string) =>
  rows<SubcontractorLink>(gov.from('subcontractor_links').select('*').eq('tenant_id', tenant).order('name'));
export const addSubcontractor = async (tenant: string, supplier: string, name: string, services: string, dataAccess: boolean) => {
  const { error } = await gov.from('subcontractor_links').insert({ tenant_id: tenant, supplier_id: supplier, name, services, data_access: dataAccess });
  if (error) fail(error);
};
export const supplierImpact = (supplier: string, subcontractor?: string | null) =>
  rpc<Impact>('supplier_impact', { p_supplier: supplier, p_subcontractor: subcontractor || null });
export const openIncident = (supplier: string, title: string, facts: string, event?: string | null, subcontractor?: string | null) =>
  rpc<string>('open_incident', { p_supplier: supplier, p_title: title, p_facts: facts, p_event: event || null, p_subcontractor: subcontractor || null });
export const confirmIncidentFacts = (id: string, facts: string) => rpc('confirm_incident_facts', { p_incident: id, p_facts: facts });
export const assessIncident = (id: string, note: string, proposed: IncidentDecision | null) =>
  rpc<Impact>('assess_incident', { p_incident: id, p_note: note, p_proposed: proposed });
export const decideIncident = (id: string, decision: IncidentDecision, reason: string) =>
  rpc<string>('decide_incident', { p_incident: id, p_decision: decision, p_reason: reason });
export const reverseIncident = (id: string, reason: string) => rpc<string>('reverse_incident', { p_incident: id, p_reason: reason });
export const closeIncident = (id: string, note: string) => rpc('close_incident', { p_incident: id, p_note: note });
export const clearInvoiceRiskReview = (invoice: string, note: string) => rpc('clear_invoice_risk_review', { p_invoice: invoice, p_note: note });

/* --------------------------- Compliance (P2.8) ---------------------------- */

export type ComplianceStatus = 'missing' | 'submitted' | 'meets' | 'partial' | 'not_meets' | 'expired' | 'not_applicable' | 'unknown';
export interface ComplianceRecord {
  id: string; tenant_id: string; requirement_id: string; supplier_id: string; engagement_id: string | null; applicability: 'applies' | 'not_applies' | 'unknown';
  reason: string; status: ComplianceStatus; document_id: string | null; assessment: { suggested?: string; result?: string; note?: string; drafted?: string } | null;
  assessment_note: string | null; assessed_at: string | null; expiry_date: string | null; no_expiry: boolean; checked_at: string; recheck_reason: string | null;
  requirement?: { code: string; name: string; description: string; needs_expiry: boolean; level: string } | null;
  supplier?: { name: string } | null; engagement?: { ref: string; title: string } | null;
}
export interface RemediationPlan { id: string; record_id: string; actions: string[]; due_date: string; owner_user: string | null; status: 'open' | 'done' | 'failed'; incident_id: string | null; created_at: string }
export interface OpwDetermination {
  id: string; engagement_id: string; assignment_id: string; status: 'required' | 'determined' | 'superseded'; outcome: 'inside' | 'outside' | null;
  reasons: string | null; trigger_reason: string; determined_at: string | null; disagreement_received_on: string | null; response_due: string | null;
  responded_on: string | null; response: string | null; created_at: string;
  assignment?: { person_name: string; role: string; location: string | null } | null; engagement?: { ref: string; title: string } | null;
}
export const COMPLIANCE_LABEL: Record<ComplianceStatus, string> = {
  missing: 'Missing', submitted: 'Evidence in, to assess', meets: 'Meets', partial: 'Partly meets', not_meets: 'Does not meet', expired: 'Expired',
  not_applicable: 'Does not apply', unknown: 'Unknown: needs facts',
};
export const COMPLIANCE_TONE: Record<ComplianceStatus, 'good' | 'warn' | 'bad' | 'neutral' | 'accent'> = {
  missing: 'bad', submitted: 'accent', meets: 'good', partial: 'warn', not_meets: 'bad', expired: 'bad', not_applicable: 'neutral', unknown: 'warn',
};
const CR_COLS = '*, requirement:compliance_requirements(code, name, description, needs_expiry, level), supplier:suppliers(name), engagement:engagements(ref, title)';
export const listComplianceRecords = (tenant: string, supplier?: string) => {
  let q = gov.from('compliance_records').select(CR_COLS).eq('tenant_id', tenant);
  if (supplier) q = q.eq('supplier_id', supplier);
  return rows<ComplianceRecord>(q.order('checked_at', { ascending: false }));
};
export const listRemediations = (tenant: string) =>
  rows<RemediationPlan>(gov.from('remediation_plans').select('*').eq('tenant_id', tenant).order('created_at', { ascending: false }));
export const listOpw = (tenant: string) =>
  rows<OpwDetermination>(gov.from('opw_determinations').select('*, assignment:assignments(person_name, role, location), engagement:engagements(ref, title)')
    .eq('tenant_id', tenant).neq('status', 'superseded').order('created_at', { ascending: false }));
export const refreshCompliance = (supplier: string) => rpc<number>('refresh_compliance', { p_supplier: supplier });
export const submitComplianceEvidence = (record: string, document: string, expiry: string | null, noExpiry: boolean) =>
  rpc<{ suggested: string; note: string }>('submit_compliance_evidence', { p_record: record, p_document: document, p_expiry: expiry || null, p_no_expiry: noExpiry });
export const assessCompliance = (record: string, result: 'meets' | 'partial' | 'not_meets', note: string, expiry: string | null, noExpiry: boolean | null) =>
  rpc('assess_compliance', { p_record: record, p_result: result, p_note: note, p_expiry: expiry || null, p_no_expiry: noExpiry });
export const createRemediation = (record: string, actions: string[], due: string, owner: string | null) =>
  rpc<string>('create_remediation', { p_record: record, p_actions: actions, p_due: due, p_owner: owner || null });
export const completeRemediation = (plan: string, note: string) => rpc('complete_remediation', { p_plan: plan, p_note: note });
export const recordOpwDetermination = (det: string, outcome: 'inside' | 'outside', reasons: string) =>
  rpc('record_opw_determination', { p_det: det, p_outcome: outcome, p_reasons: reasons });
export const recordOpwDisagreement = (det: string, received: string) => rpc<string>('record_opw_disagreement', { p_det: det, p_received: received });
export const respondOpwDisagreement = (det: string, response: string, outcome: 'inside' | 'outside' | null) =>
  rpc('respond_opw_disagreement', { p_det: det, p_response: response, p_outcome: outcome });

/* ---------------------------- Licences (P2.9) ----------------------------- */

export interface Licence {
  id: string; tenant_id: string; supplier_id: string; engagement_id: string | null; product: string; unit: string; entitled_quantity: number; unit_price: number;
  currency: string; term_start: string | null; term_end: string | null; true_up_date: string | null; true_up_owner: string | null; usage_unit: string | null;
  conversion_factor: number | null; is_ai: boolean; model_tier: string | null; retention_terms: string | null; training_terms: string | null;
  overlicensing_flagged_on: string | null; created_at: string; supplier?: { name: string } | null;
}
export interface LicenceUsage { id: string; licence_id: string; month: string; quantity: number; unit: string | null; converted: number | null; source: string }
export const LICENCE_UNITS = ['user', 'seat', 'api_call', 'credit', 'token', 'other'] as const;
export const listLicences = (tenant: string) =>
  rows<Licence>(gov.from('licences').select('*, supplier:suppliers(name)').eq('tenant_id', tenant).order('product'));
export const listLicenceUsage = (tenant: string) =>
  rows<LicenceUsage>(gov.from('licence_usage').select('*').eq('tenant_id', tenant).order('month', { ascending: false }));
export type LicenceInput = Partial<Pick<Licence, 'supplier_id' | 'engagement_id' | 'product' | 'unit' | 'entitled_quantity' | 'unit_price' | 'currency' | 'term_start' | 'term_end'
  | 'true_up_date' | 'true_up_owner' | 'usage_unit' | 'conversion_factor' | 'is_ai' | 'model_tier' | 'retention_terms' | 'training_terms'>>;
export async function saveLicence(tenant: string, id: string | null, l: LicenceInput) {
  const { error } = id ? await gov.from('licences').update(l).eq('id', id) : await gov.from('licences').insert({ ...l, tenant_id: tenant });
  if (error) fail(error);
}
export async function recordUsage(tenant: string, licence: string, month: string, quantity: number, unit: string | null) {
  const { error } = await gov.from('licence_usage').insert({ tenant_id: tenant, licence_id: licence, month, quantity, unit: unit || null });
  if (error && (error as { code?: string }).code === '23505') {
    const { error: e2 } = await gov.from('licence_usage').update({ quantity, unit: unit || null }).eq('licence_id', licence).eq('month', month);
    if (e2) fail(e2);
  } else if (error) fail(error);
}
export const importLicenceUsage = (tenant: string, data: { product: string; month: string; quantity: number; unit?: string }[]) =>
  rpc<number>('import_licence_usage', { p_tenant: tenant, p_rows: data });
/** Reads "product,month,quantity[,unit]" lines; a header row is skipped. */
export function parseUsageCsv(text: string) {
  const out: { product: string; month: string; quantity: number; unit?: string }[] = [];
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split(',').map(c => c.trim().replace(/^"|"$/g, ''));
    if (cells.length < 3 || !cells[0]) continue;
    const q = Number(cells[2]);
    if (!Number.isFinite(q)) continue;
    const month = /^\d{4}-\d{2}$/.test(cells[1]) ? `${cells[1]}-01` : cells[1];
    out.push({ product: cells[0], month, quantity: q, ...(cells[3] ? { unit: cells[3] } : {}) });
  }
  return out;
}

/* --------------------- Renewals, exit, hypercare (P2.10) ------------------ */

export type RenewalDecision = 'renew' | 'renegotiate' | 'resource' | 'exit';
export interface RenewalBrief {
  performance?: { months: number; sla_met: number; sla_breached: number; first_time_acceptances: number; acceptances: number };
  spend_12m?: number; contract_value?: number | null; exceptions?: { open: number; closed?: number; waived?: number }; disputes?: { open: number };
  compliance?: Record<string, number>; options?: { option: RenewalDecision; note: string }[]; action_by?: string; drafted?: string;
}
export interface Renewal {
  id: string; tenant_id: string; ref: string; key_date_id: string; agreement_id: string | null; engagement_id: string | null; supplier_id: string | null;
  title: string; key_date: string; action_by: string; owner_user: string | null; brief: RenewalBrief | null; brief_confirmed_at: string | null;
  decision: RenewalDecision | null; next_term_value: number | null; decision_reason: string | null; late: boolean; approval_request_id: string | null;
  status: 'open' | 'pending_approval' | 'decided' | 'closed'; decided_at: string | null; negotiation_done: boolean; protective_requested_at: string | null;
  protective_choice: 'protective_notice' | 'accept_auto_renewal' | null; created_at: string;
  supplier?: { name: string } | null; engagement?: { ref: string; title: string; currency: string } | null;
}
export interface ContractNotice {
  id: string; agreement_id: string; renewal_id: string | null; exit_plan_id: string | null; kind: 'renewal' | 'non_renewal' | 'protective_non_renewal' | 'termination';
  body: string; notice_address: string; notice_method: string; status: 'pending_approval' | 'approved' | 'refused' | 'sent'; approval_request_id: string | null;
  sent_at: string | null; proof_note: string | null; created_at: string;
}
export const RENEWAL_DECISION: Record<RenewalDecision, string> = { renew: 'Renew', renegotiate: 'Renegotiate', resource: 'Re-source', exit: 'Exit' };
export const NOTICE_KIND: Record<ContractNotice['kind'], string> = {
  renewal: 'Renewal', non_renewal: 'Non-renewal', protective_non_renewal: 'Protective non-renewal', termination: 'Termination',
};
const RN_COLS = '*, supplier:suppliers(name), engagement:engagements(ref, title, currency)';
export const listRenewals = (tenant: string) => rows<Renewal>(gov.from('renewals').select(RN_COLS).eq('tenant_id', tenant).order('action_by'));
export const getRenewal = (id: string) => one<Renewal>(gov.from('renewals').select(RN_COLS).eq('id', id).maybeSingle(), 'Renewal');
export const startRenewal = (keyDate: string) => rpc<string>('start_renewal', { p_key_date: keyDate });
export const draftRenewalBrief = (id: string) => rpc<RenewalBrief>('draft_renewal_brief', { p_renewal: id });
export const confirmRenewalBrief = (id: string) => rpc('confirm_renewal_brief', { p_renewal: id });
export const recordRenewalDecision = (id: string, d: RenewalDecision, value: number, reason: string) =>
  rpc<string>('record_renewal_decision', { p_renewal: id, p_decision: d, p_next_term_value: value, p_reason: reason });
export const markNegotiationDone = (id: string, note: string) => rpc('mark_negotiation_done', { p_renewal: id, p_note: note });
export const recordProtectiveChoice = (id: string, choice: 'protective_notice' | 'accept_auto_renewal', note: string) =>
  rpc('record_protective_choice', { p_renewal: id, p_choice: choice, p_note: note });
export const listContractNotices = (filter: { renewal?: string; exit?: string }) => {
  let q = gov.from('contract_notices').select('*');
  if (filter.renewal) q = q.eq('renewal_id', filter.renewal);
  if (filter.exit) q = q.eq('exit_plan_id', filter.exit);
  return rows<ContractNotice>(q.order('created_at', { ascending: false }));
};
export const noticeAddress = (agreement: string) => rpc<string | null>('agreement_notice_address', { p_agreement: agreement });
export const requestContractNotice = (agreement: string, kind: ContractNotice['kind'], body: string, renewal?: string | null, exit?: string | null) =>
  rpc<string>('request_contract_notice', { p_agreement: agreement, p_kind: kind, p_body: body, p_renewal: renewal || null, p_exit: exit || null });
export const recordNoticeSent = (notice: string, proof: string | null, note: string) =>
  rpc('record_contract_notice_sent', { p_notice: notice, p_proof_document: proof, p_note: note });

export type ExitItemKind = 'knowledge_transfer' | 'data_return' | 'deletion_certificate' | 'asset_return' | 'access_revocation' | 'final_invoice' | 'other';
export interface ExitPlan {
  id: string; tenant_id: string; ref: string; engagement_id: string; supplier_id: string; renewal_id: string | null; kind: 'planned' | 'early_termination' | 'replacement';
  reason: string; cutover_date: string | null; replacement_demand_id: string | null; replacement_engagement_id: string | null; sourcing_event_id: string | null;
  status: 'open' | 'completed'; completed_at: string | null; created_at: string;
  supplier?: { name: string; status: string } | null; engagement?: { ref: string; title: string; currency: string; agreement_id: string | null } | null;
}
export interface ExitItem {
  id: string; plan_id: string; kind: ExitItemKind; title: string; owner_user: string | null; due_date: string | null; status: 'open' | 'done' | 'issue' | 'not_needed';
  document_id: string | null; accepted_at: string | null; note: string | null; ai_drafted: boolean;
}
export const EXIT_KIND: Record<ExitPlan['kind'], string> = { planned: 'Planned exit', early_termination: 'Early termination', replacement: 'Replacement' };
export const EXIT_ITEM_TONE: Record<ExitItem['status'], 'neutral' | 'good' | 'bad'> = { open: 'neutral', done: 'good', issue: 'bad', not_needed: 'neutral' };
const XP_COLS = '*, supplier:suppliers(name, status), engagement:engagements!exit_plans_engagement_id_fkey(ref, title, currency, agreement_id)';
export const listExitPlans = (tenant: string) => rows<ExitPlan>(gov.from('exit_plans').select(XP_COLS).eq('tenant_id', tenant).order('created_at', { ascending: false }));
export const getExitPlan = (id: string) => one<ExitPlan>(gov.from('exit_plans').select(XP_COLS).eq('id', id).maybeSingle(), 'Exit plan');
export const listExitItems = (plan: string) => rows<ExitItem>(gov.from('exit_items').select('*').eq('plan_id', plan).order('created_at'));
export const draftExitPlan = (engagement: string, kind: ExitPlan['kind'], reason: string, renewal?: string | null, cutover?: string | null) =>
  rpc<string>('draft_exit_plan', { p_engagement: engagement, p_kind: kind, p_reason: reason, p_renewal: renewal || null, p_cutover: cutover || null });
export const updateExitItem = (item: string, owner: string | null, due: string | null, note?: string) =>
  rpc('update_exit_item', { p_item: item, p_owner: owner, p_due: due, p_note: note ?? null });
export const completeExitItem = (item: string, note: string, notNeeded = false) => rpc('complete_exit_item', { p_item: item, p_note: note, p_not_needed: notNeeded });
export const acceptExitCertificate = (item: string, document: string, note?: string) =>
  rpc('accept_exit_certificate', { p_item: item, p_document: document, p_note: note ?? null });
export const markExitItemIssue = (item: string, note: string) => rpc('mark_exit_item_issue', { p_item: item, p_note: note });
export const revokeAccessGrant = (grant: string, note: string) => rpc('revoke_access_grant', { p_grant: grant, p_note: note });
export const markSupplierExited = (supplier: string) => rpc('mark_supplier_exited', { p_supplier: supplier });
export const completeExit = (plan: string) => rpc('complete_exit', { p_plan: plan });
export const startEarlyTermination = (engagement: string, reason: string, notice: string) =>
  rpc<string>('start_early_termination', { p_engagement: engagement, p_reason: reason, p_notice: notice });
export interface FinalReconciliation {
  currency: string; accepted_value: number; approved_timesheet_value: number; invoiced_approved: number; invoiced_pending: number; credited: number;
  accepted?: unknown; pending?: unknown;
}
export const finalInvoiceReconciliation = (engagement: string) => rpc<FinalReconciliation>('final_invoice_reconciliation', { p_engagement: engagement });
export const linkExitReplacement = (plan: string, demand: string | null, engagement: string | null, cutover: string | null) =>
  rpc('link_exit_replacement', { p_plan: plan, p_demand: demand, p_engagement: engagement, p_cutover: cutover });
export const createResourcingDemand = (engagement: string, renewal: string | null, exit: string | null, incumbentInvited: boolean, reason: string) =>
  rpc<string>('create_resourcing_demand', { p_engagement: engagement, p_renewal: renewal, p_exit: exit, p_incumbent_invited: incumbentInvited, p_reason: reason });
export const setHypercare = (engagement: string, days: number) => rpc('set_hypercare', { p_engagement: engagement, p_business_days: days });

/* ---------------------------- Sourcing (P2.11) ---------------------------- */

export type RfxKind = 'rfi' | 'rfp' | 'rfq';
export type RfxStatus = 'draft' | 'pending_publish' | 'published' | 'closed' | 'evaluating' | 'shortlist_pending' | 'shortlisted' | 'award_pending' | 'awarded' | 'award_failed' | 'cancelled';
export interface RfxQuestion { id: string; text: string; mandatory?: boolean }
export interface PricingItem { item: string; basis: 'fixed' | 'monthly' | 'hourly' | 'daily'; amount?: number; quantity?: number; confidence?: number; confirmed?: boolean }
export interface RfxDocument { sections: { title: string; body: string }[]; questions: RfxQuestion[]; pricing_schedule: PricingItem[] }
export interface SourcingEvent {
  id: string; tenant_id: string; ref: string; demand_id: string | null; renewal_id: string | null; exit_plan_id: string | null; title: string; kind: RfxKind;
  status: RfxStatus; response_state: 'none' | 'single' | 'single_approved' | 'competitive' | null; deadline: string | null; time_zone: string;
  document: RfxDocument; doc_version: number; ai_drafted: boolean; term_months: number; hours_per_day: number; owner_user: string | null; plan_locked: boolean;
  approval_request_id: string | null; cancel_reason: string | null; award_participant_id: string | null; award_value: number | null; award_reason: string | null;
  award_agreement_id: string | null; created_at: string;
}
export interface Criterion { id: string; name: string; weight: number; pass_fail: boolean; sort: number }
export interface Evaluator { id: string; user_id: string; coi_declared_at: string | null; coi_conflict: boolean | null; coi_note: string | null; removed: boolean; submitted_at: string | null }
export interface Participant { id: string; supplier_id: string; status: string; incumbent: boolean; reason: string | null; invited_at: string; supplier?: { name: string } | null }
export interface Amendment { id: string; version: number; summary: string; old_deadline: string | null; new_deadline: string | null; forced: boolean; issued_at: string }
export interface Question { id: string; participant_id: string; question: string; answer_draft: string | null; answer: string | null; status: 'asked' | 'approved'; created_at: string }
export interface Proposal {
  id: string; participant_id: string; version: number; submitted_at: string; submitted_side: 'supplier' | 'customer'; document_id: string | null;
  answers: Record<string, string>; pricing: PricingItem[]; currency: string; term_months: number | null; commitments: string[]; assumptions: string[]; deviations: string[];
}
export interface Clarification { id: string; proposal_id: string; question: string; due_date: string; answer: string | null; answered_at: string | null }
export interface Score { id: string; evaluator_id: string; participant_id: string; criterion_id: string; score: number; rationale: string; submitted: boolean }
export interface ResultRow { participant_id: string; supplier: string; status: string; weighted_score: number | null; passed: boolean | null; moderation_outstanding: number; pricing_confirmed: boolean; latest_version: number | null }
export interface ModerationRow { participant_id: string; criterion_id: string; low: number; high: number; scores: number[]; moderated: boolean }
export interface Comparison {
  assumptions: string[];
  suppliers: { participant_id: string; supplier: string; version: number; currency: string; term_months: number | null; term_value_gbp: number; pricing_confirmed: boolean; flag: string | null; assumptions: number; deviations: number }[];
}
export interface AwardLetter { id: string; participant_id: string; kind: 'successful' | 'unsuccessful'; body: string; status: 'draft' | 'sent'; sent_at: string | null }
export interface NegotiationRound { id: string; participant_id: string; round: number; kind: 'concession' | 'bafo' | 'playbook' | 'note'; summary: string; value: number | null; created_at: string }
export const RFX_STATUS: Record<RfxStatus, string> = {
  draft: 'Draft', pending_publish: 'Awaiting approval to publish', published: 'Open for responses', closed: 'Submissions closed', evaluating: 'Evaluating',
  shortlist_pending: 'Shortlist awaiting approval', shortlisted: 'Shortlisted', award_pending: 'Award awaiting approval', awarded: 'Awarded',
  award_failed: 'Award did not complete', cancelled: 'Cancelled',
};
export const RFX_TONE: Record<RfxStatus, 'neutral' | 'accent' | 'warn' | 'good' | 'bad'> = {
  draft: 'neutral', pending_publish: 'accent', published: 'accent', closed: 'warn', evaluating: 'warn', shortlist_pending: 'accent', shortlisted: 'warn',
  award_pending: 'accent', awarded: 'good', award_failed: 'bad', cancelled: 'neutral',
};
export const RFX_KIND: Record<RfxKind, string> = { rfi: 'RFI', rfp: 'RFP', rfq: 'RFQ' };
export const listSourcing = (tenant: string) =>
  rows<SourcingEvent>(gov.from('sourcing_events').select('*').eq('tenant_id', tenant).order('created_at', { ascending: false }));
export const getSourcing = (id: string) => one<SourcingEvent>(gov.from('sourcing_events').select('*').eq('id', id).maybeSingle(), 'Sourcing event');
export const listCriteria = (event: string) => rows<Criterion>(gov.from('evaluation_criteria').select('*').eq('event_id', event).order('sort'));
export const listEvaluators = (event: string) => rows<Evaluator>(gov.from('evaluators').select('*').eq('event_id', event));
export const listParticipants = (event: string) =>
  rows<Participant>(gov.from('sourcing_participants').select('*, supplier:suppliers(name)').eq('event_id', event).order('invited_at'));
export const listAmendments = (event: string) => rows<Amendment>(gov.from('rfx_amendments').select('*').eq('event_id', event).order('version'));
export const listQuestions = (event: string) => rows<Question>(gov.from('rfx_questions').select('*').eq('event_id', event).order('created_at'));
export const listProposals = (event: string) => rows<Proposal>(gov.from('proposals').select('*').eq('event_id', event).order('version', { ascending: false }));
export const listClarifications = (proposals: string[]) =>
  proposals.length ? rows<Clarification>(gov.from('proposal_clarifications').select('*').in('proposal_id', proposals).order('created_at')) : Promise.resolve([]);
export const listScores = (event: string) => rows<Score>(gov.from('evaluation_scores').select('*').eq('event_id', event));
export const listAwardLetters = (event: string) => rows<AwardLetter>(gov.from('award_letters').select('*').eq('event_id', event));
export const listNegotiation = (event: string) => rows<NegotiationRound>(gov.from('negotiation_rounds').select('*').eq('event_id', event).order('created_at'));
export const createSourcingEvent = (tenant: string, demand: string | null, kind: RfxKind, title: string) =>
  rpc<string>('create_sourcing_event', { p_tenant: tenant, p_demand: demand, p_kind: kind, p_title: title });
export const updateSourcingEvent = (id: string, p: { title: string; kind: RfxKind; document: RfxDocument; deadline: string | null; timeZone?: string; termMonths?: number; hoursPerDay?: number }) =>
  rpc('update_sourcing_event', { p_event: id, p_title: p.title, p_kind: p.kind, p_document: p.document, p_deadline: p.deadline,
    p_time_zone: p.timeZone ?? null, p_term_months: p.termMonths ?? null, p_hours_per_day: p.hoursPerDay ?? null });
export const setEvaluationPlan = (id: string, criteria: { name: string; weight: number; pass_fail?: boolean }[]) =>
  rpc<number>('set_evaluation_plan', { p_event: id, p_criteria: criteria });
export const setEvaluators = (id: string, users: string[]) => rpc('set_evaluators', { p_event: id, p_users: users });
export const declareCoi = (id: string, conflict: boolean, note: string) => rpc('declare_coi', { p_event: id, p_conflict: conflict, p_note: note });
export const inviteParticipant = (id: string, supplier: string, invite = true, reason: string | null = null, incumbent = false) =>
  rpc<string>('invite_participant', { p_event: id, p_supplier: supplier, p_invite: invite, p_reason: reason, p_incumbent: incumbent });
export const requestRfxPublish = (id: string) => rpc<string>('request_rfx_publish', { p_event: id });
export const issueAmendment = (id: string, summary: string, document: RfxDocument | null, newDeadline: string | null) =>
  rpc<string>('issue_amendment', { p_event: id, p_summary: summary, p_document: document, p_new_deadline: newDeadline });
export const askRfxQuestion = (id: string, question: string) => rpc<string>('ask_rfx_question', { p_event: id, p_question: question });
export const approveRfxAnswer = (question: string, answer: string) => rpc('approve_rfx_answer', { p_question: question, p_answer: answer });
export const rfxQuestionsFor = (id: string) =>
  rpc<{ id: string; question: string; answer: string | null; status: string; mine: boolean; created_at: string; approved_at: string | null }[]>('rfx_questions_for', { p_event: id }).then(d => d ?? []);
export const proposalPrecheck = (id: string, answers: Record<string, string>, pricing: PricingItem[]) =>
  rpc<{ missing_answers: { id: string; text: string }[]; pricing_missing: boolean }>('proposal_precheck', { p_event: id, p_answers: answers, p_pricing: pricing });
export const submitProposal = (id: string, p: { answers: Record<string, string>; pricing: PricingItem[]; currency: string; termMonths: number | null; document?: string | null;
                                                assumptions: string[]; deviations: string[]; commitments: string[] }) =>
  rpc<number>('submit_proposal', { p_event: id, p_answers: p.answers, p_pricing: p.pricing, p_currency: p.currency, p_term_months: p.termMonths,
    p_document: p.document ?? null, p_assumptions: p.assumptions, p_deviations: p.deviations, p_commitments: p.commitments });
export const recordProposal = (participant: string, p: { document: string | null; pricing: PricingItem[]; currency: string; termMonths: number | null;
                                                         assumptions: string[]; deviations: string[]; commitments: string[] }) =>
  rpc<number>('record_proposal', { p_participant: participant, p_document: p.document, p_pricing: p.pricing, p_currency: p.currency, p_term_months: p.termMonths,
    p_assumptions: p.assumptions, p_deviations: p.deviations, p_commitments: p.commitments });
export const confirmProposalPrice = (proposal: string, index: number, amount: number) =>
  rpc('confirm_proposal_price', { p_proposal: proposal, p_index: index, p_amount: amount });
export const requestClarification = (proposal: string, question: string, due: string) =>
  rpc<string>('request_proposal_clarification', { p_proposal: proposal, p_question: question, p_due: due });
export const answerClarification = (id: string, answer: string) => rpc('answer_proposal_clarification', { p_clarification: id, p_answer: answer });
export const reopenSubmissions = (id: string, deadline: string, reason: string) => rpc('reopen_submissions', { p_event: id, p_deadline: deadline, p_reason: reason });
export const closeSubmissions = (id: string) => rpc<string>('close_submissions', { p_event: id });
export const cancelSourcing = (id: string, reason: string) => rpc('cancel_sourcing', { p_event: id, p_reason: reason });
export const withdrawParticipant = (participant: string, reason: string) => rpc('withdraw_participant', { p_participant: participant, p_reason: reason });
export const submitScores = (id: string, scores: { participant: string; criterion: string; score: number; rationale: string }[], final = true) =>
  rpc<number>('submit_scores', { p_event: id, p_scores: scores, p_final: final });
export const scoresReleased = (id: string) => rpc<boolean>('scores_released', { p_event: id });
export const moderationNeeded = (id: string) => rpc<ModerationRow[]>('moderation_needed', { p_event: id }).then(d => d ?? []);
export const moderateScore = (id: string, participant: string, criterion: string, score: number, reason: string) =>
  rpc('moderate_score', { p_event: id, p_participant: participant, p_criterion: criterion, p_score: score, p_reason: reason });
export const evaluationResults = (id: string) => rpc<ResultRow[]>('evaluation_results', { p_event: id }).then(d => d ?? []);
export const commercialComparison = (id: string) => rpc<Comparison>('commercial_comparison', { p_event: id });
export const requestShortlist = (id: string, participants: string[], reason: string) =>
  rpc<string>('request_shortlist', { p_event: id, p_participants: participants, p_reason: reason });
export const recommendAward = (id: string, participant: string, value: number, reason: string) =>
  rpc<string>('recommend_award', { p_event: id, p_participant: participant, p_full_term_value: value, p_reason: reason });
export const markAwardFailed = (id: string, reason: string) => rpc('mark_award_failed', { p_event: id, p_reason: reason });
export const draftAwardLetters = (id: string) => rpc<number>('draft_award_letters', { p_event: id });
export const sendAwardLetters = (id: string) => rpc<number>('send_award_letters', { p_event: id });
export const addNegotiationRound = (participant: string, kind: NegotiationRound['kind'], summary: string, value: number | null) =>
  rpc<string>('add_negotiation_round', { p_participant: participant, p_kind: kind, p_summary: summary, p_value: value });

/* Supplier side */
export interface MyRfx {
  event_id: string; ref: string; title: string; kind: RfxKind; status: RfxStatus; deadline: string | null; time_zone: string; customer: string;
  participant_id: string; participant_status: string; latest_version: number | null; doc_version: number;
}
export const myRfx = () => rpc<MyRfx[]>('my_rfx').then(d => d ?? []);
export const myLetters = (participant: string) =>
  rows<AwardLetter>(gov.from('award_letters').select('*').eq('participant_id', participant).eq('status', 'sent'));
export const myClarifications = (participant: string) =>
  rows<Clarification & { proposal?: { participant_id: string } | null }>(gov.from('proposal_clarifications').select('*, proposal:proposals!inner(participant_id)').eq('proposal.participant_id', participant));

/* ----------------------- Reviews and grade (P2.12) ------------------------ */

export interface Review {
  id: string; tenant_id: string; supplier_id: string; supplier_tenant_id: string; engagement_id: string; author_user: string; author_first_name: string;
  rating: number; title: string; body: string; status: 'pending' | 'published' | 'rejected'; moderation_due: string; moderation_note: string | null; redacted: boolean;
  response: string | null; response_status: 'none' | 'pending' | 'published' | 'rejected'; created_at: string;
}
export interface Grade { method_version: string; contributors: number; graded: boolean; score: number | null; grade: string | null; consent?: boolean }
export interface PublicProfile {
  display_name: string; summary: string | null; services: string[] | null; location: string | null; website: string | null; supplier_type: string | null;
  certifications?: unknown; grade: string | null; grade_label: string | null; method_version: string | null; reviews_note: string | null;
  reviews: { first_name: string; rating: number; title: string; body: string; response: string | null; created_at: string }[];
}
export interface QueueItem { id: string; kind: 'review' | 'response'; supplier: string; customer: string; first_name: string; rating: number; title: string; body: string; response: string | null; due: string; created_at: string }
export interface GradeChallenge { id: string; supplier_tenant_id: string; reason: string; due_date: string; status: 'open' | 'resolved'; resolution: string | null; created_at: string }
export const REVIEW_STATUS: Record<Review['status'], string> = { pending: 'Awaiting moderation', published: 'Published', rejected: 'Not published' };
export const listReviewsWritten = (tenant: string, engagement?: string) => {
  let q = gov.from('supplier_reviews').select('*').eq('tenant_id', tenant);
  if (engagement) q = q.eq('engagement_id', engagement);
  return rows<Review>(q.order('created_at', { ascending: false }));
};
export const listReviewsAbout = (supplierTenant: string) =>
  rows<Review>(gov.from('supplier_reviews').select('*').eq('supplier_tenant_id', supplierTenant).eq('status', 'published').order('created_at', { ascending: false }));
export const writeReview = (engagement: string, rating: number, title: string, body: string) =>
  rpc<string>('write_review', { p_engagement: engagement, p_rating: rating, p_title: title, p_body: body });
export const moderateReview = (id: string, publish: boolean, note: string, redacted?: string | null) =>
  rpc('moderate_review', { p_review: id, p_publish: publish, p_note: note, p_redacted_body: redacted || null });
export const respondToReview = (id: string, response: string) => rpc('respond_to_review', { p_review: id, p_response: response });
export const moderateReviewResponse = (id: string, publish: boolean, note: string) => rpc('moderate_review_response', { p_review: id, p_publish: publish, p_note: note });
export const setReviewConsent = (supplierTenant: string, consent: boolean) => rpc('set_review_consent', { p_supplier_tenant: supplierTenant, p_consent: consent });
export const myGrade = (supplierTenant: string) => rpc<Grade>('my_grade', { p_supplier_tenant: supplierTenant });
export const publicSupplierProfile = (supplierTenant: string) => rpc<PublicProfile>('public_supplier_profile', { p_supplier_tenant: supplierTenant });
export const challengeGrade = (supplierTenant: string, reason: string) => rpc<string>('challenge_grade', { p_supplier_tenant: supplierTenant, p_reason: reason });
export const resolveGradeChallenge = (id: string, resolution: string) => rpc('resolve_grade_challenge', { p_challenge: id, p_resolution: resolution });
export const reviewQueue = () => rpc<QueueItem[]>('review_queue').then(d => d ?? []);
export const listGradeChallenges = (supplierTenant?: string) => {
  let q = gov.from('grade_challenges').select('*');
  if (supplierTenant) q = q.eq('supplier_tenant_id', supplierTenant);
  return rows<GradeChallenge>(q.order('created_at', { ascending: false }));
};

/** "2027-03-01T17:00" in a time zone, as shown to people. */
export const fmtDeadline = (iso: string | null, tz = 'Europe/London') =>
  iso ? new Intl.DateTimeFormat('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: tz, timeZoneName: 'short' }).format(new Date(iso)) : '—';
