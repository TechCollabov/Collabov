/**
 * Feature: live contract import and review (signed into a workspace).
 * The data layer is mocked; these tests check what the screens send and show.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GovernanceApp from '@/governance/GovernanceApp';
import { WorkspaceContext, type MemberRole, type WorkspaceApi } from '@/governance/workspace';
import type { DocumentRow, Flag, Item } from '@/governance/contracts/api';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'user-1' } }) }));
vi.mock('@/governance/contracts/api', async orig => {
  const real = await orig<typeof import('@/governance/contracts/api')>();
  return {
    ...real,
    listAgreements: vi.fn(),
    listDocuments: vi.fn(),
    createAgreement: vi.fn(),
    importDocument: vi.fn(),
    getDocument: vi.fn(),
    listItems: vi.fn(),
    listFlags: vi.fn(),
    reviewItem: vi.fn(),
    bulkConfirm: vi.fn(),
    activateItems: vi.fn(),
    resolveFlag: vi.fn(),
    chooseLatest: vi.fn(),
    addManualItem: vi.fn(),
    updateDocument: vi.fn(),
    signedFileUrl: vi.fn(),
  };
});
import * as api from '@/governance/contracts/api';
const m = vi.mocked(api);

const TENANT = '11111111-1111-4111-8111-111111111111';
const DOC_ID = '22222222-2222-4222-8222-222222222222';

function workspace(roles: MemberRole[] = ['org_admin']): WorkspaceApi {
  const w = { id: TENANT, name: 'Acme Ltd', kind: 'customer', roles };
  return {
    workspace: w, workspaces: [w], switchTo: () => {}, userId: 'u-priya', userName: 'Priya Shah', initials: 'PS', signOut: async () => {},
    hasRole: (...r: MemberRole[]) => r.some(x => roles.includes(x)),
  };
}

function renderAt(path: string, roles?: MemberRole[]) {
  return render(
    <WorkspaceContext.Provider value={workspace(roles)}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/app/*" element={<GovernanceApp />} /></Routes>
      </MemoryRouter>
    </WorkspaceContext.Provider>,
  );
}

const doc: DocumentRow = {
  id: DOC_ID, tenant_id: TENANT, agreement_id: 'ag-1', title: 'MSA 2023', file_name: 'MSA 2023.pdf', storage_path: `${TENANT}/${DOC_ID}/MSA_2023.pdf`,
  mime_type: 'application/pdf', size_bytes: 1000, doc_type: 'msa', proposed_type: 'msa', signed: true, executed: false, language: 'en',
  scan_status: 'clean', scan_detail: null, extraction_status: 'ready_for_review', superseded_at: null, created_at: '2026-12-01T00:00:00Z',
  agreement: { title: 'Managed IT 2023', supplier_name: 'Northbridge' },
};
const item = (p: Partial<Item>): Item => ({
  id: 'i', document_id: DOC_ID, kind: 'obligation', clause_type: null, label: 'Item', value_text: '', value: {}, page: 3, anchor: null,
  confidence: 0.9, always_review: false, status: 'under_review', owner_user: null, key_date: null, notice_days: null, action_by: null,
  edited: false, review_note: null, source: 'extraction', ...p,
});

beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
  Element.prototype.scrollIntoView = function scrollIntoView() {};
  Element.prototype.scrollTo = function scrollTo() {} as typeof Element.prototype.scrollTo;
});

beforeEach(() => {
  vi.clearAllMocks();
  m.listAgreements.mockResolvedValue([]);
  m.listDocuments.mockResolvedValue([]);
  m.signedFileUrl.mockResolvedValue('https://files.example/msa.pdf');
  m.getDocument.mockResolvedValue(doc);
  m.listFlags.mockResolvedValue([]);
  m.listItems.mockResolvedValue([]);
  m.reviewItem.mockResolvedValue(undefined);
  m.resolveFlag.mockResolvedValue(undefined);
});

describe('Live import', () => {
  it('shows the empty state for a new workspace', async () => {
    renderAt('/app/contracts/import');
    expect(await screen.findByText(/No documents yet/)).toBeInTheDocument();
    expect(screen.queryByText(/MSA_Northbridge_2023_signed.pdf/)).toBeNull();
  });

  it('asks for an agreement name before uploading into a new agreement', async () => {
    renderAt('/app/contracts/import');
    await screen.findByText(/No documents yet/);
    const file = new File(['%PDF-1.7'], 'msa.pdf', { type: 'application/pdf' });
    await userEvent.upload(screen.getByLabelText('Choose contract files'), file);
    expect(await screen.findByRole('alert')).toHaveTextContent(/Name the agreement/);
    expect(m.importDocument).not.toHaveBeenCalled();
  });

  it('creates the agreement, uploads the file and follows it', async () => {
    m.createAgreement.mockResolvedValue({ id: 'ag-new', title: 'Managed IT 2023', supplier_name: 'Northbridge', created_at: '' });
    m.importDocument.mockResolvedValue({ id: DOC_ID, scan: { status: 'clean' } });
    renderAt('/app/contracts/import');
    await screen.findByText(/No documents yet/);
    await userEvent.type(screen.getByPlaceholderText(/Managed IT services 2023/), 'Managed IT 2023');
    await userEvent.type(screen.getByPlaceholderText(/Northbridge IT Services Ltd/), 'Northbridge');
    const file = new File(['%PDF-1.7'], 'msa.pdf', { type: 'application/pdf' });
    await userEvent.upload(screen.getByLabelText('Choose contract files'), file);
    await waitFor(() => expect(m.importDocument).toHaveBeenCalled());
    expect(m.createAgreement).toHaveBeenCalledWith(TENANT, 'Managed IT 2023', 'Northbridge');
    expect(m.importDocument.mock.calls[0][0]).toMatchObject({ tenant: TENANT, agreementId: 'ag-new', file, signed: true, docType: null });
    expect((await screen.findAllByText(/Reading the document/)).length).toBeGreaterThan(0);
  });

  it('shows a file that failed the checks', async () => {
    m.listAgreements.mockResolvedValue([{ id: 'ag-1', title: 'Managed IT 2023', supplier_name: null, created_at: '' }]);
    m.importDocument.mockResolvedValue({ id: DOC_ID, scan: { status: 'rejected', detail: 'Not a valid PDF' } });
    renderAt('/app/contracts/import');
    await screen.findByRole('option', { name: 'Managed IT 2023' });
    await userEvent.upload(screen.getByLabelText('Choose contract files'), new File(['x'], 'bad.pdf', { type: 'application/pdf' }));
    expect(await screen.findByText(/Not a valid PDF/)).toBeInTheDocument();
  });

  it('lets a viewer look but not import', async () => {
    renderAt('/app/contracts/import', ['viewer']);
    expect(await screen.findByText(/can view contracts but not import them/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Choose files' })).toBeDisabled();
  });
});

describe('Live review', () => {
  it('lists the items with their source and the AI notice', async () => {
    m.listItems.mockResolvedValue([
      item({ id: 'a', label: 'Monthly service report', value_text: 'By the 5th business day', anchor: 'a monthly service report by the fifth Business Day' }),
      item({ id: 'b', kind: 'notice_term', label: 'Termination notice', notice_days: 90, always_review: true, confidence: 0.7 }),
    ]);
    renderAt(`/app/contracts/review/${DOC_ID}`);
    expect(await screen.findByText('Monthly service report')).toBeInTheDocument();
    expect(screen.getByText(/not legal advice/)).toBeInTheDocument();
    expect(screen.getByText(/a monthly service report by the fifth Business Day/)).toBeInTheDocument();
    expect(screen.getByText('Confirm individually')).toBeInTheDocument();
    expect(screen.getByTitle(/MSA 2023.pdf preview/)).toHaveAttribute('src', expect.stringContaining('https://files.example/msa.pdf'));
  });

  it('confirms an item through the review function', async () => {
    m.listItems.mockResolvedValue([item({ id: 'a', label: 'Monthly service report' })]);
    renderAt(`/app/contracts/review/${DOC_ID}`);
    const card = (await screen.findByText('Monthly service report')).closest('[data-item]') as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(m.reviewItem).toHaveBeenCalledWith({ item: 'a', decision: 'confirm' }));
  });

  it('asks for a date and owner before confirming a key date', async () => {
    m.listItems.mockResolvedValue([item({ id: 'k', kind: 'key_date', label: 'Initial term ends', key_date: '2027-03-31' })]);
    renderAt(`/app/contracts/review/${DOC_ID}`);
    const card = (await screen.findByText('Initial term ends')).closest('[data-item]') as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: 'Confirm' }));
    expect(await screen.findByText(/needs a date and an owner/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save and confirm' }));
    await waitFor(() => expect(m.reviewItem).toHaveBeenCalledWith(expect.objectContaining({ item: 'k', decision: 'confirm', owner: 'user-1', keyDate: '2027-03-31' })));
  });

  it('switches to manual entry when AI is unavailable', async () => {
    m.getDocument.mockResolvedValue({ ...doc, extraction_status: 'manual' });
    renderAt(`/app/contracts/review/${DOC_ID}`);
    expect(await screen.findByText(/AI reading isn't available/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add item' })).toBeInTheDocument();
  });

  it('lets legal decide a conflict', async () => {
    const flag: Flag = {
      id: 'f1', agreement_id: 'ag-1', document_id: null, kind: 'conflict', detail: 'notice:termination_convenience', status: 'open', resolution_note: null,
      data: { prevailing_item: 'x', candidates: [
        { item_id: 'x', document_id: DOC_ID, doc_type: 'msa', value: '90' },
        { item_id: 'y', document_id: 'd2', doc_type: 'order_form', value: '180' },
      ] },
    };
    m.listFlags.mockResolvedValue([flag]);
    renderAt(`/app/contracts/review/${DOC_ID}`, ['legal']);
    fireEvent.click(await screen.findByRole('tab', { name: /Flags · 1/ }));
    await userEvent.type(screen.getByLabelText('Reason for decision'), 'MSA prevails under clause 1.4');
    fireEvent.click(screen.getByRole('button', { name: 'Record decision' }));
    await waitFor(() => expect(m.resolveFlag).toHaveBeenCalledWith('f1', 'resolved', 'MSA prevails under clause 1.4', 'x'));
  });

  it('does not offer review actions to a viewer', async () => {
    m.listItems.mockResolvedValue([item({ id: 'a', label: 'Monthly service report' })]);
    renderAt(`/app/contracts/review/${DOC_ID}`, ['viewer']);
    const card = (await screen.findByText('Monthly service report')).closest('[data-item]') as HTMLElement;
    expect(within(card).queryByRole('button', { name: 'Confirm' })).toBeNull();
  });
});
