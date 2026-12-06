/**
 * Feature: support desk and status page (spec: customer support; incident communication). Data layer mocked.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GovernanceApp from '@/governance/GovernanceApp';
import StatusPage from '@/pages/StatusPage';
import { HelmetProvider } from 'react-helmet-async';
import { WorkspaceContext, type MemberRole, type WorkspaceApi } from '@/governance/workspace';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-alice' } }) }));
vi.mock('@/governance/live/api', async orig => {
  const real = await orig<typeof import('@/governance/live/api')>();
  return { ...real, listMembers: vi.fn().mockResolvedValue([]), listNotifications: vi.fn().mockResolvedValue([]) };
});
vi.mock('@/governance/live/opsApi', async orig => {
  const real = await orig<typeof import('@/governance/live/opsApi')>();
  return { ...real, usageState: vi.fn().mockResolvedValue(null), platformRole: vi.fn().mockResolvedValue(null) };
});
vi.mock('@/governance/live/supportApi', async orig => {
  const real = await orig<typeof import('@/governance/live/supportApi')>();
  const fns = ['listModules', 'mySupportRequests', 'submitSupportRequest', 'addToSupportRequest', 'statusOverview'] as const;
  return { ...real, ...Object.fromEntries(fns.map(f => [f, vi.fn()])) };
});
import * as sapi from '@/governance/live/supportApi';
const s = vi.mocked(sapi);

const T = '11111111-1111-4111-8111-111111111111';
function renderHelp(roles: MemberRole[] = ['finance']) {
  const w = { id: T, name: 'Acme Ltd', kind: 'customer', roles };
  const ws: WorkspaceApi = { workspace: w, workspaces: [w], switchTo: () => {}, userId: 'u-alice', userName: 'Alice', initials: 'A', signOut: async () => {}, hasRole: () => true };
  return render(
    <WorkspaceContext.Provider value={ws}>
      <MemoryRouter initialEntries={['/app/help']}><Routes><Route path="/app/*" element={<GovernanceApp />} /></Routes></MemoryRouter>
    </WorkspaceContext.Provider>,
  );
}

beforeAll(() => {
  Element.prototype.scrollTo = function scrollTo() {} as typeof Element.prototype.scrollTo;
  Element.prototype.scrollIntoView = function scrollIntoView() {};
});
beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  s.listModules.mockResolvedValue([{ code: 'M00', name: 'Command centre' }, { code: 'M16', name: 'Service levels' }, { code: 'M17', name: 'Invoices' }]);
  s.mySupportRequests.mockResolvedValue([]);
  s.submitSupportRequest.mockResolvedValue({ ref: 'SR-ABC123', response_due: '2026-12-08T14:00:00Z' });
});

describe('support requests', () => {
  it('guesses the module from the screen the person came from', () => {
    expect(sapi.guessModule('/app/engagements/abc/service-levels')).toBe('M16');
    expect(sapi.guessModule('/app/invoices/x')).toBe('M17');
    expect(sapi.guessModule('/app/approvals')).toBe('M28');
    expect(sapi.guessModule(null)).toBe('M00');
  });

  it('sends a request tagged with module, type and severity, and shows the reply time', async () => {
    sessionStorage.setItem('gv.lastScreen', '/app/invoices/inv-1');
    renderHelp();
    await screen.findByRole('option', { name: 'Invoices' });
    expect(screen.getByLabelText('What is it about?')).toHaveValue('M17');
    await userEvent.click(screen.getByRole('radio', { name: /^High\./ }));
    await userEvent.type(screen.getByLabelText('Subject'), 'Invoice check failed');
    await userEvent.type(screen.getByLabelText(/what happened/i), 'Line 3 shows a rate error but the rate is right.');
    await userEvent.click(screen.getByRole('button', { name: /send to support/i }));
    await waitFor(() => expect(s.submitSupportRequest).toHaveBeenCalledWith(expect.objectContaining({
      tenant: T, module: 'M17', type: 'bug', severity: 'S2', subject: 'Invoice check failed', screen: '/app/invoices/inv-1',
    })));
    expect(await screen.findByText('SR-ABC123')).toBeInTheDocument();
  });
});

describe('status page', () => {
  it('shows all systems operational when nothing is open', async () => {
    s.statusOverview.mockResolvedValue({ checked_at: '2026-12-06T12:00:00Z', service: 'ok', active: [], recent: [] });
    render(<HelmetProvider><MemoryRouter><StatusPage /></MemoryRouter></HelmetProvider>);
    expect(await screen.findByText('All systems operational')).toBeInTheDocument();
  });

  it('shows an outage and its updates during a critical incident', async () => {
    s.statusOverview.mockResolvedValue({
      checked_at: '2026-12-06T12:00:00Z', service: 'ok', recent: [],
      active: [{ id: 'i1', severity: 'critical', title: 'Sign-in failing', components: ['Sign-in'], status: 'investigating', started_at: '2026-12-06T11:50:00Z',
        updates: [{ status: 'investigating', message: 'We are looking into sign-in failures.', at: '2026-12-06T11:50:00Z' }] }],
    });
    render(<HelmetProvider><MemoryRouter><StatusPage /></MemoryRouter></HelmetProvider>);
    expect(await screen.findByText('Major outage')).toBeInTheDocument();
    expect(screen.getByText('Sign-in failing')).toBeInTheDocument();
    expect(screen.getByText('We are looking into sign-in failures.')).toBeInTheDocument();
  });
});
