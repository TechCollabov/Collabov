/**
 * Example data for the Phase 2 governance UI (money, change, disputes, risk,
 * compliance, lifecycle, sourcing, reputation). UI-only: nothing is read from
 * or written to Supabase. Figures follow the worked examples and acceptance
 * tests in the two-phase MVP spec so reviewers can check the screens against it.
 */
import type { Tone } from './data';

/* ---------- P2.1 Commitments and variance ---------- */

export interface Commitment {
  ref: string;
  engagement: string;
  title: string;
  sowVersion: string;
  baseline: string;
  forecast: string;
  /** Business days, forecast or actual − baseline (M12-R10). */
  variance: number;
  status: 'On track' | 'At risk' | 'Late' | 'Accepted';
  owner: string;
  evidence: number; // completeness %
  dependency?: string;
  customerDependency?: boolean;
  receipt?: string;
  slippageFlag?: string;
}

export const COMMITMENTS: Commitment[] = [
  { ref: 'PF-M1', engagement: 'Pixel Forge', title: 'Discovery and design', sowVersion: 'v1', baseline: 'Wed 30 Sep 2026', forecast: 'Fri 2 Oct 2026 (accepted)', variance: 2, status: 'Accepted', owner: 'Tom Ellery', evidence: 100, receipt: '£20,000.00' },
  { ref: 'PF-M2', engagement: 'Pixel Forge', title: 'Payments and SSO', sowVersion: 'v1', baseline: 'Thu 10 Dec 2026', forecast: 'Thu 17 Dec 2026', variance: 5, status: 'At risk', owner: 'Tom Ellery', evidence: 67, dependency: 'Entra ID admin consent from Halden IT (3 business days late)', customerDependency: true },
  { ref: 'PF-M3', engagement: 'Pixel Forge', title: 'Account area', sowVersion: 'v1', baseline: 'Fri 15 Jan 2027', forecast: 'Fri 22 Jan 2027', variance: 5, status: 'At risk', owner: 'Tom Ellery', evidence: 0, slippageFlag: '3 of 7 linked work items are blocked and no work item has moved in 6 business days.' },
  { ref: 'NB-1.04', engagement: 'Northbridge IT', title: 'Quarterly patch compliance report', sowVersion: 'v1', baseline: 'Thu 31 Dec 2026', forecast: 'Thu 31 Dec 2026', variance: 0, status: 'On track', owner: 'Sam Okafor', evidence: 50 },
  { ref: 'KD-2', engagement: 'Kestrel Data', title: 'Data pipeline rebuild', sowVersion: 'v2', baseline: 'Fri 20 Nov 2026', forecast: 'Fri 4 Dec 2026', variance: 10, status: 'Late', owner: 'Sam Okafor', evidence: 40, dependency: 'Supplier: two contractors rolled off in October' },
];

export const varianceTone = (c: Commitment): Tone => (c.variance > 5 ? 'bad' : c.variance >= 1 ? 'warn' : 'good');

/* ---------- P2.4 Invoice validation (Journey F) ---------- */

export type CheckResult = 'pass' | 'fail' | 'na' | 'insufficient' | 'warn';
export const CHECK_NAMES = ['Rate', 'Quantity', 'PO', 'Acceptance', 'Timesheet', 'Cap', 'Credit', 'Indexation', 'Tax', 'Duplicate'] as const;
export type CheckName = (typeof CHECK_NAMES)[number];

export interface InvoiceLine {
  no: number;
  description: string;
  qty: string;
  unit: string;
  amount: number;
  mappedTo: string;
  confidence: number;
  category: 'Matched' | 'Exception' | 'Insufficient evidence' | 'Out of scope';
  checks: Partial<Record<CheckName, [CheckResult, string]>>;
  suggested: Decision;
}
export type Decision = 'approve' | 'reject' | 'hold';

const ALL_PASS = (cites: Partial<Record<CheckName, string>> = {}) =>
  Object.fromEntries(CHECK_NAMES.map(n => [n, ['pass', cites[n] ?? 'Matches agreed terms']])) as Record<CheckName, [CheckResult, string]>;

export const INVOICE = {
  number: 'NB-2026-12',
  supplier: 'Northbridge IT Services Ltd',
  received: '3 Dec 2026 via supplier portal',
  period: 'December 2026',
  currency: 'GBP',
  vatRate: 0.2,
  lines: [
    { no: 1, description: 'Managed IT service charge, December', qty: '1', unit: 'month', amount: 20000, mappedTo: 'SOW-1.01–1.03 · monthly charge', confidence: 0.98, category: 'Exception', suggested: 'approve',
      checks: { ...ALL_PASS({ Rate: 'Schedule 4 · monthly charge £20,000' }), PO: ['na', 'Halden does not use POs for this engagement'], Credit: ['fail', 'credit_not_applied · November availability credit £1,000.00 not deducted (Schedule 2, 2.6)'], Indexation: ['na', 'No indexation clause before April 2027'] } },
    { no: 2, description: 'Senior engineer, time and materials', qty: '12', unit: 'days', amount: 8160, mappedTo: 'Rate line RL-07 · Senior engineer £650/day', confidence: 0.94, category: 'Exception', suggested: 'reject',
      checks: { ...ALL_PASS(), PO: ['na', 'No PO used'], Rate: ['fail', 'Billed £680/day against £650/day on rate line RL-07 (Schedule 4). Variance £360.00'], Timesheet: ['pass', '12 approved timesheet days, 1–28 Nov'], Indexation: ['na', 'No indexation clause before April 2027'] } },
    { no: 3, description: 'Windows 11 rollout, wave 3 milestone', qty: '1', unit: 'milestone', amount: 12000, mappedTo: 'SOW-1.06 · Windows 11 wave 3', confidence: 0.91, category: 'Insufficient evidence', suggested: 'hold',
      checks: { ...ALL_PASS(), PO: ['na', 'No PO used'], Acceptance: ['insufficient', 'No accepted milestone yet; Receipt £0.00 of £12,000.00'], Indexation: ['na', 'Fixed price'] } },
    { no: 4, description: 'Microsoft 365 E3, pass-through', qty: '250', unit: 'seats', amount: 7550, mappedTo: 'Licence LIC-M365 · 250 seats × £30.20', confidence: 0.97, category: 'Matched', suggested: 'approve',
      checks: { ...ALL_PASS({ Quantity: '250 seats within entitlement of 250', Rate: '£30.20 per seat, order form' }), PO: ['na', 'No PO used'], Timesheet: ['na', 'Not time-based'], Acceptance: ['na', 'Recurring licence'] } },
    { no: 5, description: 'Out-of-hours call-outs', qty: '6', unit: 'call-outs', amount: 1080, mappedTo: 'Rate line RL-11 · Call-out £180', confidence: 0.9, category: 'Matched', suggested: 'approve',
      checks: { ...ALL_PASS({ Timesheet: '6 call-outs logged in service report' }), PO: ['na', 'No PO used'] } },
    { no: 6, description: 'Travel to Leeds data centre', qty: '1', unit: 'claim', amount: 240, mappedTo: 'Unmapped · confidence 0.62', confidence: 0.62, category: 'Out of scope', suggested: 'approve',
      checks: Object.fromEntries(CHECK_NAMES.map(n => [n, ['na', 'Expenses are out of scope for automated comparison']])) as Record<CheckName, [CheckResult, string]> },
  ] as InvoiceLine[],
};

export const INVOICES: { number: string; supplier: string; amount: string; received: string; status: string; tone: Tone }[] = [
  { number: 'NB-2026-12', supplier: 'Northbridge IT', amount: '£58,836.00', received: '3 Dec', status: '3 exceptions', tone: 'bad' },
  { number: 'PF-0412', supplier: 'Pixel Forge', amount: '£36,000.00', received: '1 Dec', status: 'Held · awaiting M2 acceptance', tone: 'warn' },
  { number: 'KD-1107', supplier: 'Kestrel Data', amount: '£31,200.00', received: '28 Nov', status: '2 lines held · dispute DS-003', tone: 'warn' },
  { number: 'AS-5531', supplier: 'Arden Security', amount: '£6,480.00', received: '25 Nov', status: 'Auto-held · supplier restricted', tone: 'warn' },
  { number: 'NB-2026-11', supplier: 'Northbridge IT', amount: '£50,184.00', received: '4 Nov', status: 'Exported to Xero · paid 28 Nov', tone: 'good' },
];

/* ---------- P2.5 Spend and value ---------- */

export const SPEND_BY_SUPPLIER: [string, number, string][] = [
  ['Northbridge IT', 482000, '#2E86AB'],
  ['Pixel Forge', 312000, '#d0705a'],
  ['Kestrel Data', 248000, '#5a8f5a'],
  ['Arden Security', 158000, '#7a6bb0'],
];
export const UNMANAGED_PAYEES: [string, number][] = [
  ['Brightline Print & IT', 142000],
  ['Codewell Contractors Ltd', 96000],
  ['NetSure Support', 62000],
];

export interface ValueEntry {
  date: string;
  type: 'Leakage recovered' | 'Credit claimed' | 'Credit received' | 'Cost avoided' | 'Hard saving';
  description: string;
  amount: number;
  source: string;
  validated: boolean;
  blocked?: string;
}
export const VALUE_LEDGER: ValueEntry[] = [
  { date: '3 Dec', type: 'Leakage recovered', description: 'Rate overcharge rejected, NB-2026-12 line 2', amount: 360, source: 'Invoice line decision', validated: true },
  { date: '3 Dec', type: 'Credit claimed', description: 'November availability credit, Northbridge', amount: 1000, source: 'Credit claim CC-014', validated: false },
  { date: '18 Nov', type: 'Credit received', description: 'October P1 resolution credit, Northbridge', amount: 750, source: 'Credit note CN-2210', validated: true },
  { date: '12 Nov', type: 'Cost avoided', description: 'Unwanted Ottery Cloud renewal stopped', amount: 38400, source: 'Renewal decision RD-006', validated: true },
  { date: '3 Dec', type: 'Leakage recovered', description: 'Credit note for the same £360 rate overcharge', amount: 360, source: 'Credit note CN-2231', validated: false, blocked: 'Already counted from the rejected line. One source record per value entry.' },
];

/* ---------- P2.6 Dispute ---------- */

export const DISPUTE_LADDER = ['Issue', 'Allegation', 'Potential breach', 'Evidenced breach', 'Dispute'] as const;
export const DISPUTE_STATES = ['Open', 'Negotiation', 'ADR', 'Resolved'] as const;

export const DISPUTE_CHRONOLOGY: { date: string; text: string; cite?: string }[] = [
  { date: '3 Nov 2026', text: 'Kestrel submits October timesheets: 46 days across 3 contractors.', cite: 'Timesheet batch TS-1031' },
  { date: '6 Nov 2026', text: 'Halden project lead notes 5 days logged while the data platform was frozen for audit.', cite: 'Message thread · Kestrel engagement' },
  { date: '28 Nov 2026', text: 'Invoice KD-1107 bills 46 days at £650. Lines 2 and 4 include the 8 queried days.', cite: 'Invoice KD-1107' },
  { date: '30 Nov 2026', text: 'Raised as an issue; moved to potential breach citing clause 7.3 (timesheets must reflect work performed).', cite: 'MSA clause 7.3' },
  { date: '2 Dec 2026', text: 'Access logs for the frozen environment linked as evidence; stage moved to evidenced breach.', cite: 'Evidence EV-0981 · sha256 51c4…9e02' },
];

/* ---------- P2.7 Supplier incident ---------- */

export const INCIDENT_IMPACT: { engagement: string; value: string; openInvoices: string; unaccepted: string; access: string; keyDate: string }[] = [
  { engagement: 'Managed security monitoring', value: '£64,800', openInvoices: '£6,480', unaccepted: '—', access: 'Privileged · SIEM admin, Entra ID read', keyDate: 'Insurance cert expires 19 Jan' },
  { engagement: 'Penetration testing retainer', value: '£24,000', openInvoices: '£7,720', unaccepted: 'Q3 pen-test report', access: 'Time-boxed test accounts', keyDate: 'Q4 test window 12 Jan' },
  { engagement: 'Security awareness training', value: '£9,600', openInvoices: '£0', unaccepted: '—', access: 'None', keyDate: 'Renews 1 Mar' },
];

/* ---------- P2.8 Compliance matrix ---------- */

export type ComplianceCell = { state: 'meets' | 'partial' | 'fails' | 'na' | 'unknown'; note: string; expiry?: string };
export const COMPLIANCE_SUPPLIERS = ['Northbridge IT', 'Pixel Forge', 'Kestrel Data', 'Arden Security'];
export const COMPLIANCE: [string, ComplianceCell[]][] = [
  ['UK GDPR · Data processing agreement', [
    { state: 'partial', note: 'DPA signed 2023; annex on security measures missing. Fast-track condition due 31 Jan 2027.' },
    { state: 'na', note: 'Does not apply: no access to production personal data (test data only).' },
    { state: 'meets', note: 'DPA v2 signed 14 Jul 2026.', expiry: 'Review Jul 2027' },
    { state: 'meets', note: 'DPA in MSA schedule 6.' },
  ]],
  ['Sub-processor list', [
    { state: 'fails', note: 'Not provided. Fast-track condition due 31 Jan 2027.' },
    { state: 'na', note: 'Does not apply: no personal data processed.' },
    { state: 'meets', note: 'List received 14 Jul 2026 (3 sub-processors).' },
    { state: 'partial', note: 'List omits Northwatch Ltd, a SOC subcontractor recorded on the engagement.' },
  ]],
  ['International transfer mechanism', [
    { state: 'na', note: 'Does not apply: all processing in the UK.' },
    { state: 'na', note: 'Does not apply: no personal data processed.' },
    { state: 'unknown', note: 'Unknown: one contractor works from Portugal since 1 Nov. Assignment change triggered a re-check (M12-R06).' },
    { state: 'na', note: 'Does not apply: UK-only SOC.' },
  ]],
  ['Off-payroll working (IR35)', [
    { state: 'na', note: 'Does not apply: managed service, no individual workers supplied.' },
    { state: 'na', note: 'Does not apply: fixed-price project delivered by the supplier.' },
    { state: 'meets', note: 'Determinations recorded for 3 contractors on 2 Sep 2026.' },
    { state: 'na', note: 'Does not apply: managed service.' },
  ]],
  ['Cyber Essentials Plus', [
    { state: 'meets', note: 'Certificate checked 2 Oct 2026.', expiry: 'Expires 1 Oct 2027' },
    { state: 'meets', note: 'Cyber Essentials (basic) accepted for this engagement.', expiry: 'Expires 3 Jun 2027' },
    { state: 'meets', note: 'Certificate checked.', expiry: 'Expires 9 Aug 2027' },
    { state: 'meets', note: 'Certificate checked.', expiry: 'Expires 22 Apr 2027' },
  ]],
  ['ISO 27001', [
    { state: 'meets', note: 'Certificate covers managed service scope.', expiry: 'Expires 14 Mar 2028' },
    { state: 'na', note: 'Does not apply: not required for this engagement model.' },
    { state: 'unknown', note: 'Unknown: certificate uploaded without an expiry date. Enter one or mark "no expiry".' },
    { state: 'meets', note: 'Alerts sent 2 Dec 2026; next on 1 Jan and 24 Jan 2027; exception on 1 Feb 2027.', expiry: 'Expires 31 Jan 2027' },
  ]],
  ['Insurance · £5m professional indemnity', [
    { state: 'fails', note: 'Certificate not provided. Exception EX-0137 open.' },
    { state: 'meets', note: 'Certificate checked.', expiry: 'Expires 30 Jun 2027' },
    { state: 'meets', note: 'Certificate checked.', expiry: 'Expires 31 Mar 2027' },
    { state: 'partial', note: 'Cover is £2m against the £5m required.', expiry: 'Expires 19 Jan 2027' },
  ]],
];

/* ---------- P2.9 Licences ---------- */

export interface Licence {
  product: string;
  provider: string;
  unit: string;
  entitled: number;
  used: number[];
  unitPrice: number;
  term: string;
  trueUp?: string;
  ai?: { tier: string; retention: string; training: string; change?: string };
  conversion?: string;
}
export const LICENCES: Licence[] = [
  { product: 'Microsoft 365 E3', provider: 'Northbridge IT (reseller)', unit: 'seat', entitled: 250, used: [244, 251, 259, 268], unitPrice: 30.2, term: 'Monthly, 12-month commitment', trueUp: '1 Apr 2027' },
  { product: 'Jira Software Cloud', provider: 'Pixel Forge (pass-through)', unit: 'seat', entitled: 120, used: [74, 71, 70, 70], unitPrice: 7.5, term: 'Annual, renews 1 Feb 2027' },
  { product: 'Lumen AI Assistant · Enterprise', provider: 'Lumen AI Ltd', unit: 'credit', entitled: 2000000, used: [1100000, 1250000, 1310000, 1400000], unitPrice: 0.004, term: 'Annual, renews 1 Jun 2027',
    ai: { tier: 'Enterprise · model v4', retention: '90 days (was 30 days)', training: 'Not used for training', change: 'Provider changed data retention from 30 to 90 days on 25 Nov 2026. A compliance re-check task was created for Risk & Compliance.' },
    conversion: 'Usage reported in API calls since November. Conversion factor confirmed: 1 call = 12 credits.' },
];

/* ---------- P2.10 Renewal and exit ---------- */

export const RENEWAL_OPTIONS: { key: 'renew' | 'renegotiate' | 'resource' | 'exit'; title: string; evidence: string[] }[] = [
  { key: 'renew', title: 'Renew as is', evidence: ['10 of 12 months met availability', 'Next-term value £240,000 at current rates'] },
  { key: 'renegotiate', title: 'Renegotiate', evidence: ['Two availability misses in 6 months', 'Rate card 4.6% above the median of your other MSPs', '£1,360 recovered this quarter from rate and credit checks'] },
  { key: 'resource', title: 'Re-source', evidence: ['3 verified MSPs in the directory cover the same scope', 'Re-sourcing needs about 70 business days before 31 Mar'] },
  { key: 'exit', title: 'Exit without replacement', evidence: ['Not realistic: service desk and P1 cover have no internal owner'] },
];
export const EXIT_ITEMS: { item: string; owner: string; due: string; done: boolean }[] = [
  { item: 'Knowledge transfer: runbooks and service desk scripts', owner: 'Sam Okafor', due: '28 Feb 2027', done: true },
  { item: 'Data return: ticket history export (CSV + attachments)', owner: 'Priya Shah', due: '7 Mar 2027', done: true },
  { item: 'Data deletion certificate accepted by Risk & Compliance', owner: 'Rachel Wu', due: '21 Mar 2027', done: false },
  { item: 'Asset return: 4 network appliances', owner: 'Sam Okafor', due: '14 Mar 2027', done: true },
  { item: 'Access revocation: 6 access grants confirmed by system owners', owner: 'Sam Okafor', due: '31 Mar 2027', done: false },
  { item: 'Final invoice reconciled against accepted work', owner: 'Finance (Ade Bello)', due: '15 Apr 2027', done: false },
];
export const ACCESS_GRANTS: [string, string, boolean][] = [
  ['Entra ID · Global reader', 'Sam Okafor', true],
  ['Intune · Administrator', 'Sam Okafor', true],
  ['Datto RMM agent', 'Sam Okafor', false],
  ['Firewall admin (FortiGate)', 'Network team', false],
  ['Halden VPN accounts × 4', 'Network team', false],
  ['ServiceNow integration user', 'Priya Shah', true],
];

/* ---------- P2.11 Sourcing ---------- */

export const EVAL_CRITERIA: { name: string; weight: number; passFail?: boolean }[] = [
  { name: 'ISO 27001 certified', weight: 0, passFail: true },
  { name: 'Migration approach and plan', weight: 30 },
  { name: 'Finance-system migration experience', weight: 25 },
  { name: 'Normalised price (3-year)', weight: 30 },
  { name: 'Hypercare and support', weight: 15 },
];
export const EVALUATORS: [string, string, boolean][] = [
  ['Tom Ellery', 'Requester · IT', true],
  ['Ade Bello', 'Finance', true],
  ['Dan Moss', 'Legal', false],
];
export interface Proposal {
  supplier: string;
  quoted: string;
  normalised: number;
  assumptions: string[];
  confirmed: boolean;
  deviations: string;
}
export const PROPOSALS: Proposal[] = [
  { supplier: 'Cirrus Lane', quoted: '£168,000 fixed + £4,000 / quarter support (year 1 included)', normalised: 180000, assumptions: ['Support quarters in years 2–3 added: 3 × £4,000 = £12,000'], confirmed: true, deviations: 'None' },
  { supplier: 'Harrow Digital', quoted: '£152,400 fixed, support not included', normalised: 171900, assumptions: ['Support priced from their rate card: 12 months × £1,625 = £19,500'], confirmed: true, deviations: 'Liability cap 100% (requested 125%)' },
  { supplier: 'Ottery Cloud', quoted: '£139,000 (extracted at 0.72 confidence)', normalised: 139000, assumptions: ['Pricing schedule page 14 partly illegible'], confirmed: false, deviations: 'Data hosted in EU-West (Ireland)' },
];
/** Scores per evaluator for "Migration approach and plan" — spread > 2 needs moderation (M05-R03). */
export const MODERATION_SCORES: [string, number][] = [['Tom Ellery', 1], ['Ade Bello', 4], ['Dan Moss', 5]];

/* ---------- P2.2 / P2.12 Supplier coaching and grade ---------- */

export const COACHING: { metric: string; you: string; percentile: number | null; trend: string }[] = [
  { metric: 'Milestones on baseline date', you: '82%', percentile: 60, trend: '+6 pts in 3 months' },
  { metric: 'Evidence accepted first time', you: '74%', percentile: 38, trend: '−4 pts in 3 months' },
  { metric: 'Exception response within SLA', you: '96%', percentile: 81, trend: 'steady' },
  { metric: 'Change requests answered in 5 days', you: '100%', percentile: null, trend: 'Your own trend: steady at 100%' },
];
export const REVIEWS: { author: string; customerType: string; text: string; status: 'Published' | 'In moderation' | 'Awaiting consent'; response?: string }[] = [
  { author: 'Elena', customerType: 'Retail · 200–500 staff', text: 'Clear milestones and quick to fix things when acceptance tests failed. Evidence packs were thorough after the first sprint.', status: 'Awaiting consent' },
  { author: 'Priya', customerType: 'Financial services · 1,000+ staff', text: 'Delivery was solid. We had to chase deployment evidence twice for milestone 2.', status: 'In moderation' },
];
