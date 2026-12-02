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
  ['/app/start', /How are you starting\?/],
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
    expect(within(nav).getByText('Bring a customer')).toBeInTheDocument();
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
