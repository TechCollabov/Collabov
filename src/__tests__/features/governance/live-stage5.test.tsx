/**
 * Feature: suppliers, onboarding, engagements, SOWs and mobilisation in a real
 * workspace. The data layer is mocked; these tests check what the screens send and show.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GovernanceApp from '@/governance/GovernanceApp';
import { WorkspaceContext, type MemberRole, type WorkspaceApi } from '@/governance/workspace';
import type { Member } from '@/governance/live/api';
import type { Engagement, OnboardingItem, SowLine, SowVersion, Supplier } from '@/governance/live/suppliersApi';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-priya' } }) }));
vi.mock('@/governance/contracts/api', async orig => {
  const real = await orig<typeof import('@/governance/contracts/api')>();
  return { ...real, listDocuments: vi.fn().mockResolvedValue([]), listAgreements: vi.fn().mockResolvedValue([]) };
});
vi.mock('@/governance/live/api', async orig => {
  const real = await orig<typeof import('@/governance/live/api')>();
  return {
    ...real, listMembers: vi.fn(), membersCached: vi.fn(), listApprovals: vi.fn().mockResolvedValue([]), listNotifications: vi.fn().mockResolvedValue([]),
    listExceptions: vi.fn().mockResolvedValue([]), listKeyDates: vi.fn().mockResolvedValue([]),
  };
});
vi.mock('@/governance/live/suppliersApi', async orig => {
  const real = await orig<typeof import('@/governance/live/suppliersApi')>();
  const fns = ['listSuppliers', 'getSupplier', 'findDuplicates', 'addSupplier', 'recordScreening', 'decideOnboarding', 'updateOnboardingItem',
    'listEngagements', 'getEngagement', 'addEngagement', 'listSowVersions', 'listSowLines', 'newSowVersion', 'submitSow', 'addSowLine',
    'listMobilisation', 'requestGoLive', 'listWorkOrders', 'listAccess', 'setAccessStatus'] as const;
  return { ...real, ...Object.fromEntries(fns.map(f => [f, vi.fn()])) };
});
import * as api from '@/governance/live/api';
import * as sapi from '@/governance/live/suppliersApi';
const m = vi.mocked(api);
const s = vi.mocked(sapi);

const TENANT = '11111111-1111-4111-8111-111111111111';
function workspace(roles: MemberRole[]): WorkspaceApi {
  const w = { id: TENANT, name: 'Acme Ltd', kind: 'customer', roles };
  return {
    workspace: w, workspaces: [w], switchTo: () => {}, userId: 'u-priya', userName: 'Priya Shah', initials: 'PS', signOut: async () => {},
    hasRole: (...r: MemberRole[]) => r.some(x => roles.includes(x)),
  };
}
function renderAt(path: string, roles: MemberRole[] = ['org_admin']) {
  return render(
    <WorkspaceContext.Provider value={workspace(roles)}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/app/*" element={<GovernanceApp />} /></Routes>
      </MemoryRouter>
    </WorkspaceContext.Provider>,
  );
}

const members: Member[] = [{ user_id: 'u-priya', email: 'priya@acme.co.uk', full_name: 'Priya Shah', roles: ['org_admin'], joined_at: '2026-11-01T00:00:00Z' }];
const supplier = (p: Partial<Supplier> = {}): Supplier => ({
  id: 'sup-1', tenant_id: TENANT, name: 'Northbridge IT', company_number: '08123456', vat_number: null, domain: 'northbridge.example', supplier_type: 'msp',
  services: [], location: null, country: 'GB', risk_tier: 'high', personal_data: true, status: 'onboarding', participation: 'non_participating',
  relationship_since: null, fast_track: false, screening_status: 'clear', screening_note: null, screened_at: '2026-12-01T00:00:00Z', decision_note: null,
  decided_at: null, contact_name: null, contact_email: null, owner_user: 'u-priya', created_at: '2026-12-01T00:00:00Z', ...p,
});
const item = (p: Partial<OnboardingItem> = {}): OnboardingItem => ({
  id: 'it-1', supplier_id: 'sup-1', code: 'insurance', title: 'Insurance certificates', detail: 'PI and PL', mandatory: true, due_date: '2027-01-15',
  status: 'open', expires_on: null, note: null, updated_at: '2026-12-01T00:00:00Z', ...p,
});
const engagement = (p: Partial<Engagement> = {}): Engagement => ({
  id: 'en-1', tenant_id: TENANT, ref: 'EN-0001', title: 'Azure landing zone', supplier_id: 'sup-1', agreement_id: null, engagement_type: 'project',
  owner_user: 'u-priya', status: 'mobilising', readiness: 'in_progress', readiness_reason: null, existing: false, no_contract_ack_at: null,
  start_date: null, end_date: null, go_live_date: '2027-02-01', currency: 'GBP', created_at: '2026-12-01T00:00:00Z',
  supplier: { name: 'Northbridge IT', status: 'active' }, ...p,
});
const sow = (p: Partial<SowVersion> = {}): SowVersion => ({
  id: 'v1', engagement_id: 'en-1', version: 1, status: 'draft', objective: 'Land Azure', in_scope: '', out_of_scope: '', customer_responsibilities: '',
  supplier_responsibilities: '', acceptance_window_days: 10, invoicing_cadence: null, cap_amount: null, executed: false, approval_request_id: null,
  approved_at: null, created_at: '2026-12-01T00:00:00Z', ...p,
});
const line = (p: Partial<SowLine> = {}): SowLine => ({
  id: 'l1', sow_version_id: 'v1', ref: 'D1', line_type: 'deliverable', title: 'Runbook', description: '', price_basis: 'fixed', amount: 5000, rate: null,
  unit: null, quantity: null, acceptance_criteria: 'Signed off', planned_start: null, planned_end: null, depends_on: [], ...p,
});

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = function scrollIntoView() {};
  Element.prototype.scrollTo = function scrollTo() {} as typeof Element.prototype.scrollTo;
  window.matchMedia = window.matchMedia ?? ((() => ({ matches: false, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia);
});
beforeEach(() => {
  vi.clearAllMocks();
  m.listMembers.mockResolvedValue(members);
  m.membersCached.mockResolvedValue(members);
  s.listSuppliers.mockResolvedValue([]);
  s.findDuplicates.mockResolvedValue([]);
  s.listEngagements.mockResolvedValue([]);
  s.listSowVersions.mockResolvedValue([]);
  s.listSowLines.mockResolvedValue([]);
  s.listMobilisation.mockResolvedValue([]);
  s.listWorkOrders.mockResolvedValue([]);
  s.listAccess.mockResolvedValue([]);
});

describe('suppliers', () => {
  it('adds an existing supplier as a fast-track and warns about duplicates', async () => {
    s.findDuplicates.mockResolvedValue([{ id: 'sup-9', name: 'Northbridge IT Services', matched_on: 'company number' }]);
    s.addSupplier.mockResolvedValue(supplier({ status: 'active', fast_track: true }));
    s.getSupplier.mockResolvedValue({ supplier: supplier({ status: 'active', fast_track: true }), items: [] });
    renderAt('/app/suppliers/new');
    await userEvent.type(screen.getByLabelText('Supplier name'), 'Northbridge IT');
    await userEvent.type(screen.getByLabelText('Company number'), '08123456');
    expect(await screen.findByText(/may already be on your register/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add supplier' }));
    expect(await screen.findByText(/When did you start working with them/)).toBeInTheDocument();
    expect(s.addSupplier).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('Working with them since'), '2023-04-01');
    await userEvent.click(screen.getByRole('button', { name: 'Add supplier' }));
    await waitFor(() => expect(s.addSupplier).toHaveBeenCalledWith(TENANT, expect.objectContaining({ name: 'Northbridge IT', company_number: '08123456', relationship_since: '2023-04-01' })));
  });

  it('cannot approve outright while mandatory items are open; conditional approval needs a note', async () => {
    s.getSupplier.mockResolvedValue({ supplier: supplier(), items: [item()] });
    s.decideOnboarding.mockResolvedValue(undefined);
    renderAt('/app/suppliers/sup-1', ['vendor_lead']);
    expect(await screen.findByText('Insurance certificates')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve' })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Approve with conditions' }));
    await userEvent.type(screen.getByLabelText('What are the conditions?'), 'Insurance to follow by 15 Jan');
    await userEvent.click(screen.getAllByRole('button', { name: 'Approve with conditions' }).at(-1)!);
    await waitFor(() => expect(s.decideOnboarding).toHaveBeenCalledWith('sup-1', 'conditional', 'Insurance to follow by 15 Jan'));
  });

  it('risk and compliance clear a possible screening match with a reason', async () => {
    s.getSupplier.mockResolvedValue({ supplier: supplier({ screening_status: 'possible_match' }), items: [] });
    s.recordScreening.mockResolvedValue(undefined);
    renderAt('/app/suppliers/sup-1', ['risk_compliance']);
    expect(await screen.findByText(/Screening found a possible match/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve with conditions' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Clear the match' }));
    await userEvent.type(screen.getByLabelText(/Why\?/), 'Different date of birth');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(s.recordScreening).toHaveBeenCalledWith('sup-1', 'cleared', 'Different date of birth'));
  });
});

describe('engagements', () => {
  it('a deliverable line needs acceptance criteria before it is sent', async () => {
    s.getEngagement.mockResolvedValue(engagement());
    s.listSowVersions.mockResolvedValue([sow()]);
    s.addSowLine.mockResolvedValue(undefined);
    renderAt('/app/engagements/en-1/sow');
    await userEvent.click(await screen.findByRole('button', { name: 'Add line' }));
    await userEvent.type(screen.getByLabelText('Line title'), 'Runbook');
    await userEvent.type(screen.getByLabelText('Amount (£)'), '5000');
    await userEvent.click(screen.getAllByRole('button', { name: 'Add line' }).at(-1)!);
    expect(await screen.findByText('Deliverables and milestones need acceptance criteria.')).toBeInTheDocument();
    expect(s.addSowLine).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText('Acceptance criteria'), 'Signed off by the service owner');
    await userEvent.click(screen.getAllByRole('button', { name: 'Add line' }).at(-1)!);
    await waitFor(() => expect(s.addSowLine).toHaveBeenCalledWith(TENANT, 'v1', expect.objectContaining({ ref: 'L1', amount: 5000, acceptance_criteria: 'Signed off by the service owner' })));
  });

  it('submits a draft SOW and opens the approval', async () => {
    s.getEngagement.mockResolvedValue(engagement());
    s.listSowVersions.mockResolvedValue([sow()]);
    s.listSowLines.mockResolvedValue([line()]);
    s.submitSow.mockResolvedValue('ap-9');
    renderAt('/app/engagements/en-1/sow');
    expect(await screen.findByText('Runbook')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Submit v1 for approval' }));
    await waitFor(() => expect(s.submitSow).toHaveBeenCalledWith('v1'));
  });

  it('shows go-live refusals from the database', async () => {
    s.getEngagement.mockResolvedValue(engagement());
    s.listMobilisation.mockResolvedValue([{ id: 'a1', engagement_id: 'en-1', title: 'Firewall rules', owner_user: 'u-priya', due_date: '2027-01-10', mandatory: true, for_supplier: false, status: 'open', done_at: null }]);
    s.requestGoLive.mockRejectedValue(new Error('Go-live refused. Mandatory actions still open: Firewall rules'));
    renderAt('/app/engagements/en-1/mobilisation');
    await userEvent.click(await screen.findByRole('button', { name: 'Request go-live' }));
    expect(await screen.findByText(/Mandatory actions still open: Firewall rules/)).toBeInTheDocument();
  });

  it('an existing engagement needs no mobilisation plan', async () => {
    s.getEngagement.mockResolvedValue(engagement({ existing: true, status: 'active', readiness: 'ready', readiness_reason: 'Existing engagement' }));
    renderAt('/app/engagements/en-1/mobilisation');
    expect(await screen.findByText(/needs no mobilisation plan/)).toBeInTheDocument();
  });

  it('only the named system owner can approve access', async () => {
    s.getEngagement.mockResolvedValue(engagement());
    s.listAccess.mockResolvedValue([
      { id: 'g1', engagement_id: 'en-1', person_name: 'Sam Patel', person_email: null, system_name: 'Azure portal', system_owner: 'u-priya', status: 'requested', provisioned_on: null, review_due: null, note: null },
      { id: 'g2', engagement_id: 'en-1', person_name: 'Jo Bloggs', person_email: null, system_name: 'ServiceNow', system_owner: 'u-other', status: 'requested', provisioned_on: null, review_due: null, note: null },
    ]);
    s.setAccessStatus.mockResolvedValue(undefined);
    renderAt('/app/engagements/en-1/access');
    expect(await screen.findByText(/Sam Patel/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Approve' })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(s.setAccessStatus).toHaveBeenCalledWith('g1', 'approved'));
  });
});
