/**
 * Feature: service credits, invoices, change control, spend and disputes. The data layer is mocked.
 */
import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GovernanceApp from '@/governance/GovernanceApp';
import { WorkspaceContext, type MemberRole, type WorkspaceApi } from '@/governance/workspace';
import type { ChangeRequest, CreditClaim, Dispute, Invoice, InvoiceLine } from '@/governance/live/moneyApi';

vi.mock('@/contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u-alice' } }) }));
vi.mock('@/governance/live/api', async orig => {
  const real = await orig<typeof import('@/governance/live/api')>();
  return {
    ...real, listMembers: vi.fn().mockResolvedValue([]), listNotifications: vi.fn().mockResolvedValue([]), membersCached: vi.fn().mockResolvedValue([]),
    listEngagements: vi.fn().mockResolvedValue([]),
  };
});
vi.mock('@/governance/live/opsApi', async orig => {
  const real = await orig<typeof import('@/governance/live/opsApi')>();
  return { ...real, platformRole: vi.fn().mockResolvedValue(null), usageState: vi.fn().mockResolvedValue(null) };
});
vi.mock('@/governance/live/moneyApi', async orig => {
  const real = await orig<typeof import('@/governance/live/moneyApi')>();
  const fns = ['listCreditClaims', 'submitCreditClaim', 'updateCreditLetter', 'listChanges', 'getInvoice', 'listInvoiceLines', 'listInvoices', 'checkInvoice',
    'decideInvoiceLine', 'spendView', 'spendCoverage', 'valueSummary', 'listValueEntries', 'spendLines', 'moneyAtRisk', 'listDisputes'] as const;
  return { ...real, ...Object.fromEntries(fns.map(f => [f, vi.fn()])) };
});
import * as mapi from '@/governance/live/moneyApi';
const m = vi.mocked(mapi);

const T = '11111111-1111-4111-8111-111111111111';
function workspace(roles: MemberRole[]): WorkspaceApi {
  const w = { id: T, name: 'Acme Ltd', kind: 'customer' as const, roles };
  return {
    workspace: w, workspaces: [w], switchTo: () => {}, userId: 'u-alice', userName: 'Alice Admin', initials: 'AA', signOut: async () => {},
    hasRole: (...r: MemberRole[]) => r.some(y => roles.includes(y)),
  };
}
function renderAt(path: string, roles: MemberRole[] = ['org_admin', 'finance']) {
  return render(
    <WorkspaceContext.Provider value={workspace(roles)}>
      <MemoryRouter initialEntries={[path]}>
        <Routes><Route path="/app/*" element={<GovernanceApp />} /></Routes>
      </MemoryRouter>
    </WorkspaceContext.Provider>,
  );
}
const eng = { ref: 'EN-0001', title: 'Managed IT', currency: 'GBP' };
const claim = (p: Partial<CreditClaim> = {}): CreditClaim => ({
  id: 'c1', tenant_id: T, ref: 'CC-0001', engagement_id: 'e1', definition_id: 'd1', amount: 1500,
  calc: { shortfall: 0.4, steps: 2, percent: 10, monthly_charge: 15000, credit_before_cap: 1500, cap_applied: false, credit: 1500 },
  letter: 'Dear supplier, availability fell short.', status: 'draft', sent_at: null, received_amount: null, received_at: null, created_at: '2026-12-01T00:00:00Z',
  engagement: eng, definition: { name: 'Availability' }, ...p,
});
const invoice = (p: Partial<Invoice> = {}): Invoice => ({
  id: 'i1', tenant_id: T, ref: 'IN-0001', supplier_id: 's1', engagement_id: 'e1', invoice_number: 'NB-1001', invoice_date: '2026-11-30', due_date: '2026-12-30',
  currency: 'GBP', net_total: 6500, tax_total: 1300, gross_total: 7800, po_number: null, credit_note: false, credits_invoice_id: null, supersedes_id: null,
  source: 'upload', submitted_side: 'supplier', status: 'checking', payment_status: 'unpaid', paid_on: null, business_unit: null, created_by: 'u-sam',
  created_at: '2026-12-01T00:00:00Z', supplier: { name: 'Northbridge' }, engagement: eng, ...p,
});
const line = (p: Partial<InvoiceLine> = {}): InvoiceLine => ({
  id: 'l1', invoice_id: 'i1', line_no: 1, description: 'Cloud engineer days', quantity: 10, unit: 'day', unit_price: 650, amount: 6500, tax_rate: 20, tax_amount: 1300,
  engagement_id: 'e1', sow_line_id: 'sl1', rate_line_id: null, work_order_id: null, credits_line_id: null, period_start: null, period_end: null, mapping_confidence: 1,
  checks: [{ check: 'rate', status: 'fail', detail: 'Billed £700 against the agreed £650', citation: 'Rate card, page 12', variance: 500, rule_version: 'v1' }],
  result: 'exception', checked_at: '2026-12-01T00:00:00Z', decision: 'pending', decision_note: null, decided_at: null, hold_dispute_id: null,
  category: null, category_suggestion: null, category_confidence: null, exported_at: null, ...p,
});

beforeAll(() => {
  Element.prototype.scrollTo = function scrollTo() {} as typeof Element.prototype.scrollTo;
  Element.prototype.scrollIntoView = function scrollIntoView() {};
});
beforeEach(() => {
  vi.clearAllMocks();
  m.moneyAtRisk.mockResolvedValue({ exceptions: 0, unclaimed_credits: 0, held_lines: 0, total: 0 });
});

describe('service credits', () => {
  it('shows the calculation and sends a draft for approval', async () => {
    m.listCreditClaims.mockResolvedValue([claim()]);
    m.submitCreditClaim.mockResolvedValue('a1');
    renderAt('/app/credits');
    expect(await screen.findByText(/CC-0001 · Availability/)).toBeInTheDocument();
    expect(screen.getByText(/2 steps × 5% of £15,000/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Send for approval' }));
    await waitFor(() => expect(m.submitCreditClaim).toHaveBeenCalledWith('c1'));
  });
});

describe('invoices', () => {
  it('opens an exception line with its cited check and asks why before approving', async () => {
    m.getInvoice.mockResolvedValue(invoice());
    m.listInvoiceLines.mockResolvedValue([line()]);
    m.decideInvoiceLine.mockResolvedValue(undefined as never);
    renderAt('/app/invoices/i1');
    expect(await screen.findByText('Invoice NB-1001')).toBeInTheDocument();
    expect(screen.getByText(/Billed £700 against the agreed £650/)).toBeInTheDocument();
    expect(screen.getByText(/Source: Rate card, page 12 · rule v1/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('This line did not pass its checks. Why approve it?')).toBeInTheDocument();
    expect(m.decideInvoiceLine).not.toHaveBeenCalled();
  });
  it('does not let the person who added an invoice decide its lines', async () => {
    m.getInvoice.mockResolvedValue(invoice({ created_by: 'u-alice', submitted_side: 'customer' }));
    m.listInvoiceLines.mockResolvedValue([line({ result: 'matched', checks: [] })]);
    renderAt('/app/invoices/i1');
    expect(await screen.findByText(/You added this invoice, so someone else decides its lines/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Approve' })).not.toBeInTheDocument();
  });
});

describe('changes', () => {
  it('lists open changes', async () => {
    const c: ChangeRequest = {
      id: 'ch1', tenant_id: T, ref: 'CR-0001', engagement_id: 'e1', title: 'Add a second region', description: '', reason: 'Resilience', raised_side: 'customer',
      detection_rule: null, status: 'awaiting_approval', retrospective: false, cost_impact: 12000, schedule_days: 10, affected_lines: [], affected_slas: [], risk_note: null,
      supplier_response: 'accepted', supplier_response_note: null, response_due: null, counter_version: 0, ccn_text: null, approval_request_id: null,
      signature_request_id: null, new_sow_version_id: null, effective_date: null, created_at: '2026-12-01T00:00:00Z', submitted_at: null, executed_at: null, engagement: eng,
    };
    m.listChanges.mockResolvedValue([c, { ...c, id: 'ch2', ref: 'CR-0002', title: 'Old change', status: 'executed' }]);
    renderAt('/app/changes');
    expect(await screen.findByText(/Add a second region/)).toBeInTheDocument();
    expect(screen.queryByText(/Old change/)).not.toBeInTheDocument();
  });
});

describe('spend and value', () => {
  it('shows coverage, unmanaged suppliers and money at risk', async () => {
    m.spendView.mockResolvedValue([{ grp: 'Northbridge', period: '2026-11-01', amount: 8000, lines: 2 }]);
    m.spendCoverage.mockResolvedValue({ governed: 8000, unmanaged: 2000, coverage: 0.8, unmanaged_payees: [{ payee: 'Shadow IT Ltd', amount: 2000, payments: 1 }] });
    m.valueSummary.mockResolvedValue({ leakage_recovered: 0, credits_claimed: 0, credits_received: 0, cost_avoided: 0, hard_savings: 0, total: 0, pending_validation: 0 });
    m.listValueEntries.mockResolvedValue([]);
    m.spendLines.mockResolvedValue([]);
    m.moneyAtRisk.mockResolvedValue({ exceptions: 1000, unclaimed_credits: 1500, held_lines: 500, total: 3000 });
    renderAt('/app/spend');
    expect(await screen.findByText('Coverage 80%')).toBeInTheDocument();
    expect(screen.getByText('Shadow IT Ltd')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Add as a supplier' })).toHaveAttribute('href', '/app/suppliers/new?name=Shadow%20IT%20Ltd');
    expect(screen.getByText(/Money at risk £3,000/)).toBeInTheDocument();
  });
});

describe('disputes', () => {
  it('lists disputes with their stage', async () => {
    const d: Dispute = {
      id: 'd1', tenant_id: T, ref: 'DS-0001', engagement_id: 'e1', title: 'Rate overcharge', statement: '', stage: 'allegation', status: 'open',
      clause_item_id: null, clause_ref: null, evidence_ids: [], amount_in_question: 500, pending_stage_request_id: null, settlement_terms: null,
      settlement_credit: null, owner_user: null, created_at: '2026-12-01T00:00:00Z', closed_at: null, engagement: { ...eng, supplier_id: 's1' },
    };
    m.listDisputes.mockResolvedValue([d]);
    renderAt('/app/disputes');
    expect(await screen.findByText(/Rate overcharge/)).toBeInTheDocument();
  });
});
