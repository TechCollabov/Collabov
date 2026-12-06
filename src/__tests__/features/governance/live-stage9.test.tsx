/**
 * Feature: incidents, compliance, licences, renewals, sourcing and reviews. The data layer is mocked.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GovernanceApp from '@/governance/GovernanceApp';
import { WorkspaceContext, type MemberRole, type WorkspaceApi } from '@/governance/workspace';
import type { ComplianceRecord, Incident, Licence, Renewal, SourcingEvent } from '@/governance/live/lifecycleApi';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-alice' } }) }));
vi.mock('@/governance/live/api', async orig => {
  const real = await orig<typeof import('@/governance/live/api')>();
  return { ...real, listMembers: vi.fn().mockResolvedValue([]), listNotifications: vi.fn().mockResolvedValue([]), membersCached: vi.fn().mockResolvedValue([]) };
});
vi.mock('@/governance/live/opsApi', async orig => {
  const real = await orig<typeof import('@/governance/live/opsApi')>();
  return { ...real, platformRole: vi.fn().mockResolvedValue(null), usageState: vi.fn().mockResolvedValue(null) };
});
vi.mock('@/governance/live/suppliersApi', async orig => {
  const real = await orig<typeof import('@/governance/live/suppliersApi')>();
  return { ...real, listSuppliers: vi.fn().mockResolvedValue([]), listEngagements: vi.fn().mockResolvedValue([]) };
});
vi.mock('@/governance/live/intakeApi', async orig => {
  const real = await orig<typeof import('@/governance/live/intakeApi')>();
  return { ...real, listDemands: vi.fn().mockResolvedValue([]) };
});
vi.mock('@/governance/live/lifecycleApi', async orig => {
  const real = await orig<typeof import('@/governance/live/lifecycleApi')>();
  const fns = ['getIncident', 'listIncidentSteps', 'supplierImpact', 'decideIncident', 'listComplianceRecords', 'listLicences', 'listLicenceUsage', 'importLicenceUsage',
    'getRenewal', 'listContractNotices', 'noticeAddress', 'recordRenewalDecision', 'getSourcing', 'listCriteria', 'listEvaluators', 'listParticipants', 'requestRfxPublish',
    'myRfx', 'listAmendments', 'rfxQuestionsFor', 'listProposals', 'myLetters', 'myClarifications', 'proposalPrecheck', 'submitProposal',
    'myGrade', 'listReviewsAbout', 'listGradeChallenges', 'setReviewConsent', 'reviewQueue', 'moderateReview'] as const;
  return { ...real, ...Object.fromEntries(fns.map(f => [f, vi.fn()])) };
});
import * as lapi from '@/governance/live/lifecycleApi';
const l = vi.mocked(lapi);

const T = '11111111-1111-4111-8111-111111111111';
function workspace(roles: MemberRole[], kind = 'customer'): WorkspaceApi {
  const w = { id: T, name: kind === 'supplier' ? 'Northbridge' : 'Acme Ltd', kind, roles };
  return {
    workspace: w, workspaces: [w], switchTo: () => {}, userId: 'u-alice', userName: 'Alice Admin', initials: 'AA', signOut: async () => {},
    hasRole: (...r: MemberRole[]) => r.some(y => roles.includes(y)),
  };
}
function renderAt(path: string, roles: MemberRole[] = ['org_admin', 'risk_compliance', 'vendor_lead', 'procurement'], kind = 'customer') {
  return render(
    <WorkspaceContext.Provider value={workspace(roles, kind)}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/app/*" element={<GovernanceApp />} /></Routes>
      </MemoryRouter>
    </WorkspaceContext.Provider>,
  );
}

const impact = {
  supplier: { id: 's1', name: 'Atlas Cloud', status: 'active', control_status: 'normal' as const, risk_tier: 'high', personal_data: true },
  subcontractor: null, engagements: [{ id: 'e1', ref: 'EN-0001', title: 'Hosting', status: 'active', owner_user: null, currency: 'GBP', supplier: 'Atlas Cloud', contract_value: 120000, agreement: 'MSA', end_date: null }],
  contract_value: 120000, open_invoice_value: 42000, open_invoice_lines: 2, unaccepted_milestones: [], access: [], data_access: true, subcontractors: [], key_dates: [], owners: [],
};
const incident = (p: Partial<Incident> = {}): Incident => ({
  id: 'inc1', tenant_id: T, ref: 'SI-0001', supplier_id: 's1', subcontractor_link_id: null, event_id: null, source: 'manual', title: 'Data centre outage', facts: 'Down for 6 hours',
  facts_confirmed_by: 'u-alice', facts_confirmed_at: '2027-01-01T10:00:00Z', impact, impact_note: 'Two engagements affected', assessed_at: '2027-01-01T11:00:00Z',
  proposed_decision: 'restrict', decision: null, decision_reason: null, approval_request_id: null, status: 'assessed', notified_at: null, created_at: '2027-01-01T09:00:00Z',
  supplier: { name: 'Atlas Cloud', control_status: 'normal' }, ...p,
});

beforeAll(() => {
  Element.prototype.scrollTo = function scrollTo() {} as typeof Element.prototype.scrollTo;
  Element.prototype.scrollIntoView = function scrollIntoView() {};
});
beforeEach(() => { vi.clearAllMocks(); });

describe('supplier incidents', () => {
  it('shows the impact and sends a restriction for approval', async () => {
    l.getIncident.mockResolvedValue(incident());
    l.listIncidentSteps.mockResolvedValue([]);
    l.decideIncident.mockResolvedValue('pending_approval');
    renderAt('/app/incidents/inc1');
    expect(await screen.findByText('SI-0001 · Data centre outage')).toBeInTheDocument();
    expect(screen.getAllByText(/£120,000/).length).toBeGreaterThan(0);
    expect(screen.getByText('2 (£42,000)')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Decide' }));
    expect(screen.getByText('This goes for approval before it takes effect.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Reason'), 'Outage breached the resilience clause');
    await userEvent.click(screen.getByRole('button', { name: 'Ask for approval' }));
    await waitFor(() => expect(l.decideIncident).toHaveBeenCalledWith('inc1', 'restrict', 'Outage breached the resilience clause'));
  });
});

describe('compliance', () => {
  it('lists what applies with the reason and the drafted assessment', async () => {
    const rec: ComplianceRecord = {
      id: 'cr1', tenant_id: T, requirement_id: 'q1', supplier_id: 's1', engagement_id: null, applicability: 'applies', reason: 'The supplier is a managed service provider',
      status: 'submitted', document_id: 'd1', assessment: { suggested: 'partial', note: 'No expiry date found.', drafted: 'rules' }, assessment_note: null, assessed_at: null,
      expiry_date: null, no_expiry: false, checked_at: '2027-01-01T00:00:00Z', recheck_reason: null,
      requirement: { code: 'cyber_essentials', name: 'Cyber Essentials', description: '', needs_expiry: true, level: 'supplier' }, supplier: { name: 'Atlas Cloud' }, engagement: null,
    };
    l.listComplianceRecords.mockResolvedValue([rec]);
    renderAt('/app/compliance');
    expect(await screen.findByText('Cyber Essentials')).toBeInTheDocument();
    expect(screen.getByText(/managed service provider/)).toBeInTheDocument();
    expect(screen.getByText('Evidence in, to assess')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Evidence' }));
    expect(screen.getByText(/Draft assessment \(rules\)/)).toBeInTheDocument();
    expect(screen.getByText('partial')).toBeInTheDocument();
  });
});

describe('licences', () => {
  const lic: Licence = {
    id: 'li1', tenant_id: T, supplier_id: 's1', engagement_id: null, product: 'Microsoft 365 E3', unit: 'seat', entitled_quantity: 400, unit_price: 30, currency: 'GBP',
    term_start: null, term_end: null, true_up_date: '2027-06-30', true_up_owner: null, usage_unit: null, conversion_factor: null, is_ai: false, model_tier: null,
    retention_terms: null, training_terms: null, overlicensing_flagged_on: null, created_at: '2027-01-01T00:00:00Z', supplier: { name: 'Contoso' },
  };
  it('flags usage over the entitlement', async () => {
    l.listLicences.mockResolvedValue([lic]);
    l.listLicenceUsage.mockResolvedValue([{ id: 'u1', licence_id: 'li1', month: '2027-01-01', quantity: 412, unit: null, converted: null, source: 'file' }]);
    renderAt('/app/licences');
    expect(await screen.findByText('Microsoft 365 E3')).toBeInTheDocument();
    expect(screen.getByText('Over entitlement')).toBeInTheDocument();
  });
  it('imports usage from CSV', async () => {
    l.listLicences.mockResolvedValue([lic]);
    l.listLicenceUsage.mockResolvedValue([]);
    l.importLicenceUsage.mockResolvedValue(1);
    renderAt('/app/licences');
    await userEvent.click(await screen.findByRole('button', { name: 'Import usage' }));
    await userEvent.type(screen.getByRole('textbox'), 'product,month,quantity{enter}Microsoft 365 E3,2027-02,380');
    await userEvent.click(screen.getByRole('button', { name: 'Import' }));
    await waitFor(() => expect(l.importLicenceUsage).toHaveBeenCalledWith(T, [{ product: 'Microsoft 365 E3', month: '2027-02-01', quantity: 380 }]));
  });
});

describe('renewals', () => {
  it('shows the brief and asks for approval of the decision at the next-term value', async () => {
    const r: Renewal = {
      id: 'rn1', tenant_id: T, ref: 'RN-0001', key_date_id: 'k1', agreement_id: 'a1', engagement_id: 'e1', supplier_id: 's1', title: 'Atlas MSA', key_date: '2027-06-30',
      action_by: '2027-04-30', owner_user: null, brief: { contract_value: 120000, spend_12m: 98000, exceptions: { open: 2 }, disputes: { open: 0 }, compliance: {},
        options: [{ option: 'renew', note: 'Continue on the current terms.' }, { option: 'exit', note: 'Give notice and plan the exit.' }] },
      brief_confirmed_at: null, decision: null, next_term_value: null, decision_reason: null, late: false, approval_request_id: null, status: 'open', decided_at: null,
      negotiation_done: false, protective_requested_at: null, protective_choice: null, created_at: '2027-01-04T00:00:00Z', supplier: { name: 'Atlas Cloud' },
      engagement: { ref: 'EN-0001', title: 'Hosting', currency: 'GBP' },
    };
    l.getRenewal.mockResolvedValue(r);
    l.listContractNotices.mockResolvedValue([]);
    l.noticeAddress.mockResolvedValue('Legal, 1 High St');
    l.recordRenewalDecision.mockResolvedValue('ap1');
    renderAt('/app/renewals/rn1');
    expect(await screen.findByText('RN-0001 · Atlas MSA')).toBeInTheDocument();
    expect(screen.getByText('£98,000')).toBeInTheDocument();
    expect(screen.getByText('Drafted from the record: confirm it')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Record a decision' }));
    await userEvent.selectOptions(screen.getByLabelText('Decision'), 'renegotiate');
    await userEvent.type(screen.getByLabelText('Next-term value (sets the approval band)'), '90000');
    await userEvent.type(screen.getByLabelText('Reason'), 'Prices are above market');
    await userEvent.click(screen.getByRole('button', { name: 'Ask for approval' }));
    await waitFor(() => expect(l.recordRenewalDecision).toHaveBeenCalledWith('rn1', 'renegotiate', 90000, 'Prices are above market'));
  });
});

const event = (p: Partial<SourcingEvent> = {}): SourcingEvent => ({
  id: 'ev1', tenant_id: T, ref: 'SE-0001', demand_id: null, renewal_id: null, exit_plan_id: null, title: 'Azure migration', kind: 'rfp', status: 'draft', response_state: null,
  deadline: new Date(Date.now() + 10 * 86_400_000).toISOString(), time_zone: 'Europe/London',
  document: { sections: [{ title: 'Background', body: 'Move to Azure.' }], questions: [{ id: 'q1', text: 'How will you migrate?', mandatory: true }], pricing_schedule: [{ item: 'Total price for the term', basis: 'fixed' }] },
  doc_version: 1, ai_drafted: true, term_months: 12, hours_per_day: 8, owner_user: null, plan_locked: false, approval_request_id: null, cancel_reason: null,
  award_participant_id: null, award_value: null, award_reason: null, award_agreement_id: null, created_at: '2027-01-01T00:00:00Z', ...p,
});

describe('sourcing', () => {
  it('blocks publication until the plan, evaluators and suppliers are set', async () => {
    l.getSourcing.mockResolvedValue(event());
    l.listCriteria.mockResolvedValue([{ id: 'c1', name: 'Quality', weight: 60, pass_fail: false, sort: 0 }]);
    l.listEvaluators.mockResolvedValue([]);
    l.listParticipants.mockResolvedValue([]);
    renderAt('/app/sourcing/ev1');
    expect(await screen.findByText('SE-0001 · Azure migration')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Ask to publish' })).toBeDisabled();
  });
  it('asks for approval to publish once ready', async () => {
    l.getSourcing.mockResolvedValue(event());
    l.listCriteria.mockResolvedValue([{ id: 'c1', name: 'Quality', weight: 60, pass_fail: false, sort: 0 }, { id: 'c2', name: 'Price', weight: 40, pass_fail: false, sort: 1 }]);
    l.listEvaluators.mockResolvedValue([{ id: 'v1', user_id: 'u-bob', coi_declared_at: null, coi_conflict: null, coi_note: null, removed: false, submitted_at: null }]);
    l.listParticipants.mockResolvedValue([{ id: 'p1', supplier_id: 's1', status: 'invited', incumbent: false, reason: null, invited_at: '2027-01-01T00:00:00Z', supplier: { name: 'Atlas Cloud' } }]);
    l.requestRfxPublish.mockResolvedValue('ap1');
    renderAt('/app/sourcing/ev1');
    await userEvent.click(await screen.findByRole('button', { name: 'Ask to publish' }));
    await waitFor(() => expect(l.requestRfxPublish).toHaveBeenCalledWith('ev1'));
  });
  it('tells a supplier what is missing before it submits', async () => {
    l.myRfx.mockResolvedValue([{ event_id: 'ev1', ref: 'SE-0001', title: 'Azure migration', kind: 'rfp', status: 'published', deadline: event().deadline, time_zone: 'Europe/London',
      customer: 'Acme Ltd', participant_id: 'p1', participant_status: 'invited', latest_version: null, doc_version: 1 }]);
    l.getSourcing.mockResolvedValue(event({ status: 'published' }));
    l.listAmendments.mockResolvedValue([]);
    l.rfxQuestionsFor.mockResolvedValue([]);
    l.listProposals.mockResolvedValue([]);
    l.myLetters.mockResolvedValue([]);
    l.myClarifications.mockResolvedValue([]);
    l.proposalPrecheck.mockResolvedValue({ missing_answers: [{ id: 'q1', text: 'How will you migrate?' }], pricing_missing: true });
    renderAt('/app/rfx/ev1', ['org_admin'], 'supplier');
    expect(await screen.findByText('Move to Azure.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Submit proposal' }));
    expect(await screen.findByText(/answer How will you migrate\?/)).toBeInTheDocument();
    expect(l.submitProposal).not.toHaveBeenCalled();
  });
});

describe('reviews and grade', () => {
  it('lets a supplier admin choose to show reviews, and says when there is no grade yet', async () => {
    l.myGrade.mockResolvedValue({ method_version: 'grade-v1', contributors: 1, graded: false, score: null, grade: null, consent: false });
    l.listReviewsAbout.mockResolvedValue([]);
    l.listGradeChallenges.mockResolvedValue([]);
    l.setReviewConsent.mockResolvedValue(undefined);
    renderAt('/app/reputation', ['org_admin'], 'supplier');
    expect(await screen.findByText('Not graded yet: needs at least 3 customers')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: 'Show reviews and grade' }));
    await waitFor(() => expect(l.setReviewConsent).toHaveBeenCalledWith(T, true));
  });
});
