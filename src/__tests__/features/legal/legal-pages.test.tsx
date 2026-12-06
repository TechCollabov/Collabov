/** Feature: launch legal documents (spec: legal and compliance documents for launch). */
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { HelmetProvider } from 'react-helmet-async';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import LegalPage, { LegalIndex } from '@/pages/LegalPage';

function at(path: string) {
  return render(
    <HelmetProvider><MemoryRouter initialEntries={[path]}><Routes>
      <Route path="/legal" element={<LegalIndex />} />
      <Route path="/legal/:slug" element={<LegalPage />} />
      <Route path="/terms" element={<LegalPage slug="terms" />} />
    </Routes></MemoryRouter></HelmetProvider>,
  );
}

describe('Legal pages', () => {
  it('lists every launch document, each marked as a draft for solicitor review', () => {
    at('/legal');
    for (const name of ['Privacy notice', 'AI use statement', 'Customer terms', 'Data processing agreement', 'Sub-processors',
      'Acceptable use policy', 'Supplier terms', 'Reviews and grade policy', 'Service level commitment', 'Cookie notice', 'Security at Collabov']) {
      expect(screen.getByRole('link', { name })).toBeInTheDocument();
    }
    expect(screen.getByText(/draft for review by a UK solicitor/i)).toBeInTheDocument();
  });

  it('names each sub-processor with its location', () => {
    at('/legal/subprocessors');
    expect(screen.getByRole('cell', { name: 'Anthropic PBC' })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'EU (Frankfurt, Germany)' })).toBeInTheDocument();
  });

  it('customer terms say Collabov never decides for you and gives no legal or tax advice', () => {
    at('/terms');
    expect(screen.getByText(/never approves, signs, pays, accepts or terminates/i)).toBeInTheDocument();
    expect(screen.getByText(/does not give legal, tax or financial advice/i)).toBeInTheDocument();
  });
});
