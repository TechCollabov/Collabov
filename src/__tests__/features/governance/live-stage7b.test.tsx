/**
 * Feature: messages, reports, billing and privacy screens. The data layer is mocked.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GovernanceApp from '@/governance/GovernanceApp';
import { WorkspaceContext, type MemberRole, type WorkspaceApi } from '@/governance/workspace';
import type { InboxThread, ReportResult, Usage } from '@/governance/live/opsApi';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-alice' } }) }));
vi.mock('@/governance/live/api', async orig => {
  const real = await orig<typeof import('@/governance/live/api')>();
  return {
    ...real, listMembers: vi.fn().mockResolvedValue([]), listNotifications: vi.fn().mockResolvedValue([]),
    membersCached: vi.fn().mockResolvedValue([{ user_id: 'u-bob', email: 'bob@acme.example', full_name: 'Bob Finance', roles: ['finance'], joined_at: '2026-11-01T00:00:00Z' }]),
  };
});
vi.mock('@/governance/live/opsApi', async orig => {
  const real = await orig<typeof import('@/governance/live/opsApi')>();
  const fns = ['inboxThreads', 'startThread', 'reportDefinitions', 'runReport', 'listExports', 'listSchedules', 'requestExport', 'usageState', 'listPlans',
    'cancelSubscription', 'listSupportSessions', 'listSupportLog', 'listLegalHolds', 'listDataRequests', 'grantSupport', 'platformRole'] as const;
  return { ...real, ...Object.fromEntries(fns.map(f => [f, vi.fn()])) };
});
import * as oapi from '@/governance/live/opsApi';
const o = vi.mocked(oapi);

const T = '11111111-1111-4111-8111-111111111111';
function workspace(roles: MemberRole[], kind: 'customer' | 'supplier' = 'customer'): WorkspaceApi {
  const w = { id: T, name: 'Acme Ltd', kind, roles };
  return {
    workspace: w, workspaces: [w], switchTo: () => {}, userId: 'u-alice', userName: 'Alice Admin', initials: 'AA', signOut: async () => {},
    hasRole: (...r: MemberRole[]) => r.some(y => roles.includes(y)),
  };
}
function renderAt(path: string, roles: MemberRole[] = ['org_admin'], kind: 'customer' | 'supplier' = 'customer') {
  return render(
    <WorkspaceContext.Provider value={workspace(roles, kind)}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/app/*" element={<GovernanceApp />} /></Routes>
      </MemoryRouter>
    </WorkspaceContext.Provider>,
  );
}
const usage = (p: Partial<Usage> = {}): Usage => ({
  plan: 'trial', plan_name: 'Trial', status: 'trialing', billing_applies: true, trial_ends_on: '2026-12-19', period_end: '2026-12-19',
  cancel_at_period_end: false, cancelled_on: null, export_until: null, grace_until: null, read_only: false, read_only_reason: null, card_on_file: false,
  suppliers: { used: 8, limit: 10, ratio: 0.8 }, ai: { used: 0, budget: 2000000, ratio: 0 }, ...p,
});

beforeAll(() => {
  Element.prototype.scrollTo = function scrollTo() {} as typeof Element.prototype.scrollTo;
  Element.prototype.scrollIntoView = function scrollIntoView() {};
});
beforeEach(() => {
  vi.clearAllMocks();
  o.platformRole.mockResolvedValue(null);
  o.usageState.mockResolvedValue(usage());
  o.listPlans.mockResolvedValue([
    { code: 'starter', name: 'Starter', monthly_price: 290, currency: 'GBP', suppliers_limit: 10, ai_tokens: 2000000, selectable: true, for_suppliers: false },
  ]);
});

describe('messages', () => {
  it('lists conversations and marks internal notes', async () => {
    const t = (p: Partial<InboxThread>): InboxThread => ({
      id: 't1', ref: 'TH-0001', kind: 'operational', title: 'November availability', entity: 'exception', entity_id: 'x1', engagement_id: 'e1',
      engagement: 'EN-0001 Managed IT', customer: 'Acme Ltd', last_message_at: '2026-12-05T10:00:00Z', last_body: 'Please explain', last_author: 'Alice', messages: 2, ...p,
    });
    o.inboxThreads.mockResolvedValue([t({}), t({ id: 't2', kind: 'internal', title: 'Do we claim credits?' })]);
    renderAt('/app/messages');
    expect(await screen.findByText('November availability')).toBeInTheDocument();
    expect(screen.getByLabelText('Internal')).toBeInTheDocument();
  });
  it('starts an internal note on a record', async () => {
    o.startThread.mockResolvedValue('t9');
    renderAt('/app/messages/new?entity=exception&id=x1&kind=internal&title=EX-0001');
    expect(await screen.findByText(/Only people in your organisation see internal notes/)).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Message'), 'Claim the credit');
    await userEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(o.startThread).toHaveBeenCalledWith(expect.objectContaining({ tenant: T, kind: 'internal', entity: 'exception', entityId: 'x1', body: 'Claim the credit' })));
  });
});

describe('reports', () => {
  it('shows coverage at the top and requests an export', async () => {
    o.reportDefinitions.mockResolvedValue([{ key: 'evidence_completeness', name: 'Evidence completeness', formula: 'accepted ÷ requested', sources: 'Evidence', inclusion: 'Due in period', refresh: 'Live', by_engagement: true }]);
    o.listExports.mockResolvedValue([]);
    o.listSchedules.mockResolvedValue([]);
    const r: ReportResult = { key: 'evidence_completeness', name: 'Evidence completeness', formula: 'accepted ÷ requested', from: '2026-11-01', to: '2026-11-30',
      generated_at: '2026-12-05T10:00:00Z', freshness: '2026-11-30T00:00:00Z', coverage: { engagements: 10, with_data: 7, pct: 70 },
      rows: [{ engagement: 'EN-0001 One', requested: 10, accepted: 8, completeness_pct: 80 }] };
    o.runReport.mockResolvedValue(r);
    o.requestExport.mockResolvedValue({ id: 'x1', status: 'pending_approval' });
    renderAt('/app/reports');
    await userEvent.click(await screen.findByRole('button', { name: 'Run' }));
    expect(await screen.findByText(/Data coverage 70%/)).toBeInTheDocument();
    expect(screen.getByText('80')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Request export' }));
    await waitFor(() => expect(o.requestExport).toHaveBeenCalledWith(T, 'evidence_completeness', 'csv', expect.objectContaining({ from: expect.any(String) })));
  });
});

describe('billing', () => {
  it('shows usage and cancels at period end', async () => {
    o.cancelSubscription.mockResolvedValue({ access_until: '2026-12-19', export_until: '2027-01-18' });
    renderAt('/app/settings/billing');
    expect(await screen.findByRole('meter', { name: 'Suppliers under management' })).toHaveAttribute('aria-valuenow', '80');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel subscription' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel at period end' }));
    await waitFor(() => expect(o.cancelSubscription).toHaveBeenCalledWith(T));
  });
  it('never asks a supplier to pay', async () => {
    o.usageState.mockResolvedValue(usage({ plan: 'supplier_free', billing_applies: false, status: 'active' }));
    renderAt('/app/settings/billing', ['org_admin'], 'supplier');
    expect(await screen.findByText(/Supplier workspaces are free/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Choose' })).not.toBeInTheDocument();
  });
  it('shows a read-only banner', async () => {
    o.usageState.mockResolvedValue(usage({ status: 'read_only', read_only: true, read_only_reason: 'trial_ended', export_until: '2027-01-18' }));
    o.inboxThreads.mockResolvedValue([]);
    renderAt('/app/messages');
    expect(await screen.findByText(/read-only because the trial ended/)).toBeInTheDocument();
  });
});

describe('privacy', () => {
  it('lets an org admin grant time-limited support access', async () => {
    o.listSupportSessions.mockResolvedValue([]);
    o.listSupportLog.mockResolvedValue([]);
    o.listLegalHolds.mockResolvedValue([]);
    o.listDataRequests.mockResolvedValue([]);
    o.grantSupport.mockResolvedValue('s1');
    renderAt('/app/settings/privacy');
    await userEvent.type(await screen.findByLabelText('Collabov support email'), 'sue@collabov.example');
    await userEvent.type(screen.getByLabelText('Why'), 'Help with import');
    await userEvent.click(screen.getByRole('button', { name: 'Grant' }));
    await waitFor(() => expect(o.grantSupport).toHaveBeenCalledWith(T, 'sue@collabov.example', 3, 'Help with import'));
  });
});
