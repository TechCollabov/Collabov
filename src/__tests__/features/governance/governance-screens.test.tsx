/**
 * Feature: Phase 1 governance workspace (/app) — UI screens only.
 *
 * Smoke-tests that every screen renders inside the shell with example data,
 * and checks a few interactions that encode spec rules (P1.7, P1.13, P1.24).
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import GovernanceApp from '@/governance/GovernanceApp';

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/app/*" element={<GovernanceApp />} />
      </Routes>
    </MemoryRouter>,
  );
}

beforeAll(() => {
  // The shared setup mocks ResizeObserver with an arrow function, which can't be
  // constructed with `new`. These screens construct it, so use a class stub here.
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  // jsdom lacks these; framer-motion and the review queue call them.
  Element.prototype.scrollIntoView = function scrollIntoView() {};
  Element.prototype.scrollTo = function scrollTo() {} as typeof Element.prototype.scrollTo;
});

const SCREENS: [string, RegExp][] = [
  ['/app', /Good morning, Priya/],
  ['/app/start', /What do you want to get under control\?/],
  ['/app/suppliers', /Cirrus Lane/],
  ['/app/suppliers/add', /Put an existing supplier under control/],
  ['/app/contracts/import', /Import what you already signed/],
  ['/app/contracts/review', /Northbridge MSA and schedules/],
  ['/app/engagements/northbridge/summary', /Last governance meeting/],
  ['/app/engagements/northbridge/sow', /SOW version 1/],
  ['/app/engagements/northbridge/delivery', /Conditional access policies/],
  ['/app/engagements/northbridge/service-levels', /Service availability · last 12 months/],
  ['/app/engagements/northbridge/exceptions', /Renewal key date not actioned/],
  ['/app/engagements/northbridge/documents', /MSA_Northbridge_2023_signed.pdf/],
  ['/app/engagements/northbridge/history', /BYOV fast-track/],
  ['/app/delivery/milestone-2', /Milestone 2 · Payments and SSO/],
  ['/app/exceptions/EX-0142', /Service availability below target in November/],
  ['/app/approvals', /You are approving this version/],
  ['/app/key-dates', /Renewal pipeline/],
  ['/app/demand/new', /Collabov intake/],
  ['/app/demand/compass', /Project outsourcing fits best/],
  ['/app/governance/december-review', /December service review pack/],
  ['/app/supplier', /Good morning, Mia/],
  ['/app/supplier/invite', /Invite a customer you already serve/],
  ['/app/supplier/evidence', /decides acceptance/],
];

describe('Governance workspace screens', () => {
  it.each(SCREENS)('renders %s', (path, text) => {
    renderAt(path);
    expect(screen.getAllByText(text).length).toBeGreaterThan(0);
  });

  it('redirects unknown /app paths to the command centre', async () => {
    renderAt('/app/does-not-exist');
    expect(await screen.findByText(/Good morning, Priya/, {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('shows supplier navigation only in the supplier view', () => {
    renderAt('/app/supplier');
    const nav = screen.getByRole('complementary', { name: 'Navigation' });
    expect(within(nav).getByText('Evidence due')).toBeInTheDocument();
    expect(within(nav).queryByText('Approvals')).not.toBeInTheDocument();
  });
});

describe('Spec rules encoded in the UI', () => {
  it('P1.7: payment, notice and liability items are marked for individual confirmation and the conflict cannot be confirmed directly', () => {
    renderAt('/app/contracts/review');
    expect(screen.getAllByText('Confirm individually')).toHaveLength(4);
    const notice = document.querySelector('[data-item="n1"]') as HTMLElement;
    expect(within(notice).queryByRole('button', { name: /^Confirm$/ })).not.toBeInTheDocument();
    expect(within(notice).getByRole('button', { name: 'Resolve conflict' })).toBeInTheDocument();
  });

  it('P1.7: confirming an item updates the reviewed count', () => {
    renderAt('/app/contracts/review');
    expect(screen.getByText('0 of 14')).toBeInTheDocument();
    const customer = document.querySelector('[data-item="p1"]') as HTMLElement;
    fireEvent.click(within(customer).getByRole('button', { name: /Confirm/ }));
    expect(screen.getByText('1 of 14')).toBeInTheDocument();
  });

  it('P1.13: the milestone cannot be accepted while evidence conflicts', () => {
    renderAt('/app/delivery/milestone-2');
    expect(screen.getByRole('button', { name: 'Accept milestone' })).toBeDisabled();
    expect(screen.getByText(/Decision blocked/)).toBeInTheDocument();
  });

  it('P1.24: approving a request updates its status and the waiting count', () => {
    renderAt('/app/approvals');
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(screen.getAllByText('Approved').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '2 approvals waiting' })).toBeInTheDocument();
  });
});

const PHASE2_SCREENS: [string, RegExp][] = [
  ['/app/commitments', /Payments and SSO/],
  ['/app/invoices', /Money at risk/],
  ['/app/invoices/NB-2026-12', /credit_not_applied/],
  ['/app/credits/CC-014', /Credit claim CC-014/],
  ['/app/spend', /Unmanaged suppliers/],
  ['/app/changes/CR-007', /Intune migration support/],
  ['/app/disputes/DS-003', /Timesheet days not worked/],
  ['/app/risk/arden-incident', /Everything exposed to Arden Security/],
  ['/app/compliance', /UK core pack/],
  ['/app/licences', /Microsoft 365 E3/],
  ['/app/renewals/northbridge/decision', /Renewal brief/],
  ['/app/renewals/northbridge/exit', /Access revocation/],
  ['/app/renewals/northbridge/resourcing', /Re-sourcing demand/],
  ['/app/sourcing/azure-migration/evaluation', /Evaluators/],
  ['/app/sourcing/azure-migration/rfx', /Clarifications/],
  ['/app/sourcing/azure-migration/proposals', /Commercial comparison/],
  ['/app/sourcing/azure-migration/award', /Award recommendation/],
  ['/app/suppliers/pixel-forge/review', /Review Pixel Forge/],
  ['/app/supplier/invoices', /PF-0412/],
  ['/app/supplier/changes/CR-011', /Add Apple Pay to checkout/],
  ['/app/supplier/improve', /Not enough comparable suppliers yet/],
];

describe('Phase 2 screens', () => {
  it.each(PHASE2_SCREENS)('renders %s', (path, text) => {
    renderAt(path);
    expect(screen.getAllByText(text).length).toBeGreaterThan(0);
  });

  it('tags Phase 2 navigation groups', () => {
    renderAt('/app');
    const nav = screen.getByRole('complementary', { name: 'Navigation' });
    // Money and Lifecycle are Phase 2 groups.
    expect(within(nav).getAllByText('P2').length).toBeGreaterThanOrEqual(2);
  });
});

describe('Phase 2 acceptance tests from the spec', () => {
  it('P2.4: rate check cites a £360.00 variance; 4 approved, 1 rejected, 1 held gives a partially approved header and exports 4 lines', () => {
    renderAt('/app/invoices/NB-2026-12');
    // Line 2 is selected on load.
    expect(screen.getAllByText(/Variance £360.00/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Apply suggested decisions/ }));
    expect(screen.getByText('Partially approved')).toBeInTheDocument();
    expect(screen.getByText('£28,870.00')).toBeInTheDocument(); // 20,000 + 7,550 + 1,080 + 240
  });

  it('P2.4: a milestone line with no accepted milestone shows insufficient evidence, not a pass', async () => {
    renderAt('/app/invoices/NB-2026-12');
    fireEvent.click(screen.getByRole('button', { name: /Windows 11 rollout/ }));
    expect(await screen.findByText(/No accepted milestone yet/, {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('P2.2: 99.2% against 99.5% on a £20,000 monthly charge gives a £1,000.00 credit, drafted not sent', () => {
    renderAt('/app/credits/CC-014');
    expect(screen.getAllByText('£1,000.00').length).toBeGreaterThan(0);
    expect(screen.getByText('Drafted, not sent')).toBeInTheDocument();
  });

  it('P2.3: 15 extra days at £650 is £9,750.00 and a retrospective change routes one level higher', () => {
    renderAt('/app/changes/CR-007');
    expect(screen.getAllByText('£9,750.00').length).toBeGreaterThan(0);
    expect(screen.getByText(/routed to B because the change is retrospective/)).toBeInTheDocument();
  });

  it('P2.5: £1.2m governed and £0.3m unmanaged gives 80% coverage; a double-counted entry is blocked', () => {
    renderAt('/app/spend');
    expect(screen.getByText('80%')).toBeInTheDocument();
    expect(screen.getByText('Blocked')).toBeInTheDocument();
  });

  it('P2.7: a risk acceptance review date more than 12 months away is refused', () => {
    renderAt('/app/risk/arden-incident');
    fireEvent.click(screen.getByRole('button', { name: /Accept the risk/ }));
    expect(screen.getByText(/no more than 12 months away \(by 2 Dec 2027\)/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Submit for approval' })).toBeDisabled();
  });

  it('P2.9: 268 seats used against 250 raises an exception of 18 × £30.20', () => {
    renderAt('/app/licences');
    expect(screen.getByText('£543.60')).toBeInTheDocument();
  });

  it('P2.10: the supplier cannot be marked Exited while exit items are open', () => {
    renderAt('/app/renewals/northbridge/exit');
    expect(screen.getByRole('button', { name: 'Mark supplier as Exited' })).toBeDisabled();
  });

  it('P2.11: weights that do not total 100 are refused', () => {
    renderAt('/app/sourcing/azure-migration/evaluation');
    expect(screen.getByRole('button', { name: 'Approve plan' })).toBeEnabled();
    fireEvent.change(screen.getByLabelText('Weight for Hypercare and support'), { target: { value: '10' } });
    expect(screen.getByText(/They total 95/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Approve plan' })).toBeDisabled();
  });

  it('P2.11: scores of 1, 4 and 5 need moderation; letters wait for award approval', () => {
    renderAt('/app/sourcing/azure-migration/proposals');
    expect(screen.getByText(/Needed · spread 4/)).toBeInTheDocument();
  });

  it('P2.11: letters cannot be sent before award approval', () => {
    renderAt('/app/sourcing/azure-migration/award');
    expect(screen.getByRole('button', { name: /Send letters/ })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Approve award/ }));
    expect(screen.getByRole('button', { name: /Send letters/ })).toBeEnabled();
  });

  it('P2.12: a supplier with 2 contributing customers is not yet graded', () => {
    renderAt('/app/suppliers/pixel-forge/review');
    expect(screen.getByText('Not yet graded')).toBeInTheDocument();
  });
});

describe('Privacy and data settings (P1.26)', () => {
  it.each([
    ['/app/settings/privacy/requests', /Partly refused/],
    ['/app/settings/privacy/account', /Download my data/],
    ['/app/settings/privacy/workspace', /Retention schedule/],
    ['/app/settings/privacy/support', /Active support sessions/],
  ])('renders %s', (path, text) => {
    renderAt(path);
    expect(screen.getAllByText(text).length).toBeGreaterThan(0);
  });

  it('only deletes the account after the confirmation phrase is typed', async () => {
    renderAt('/app/settings/privacy/account');
    fireEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    const confirm = await screen.findByRole('button', { name: 'Delete permanently' }, { timeout: 3000 });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Confirm account deletion'), { target: { value: 'delete my account' } });
    expect(confirm).toBeEnabled();
  });

  it('keeps the customer view on /app/suppliers (not the supplier view)', () => {
    renderAt('/app/suppliers');
    const nav = screen.getByRole('complementary', { name: 'Navigation' });
    expect(within(nav).getByText('Approvals')).toBeInTheDocument();
  });
});

describe('Workflows and architecture reference', () => {
  it.each([
    ['/app/reference/architecture/workflows', /Bring an existing supplier \(BYOV\)/],
    ['/app/reference/architecture/architecture', /How an AI draft becomes an action/],
    ['/app/reference/architecture/data', /ExtractedField/],
    ['/app/reference/architecture/today', /Today \(codebase\)/],
  ])('renders %s', (path, text) => {
    renderAt(path);
    expect(screen.getAllByText(text).length).toBeGreaterThan(0);
  });

  it('lists all ten spec journeys and filters by phase', () => {
    renderAt('/app/reference/architecture/workflows');
    expect(screen.getByText('Full sourcing')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Phase 1' }));
    expect(screen.queryByText('Full sourcing')).toBeNull();
    expect(screen.getAllByText(/Bring an existing supplier/).length).toBeGreaterThan(0);
  });

  it('opens the screen for a journey step', async () => {
    renderAt('/app/reference/architecture/workflows');
    fireEvent.click(screen.getAllByRole('button', { name: /Open screen/ })[0]);
    expect(await screen.findByText(/Put an existing supplier under control/, {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('highlights the parts of the system a control-loop step uses', () => {
    renderAt('/app/reference/architecture/architecture');
    fireEvent.click(screen.getByRole('button', { name: /Write the audit record/ }));
    expect(screen.getByRole('button', { name: /Audit trail/, pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /AI gateway/, pressed: false })).toBeInTheDocument();
  });
});


describe('Navigation and creation (Zapier-style patterns)', () => {
  const nav = () => screen.getByRole('complementary', { name: 'Navigation' });

  it('keeps the sidebar short: about eight top-level items plus More', () => {
    renderAt('/app');
    const main = within(nav()).getByRole('navigation', { name: 'Main' });
    const topLevel = main.querySelectorAll(':scope > a, :scope > div > button[aria-expanded]');
    expect(topLevel.length).toBeLessThanOrEqual(8);
    expect(within(nav()).getByRole('button', { name: /More/ })).toBeInTheDocument();
  });

  it('opens the group that holds the current screen', () => {
    renderAt('/app/invoices/NB-2026-12');
    expect(within(nav()).getByRole('button', { name: /Money/ })).toHaveAttribute('aria-expanded', 'true');
    expect(within(nav()).getByRole('link', { name: /Invoices/ })).toHaveAttribute('aria-current', 'page');
  });

  it('expands and collapses a group', async () => {
    renderAt('/app');
    const risk = within(nav()).getByRole('button', { name: /Risk/ });
    expect(risk).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(risk);
    expect(risk).toHaveAttribute('aria-expanded', 'true');
    expect(await within(nav()).findByRole('link', { name: /Key dates/ })).toBeInTheDocument();
  });

  it('Create lists the starting actions and goes to the chosen one', async () => {
    renderAt('/app');
    fireEvent.click(within(nav()).getByRole('button', { name: 'Create' }));
    const menu = await screen.findByRole('menu', { name: 'Create' });
    expect(within(menu).getByRole('menuitem', { name: /Import a contract/ })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Add a supplier you already use/ }));
    expect(await screen.findByText(/Put an existing supplier under control/, {}, { timeout: 3000 })).toBeInTheDocument();
  });

  it('one command bar searches screens, starts things and asks the assistant', async () => {
    renderAt('/app');
    fireEvent.click(screen.getByRole('button', { name: /Search, ask or do/ }));
    const input = await screen.findByRole('textbox', { name: 'Search, ask or do' });
    fireEvent.change(input, { target: { value: 'invoice' } });
    expect(screen.getByRole('option', { name: /Invoice NB-2026-12/ })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /Ask Collabov: “invoice”/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('option', { name: /Ask Collabov: “invoice”/ }));
    expect(await screen.findByText('invoice', { selector: 'div' })).toBeInTheDocument();
  });

  it('the first-visit prompt carries what was typed into the intake chat', async () => {
    renderAt('/app/start');
    fireEvent.change(screen.getByLabelText('Collabov assistant'), { target: { value: 'Our MSP keeps missing its SLAs' } });
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(await screen.findByText('Our MSP keeps missing its SLAs', {}, { timeout: 4000 })).toBeInTheDocument();
  });

  it('shows plan and usage with the pilot countdown', () => {
    renderAt('/app/settings/plan');
    expect(screen.getByText(/31 days left/)).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'Suppliers governed' })).toHaveAttribute('aria-valuenow', '4');
  });
});
