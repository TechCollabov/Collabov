/**
 * Feature: intake and oversight — command centre, demand list, connectors,
 * the supplier list import and the decision compass. The data layer is mocked.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GovernanceApp from '@/governance/GovernanceApp';
import { WorkspaceContext, type MemberRole, type WorkspaceApi } from '@/governance/workspace';
import type { CommandCentre, Demand } from '@/governance/live/intakeApi';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-alice' } }) }));
vi.mock('@/governance/live/connectorsApi', () => ({ connectWithProvider: vi.fn().mockResolvedValue(undefined), nudgeConnectors: vi.fn() }));
import { connectWithProvider } from '@/governance/live/connectorsApi';
vi.mock('@/governance/live/api', async orig => {
  const real = await orig<typeof import('@/governance/live/api')>();
  return {
    ...real, listMembers: vi.fn().mockResolvedValue([]), membersCached: vi.fn().mockResolvedValue([]), listNotifications: vi.fn().mockResolvedValue([]),
  };
});
vi.mock('@/governance/live/suppliersApi', async orig => {
  const real = await orig<typeof import('@/governance/live/suppliersApi')>();
  return { ...real, listSuppliers: vi.fn().mockResolvedValue([]) };
});
vi.mock('@/governance/live/intakeApi', async orig => {
  const real = await orig<typeof import('@/governance/live/intakeApi')>();
  const fns = ['commandCentre', 'touchVisit', 'aiSummary', 'listDemands', 'listConnectors', 'listConnectorJobs', 'addConnector', 'importSuppliers',
    'compassScore', 'saveCompass', 'listCompass'] as const;
  return { ...real, ...Object.fromEntries(fns.map(f => [f, vi.fn()])) };
});
import * as iapi from '@/governance/live/intakeApi';
const i = vi.mocked(iapi);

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
const centre = (p: Partial<CommandCentre> = {}): CommandCentre => ({
  attention: [], exceptions: [], key_dates: [], health: { green: 0, amber: 0, red: 0, unknown: 0 }, doa: [], counts: { engagements: 0, suppliers: 0 },
  ai_summary_enabled: false, ...p,
});

beforeAll(() => {
  Element.prototype.scrollTo = function scrollTo() {} as typeof Element.prototype.scrollTo;
});
beforeEach(() => {
  vi.clearAllMocks();
  i.touchVisit.mockResolvedValue(null);
  i.aiSummary.mockResolvedValue(null);
  i.commandCentre.mockResolvedValue(centre());
});

describe('command centre', () => {
  it('lists what needs attention with links', async () => {
    i.commandCentre.mockResolvedValue(centre({
      attention: [{ kind: 'approval', ref: 'AR-0001', title: 'Approve demand budget', due: '2026-12-10', amount: 40000, link: '/app/approvals/a1' }],
      exceptions: [{ severity: 'high', band: '0-5', n: 2 }], counts: { engagements: 3, suppliers: 2 },
    }));
    renderAt('/app');
    const link = await screen.findByRole('link', { name: /Approve demand budget/ });
    expect(link).toHaveAttribute('href', '/app/approvals/a1');
    expect(screen.getByText('Open exceptions')).toBeInTheDocument();
  });
  it('hides the AI summary unless the organisation turned it on', async () => {
    renderAt('/app');
    await screen.findByText('Needs your attention');
    expect(i.aiSummary).not.toHaveBeenCalled();
    expect(screen.queryByText('Since your last visit')).not.toBeInTheDocument();
  });
});

describe('demand', () => {
  it('lists demands with their status', async () => {
    const d = { id: 'd1', ref: 'DM-0001', title: 'Laptop refresh', status: 'submitted', budget_mode: 'fixed', budget_min: 40000, budget_max: null,
      currency: 'GBP', requested_by: 'u-alice', created_at: '2026-12-01T00:00:00Z', need_by: null, category: 'hardware' } as unknown as Demand;
    i.listDemands.mockResolvedValue([d]);
    renderAt('/app/demands');
    expect(await screen.findByText('Laptop refresh')).toBeInTheDocument();
    expect(screen.getByText('Awaiting budget approval')).toBeInTheDocument();
  });
});

describe('connectors', () => {
  it('lets an org admin set one up', async () => {
    i.listConnectors.mockResolvedValue([]);
    i.listConnectorJobs.mockResolvedValue([]);
    i.addConnector.mockResolvedValue(undefined as never);
    renderAt('/app/settings/connectors');
    const btns = await screen.findAllByRole('button', { name: 'Set up' });
    expect(btns).toHaveLength(1);   // screening; Jira and DocuSign connect through the provider's consent screen
    await userEvent.click(btns[0]);
    await waitFor(() => expect(i.addConnector).toHaveBeenCalledWith(T, 'screening'));
    await userEvent.click(screen.getByRole('button', { name: 'Connect Jira Cloud' }));
    await waitFor(() => expect(connectWithProvider).toHaveBeenCalledWith(T, 'jira'));
    expect(screen.getAllByRole('link', { name: 'Set up single sign-on and provisioning' })).toHaveLength(2);
  });
  it('shows no set-up buttons to other roles', async () => {
    i.listConnectors.mockResolvedValue([]);
    i.listConnectorJobs.mockResolvedValue([]);
    renderAt('/app/settings/connectors', ['finance']);
    await screen.findByText('Jira Cloud');
    expect(screen.queryByRole('button', { name: 'Set up' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Connect/ })).not.toBeInTheDocument();
  });
});

describe('supplier import', () => {
  it('shows row errors and imports nothing', async () => {
    i.importSuppliers.mockResolvedValue({ imported: 0, errors: [{ row: 2, field: 'risk_tier', error: 'must be low, medium, high or critical' }] });
    renderAt('/app/suppliers');
    await userEvent.click(await screen.findByRole('button', { name: 'Import list' }));
    const file = new File(['name,supplier_type,risk_tier\nAcme,other,extreme\n'], 'list.csv', { type: 'text/csv' });
    await userEvent.upload(document.getElementById('supplier-csv') as HTMLInputElement, file);
    expect(await screen.findByText('must be low, medium, high or critical')).toBeInTheDocument();
    expect(i.importSuppliers).toHaveBeenCalledWith(T, [{ name: 'Acme', supplier_type: 'other', risk_tier: 'extreme' }]);
  });
});
