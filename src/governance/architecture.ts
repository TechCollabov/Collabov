/**
 * Content for the "Workflows and architecture" screen. Taken from the two-phase
 * MVP spec (journeys A–J, technical architecture, core data model, P1.19 control
 * loop) and from what the codebase does today. Keep it in step with both.
 */
import { P } from './paths';

/* ---------- Workflows (spec journeys) ---------- */

export interface JourneyStep {
  text: string;
  spec?: string;
  screen?: string;
}
export interface Journey {
  id: string;
  letter: string;
  title: string;
  who: string;
  phase: 1 | 2;
  outcome: string;
  steps: JourneyStep[];
  failure?: string;
}

export const JOURNEYS: Journey[] = [
  {
    id: 'byov', letter: 'A', title: 'Bring an existing supplier (BYOV)', who: 'Customer', phase: 1,
    outcome: 'An existing MSP contract is under control in a week, without the supplier joining.',
    steps: [
      { text: 'Sign up and add the supplier you already use', spec: 'M01-R01, R03', screen: P.addSupplier },
      { text: 'Screening runs; fast-track activates the supplier with dated conditions', spec: 'M10-R07', screen: P.addSupplier },
      { text: 'Upload the MSA, schedules and order form; AI proposes items', spec: 'M09-R01', screen: P.importContracts },
      { text: 'Confirm items one by one; legal resolves the notice-period conflict', spec: 'M09-R02–R04', screen: P.reviewContract },
      { text: 'The renewal key date gets an owner and appears on the command centre', spec: 'M09-R06, M00-R04', screen: P.keyDates },
      { text: 'Upload the service report; a breach raises an exception', spec: 'M16-R02, R03', screen: P.engagement('service-levels') },
      { text: 'Later, invite the supplier (approval required) to respond in its portal', spec: 'M01-R05, R06', screen: P.approvals },
    ],
    failure: 'Supplier declines → stays non-participating. Extraction unavailable → manual entry on the same screen.',
  },
  {
    id: 'byoc', letter: 'B', title: 'Supplier brings its customer (BYOC)', who: 'Supplier', phase: 1,
    outcome: 'An agency puts an existing client engagement on Collabov; the client owns it after accepting.',
    steps: [
      { text: 'Create the invitation with contract reference and start date', spec: 'M01-R09', screen: P.inviteCustomer },
      { text: 'Prepare a private draft: milestones, acceptance criteria, SOW copy', spec: 'M01-R10', screen: P.inviteCustomer },
      { text: 'Client verifies their email, reviews each section, edits and accepts', spec: 'M01-R11', screen: P.inviteCustomer },
      { text: 'Client uploads the signed SOW; differences are listed and confirmed', spec: 'M09-R02', screen: P.reviewContract },
    ],
    failure: 'Client declines or blocks → draft stays with the supplier. Expires after 14 days; 10 pending invitations at most.',
  },
  {
    id: 'demand', letter: 'C', title: 'A new need routed to a supplier', who: 'Customer', phase: 1,
    outcome: 'A plain-language need becomes an approved demand and a drafted SOW with a chosen supplier.',
    steps: [
      { text: 'Describe the need in a conversation; budget can be "not known yet"', spec: 'M02-R01, R06', screen: P.intake },
      { text: 'Decision Compass ranks delivery options with fixed rules', spec: 'M03', screen: P.compass },
      { text: 'Search the private directory and message a verified partner', spec: 'M04-R01–R04', screen: P.suppliers },
      { text: 'Set a budget cap; the demand is approved at that cap', spec: 'M02-R04', screen: P.approvals },
      { text: 'AI drafts the SOW; it is edited, approved and sent for signature', spec: 'M09-R08', screen: P.engagement('sow') },
    ],
  },
  {
    id: 'acceptance', letter: 'D', title: 'From work to acceptance', who: 'Customer and supplier', phase: 1,
    outcome: 'A milestone is accepted under the SOW version it was agreed in, backed by reviewed evidence.',
    steps: [
      { text: 'Supplier creates work items; customer requests evidence', spec: 'M12-R08, M14-R06', screen: P.engagement('delivery') },
      { text: 'Supplier uploads a test report and links a Jira release', spec: 'M14-R01, R02', screen: P.supplierEvidence },
      { text: 'Customer marks each item accepted as evidence or insufficient', spec: 'M14-R07', screen: P.evidence },
      { text: 'Supplier fixes the gap and submits the milestone for acceptance', spec: 'M14-R03', screen: P.supplierEvidence },
      { text: 'The acceptance owner accepts; the milestone shows Accepted', screen: P.evidence },
    ],
  },
  {
    id: 'review', letter: 'E', title: 'Monthly service review', who: 'Customer', phase: 1,
    outcome: 'Each meeting runs from a drafted pack and ends with owned actions.',
    steps: [
      { text: 'Five business days before, AI drafts the pack', spec: 'M13-R02', screen: P.serviceReview },
      { text: 'Notes are uploaded; minutes and actions are drafted, approved and shared', spec: 'M13-R03', screen: P.serviceReview },
      { text: 'Actions become work items with owners and due dates', screen: P.engagement('delivery') },
    ],
  },
  {
    id: 'invoice', letter: 'F', title: 'Invoice exception to finance file', who: 'Customer finance', phase: 2,
    outcome: 'Only agreed, delivered work is paid; the reasons are cited and the value is recorded.',
    steps: [
      { text: 'Supplier uploads its invoice in the portal', spec: 'M17-R01', screen: P.supplierInvoices },
      { text: 'Lines are extracted and mapped to rate lines and SOW lines', spec: 'M17-R02', screen: P.invoice },
      { text: 'Ten checks run per line, each with a citation', spec: 'M17-R03', screen: P.invoice },
      { text: 'Finance approves, rejects or holds each line', spec: 'M17-R06', screen: P.invoice },
      { text: 'Approved lines export as a Xero, QuickBooks or Sage file', spec: 'M17-R07', screen: P.invoice },
      { text: 'Recovered amounts and credits go in the value ledger after validation', spec: 'M18-R02', screen: P.spend },
    ],
  },
  {
    id: 'change', letter: 'G', title: 'Change request', who: 'Customer', phase: 2,
    outcome: 'Scope, time and price change only through a costed, approved and signed change note.',
    steps: [
      { text: 'Timesheet days with no SOW line create a draft change', spec: 'M15-R01', screen: P.change },
      { text: 'Impact: days × rate from the valid rate line', spec: 'M15-R02', screen: P.change },
      { text: 'Change note drafted, approved by authority band, signed via DocuSign', spec: 'M15-R03', screen: P.change },
      { text: 'SOW version 2 becomes the baseline; older evidence stays on version 1', spec: 'M15-R04', screen: P.change },
    ],
  },
  {
    id: 'renewal', letter: 'H', title: 'Renewal decision before the notice date', who: 'Customer', phase: 2,
    outcome: 'Every renewal is a recorded, approved decision made before the notice deadline.',
    steps: [
      { text: 'Renewal brief drafted 90 business days before the action-by date', spec: 'M22-R02', screen: P.renewal('decision') },
      { text: 'Decision recorded and approved on next-term value', spec: 'M22-R03', screen: P.renewal('decision') },
      { text: 'If not renewing, the notice is drafted, approved and sent with proof', spec: 'M22-R04', screen: P.renewal('decision') },
      { text: 'Exit planning starts', spec: 'M23', screen: P.renewal('exit') },
    ],
  },
  {
    id: 'incident', letter: 'I', title: 'Supplier incident', who: 'Risk and compliance', phase: 2,
    outcome: 'A serious supplier event gets one exposure view and a recorded, two-person decision.',
    steps: [
      { text: 'The screening provider reports a sanctions match', spec: 'M19-R03', screen: P.incident },
      { text: 'Facts confirmed; the impact view lists every exposed engagement', spec: 'M19-R04', screen: P.incident },
      { text: 'Two approvers restrict the supplier; new work and invoices are held', spec: 'M19-R05', screen: P.incident },
    ],
  },
  {
    id: 'sourcing', letter: 'J', title: 'Full sourcing', who: 'Procurement', phase: 2,
    outcome: 'A fair, documented competition from approved demand to a signed agreement.',
    steps: [
      { text: 'Evaluation plan with weights totalling 100', spec: 'M05', screen: P.sourcing('evaluation') },
      { text: 'RFx published after approval', spec: 'M06', screen: P.sourcing('rfx') },
      { text: 'Proposals extracted, confirmed and normalised', spec: 'M07', screen: P.sourcing('proposals') },
      { text: 'Moderated scoring and award approval; letters sent', spec: 'M05, M08', screen: P.sourcing('award') },
      { text: 'Draft agreement, then contract import and onboarding', spec: 'M09, M10', screen: P.importContracts },
    ],
  },
];

/* ---------- Architecture (spec "Technical architecture") ---------- */

export type NodeId =
  | 'people' | 'web' | 'api' | 'policy' | 'ai' | 'jobs'
  | 'db' | 'files' | 'audit' | 'connectors' | 'email' | 'observability';

export interface ArchNode {
  id: NodeId;
  title: string;
  target: string;
  requirement: string;
  today: string;
  status: 'matches' | 'partly' | 'gap';
}

export const ARCH: Record<NodeId, ArchNode> = {
  people: { id: 'people', title: 'People', target: 'Customer users, supplier users (one account across many customers), Collabov support by time-limited grant', requirement: 'Five workspace profiles; supplier sees only what each customer shares', today: 'Buyer, vendor and admin users; one user is one buyer or one vendor', status: 'partly' },
  web: { id: 'web', title: 'Web app', target: 'TypeScript, React (Next.js), shared component library', requirement: 'Screens and states in the plan; WCAG 2.2 AA', today: 'TypeScript, React with Vite (single-page app), Tailwind. This workspace is the new UI, on example data', status: 'partly' },
  api: { id: 'api', title: 'API and workflows', target: 'Modular TypeScript (Node.js) service; versioned REST /v1 with OpenAPI; idempotency keys on every write', requirement: 'One codebase for a small team; module boundaries match M01–M32', today: 'The browser talks to Supabase directly; a few Supabase Edge Functions (Deno) for AI, e-signature and webhooks', status: 'gap' },
  jobs: { id: 'jobs', title: 'Background jobs', target: 'Queue for extraction, exports, reminders and connector events', requirement: 'Long work never blocks a screen; exports run as jobs', today: 'None yet', status: 'gap' },
  policy: { id: 'policy', title: 'Policy engine', target: 'Central permission and approval checks (e.g. OPA or Cerbos) on every read and write', requirement: 'Roles, authority bands and "human approval before external action" in one place', today: 'Route guards per user type (buyer, vendor, admin) and Supabase row rules', status: 'gap' },
  ai: { id: 'ai', title: 'AI gateway', target: 'One service for all model calls: skill versions, redaction, input and output logging, cost metering, provider switch', requirement: 'M31 rules; no training on customer data; UK or EU processing where offered', today: 'One Edge Function (anthropic-generate) called for drafting', status: 'partly' },
  db: { id: 'db', title: 'Database', target: 'Managed PostgreSQL with row-level security keyed on tenant_id; point-in-time recovery; full-text and pgvector for clause search', requirement: 'Tenant isolation enforced by the database, not only by code', today: 'Supabase PostgreSQL with row-level security per user; no tenant_id yet', status: 'partly' },
  files: { id: 'files', title: 'Files', target: 'Object storage with per-tenant encryption keys; virus scan on upload; OCR keeping page and position', requirement: 'Contract documents never shared across tenants; every extracted item links to its page and span', today: 'Supabase Storage buckets (buyer-documents, engagement-files, vendor-documents and others); no virus scan or OCR', status: 'partly' },
  audit: { id: 'audit', title: 'Audit trail', target: 'Append-only AuditEvent table, each row hashed with the previous; daily hash anchored outside the database', requirement: 'Tamper evidence for approvals and acceptance decisions', today: 'An admin_audit_log table for admin actions only', status: 'gap' },
  connectors: { id: 'connectors', title: 'Connectors', target: 'Jira Cloud, DocuSign, Entra ID, Okta, screening provider. Signed webhooks in, stored raw, de-duplicated; never write back', requirement: 'Optional; the core loop works on native records and uploads', today: 'OpenSign e-signature and a Cal.diy booking webhook', status: 'gap' },
  email: { id: 'email', title: 'Notifications', target: 'Transactional email provider plus in-app inbox; per-user settings', requirement: 'The notifications catalogue in the plan', today: 'In-app notifications table; email via Supabase Auth only', status: 'partly' },
  observability: { id: 'observability', title: 'Observability', target: 'Central logs, metrics, traces, error tracking, uptime checks, public status page', requirement: "Collabov's own service levels", today: 'A health Edge Function; hosting dashboards', status: 'gap' },
};

/** Hosting sits around everything; shown as the frame of the diagram. */
export const HOSTING = {
  target: 'AWS London (eu-west-2), three availability zones; separate production, staging and development',
  today: 'Front end on Render (static site); database, storage and functions on Supabase. Confirm the Supabase region is in the UK or EU.',
};

/** Spec P1.19 control loop: how an AI request becomes an action. Each step lights up nodes in the diagram. */
export const CONTROL_LOOP: { text: string; nodes: NodeId[] }[] = [
  { text: 'Resolve the user, organisation, role and engagement', nodes: ['people', 'web', 'policy'] },
  { text: 'Classify the intent; below 0.70 confidence, ask one question', nodes: ['api', 'ai'] },
  { text: 'Check preconditions and permissions', nodes: ['policy'] },
  { text: 'Assemble only the records this user may see', nodes: ['policy', 'db', 'files'] },
  { text: 'Run the skill or the fixed-rules service', nodes: ['ai', 'jobs'] },
  { text: 'Validate the output: schema, citations, value rules', nodes: ['ai', 'api'] },
  { text: 'Policy check on every proposed action', nodes: ['policy'] },
  { text: 'Approval gate for anything consequential', nodes: ['web', 'people', 'policy'] },
  { text: 'Commit through the domain service with an idempotency key', nodes: ['api', 'db'] },
  { text: 'Write the audit record', nodes: ['audit'] },
];

/* ---------- Core data model ---------- */

export const DATA_GROUPS: { group: string; records: string[]; relation: string; phase?: 2 }[] = [
  { group: 'Tenancy and people', records: ['Tenant', 'User', 'RoleAssignment', 'Delegation', 'Subscription'], relation: 'A user has roles per tenant; supplier users belong to a supplier account linked to many customer tenants' },
  { group: 'Suppliers', records: ['SupplierAccount', 'SupplierRecord', 'Invitation', 'OnboardingCase', 'DDQAnswer'], relation: "One supplier account; one supplier record per customer (the customer's view). Invitations are BYOV or BYOC" },
  { group: 'Engagement and contract', records: ['Engagement', 'ContractDocument', 'ExtractedField', 'Obligation', 'KeyDate', 'SOW', 'SOWLine'], relation: 'An extracted field points to its document, page and text span' },
  { group: 'Delivery', records: ['WorkItem', 'EvidenceRequest', 'Evidence', 'Acceptance', 'Assignment', 'Timesheet'], relation: 'Work items and evidence link to SOW lines; an acceptance links to its evidence and SOW line' },
  { group: 'Service levels', records: ['SLADefinition', 'ServiceReport', 'SLAMeasurement'], relation: 'One measurement per definition per period' },
  { group: 'Control', records: ['Exception', 'ApprovalRequest', 'GovernanceMeeting', 'AuditEvent'], relation: 'An approval binds to a payload hash; any material change invalidates it' },
  { group: 'AI', records: ['AIRun', 'SkillVersion', 'EvaluationResult'], relation: "Each AI run records inputs, output, skill version and the reviewer's decision" },
  { group: 'Money, change and lifecycle', records: ['InvoiceLine', 'MatchResult', 'Credit', 'ChangeRequest', 'Dispute', 'ValueEntry', 'Renewal', 'Risk', 'Incident', 'Licence', 'Review', 'GlobalSupplierAggregate', 'SupplierImprovementInsight'], relation: 'Invoice lines link to SOW lines and acceptances; the global aggregate holds only published, consented data', phase: 2 },
];

export const RECORD_RULE = 'Every record carries tenant_id (except the platform-level supplier account and global aggregate), created_by, created_at, source (manual, extraction, connector, AI draft) and source_ref.';
