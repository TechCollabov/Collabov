/**
 * Feature: the supplier side — supplier workspaces, BYOC drafts and the
 * customer's section-by-section review, supplier invitations, the directory.
 * The data layer is mocked; these tests check what the screens send and show.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GovernanceApp from '@/governance/GovernanceApp';
import { WorkspaceContext, type MemberRole, type Workspace, type WorkspaceApi } from '@/governance/workspace';
import { ReviewByoc } from '@/governance/live/Links';
import type { Member } from '@/governance/live/api';
import type { Byoc } from '@/governance/live/supplierSideApi';
import type { Supplier } from '@/governance/live/suppliersApi';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-sam' } }) }));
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
  return { ...real, getSupplier: vi.fn(), listEngagements: vi.fn(), listSuppliers: vi.fn().mockResolvedValue([]) };
});
vi.mock('@/governance/live/supplierSideApi', async orig => {
  const real = await orig<typeof import('@/governance/live/supplierSideApi')>();
  const fns = ['supplierEngagements', 'listByoc', 'getByoc', 'saveByoc', 'submitByoc', 'approveByoc', 'verificationBadge', 'isPlatformAdmin',
    'latestSupplierInvitation', 'inviteSupplier', 'byocPreview', 'byocReview', 'acceptByoc', 'createOrganisation', 'searchDirectory'] as const;
  return { ...real, ...Object.fromEntries(fns.map(f => [f, vi.fn()])) };
});
import * as api from '@/governance/live/api';
import * as sapi from '@/governance/live/suppliersApi';
import * as side from '@/governance/live/supplierSideApi';
const m = vi.mocked(api);
const s = vi.mocked(sapi);
const x = vi.mocked(side);

const SUP_T = '22222222-2222-4222-8222-222222222222';
const CUST_T = '11111111-1111-4111-8111-111111111111';
function workspace(kind: 'customer' | 'supplier', roles: MemberRole[]): WorkspaceApi {
  const w = { id: kind === 'supplier' ? SUP_T : CUST_T, name: kind === 'supplier' ? 'Northbridge IT' : 'Acme Ltd', kind, roles };
  return {
    workspace: w, workspaces: [w], switchTo: () => {}, userId: 'u-sam', userName: 'Sam Patel', initials: 'SP', signOut: async () => {},
    hasRole: (...r: MemberRole[]) => r.some(y => roles.includes(y)),
  };
}
function renderAt(path: string, kind: 'customer' | 'supplier' = 'supplier', roles: MemberRole[] = ['org_admin']) {
  return render(
    <WorkspaceContext.Provider value={workspace(kind, roles)}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/app/*" element={<GovernanceApp />} /></Routes>
      </MemoryRouter>
    </WorkspaceContext.Provider>,
  );
}
const members: Member[] = [{ user_id: 'u-sam', email: 'sam@northbridge.example', full_name: 'Sam Patel', roles: ['org_admin'], joined_at: '2026-11-01T00:00:00Z' }];
const byoc = (p: Partial<Byoc> = {}): Byoc => ({
  id: 'b1', supplier_tenant_id: SUP_T, customer_org_name: 'New Customer plc', contact_email: 'cfo@newcustomer.example', contract_ref: 'NB-17',
  start_date: '2024-06-01', engagement_type: 'managed_service', title: 'Managed desktop', sections: { sow_lines: [], slas: [], contacts: [], team: [] },
  status: 'draft', submitted_by: null, submitted_at: null, approved_by: null, approved_at: null, sole_admin_confirmed: false, sent_at: null, expires_at: null,
  section_decisions: null, accepted_at: null, decline_reason: null, created_by: 'u-sam', created_at: '2026-12-01T00:00:00Z', ...p,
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
  x.supplierEngagements.mockResolvedValue([]);
  x.listByoc.mockResolvedValue([]);
  x.verificationBadge.mockResolvedValue(null);
  x.isPlatformAdmin.mockResolvedValue(false);
  x.latestSupplierInvitation.mockResolvedValue(null);
  s.listEngagements.mockResolvedValue([]);
});

describe('supplier workspace', () => {
  it('shows the supplier navigation, not the customer one', async () => {
    renderAt('/app');
    expect(await screen.findByRole('link', { name: /Customers/ })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Suppliers/ })).not.toBeInTheDocument();
    expect(await screen.findByText(/send a verification document/)).toBeInTheDocument();
  });

  it('a supplier organisation offers only supplier roles', async () => {
    renderAt('/app/settings/people');
    const role = await screen.findByLabelText('Role');
    expect(Array.from((role as HTMLSelectElement).options).map(o => o.textContent)).toEqual(['Supplier admin', 'Delivery lead', 'Viewer']);
  });

  it('a deliverable in a BYOC draft needs acceptance criteria; the draft saves with its sections', async () => {
    x.saveByoc.mockResolvedValue('b1');
    x.getByoc.mockResolvedValue(byoc());
    renderAt('/app/customers/byoc/new');
    await userEvent.type(screen.getByLabelText('Customer organisation'), 'New Customer plc');
    await userEvent.type(screen.getByLabelText('Contact work email'), 'cfo@newcustomer.example');
    await userEvent.type(screen.getByLabelText('Engagement title'), 'Managed desktop');
    await userEvent.type(screen.getByLabelText('Contract reference'), 'NB-17');
    await userEvent.type(screen.getByLabelText('Working together since'), '2024-06-01');
    await userEvent.selectOptions(screen.getByLabelText('Line type'), 'deliverable');
    await userEvent.type(screen.getByLabelText('Line title'), 'Asset register');
    await userEvent.click(screen.getByRole('button', { name: 'Add line' }));
    expect(await screen.findByText('Deliverables and milestones need acceptance criteria.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Acceptance criteria'), 'Every device listed');
    await userEvent.click(screen.getByRole('button', { name: 'Add line' }));
    await userEvent.type(screen.getByLabelText('Service levels: Measure'), 'Availability');
    await userEvent.type(screen.getByLabelText('Service levels: Target'), '99.5%');
    await userEvent.click(screen.getAllByRole('button', { name: 'Add' })[0]);
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(x.saveByoc).toHaveBeenCalledWith(SUP_T, null, expect.objectContaining({
      contract_ref: 'NB-17',
      sections: expect.objectContaining({
        sow_lines: [expect.objectContaining({ title: 'Asset register', acceptance_criteria: 'Every device listed' })],
        slas: [expect.objectContaining({ name: 'Availability', target: '99.5%' })],
      }),
    })));
  });

  it('a sole admin must confirm before approving their own invitation', async () => {
    x.getByoc.mockResolvedValue(byoc({ status: 'pending_approval', submitted_by: 'u-sam', submitted_at: '2026-12-02T00:00:00Z' }));
    x.approveByoc.mockResolvedValue('https://collabov.example/byoc/tok');
    renderAt('/app/customers/byoc/b1');
    const approve = await screen.findByRole('button', { name: 'Approve and send' });
    expect(approve).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: /only admin/ }));
    await userEvent.click(approve);
    await waitFor(() => expect(x.approveByoc).toHaveBeenCalledWith('b1', true));
    expect(await screen.findByDisplayValue('https://collabov.example/byoc/tok')).toBeInTheDocument();
  });
});

describe('customer side', () => {
  it('inviting a supplier asks for approval and shares the chosen engagements', async () => {
    const sup: Supplier = {
      id: 'sup-1', tenant_id: CUST_T, name: 'Northbridge IT', company_number: null, vat_number: null, domain: null, supplier_type: 'msp', services: [],
      location: null, country: 'GB', risk_tier: 'medium', personal_data: false, status: 'active', participation: 'non_participating', relationship_since: '2023-01-01',
      fast_track: true, screening_status: 'clear', screening_note: null, screened_at: null, decision_note: null, decided_at: null, contact_name: null,
      contact_email: 'sam@northbridge.example', owner_user: null, created_at: '2026-12-01T00:00:00Z',
    };
    s.getSupplier.mockResolvedValue({ supplier: sup, items: [] });
    s.listEngagements.mockResolvedValue([{
      id: 'en-1', tenant_id: CUST_T, ref: 'EN-0001', title: 'Managed IT', supplier_id: 'sup-1', agreement_id: null, engagement_type: 'managed_service', owner_user: null,
      status: 'active', readiness: 'ready', readiness_reason: null, existing: true, no_contract_ack_at: null, start_date: null, end_date: null, go_live_date: null,
      currency: 'GBP', created_at: '2026-12-01T00:00:00Z', shared_with_supplier: false, supplier: { name: 'Northbridge IT', status: 'active', participation: 'non_participating' },
    }]);
    x.inviteSupplier.mockResolvedValue('inv-1');
    renderAt('/app/suppliers/sup-1', 'customer', ['vendor_lead']);
    await userEvent.click(await screen.findByRole('button', { name: 'Invite to Collabov' }));
    expect(screen.getByRole('checkbox', { name: /EN-0001/ })).toBeChecked();
    await userEvent.click(screen.getByRole('button', { name: 'Request approval to invite' }));
    await waitFor(() => expect(x.inviteSupplier).toHaveBeenCalledWith('sup-1', 'sam@northbridge.example', ['en-1'], ''));
  });

  it('the customer keeps the scope lines and rejects the SLA section', async () => {
    x.byocPreview.mockResolvedValue({ supplier: 'Northbridge IT', customer_org_name: 'New Customer plc', contact_email: 'cfo@newcustomer.example', title: 'Managed desktop',
      contract_ref: 'NB-17', start_date: '2024-06-01', engagement_type: 'managed_service', status: 'open', expires_at: '2026-12-19T00:00:00Z' });
    x.byocReview.mockResolvedValue({ id: 'b1', title: 'Managed desktop', contract_ref: 'NB-17', start_date: '2024-06-01', engagement_type: 'managed_service', supplier: 'Northbridge IT',
      has_document: false, sections: { sow_lines: [{ ref: 'S1', line_type: 'service', title: 'Service desk', price_basis: 'unit', rate: 9000, quantity: 12, unit: 'month' }],
        slas: [{ name: 'Availability', target: '99.5%' }], contacts: [], team: [] } });
    x.acceptByoc.mockResolvedValue('en-9');
    const onDone = vi.fn();
    const ws: Workspace[] = [{ id: CUST_T, name: 'New Customer plc', kind: 'customer', roles: ['org_admin'] }];
    render(<MemoryRouter><ReviewByoc token="tok" workspaces={ws} onDone={onDone} /></MemoryRouter>);
    expect(await screen.findByText(/Service desk/)).toBeInTheDocument();
    expect(screen.getByText('Total £108,000')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Accept service levels' }));
    await userEvent.click(screen.getByRole('button', { name: 'Accept selected sections' }));
    await waitFor(() => expect(x.acceptByoc).toHaveBeenCalledWith('tok', CUST_T, { sow_lines: true, slas: false, contacts: true, team: true }));
    expect(onDone).toHaveBeenCalledWith(CUST_T, '/app/engagements/en-9');
  });

  it('the directory shows a document-reviewed badge and why each result matches', async () => {
    x.searchDirectory.mockResolvedValue([{
      source: 'directory', supplier_id: null, supplier_tenant_id: 't-lw', name: 'Lone Wolf Consulting', supplier_type: 'consultancy', services: ['azure'],
      location: 'Manchester', country: 'GB', size_band: 'micro', certifications: [], summary: '', why: ['Service: azure'],
      badge: 'Document-reviewed on 5 Dec 2026 by Priya (Companies House certificate of incorporation, GB, expires 31 Dec 2027)',
    }]);
    renderAt('/app/directory', 'customer', ['vendor_lead']);
    const card = (await screen.findByText('Lone Wolf Consulting')).closest('div')!.parentElement!;
    expect(within(card).getByText(/Document-reviewed on 5 Dec 2026/)).toBeInTheDocument();
    expect(within(card).getByText(/Why it matches: Service: azure/)).toBeInTheDocument();
    expect(screen.queryByText(/registry check/i)).not.toBeInTheDocument();
  });
});
