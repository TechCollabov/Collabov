/** Feature: devices — editing screens are read-only on a phone (spec: devices and browsers, test 2). */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { LargeScreenOnly } from '@/governance/ui';

function setPhone(matches: boolean) {
  vi.mocked(window.matchMedia).mockImplementation((query: string) => ({
    matches, media: query, onchange: null,
    addListener: vi.fn(), removeListener: vi.fn(), addEventListener: vi.fn(), removeEventListener: vi.fn(), dispatchEvent: vi.fn(),
  }) as never);
}

const editor = (
  <LargeScreenOnly what="edit SOW lines">
    <h2>SOW lines</h2>
    <input aria-label="Line description" defaultValue="Service desk" />
    <button type="button">Add line</button>
    <a href="/app/engagements">Back to engagements</a>
  </LargeScreenOnly>
);

describe('Feature: phone screens', () => {
  afterEach(() => setPhone(false));

  it('on a phone, shows "open on a larger screen" with a read-only view', () => {
    setPhone(true);
    render(editor);
    expect(screen.getByText(/open on a larger screen/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'SOW lines' })).toBeVisible();
    expect(screen.getByLabelText('Line description')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Add line' })).toBeDisabled();
    expect(screen.getByRole('link', { name: /back to engagements/i })).toBeInTheDocument();
  });

  it('on a tablet or computer, the editor works as normal', () => {
    setPhone(false);
    render(editor);
    expect(screen.queryByText(/open on a larger screen/i)).toBeNull();
    expect(screen.getByRole('button', { name: 'Add line' })).toBeEnabled();
  });
});
