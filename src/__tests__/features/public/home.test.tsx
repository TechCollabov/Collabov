/**
 * Feature: home page — supplier governance, not the old marketplace.
 */
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import HomePage from '@/pages/HomePage';

vi.mock('@/components/seo/Seo', () => ({ default: () => null }));

function SignUpProbe() {
  const { state } = useLocation();
  return <p>signup: {(state as { need?: string } | null)?.need}</p>;
}

const renderHome = () => render(
  <HelmetProvider>
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/signup" element={<SignUpProbe />} />
      </Routes>
    </MemoryRouter>
  </HelmetProvider>,
);

describe('Feature: home page', () => {
  it('leads with the governance question and the free pilot', () => {
    renderHome();
    expect(screen.getByRole('heading', { level: 1, name: /what do you want to get under control/i })).toBeInTheDocument();
    expect(screen.getAllByText(/free 90-day pilot/i).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(/example engagement record/i)).toBeInTheDocument();
  });

  it('has no marketplace, calculator or IR35 content', () => {
    renderHome();
    for (const gone of [/hire/i, /freelancer/i, /post a job/i, /calculator/i, /ir35/i, /tender/i]) {
      expect(screen.queryByText(gone)).toBeNull();
    }
  });

  it('fills the box from a prompt chip and carries it to sign-up', async () => {
    renderHome();
    await userEvent.click(screen.getByRole('button', { name: /check whether our msp/i }));
    expect(screen.getByLabelText(/tell collabov/i)).toHaveValue('Check whether our MSP is meeting its service levels');
    await userEvent.click(screen.getByRole('button', { name: /^start$/i }));
    expect(screen.getByText('signup: Check whether our MSP is meeting its service levels')).toBeInTheDocument();
  });
});
