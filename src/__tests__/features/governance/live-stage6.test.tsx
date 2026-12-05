/**
 * Feature: delivery — engagement tabs (work, acceptance), the risk register
 * and supplier events. The data layer is mocked; these tests check what the
 * screens send and show.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GovernanceApp from '@/governance/GovernanceApp';
import { WorkspaceContext, type MemberRole, type WorkspaceApi } from '@/governance/workspace';
import type { Member } from '@/governance/live/api';
import type { Engagement } from '@/governance/live/suppliersApi';
import type { Risk, SupplierEvent, WorkItem } from '@/governance/live/deliveryApi';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-alice' } }) }));
vi.mock('@/governance/contracts/api', async orig => {
  const real = await orig<typeof import('@/governance/contracts/api')>();
  return { ...real, listDocuments: vi.fn().mockResolvedValue([]), listAgreements: vi.fn().mockResolvedValue([]) };
});
vi.mock('@/governance/live/api', async orig => {
  const real = await orig<typeof import('@/governance/live/api')>();
  return {
    ...real, listMembers: vi.fn(), membersCached: vi.fn(), listInvitations: vi.fn().mockResolvedValue([]), listApprovals: vi.fn().mockResolvedValue([]),
    listNotifications: vi.fn().mockResolvedValue([]), listExceptions: vi.fn().mockResolvedValue([]), listKeyDates: vi.fn().mockResolvedValue([]),
  };
});
vi.mock('@/governance/live/suppliersApi', async orig => {
  const real = await orig<typeof import('@/governance/live/suppliersApi')>();
  return {
    ...real, getEngagement: vi.fn(), listEngagements: vi.fn().mockResolvedValue([]), listSuppliers: vi.fn(),
    listSowVersions: vi.fn().mockResolvedValue([]), listSowLines: vi.fn().mockResolvedValue([]),
  };
});
vi.mock('@/governance/live/deliveryApi', async orig => {
  const real = await orig<typeof import('@/governance/live/deliveryApi')>();
  const fns = ['engagementHealth', 'listWorkItems', 'addWorkItem', 'moveWorkItem', 'listRisks', 'saveRisk', 'listSupplierEvents', 'recordSupplierEvent',
    'decideSupplierEvent', 'myAttention'] as const;
  return { ...real, ...Object.fromEntries(fns.map(f => [f, vi.fn()])) };
});
import * as api from '@/governance/live/api';
import * as sapi from '@/governance/live/suppliersApi';
import * as dapi from '@/governance/live/deliveryApi';
const m = vi.mocked(api);
const s = vi.mocked(sapi);
const d = vi.mocked(dapi);

const T = '11111111-1111-4111-8111-111111111111';
function workspace(roles: MemberRole[]): WorkspaceApi {
  const w = { id: T, name: 'Acme Ltd', kind: 'customer' as const, roles };
  return {
    workspace: w, workspaces: [w], switchTo: () => {}, userId: 'u-alice', userName: 'Alice Admin', initials: 'AA', signOut: async () => {},
    hasRole: (...r: MemberRole[]) => r.some(y => roles.includes(y)),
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
const members: Member[] = [{ user_id: 'u-alice', email: 'alice@acme.example', full_name: 'Alice Admin', roles: ['org_admin'], joined_at: '2026-11-01T00:00:00Z' }];
const eng: Engagement = {
  id: 'e1', tenant_id: T, ref: 'EN-0001', title: 'Managed IT services', supplier_id: 's1', agreement_id: null, engagement_type: 'managed_service',
  owner_user: 'u-alice', status: 'active', readiness: 'ready', readiness_reason: null, existing: true, no_contract_ack_at: null, start_date: '2026-01-01',
  end_date: null, go_live_date: null, currency: 'GBP', created_at: '2026-01-01T00:00:00Z', shared_with_supplier: true,
  deemed_acceptance_days: 10, deemed_confirmed_at: null, supplier: { name: 'Northbridge IT', status: 'active', participation: 'full_account' },
};
const work = (p: Partial<WorkItem> = {}): WorkItem => ({
  id: 'w1', tenant_id: T, engagement_id: 'e1', ref: 'WI-0001', title: 'Patch servers', description: '', owner_user: null, owner_side: 'supplier',
  due_date: '2026-12-20', priority: 'medium', status: 'in_progress', sow_line_id: null, obligation_id: null, evidence_required: false, blocked_reason: null,
  rejection_reason: null, corrective_due: null, jira_key: null, jira_status: null, entered_by_customer: false, created_side: 'supplier',
  created_at: '2026-12-01T00:00:00Z', completed_at: null, accepted_at: null, ...p,
});
const risk = (p: Partial<Risk> = {}): Risk => ({
  id: 'r1', tenant_id: T, ref: 'RK-0001', supplier_id: 's1', engagement_id: null, title: 'Key person leaves', description: '', likelihood: 4, impact: 5,
  score: 20, band: 'critical', owner_user: 'u-alice', mitigation: '', review_date: '2027-03-01', status: 'open', source_event_id: null,
  created_at: '2026-12-01T00:00:00Z', supplier: { name: 'Northbridge IT' }, engagement: null, ...p,
});
const event = (p: Partial<SupplierEvent> = {}): SupplierEvent => ({
  id: 'ev1', supplier_id: 's1', event_type: 'adverse_news', event_date: '2026-12-01', source: 'screening', title: 'Data breach reported', detail: '',
  suggested_severity: 'high', severity: null, status: 'pending_review', report_count: 2, decision_note: null, risk_id: null, created_at: '2026-12-01T00:00:00Z',
  supplier: { name: 'Northbridge IT' }, ...p,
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
  s.getEngagement.mockResolvedValue(eng);
  s.listSuppliers.mockResolvedValue([{ id: 's1', name: 'Northbridge IT' } as never]);
  s.listEngagements.mockResolvedValue([]);
  s.listSowVersions.mockResolvedValue([]);
  s.listSowLines.mockResolvedValue([]);
  d.engagementHealth.mockResolvedValue('amber');
  d.listWorkItems.mockResolvedValue([work()]);
  d.listRisks.mockResolvedValue([risk()]);
  d.listSupplierEvents.mockResolvedValue([event()]);
  d.myAttention.mockResolvedValue([]);
});

describe('engagement delivery tabs', () => {
  it('shows the health chip and the work tab lists the work items', async () => {
    renderAt('/app/engagements/e1/work');
    expect(await screen.findByText('Needs attention')).toBeInTheDocument();
    expect(await screen.findByText(/Patch servers/)).toBeInTheDocument();
    expect(d.listWorkItems).toHaveBeenCalledWith('e1');
    expect(screen.getByRole('tab', { name: 'Acceptance' })).toBeInTheDocument();
  });
});

describe('risk register', () => {
  it('lists risks with score and band', async () => {
    renderAt('/app/risks');
    expect(await screen.findByText('Key person leaves')).toBeInTheDocument();
    expect(screen.getByText(/20 · Critical/)).toBeInTheDocument();
  });

  it('a new risk shows its band as you score it and saves likelihood and impact', async () => {
    d.saveRisk.mockResolvedValue(undefined);
    renderAt('/app/risks');
    await userEvent.click(await screen.findByRole('button', { name: 'Add a risk' }));
    await userEvent.type(screen.getByLabelText('Title'), 'Supplier insolvency');
    await userEvent.selectOptions(screen.getByLabelText('Supplier'), 's1');
    await userEvent.selectOptions(screen.getByLabelText('Likelihood (1–5)'), '2');
    await userEvent.selectOptions(screen.getByLabelText('Impact (1–5)'), '2');
    expect(screen.getByText('Low')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(d.saveRisk).toHaveBeenCalledWith(T, null, expect.objectContaining({ title: 'Supplier insolvency', supplier_id: 's1', likelihood: 2, impact: 2 })));
  });

  it('only risk and compliance decide supplier events, and dismissing needs a reason', async () => {
    d.decideSupplierEvent.mockResolvedValue(undefined as never);
    renderAt('/app/risks', ['risk_compliance']);
    await userEvent.click(await screen.findByRole('tab', { name: 'Supplier events' }));
    expect(await screen.findByText(/Data breach reported/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await userEvent.type(screen.getByLabelText('Why dismiss it?'), 'Different company');
    await userEvent.click(screen.getByRole('button', { name: 'Record decision' }));
    await waitFor(() => expect(d.decideSupplierEvent).toHaveBeenCalledWith('ev1', 'dismissed', null, 'Different company'));
  });

  it('an admin sees events but cannot decide them', async () => {
    renderAt('/app/risks', ['org_admin']);
    await userEvent.click(await screen.findByRole('tab', { name: 'Supplier events' }));
    expect(await screen.findByText(/Data breach reported/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
  });
});
