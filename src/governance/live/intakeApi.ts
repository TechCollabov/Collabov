import { supabase } from '../../lib/supabase';
import { gov } from '../workspace';
import { fail } from './api';

/* Demand intake (P1.4), Decision Compass (P1.5), command centre (P1.18),
 * AI controls (P1.19), connectors (P1.20) and contract search (P1.22). */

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

/** Call the gov-assist edge function. Network or server failure → null (manual path). */
export async function assist<T>(body: Record<string, unknown>): Promise<T | null> {
  try {
    const { data, error } = await supabase.functions.invoke('gov-assist', { body });
    if (error) return null;
    return data as T;
  } catch {
    return null;
  }
}

/* ----------------------------------- Demand ----------------------------------- */

export const CATEGORY: Record<string, string> = {
  managed_it_services: 'Managed IT services', cloud_infrastructure: 'Cloud and infrastructure', application_development: 'Application development',
  it_support: 'IT support and service desk', cybersecurity: 'Cyber security', data_analytics: 'Data and analytics', software_licensing: 'Software and licensing',
  it_consulting: 'IT consulting', staff_augmentation: 'Staff augmentation', network_telecoms: 'Network and telecoms',
};
export const REQ_KIND: Record<string, string> = { functional: 'Functional', service_level: 'Service level', location: 'Location', security: 'Security', commercial: 'Commercial' };
export const DEMAND_STATUS: Record<string, string> = { draft: 'Draft', submitted: 'Awaiting budget approval', open: 'Open', rejected: 'Rejected', closed: 'Closed' };
export const ROUTE: Record<string, string> = { compass: 'Decision Compass', discovery: 'Supplier discovery', byov: 'Existing supplier (BYOV)', rfx: 'RFx (Phase 2)' };

export interface Demand {
  id: string; tenant_id: string; ref: string; title: string; business_unit: string | null; need_by: string | null; category: string | null;
  description: string; budget_mode: 'fixed' | 'range' | 'unknown'; budget_min: number | null; budget_max: number | null; budget_cap: number | null;
  currency: string; status: 'draft' | 'submitted' | 'open' | 'rejected' | 'closed'; budget_approved: boolean; approval_request_id: string | null;
  route: string | null; route_note: string | null; decision_note: string | null; conversation: { role: 'user' | 'assistant'; text: string }[];
  draft_expires_on: string; requested_by: string; created_at: string; submitted_at: string | null;
}
export interface Requirement {
  id: string; demand_id: string; kind: string; text: string; hard: boolean; source: 'user_stated' | 'ai_inferred'; confirmed: boolean; created_at: string;
}
export const listDemands = (tenant: string) =>
  rows<Demand>(gov.from('demands').select('*').eq('tenant_id', tenant).order('created_at', { ascending: false }));
export async function getDemand(id: string): Promise<Demand> {
  const { data, error } = await gov.from('demands').select('*').eq('id', id).single();
  if (error) fail(error);
  return data as Demand;
}
export async function createDemand(tenant: string, d: Partial<Demand>): Promise<Demand> {
  const { data, error } = await gov.from('demands').insert({ tenant_id: tenant, ...d }).select('*').single();
  if (error) fail(error);
  return data as Demand;
}
export async function updateDemand(id: string, d: Partial<Demand>) {
  const { error } = await gov.from('demands').update(d).eq('id', id);
  if (error) fail(error);
}
export const deleteDemand = async (id: string) => { const { error } = await gov.from('demands').delete().eq('id', id); if (error) fail(error); };
export const listRequirements = (demand: string) =>
  rows<Requirement>(gov.from('demand_requirements').select('*').eq('demand_id', demand).order('created_at'));
export async function addRequirement(tenant: string, demand: string, r: { kind: string; text: string; hard: boolean; source?: 'user_stated' | 'ai_inferred' }) {
  const { error } = await gov.from('demand_requirements').insert({ tenant_id: tenant, demand_id: demand, ...r });
  if (error) fail(error);
}
export async function updateRequirement(id: string, r: Partial<Pick<Requirement, 'text' | 'hard' | 'confirmed' | 'kind'>>) {
  const { error } = await gov.from('demand_requirements').update(r).eq('id', id);
  if (error) fail(error);
}
export const deleteRequirement = async (id: string) => { const { error } = await gov.from('demand_requirements').delete().eq('id', id); if (error) fail(error); };
export const demandGaps = (id: string) => rpc<{ field: string; blocks: string }[]>('demand_gaps', { p_demand: id }).then(d => d ?? []);
export const demandDuplicates = (id: string) => rpc<{ kind: string; id: string; ref: string; title: string; owner: string | null }[]>('demand_duplicates', { p_demand: id }).then(d => d ?? []);
export const submitDemand = (id: string) => rpc<'open' | 'submitted'>('submit_demand', { p_demand: id });
export const routeDemand = (id: string, route: string, note?: string) => rpc('route_demand', { p_demand: id, p_route: route, p_note: note ?? null });
export const closeDemand = (id: string, note: string) => rpc('close_demand', { p_demand: id, p_note: note });

export interface Brief {
  out_of_scope: boolean; title: string | null; business_unit: string | null; need_by: string | null; category: string | null;
  budget_mode: 'fixed' | 'range' | 'unknown'; budget_min: number | null; budget_max: number | null;
  requirements: { kind: string; text: string; hard: boolean; stated: boolean }[]; next_question: string | null; confidence: number;
}
export const captureDemand = (tenant: string, messages: { role: string; text: string }[]) =>
  assist<{ brief?: Brief; run_id?: string; fallback?: boolean; message?: string }>({ task: 'capture_demand', tenant_id: tenant, messages });

/* ---------------------------------- Compass ---------------------------------- */

export const OPTION: Record<string, string> = {
  in_house: 'In-house', staff_augmentation: 'Staff augmentation', dedicated_team: 'Dedicated team', managed_service: 'Managed service', project_outsourcing: 'Project outsourcing',
};
/** Question set v1: the wording; the scoring lives in the database (gov.compass_questions). */
export const QUESTIONS: { key: string; q: string; options: [string, string][] }[] = [
  { key: 'outcome_clarity', q: 'How clearly can you describe the outcome you need?', options: [['clear', 'Clearly: a defined deliverable'], ['partial', 'Partly'], ['unclear', 'Not yet']] },
  { key: 'duration', q: 'How long will you need it?', options: [['lt3m', 'Under 3 months'], ['3to12m', '3 to 12 months'], ['gt12m', 'Over a year'], ['ongoing', 'Ongoing, no end date']] },
  { key: 'internal_skills', q: 'Do you have the skills in-house today?', options: [['none', 'No'], ['some', 'Some'], ['strong', 'Yes, strong']] },
  { key: 'management_capacity', q: 'How much time can your team give to managing the work day to day?', options: [['low', 'Very little'], ['medium', 'Some'], ['high', 'Plenty']] },
  { key: 'control_need', q: 'How much direct control do you need over who does the work and how?', options: [['low', 'Little: outcomes matter'], ['medium', 'Some'], ['high', 'A lot']] },
  { key: 'scope_stability', q: 'How stable is the scope?', options: [['fixed', 'Fixed'], ['evolving', 'Will evolve'], ['unknown', 'Not known yet']] },
  { key: 'volume', q: 'How many people will the work need?', options: [['small', '1 or 2'], ['medium', '3 to 8'], ['large', '9 or more']] },
  { key: 'strategic', q: 'How strategic is this work to your organisation?', options: [['core', 'Core: a differentiator'], ['supporting', 'Supporting'], ['commodity', 'A commodity']] },
  { key: 'budget_model', q: 'Which budget model suits you?', options: [['fixed_price', 'Fixed price'], ['time_materials', 'Time and materials'], ['either', 'Either']] },
  { key: 'urgency', q: 'How soon must it start?', options: [['asap', 'As soon as possible'], ['months', 'Within a few months'], ['flexible', 'Flexible']] },
  { key: 'knowledge_retention', q: 'Must you keep the knowledge in-house afterwards?', options: [['critical', 'Yes, critical'], ['useful', 'Useful'], ['not_needed', 'Not needed']] },
  { key: 'hiring_ability', q: 'How easy is it for you to hire these skills?', options: [['hard', 'Hard'], ['possible', 'Possible'], ['easy', 'Easy']] },
];
export interface CompassScore {
  complete: boolean; missing: string[]; scores?: Record<string, number>; ranking?: string[]; close_call?: boolean; drivers?: Record<string, string[]>;
}
export interface CompassResult {
  id: string; tenant_id: string | null; demand_id: string | null; answers: Record<string, string>; result: CompassScore; previous_id: string | null;
  explanation: string | null; explanation_source: 'ai' | 'template' | null; decision: string | null; rationale: string | null;
  decided_by: string | null; decided_at: string | null; created_at: string;
}
export const compassScore = (answers: Record<string, string>) => rpc<CompassScore>('compass_score', { p_answers: answers });
export async function saveCompass(answers: Record<string, string>, tenant: string | null, demand?: string | null, previous?: string | null) {
  const d = await rpc<{ id: string; token: string | null; result: CompassScore }[]>('save_compass',
    { p_answers: answers, p_tenant: tenant, p_demand: demand ?? null, p_previous: previous ?? null });
  return d[0];
}
export const compassByToken = (token: string) => rpc<{ id: string; answers: Record<string, string>; result: CompassScore; explanation: string | null } | null>('compass_by_token', { p_token: token });
export const claimCompass = (token: string, tenant: string) => rpc<string>('claim_compass', { p_token: token, p_tenant: tenant });
export const listCompass = (tenant: string, demand?: string) => {
  let q = gov.from('compass_results').select('*').eq('tenant_id', tenant);
  if (demand) q = q.eq('demand_id', demand);
  return rows<CompassResult>(q.order('created_at', { ascending: false }).limit(50));
};
export const decideCompass = (id: string, option: string, rationale: string) => rpc('decide_compass', { p_result: id, p_option: option, p_rationale: rationale });
export const explainCompass = (id: string, token?: string | null) =>
  assist<{ explanation?: string; source?: string; error?: string }>({ task: 'compass_explain', result_id: id, token: token ?? null });
export const pendingCompass = {
  key: 'collabov.compass.token',
  get: () => { try { return localStorage.getItem('collabov.compass.token'); } catch { return null; } },
  set: (t: string) => { try { localStorage.setItem('collabov.compass.token', t); } catch { /* private mode */ } },
  clear: () => { try { localStorage.removeItem('collabov.compass.token'); } catch { /* private mode */ } },
};

/* ------------------------------- Command centre ------------------------------- */

export interface AttentionRow { kind: string; ref: string | null; title: string; due: string | null; amount: number | null; link: string }
export interface CommandCentre {
  attention: AttentionRow[];
  exceptions: { severity: string; band: '0-5' | '6-15' | '16+'; n: number }[];
  key_dates: { id: string; label: string; key_date: string | null; action_by: string; red: boolean }[];
  health: { green: number; amber: number; red: number; unknown: number };
  doa: { code: string; min: number; max: number | null; approver: string; levels: string[] | null }[];
  counts: { engagements: number; suppliers: number };
  ai_summary_enabled: boolean;
}
export const commandCentre = (tenant: string) => rpc<CommandCentre>('command_centre', { p_tenant: tenant });
export interface SupplierCentre {
  customers: { tenant: string; name: string }[];
  exceptions: { id: string; ref: string; title: string; due: string | null; engagement: string; severity: string }[];
  evidence_due: { id: string; description: string; due: string; engagement: string }[];
  timesheets_due: { id: string; period_start: string; status: string; engagement: string }[];
  acceptance_pending: { id: string; engagement: string; deemed_on: string | null }[];
  engagements: { id: string; ref: string; title: string; customer: string }[];
}
export const supplierCentre = (tenant: string) => rpc<SupplierCentre>('supplier_command_centre', { p_tenant: tenant });
export const touchVisit = (tenant: string) => rpc<string | null>('touch_visit', { p_tenant: tenant });
export const completeTask = (id: string, done = true) => rpc('complete_task', { p_task: id, p_done: done });
export const aiSummary = (tenant: string) => assist<{ enabled: boolean; sentences: { text: string; link: string }[] }>({ task: 'summary', tenant_id: tenant });
export async function setAiSummary(tenant: string, on: boolean) {
  const { error } = await gov.from('tenants').update({ ai_summary_enabled: on }).eq('id', tenant);
  if (error) fail(error);
}

/* --------------------------------- AI controls --------------------------------- */

export interface AiSkill { skill: string; agent: string; side_effect: string; background: boolean; kill_switch: boolean; gate: Record<string, number>; released_version: string | null }
export const listSkills = () => rows<AiSkill>(gov.from('ai_skills').select('*').order('agent').order('skill'));
export const aiBudget = (tenant: string) => rpc<{ used: number; budget: number; ratio: number }>('ai_budget_state', { p_tenant: tenant });
export interface ToolCall { id: string; skill: string | null; tool: string; allowed: boolean; reason: string | null; created_at: string }
export const listToolCalls = (tenant: string) =>
  rows<ToolCall>(gov.from('ai_tool_calls').select('id, skill, tool, allowed, reason, created_at').eq('tenant_id', tenant).order('created_at', { ascending: false }).limit(50));
export const recordAiDecision = (run: string, decision: 'accepted' | 'edited' | 'rejected') => rpc('record_ai_decision', { p_run: run, p_decision: decision });

/* --------------------------------- Connectors --------------------------------- */

export type ConnectorKind = 'jira' | 'docusign' | 'entra_id' | 'okta' | 'screening';
export const CONNECTOR: Record<ConnectorKind, { name: string; does: string }> = {
  jira: { name: 'Jira Cloud', does: 'Reads issues linked to work items and added as evidence. Jira owns issue status, assignee and dates.' },
  docusign: { name: 'DocuSign', does: 'Sends approved versions for signature and reads back the status and signed file.' },
  entra_id: { name: 'Microsoft Entra ID', does: 'Sign-in with your company account (OIDC). Collabov still owns roles.' },
  okta: { name: 'Okta', does: 'Sign-in with your company account (OIDC). Collabov still owns roles.' },
  screening: { name: 'Sanctions and PEP screening', does: 'Runs supplier checks and sends alerts to risk and compliance.' },
};
export interface Connector {
  id: string; kind: ConnectorKind; status: 'selected' | 'authorised' | 'active' | 'degraded' | 'paused' | 'revoked'; scopes: string[];
  last_success_at: string | null; last_error: string | null; last_error_at: string | null; consecutive_failures: number; mapping_review: boolean;
  authorised_at: string | null; config: Record<string, unknown> | null;
}
export interface ConnectorJob { id: string; connector_id: string; action: string; status: string; attempts: number; next_attempt_at: string; last_error: string | null; created_at: string }
export const listConnectors = (tenant: string) => rows<Connector>(gov.from('connectors').select('*').eq('tenant_id', tenant));
export const listConnectorJobs = (tenant: string) =>
  rows<ConnectorJob>(gov.from('connector_jobs').select('*').eq('tenant_id', tenant).neq('status', 'done').order('created_at', { ascending: false }).limit(50));
export async function addConnector(tenant: string, kind: ConnectorKind) {
  const { error } = await gov.from('connectors').insert({ tenant_id: tenant, kind });
  if (error) fail(error);
}
export const setConnectorStatus = (id: string, to: Connector['status']) => rpc('set_connector_status', { p_connector: id, p_to: to });
export const resolveConnectorJob = (id: string, action: 'retry' | 'manual') => rpc('resolve_connector_job', { p_job: id, p_action: action });
export const importSuppliers = (tenant: string, rows_: Record<string, string>[]) =>
  rpc<{ imported: number; errors: { row: number; field: string | null; error: string }[] }>('import_suppliers', { p_tenant: tenant, p_rows: rows_ });

/** Minimal CSV parser: quoted fields, commas and newlines inside quotes. */
export function parseCsv(text: string): Record<string, string>[] {
  const out: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some(x => x.trim())) out.push(row);
      row = [];
    } else cell += c;
  }
  row.push(cell);
  if (row.some(x => x.trim())) out.push(row);
  if (out.length === 0) return [];
  const head = out[0].map(h => h.trim().toLowerCase().replace(/\s+/g, '_'));
  return out.slice(1).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? '').trim()])));
}
export const SUPPLIER_TEMPLATE = 'name,supplier_type,risk_tier,contact_name,contact_email,country,relationship_since\nNorthbridge IT Services Ltd,msp,medium,Sam Patel,sam@northbridge.example,GB,2021-04-01\n';

/* ---------------------------------- Contracts ---------------------------------- */

export interface Citation { n: number; item_id: string; document_id: string; document: string; page: number | null; anchor: string | null; label: string }
export const askContracts = (tenant: string, question: string) =>
  assist<{ answer: string; citations: Citation[]; fallback?: boolean; run_id?: string }>({ task: 'ask', tenant_id: tenant, question });
export const searchDocuments = (tenant: string, q: string) =>
  rpc<{ document_id: string; title: string; file_name: string; doc_type: string | null; rank: number }[]>('search_documents', { p_tenant: tenant, p_text: q }).then(d => d ?? []);
