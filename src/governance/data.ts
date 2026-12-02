/**
 * Example data for the Phase 1 governance UI.
 * UI-only: nothing here is read from or written to Supabase. When the backend
 * is built, replace these constants with queries behind the same shapes.
 */

export type Rag = 'g' | 'a' | 'r';
export type Tone = 'good' | 'warn' | 'bad' | 'accent' | 'ai' | 'neutral';

export interface Engagement {
  id: string;
  supplier: string;
  color: string;
  mark: string;
  model: string;
  rag: Rag;
  why: string;
  nextKeyDate: string;
  openExceptions: number;
  value: string;
  participation: string;
}

export const ENGAGEMENTS: Engagement[] = [
  { id: 'northbridge', supplier: 'Northbridge IT', color: '#2E86AB', mark: 'NB', model: 'Managed service', rag: 'r', why: 'Availability 99.2% vs 99.5% target in Nov; renewal action-by date in 29 days with no decision', nextKeyDate: 'Renewal action-by · 31 Dec', openExceptions: 3, value: '£486,000', participation: 'Not on Collabov' },
  { id: 'pixel-forge', supplier: 'Pixel Forge', color: '#d0705a', mark: 'PF', model: 'Project (fixed price)', rag: 'a', why: 'Milestone 2 evidence due 10 Dec; one item marked insufficient', nextKeyDate: 'M2 acceptance · 10 Dec', openExceptions: 1, value: '£142,500', participation: 'Full account' },
  { id: 'kestrel', supplier: 'Kestrel Data', color: '#5a8f5a', mark: 'KD', model: 'Staff augmentation', rag: 'g', why: 'Timesheets approved to 28 Nov; no open exceptions', nextKeyDate: 'Rate review · 15 Feb', openExceptions: 0, value: '£96,000', participation: 'Invited' },
  { id: 'arden', supplier: 'Arden Security', color: '#7a6bb0', mark: 'AS', model: 'Managed service', rag: 'a', why: 'Pen-test report for Q3 not uploaded; obligation overdue 4 days', nextKeyDate: 'Insurance cert expires · 19 Jan', openExceptions: 1, value: '£64,800', participation: 'Not on Collabov' },
];

export type Confidence = 'High' | 'Medium' | 'Low';

export interface ExtractedItem {
  id: string;
  group: string;
  label: string;
  value: string;
  confidence: Confidence;
  /** Must be confirmed one at a time (payment, notice, liability). */
  individual?: boolean;
  conflict?: boolean;
}

export const EXTRACTED_ITEMS: ExtractedItem[] = [
  { id: 'p1', group: 'Parties', label: 'Customer', value: 'Halden Group plc (Co. no. 04418290)', confidence: 'High' },
  { id: 'p2', group: 'Parties', label: 'Supplier', value: 'Northbridge IT Services Ltd (Co. no. 08812345)', confidence: 'High' },
  { id: 'd1', group: 'Key dates', label: 'Commencement', value: '1 April 2023', confidence: 'High' },
  { id: 'd2', group: 'Key dates', label: 'Initial term ends', value: '31 March 2027', confidence: 'High' },
  { id: 'd3', group: 'Key dates', label: 'Auto-renewal', value: 'Renews for successive 12-month terms unless notice is given', confidence: 'Medium' },
  { id: 'm1', group: 'Payment', label: 'Payment terms', value: 'Monthly in arrears; payable 30 days from valid invoice', confidence: 'High', individual: true },
  { id: 'm2', group: 'Payment', label: 'Rate card', value: 'Schedule 4 · 14 roles · day rates £540–£1,150', confidence: 'Medium', individual: true },
  { id: 'n1', group: 'Notice', label: 'Termination for convenience notice', value: '90 days written notice (MSA 14.1) · conflicts with order form (6 months)', confidence: 'Low', individual: true, conflict: true },
  { id: 'l1', group: 'Liability', label: 'Liability cap', value: '125% of charges paid in the preceding 12 months', confidence: 'Medium', individual: true },
  { id: 's1', group: 'Service levels', label: 'Service availability', value: '99.5% per calendar month, excluding planned maintenance', confidence: 'High' },
  { id: 's2', group: 'Service levels', label: 'P1 incident response', value: '15 minutes, 24×7', confidence: 'High' },
  { id: 's3', group: 'Service levels', label: 'P1 incident resolution', value: '4 hours', confidence: 'Medium' },
  { id: 'o1', group: 'Obligations', label: 'Monthly service report', value: 'Supplier delivers by 5th business day of each month', confidence: 'High' },
  { id: 'o2', group: 'Obligations', label: 'Insurance certificate', value: 'Provide evidence of £5m PI cover annually', confidence: 'High' },
];

export interface ApprovalRequest {
  title: string;
  type: string;
  amount: string;
  requester: string;
  waiting: string;
  band: string;
  hash: string;
  payload: [string, string][];
}

export const APPROVALS: ApprovalRequest[] = [
  { title: 'Invite Northbridge IT to Collabov', type: 'External invitation', amount: '—', requester: 'Priya Shah', waiting: '2h', band: '—', hash: '9f2c 41ab 0e77 e1a4', payload: [['Supplier', 'Northbridge IT Services Ltd'], ['Contact', 'ops-lead@northbridge.example'], ['Shares', 'Engagement summary, SOW lines, 3 open exceptions'], ['Withholds', 'Internal notes, risk register, rate benchmarks']] },
  { title: 'Demand · Azure finance migration', type: 'Demand at budget cap', amount: '£180,000', requester: 'Tom Ellery', waiting: '1d', band: 'B (£100k–£250k)', hash: '27d0 b9c3 5a12 88fe', payload: [['Need', 'Move finance system to Azure by June 2027'], ['Budget cap', '£180,000 (was: not known yet)'], ['Route', 'Project outsourcing · Decision Compass 78/100'], ['Supplier', 'Cirrus Lane (verified Azure partner)']] },
  { title: 'Waive exception EX-0139', type: 'Exception waiver', amount: '—', requester: 'Sam Okafor', waiting: '3d', band: '—', hash: 'c41e 0f9a 6d33 2b70', payload: [['Exception', 'Late service report · October'], ['Reason', 'Report arrived 1 business day late due to bank holiday'], ['Effect', 'Closes exception; no credit claim later']] },
];

export interface WorkItem {
  ref: string;
  title: string;
  line: string;
  owner: string;
  blockedReason?: string;
  evidence?: string;
  completedNotAccepted?: boolean;
}

/** Work item status model from the spec (P1.11). */
export const WORK_BOARD: Record<string, WorkItem[]> = {
  Planned: [{ ref: 'WI-208', title: 'Quarterly backup restore test', line: 'SOW-1.05', owner: 'JR' }],
  'In progress': [
    { ref: 'WI-201', title: 'Windows 11 rollout, wave 3', line: 'SOW-1.03', owner: 'AK' },
    { ref: 'WI-206', title: 'Patch baseline for Q4 report', line: 'SOW-1.04', owner: 'LB' },
  ],
  Blocked: [{ ref: 'WI-204', title: 'Conditional access policies', line: 'SOW-1.03', owner: 'AK', blockedReason: 'Waiting on Halden security sign-off' }],
  'Review required': [{ ref: 'WI-199', title: 'Q3 patch compliance report', line: 'SOW-1.04', owner: 'JR', evidence: '2 evidence items' }],
  Completed: [
    { ref: 'WI-190', title: 'Service desk call routing update', line: 'SOW-1.01', owner: 'LB' },
    { ref: 'WI-192', title: 'Quarterly patch report Q2', line: 'SOW-1.04', owner: 'AK', completedNotAccepted: true },
  ],
};

export const SLA_AVAILABILITY = [99.8, 99.7, 99.9, 99.6, 99.7, 99.8, 99.4, 99.9, 99.6, 99.7, 99.6, 99.2];
export const SLA_MONTHS = ['Dec', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov'];

export interface SlaResult {
  name: string;
  target: string;
  attained: string;
  tone: Tone;
  result: string;
}

export const SLA_RESULTS: SlaResult[] = [
  { name: 'Service availability', target: '99.5%', attained: '99.2%', tone: 'bad', result: 'Breached' },
  { name: 'P1 response', target: '15 min', attained: '11 min', tone: 'good', result: 'Met' },
  { name: 'P1 resolution', target: '4 h', attained: '3 h 40 m', tone: 'good', result: 'Met' },
  { name: 'Calls answered in 30s', target: '95%', attained: '96.1%', tone: 'good', result: 'Met' },
  { name: 'P2 resolution', target: '8 h', attained: '—', tone: 'neutral', result: 'Not calculable' },
  { name: 'Patch compliance', target: '98%', attained: '98.4%', tone: 'warn', result: 'Interim' },
];

export interface SowLine {
  ref: string;
  description: string;
  type: 'Service' | 'Deliverable' | 'Milestone';
  acceptance: string;
  due: string;
  owner: string;
  obligations: number;
}

export const SOW_LINES: SowLine[] = [
  { ref: 'SOW-1.01', description: 'Service desk, 08:00 to 18:00 weekdays', type: 'Service', acceptance: 'Monthly report shows ≥95% calls answered in 30s', due: 'Monthly', owner: 'Priya Shah', obligations: 2 },
  { ref: 'SOW-1.02', description: '24×7 P1 incident management', type: 'Service', acceptance: 'P1 response ≤15 min; resolution ≤4h', due: 'Monthly', owner: 'Priya Shah', obligations: 3 },
  { ref: 'SOW-1.03', description: 'Microsoft 365 tenant administration', type: 'Service', acceptance: '', due: 'Monthly', owner: 'Sam Okafor', obligations: 1 },
  { ref: 'SOW-1.04', description: 'Quarterly patch compliance report', type: 'Deliverable', acceptance: '≥98% devices patched within 14 days of release', due: '31 Dec', owner: 'Sam Okafor', obligations: 1 },
  { ref: 'SOW-1.05', description: 'Annual DR test and report', type: 'Milestone', acceptance: '', due: '31 Mar', owner: 'Priya Shah', obligations: 1 },
];

export interface DirectorySupplier {
  name: string;
  color: string;
  mark: string;
  badge: 'Your supplier' | 'Verified' | 'Claimed';
  services: string;
  location: string;
  reasons: string[];
}

export const DIRECTORY: DirectorySupplier[] = [
  { name: 'Northbridge IT', color: '#2E86AB', mark: 'NB', badge: 'Your supplier', services: 'Managed IT · Service desk · M365', location: 'Leeds', reasons: ['Already under contract with you since 2023'] },
  { name: 'Cirrus Lane', color: '#3d7ea6', mark: 'CL', badge: 'Verified', services: 'Azure migration · Data platforms', location: 'Manchester', reasons: ['Microsoft Azure partner certificate checked 14 Oct', '3 finance-system migrations in the last 2 years', 'ISO 27001 verified'] },
  { name: 'Kestrel Data', color: '#5a8f5a', mark: 'KD', badge: 'Your supplier', services: 'Data engineering · Contractors', location: 'Bristol', reasons: ['Engaged with you for staff augmentation'] },
  { name: 'Ottery Cloud', color: '#a0703c', mark: 'OC', badge: 'Claimed', services: 'Cloud migration · FinOps', location: 'Exeter', reasons: ['Claims Azure expertise; not yet verified by Collabov'] },
  { name: 'Harrow Digital', color: '#8a5a9e', mark: 'HD', badge: 'Verified', services: 'Azure · Dynamics 365 Finance', location: 'London', reasons: ['Dynamics 365 Finance specialism', 'Verified insurance £5m PI'] },
];

export type FactKind = 'stated' | 'inferred' | 'missing';

export interface IntakeTurn {
  from: 'me' | 'bot';
  text: string;
  facts?: [string, string, FactKind][];
}

export const INTAKE_SCRIPT: IntakeTurn[] = [
  { from: 'me', text: 'We need help moving our finance system to Azure by June. Budget not known yet.' },
  { from: 'bot', text: 'Got it. Which finance system is it, and roughly how many people use it?', facts: [['Need', 'Move finance system to Azure', 'stated'], ['Deadline', 'June 2027', 'stated'], ['Budget', 'Not known yet', 'stated']] },
  { from: 'me', text: 'Sage Intacct, about 60 users across finance and payroll.' },
  { from: 'bot', text: 'Thanks. Does the data include payroll records for employees? That changes the data protection checks a supplier needs.', facts: [['System', 'Sage Intacct · ~60 users', 'stated'], ['Category', 'Cloud migration (project)', 'inferred']] },
  { from: 'me', text: 'Yes, payroll for 900 staff.' },
  { from: 'bot', text: 'I\'ve drafted the brief with two hard requirements: UK data residency and ISO 27001. Budget can stay "not known yet" for now; you\'ll set a cap before any award. Want to compare delivery options?', facts: [['Hard reqs', 'UK data residency · ISO 27001', 'inferred'], ['Personal data', 'Payroll · 900 employees', 'stated'], ['Missing', 'Integration list (blocks the SOW draft)', 'missing']] },
];

/** Decision Compass scores are deterministic rules output (M03-R01). */
export const COMPASS_SCORES: [string, number][] = [
  ['Project outsourcing', 78],
  ['Staff augmentation', 64],
  ['Managed service', 52],
  ['Dedicated team', 47],
  ['In-house', 31],
];

export interface EvidenceItem {
  name: string;
  source: 'Upload' | 'Jira';
  status: string;
  tone: Tone;
  reason?: string;
}

export const EVIDENCE: EvidenceItem[] = [
  { name: 'Regression test report v3.pdf', source: 'Upload', status: 'Accepted as evidence', tone: 'good' },
  { name: 'PF-1182 Release 2.4 (Jira)', source: 'Jira', status: 'Insufficient', tone: 'bad', reason: 'Release record has no deployment timestamp for production' },
  { name: 'Deployment record 2.4.xlsx', source: 'Upload', status: 'Waiting for review', tone: 'warn' },
];

export const ACCEPTANCE_CRITERIA = [
  'All P1/P2 regression tests pass',
  'Payment provider sandbox sign-off attached',
  'Production deployment recorded with timestamp',
  'SSO works for 3 test users in customer tenant',
];

export interface KeyDate {
  supplier: string;
  what: string;
  date: string;
  actBy: string;
  inDays: string;
  method: string;
  owner: string | null;
  autoRenews?: boolean;
  tone?: Tone;
}

export const KEY_DATES: KeyDate[] = [
  { supplier: 'Northbridge IT', what: 'Renewal notice · auto-renews 12 months', date: '31 Mar 2027', actBy: '31 Dec 2026', inDays: '29 days', method: 'Recorded delivery, clause 22', owner: 'Priya Shah', autoRenews: true, tone: 'bad' },
  { supplier: 'Arden Security', what: 'Insurance certificate expiry', date: '19 Jan 2027', actBy: '5 Jan 2027', inDays: '34 days', method: 'Email to contracts@', owner: null, tone: 'bad' },
  { supplier: 'Northbridge IT', what: 'Fast-track checks due', date: '31 Jan 2027', actBy: '24 Jan 2027', inDays: '53 days', method: 'Upload on Collabov', owner: 'Priya Shah', tone: 'warn' },
  { supplier: 'Kestrel Data', what: 'Rate review', date: '15 Feb 2027', actBy: '1 Feb 2027', inDays: '61 days', method: 'Email', owner: 'Sam Okafor' },
  { supplier: 'Pixel Forge', what: 'Project end and final acceptance', date: '30 Apr 2027', actBy: '16 Apr 2027', inDays: '135 days', method: '—', owner: 'Tom Ellery' },
];

export const SUPPLIER_CUSTOMERS: [string, string][] = [
  ['Marlow & Finch', '2 engagements'],
  ['Arden Housing Trust', '1 engagement'],
  ['Halden Group', 'Invitation pending'],
];

export const BYOC_MILESTONES: [string, string, string][] = [
  ['M1 Discovery and design', 'Design sign-off by product owner', '30 Sep'],
  ['M2 Payments and SSO', 'Regression pass; prod deploy recorded', '10 Dec'],
  ['M3 Account area', 'UAT pass for 10 scripted journeys', '31 Jan'],
  ['M4 Migration', 'Data reconciled to 100% of records', '28 Feb'],
  ['M5 Go-live and hypercare', '30 days with no P1 incidents', '30 Apr'],
];
