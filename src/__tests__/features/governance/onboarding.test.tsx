/** Feature: set-up checklist and email settings (spec: customer onboarding journey). Data layer mocked. */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { SetupChecklist, EmailSettings } from '@/governance/live/Onboarding';
import { WorkspaceContext, type MemberRole, type WorkspaceApi } from '@/governance/workspace';
import { ShellContext, type ShellApi } from '@/governance/context';

vi.mock('@/governance/live/onboardingApi', () => ({
  setupChecklist: vi.fn(), dismissChecklist: vi.fn(), myEmailPreferences: vi.fn(), setEmailPreferences: vi.fn(),
}));
import * as api from '@/governance/live/onboardingApi';
const o = vi.mocked(api);

function wrap(ui: React.ReactNode, roles: MemberRole[] = ['org_admin']) {
  const w = { id: 't1', name: 'Newco', kind: 'customer', roles };
  const ws: WorkspaceApi = { workspace: w, workspaces: [w], switchTo: () => {}, userId: 'u1', userName: 'Olive', initials: 'O', signOut: async () => {},
    hasRole: (...r: MemberRole[]) => r.some(x => roles.includes(x)) };
  const shell = { toast: vi.fn(), openInspector: vi.fn(), closeInspector: vi.fn(), approvalsWaiting: 0, setApprovalsWaiting: vi.fn(), supplierCustomer: '', setSupplierCustomer: vi.fn() } as ShellApi;
  return render(<ShellContext.Provider value={shell}><WorkspaceContext.Provider value={ws}><MemoryRouter>{ui}</MemoryRouter></WorkspaceContext.Provider></ShellContext.Provider>);
}
const steps = (done: boolean[]) => done.map((d, i) => ({ key: `s${i}`, title: ['Invite your colleagues', 'Add your first supplier', 'Import your first contract', 'Confirm your first engagement'][i], hint: 'hint', link: '/app/x', done: d }));

beforeEach(() => vi.clearAllMocks());

describe('set-up checklist', () => {
  it('shows progress and links the steps still to do', async () => {
    o.setupChecklist.mockResolvedValue({ kind: 'customer', dismissed: false, steps: steps([true, true, false, false]), done: 2, total: 4 });
    wrap(<SetupChecklist />);
    expect(await screen.findByText('2 of 4 done')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Import your first contract' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Invite your colleagues' })).toBeNull();
  });

  it('disappears when everything is done', async () => {
    o.setupChecklist.mockResolvedValue({ kind: 'customer', dismissed: false, steps: steps([true, true, true, true]), done: 4, total: 4 });
    wrap(<SetupChecklist />);
    await waitFor(() => expect(o.setupChecklist).toHaveBeenCalled());
    expect(screen.queryByText('Get set up')).toBeNull();
  });

  it('only an org admin can hide it', async () => {
    o.setupChecklist.mockResolvedValue({ kind: 'customer', dismissed: false, steps: steps([false, false, false, false]), done: 0, total: 4 });
    wrap(<SetupChecklist />, ['finance']);
    await screen.findByText('Get set up');
    expect(screen.queryByRole('button', { name: /hide checklist/i })).toBeNull();
  });
});

describe('email settings', () => {
  it('switches set-up emails off, and says security and approval emails still come', async () => {
    o.myEmailPreferences.mockResolvedValue({ onboarding_emails: true });
    o.setEmailPreferences.mockResolvedValue(undefined);
    wrap(<EmailSettings />);
    const box = await screen.findByRole('checkbox', { name: /set-up guides and reminders/i });
    await userEvent.click(box);
    await waitFor(() => expect(o.setEmailPreferences).toHaveBeenCalledWith(false));
    expect(screen.getByText(/security emails .* always come/i)).toBeInTheDocument();
  });
});
