/**
 * Feature: people, approvals, key dates and exceptions in a real workspace.
 * The data layer is mocked; these tests check what the screens send and show.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GovernanceApp from '@/governance/GovernanceApp';
import { WorkspaceContext, type MemberRole, type WorkspaceApi } from '@/governance/workspace';
import type { Approval, KeyDate, Member } from '@/governance/live/api';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-priya' } }) }));
vi.mock('@/governance/contracts/api', async orig => {
  const real = await orig<typeof import('@/governance/contracts/api')>();
  return { ...real, listDocuments: vi.fn().mockResolvedValue([]), listAgreements: vi.fn().mockResolvedValue([]) };
});
vi.mock('@/governance/live/api', async orig => {
  const real = await orig<typeof import('@/governance/live/api')>();
  return {
    ...real,
    listMembers: vi.fn(), membersCached: vi.fn(), listInvitations: vi.fn(), invite: vi.fn(), revokeInvitation: vi.fn(),
    setMemberRoles: vi.fn(), removeMember: vi.fn(),
    listApprovals: vi.fn(), getApproval: vi.fn(), decide: vi.fn(), markViewed: vi.fn(), withdrawApproval: vi.fn(),
    listKeyDates: vi.fn(), decideKeyDate: vi.fn(), setKeyDate: vi.fn(), updateAgreementTerms: vi.fn(),
    listExceptions: vi.fn(), raiseException: vi.fn(), listNotifications: vi.fn(),
  };
});
import * as api from '@/governance/live/api';
const m = vi.mocked(api);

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

const members: Member[] = [
  { user_id: 'u-priya', email: 'priya@acme.co.uk', full_name: 'Priya Shah', roles: ['org_admin'], joined_at: '2026-11-01T00:00:00Z' },
  { user_id: 'u-sam', email: 'sam@acme.co.uk', full_name: 'Sam Lee', roles: ['finance'], joined_at: '2026-11-02T00:00:00Z' },
];
const approval = (p: Partial<Approval> = {}): Approval => ({
  id: 'ap-1', tenant_id: TENANT, action_type: 'sow_version', title: 'SOW v2 Azure landing zone', payload: { lines: 3 }, payload_hash: 'abc123def456aa',
  amount: 48000, band_code: 'B', approver_role: 'finance', levels: ['vendor_lead', 'finance'], level: 2, requested_by: 'u-sam', status: 'pending',
  decided_by: null, decided_at: null, decision_note: null, created_at: new Date().toISOString(), due_at: null, escalated: false, routed_to_admin: false,
  entity: null, entity_id: null, ...p,
});
const keyDate = (p: Partial<KeyDate> = {}): KeyDate => ({
  id: 'kd-1', document_id: 'doc-1', agreement_id: 'ag-1', agreement_title: 'Managed IT 2023', supplier_name: 'Northbridge IT', contract_value: 180000,
  auto_renew: true, notice_method: null, label: 'Initial term ends', date_type: 'renewal', key_date: '2027-03-31', notice_days: 90, notice_months: null,
  buffer_days: 30, action_by: '2026-12-01', owner_user: 'u-priya', status: 'active', decision_note: null, decided_by: null, decided_at: null,
  page: 3, anchor: 'Renews 31 March 2027', ...p,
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
  m.listInvitations.mockResolvedValue([]);
  m.listApprovals.mockResolvedValue([]);
  m.listKeyDates.mockResolvedValue([]);
  m.listExceptions.mockResolvedValue([]);
  m.listNotifications.mockResolvedValue([]);
});

describe('live workspace navigation', () => {
  it('lists only live screens, not the example engagements', async () => {
    renderAt('/app');
    expect(await screen.findByRole('link', { name: /Approvals/ })).toBeInTheDocument();
    expect(screen.queryByText('Northbridge IT')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /More/ }));
    expect(await screen.findByRole('link', { name: /People and roles/ })).toBeInTheDocument();
  });
});

describe('people and invitations', () => {
  it('creates an invitation and shows the single-use link', async () => {
    m.invite.mockResolvedValue({ id: 'inv-1', token: 'tok123', expires_at: '2026-12-12T00:00:00Z' });
    renderAt('/app/settings/people');
    await screen.findByText('sam@acme.co.uk');
    await userEvent.type(screen.getByLabelText("Colleague's work email"), 'alex@acme.co.uk');
    await userEvent.selectOptions(screen.getByLabelText('Role'), 'contract_manager');
    await userEvent.click(screen.getByRole('button', { name: 'Invite' }));
    await waitFor(() => expect(m.invite).toHaveBeenCalledWith(TENANT, 'alex@acme.co.uk', 'contract_manager'));
    expect((await screen.findByLabelText('Invitation link') as HTMLInputElement).value).toMatch(/\/join\/tok123$/);
  });

  it('a contract manager can only offer roles they hold, or viewer', async () => {
    renderAt('/app/settings/people', ['contract_manager']);
    const role = await screen.findByLabelText('Role');
    const options = Array.from((role as HTMLSelectElement).options).map(o => o.value);
    expect(options).toEqual(['contract_manager', 'viewer']);
    expect(screen.queryByRole('button', { name: 'Change roles' })).not.toBeInTheDocument();
  });
});

describe('approvals inbox', () => {
  it('approves the exact version shown', async () => {
    m.listApprovals.mockResolvedValue([approval()]);
    m.getApproval.mockResolvedValue({ approval: approval(), steps: [], lastSeen: { payload_hash: 'older', viewed_at: '2026-12-01T10:00:00Z' } });
    m.decide.mockResolvedValue(approval({ status: 'approved' }));
    renderAt('/app/approvals/ap-1');
    expect(await screen.findByText(/changed since you last looked/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(m.decide).toHaveBeenCalledWith('ap-1', 'approved', 'abc123def456aa'));
  });

  it('rejecting needs a reason', async () => {
    m.listApprovals.mockResolvedValue([approval()]);
    m.getApproval.mockResolvedValue({ approval: approval(), steps: [], lastSeen: null });
    renderAt('/app/approvals/ap-1');
    await userEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    await userEvent.click(screen.getAllByRole('button', { name: 'Reject' }).at(-1)!);
    expect(await screen.findByText('This needs a reason.')).toBeInTheDocument();
    expect(m.decide).not.toHaveBeenCalled();
  });

  it('the requester can withdraw but not approve', async () => {
    const own = approval({ requested_by: 'u-priya' });
    m.listApprovals.mockResolvedValue([own]);
    m.getApproval.mockResolvedValue({ approval: own, steps: [], lastSeen: null });
    renderAt('/app/approvals/ap-1');
    expect(await screen.findByRole('button', { name: 'Withdraw my request' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });
});

describe('key dates', () => {
  it('shows the action-by date and records a decision', async () => {
    m.listKeyDates.mockResolvedValue([keyDate()]);
    m.decideKeyDate.mockResolvedValue(undefined);
    renderAt('/app/key-dates');
    await userEvent.click(await screen.findByText(/Northbridge IT · Renewal/));
    expect(screen.getAllByText('1 Dec 2026').length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole('button', { name: 'Record decision' }));
    await userEvent.type(screen.getByLabelText('What did you decide?'), 'Renew for 12 months');
    await userEvent.click(screen.getAllByRole('button', { name: 'Record decision' }).at(-1)!);
    await waitFor(() => expect(m.decideKeyDate).toHaveBeenCalledWith('kd-1', 'Renew for 12 months'));
  });

  it('flags dates without an owner', async () => {
    m.listKeyDates.mockResolvedValue([keyDate({ owner_user: null })]);
    renderAt('/app/key-dates');
    expect(await screen.findByText('none')).toBeInTheDocument();
  });
});
