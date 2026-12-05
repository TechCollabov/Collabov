/**
 * Feature: launch legal UI — cookie consent, sign-up agreement text,
 * data rights requests and the 404 page.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import CookieConsent from '@/components/legal/CookieConsent';
import SignupConsent from '@/components/legal/SignupConsent';
import DataRightsPage from '@/pages/DataRightsPage';
import NotFoundPage from '@/pages/NotFoundPage';
import AiUsePage from '@/pages/AiUsePage';
import { hasConsent, openCookieSettings, readConsent } from '@/lib/cookieConsent';

const wrap = (ui: React.ReactElement, path = '/') =>
  render(<HelmetProvider><MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter></HelmetProvider>);

beforeEach(() => localStorage.clear());

describe('Cookie consent', () => {
  it('asks on first visit and gives reject the same prominence as accept', () => {
    wrap(<CookieConsent />);
    expect(screen.getByRole('region', { name: 'Cookie consent' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject non-essential' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Accept all' })).toBeInTheDocument();
  });

  it('rejecting saves no analytics consent and hides the banner', async () => {
    wrap(<CookieConsent />);
    fireEvent.click(screen.getByRole('button', { name: 'Reject non-essential' }));
    expect(hasConsent('analytics')).toBe(false);
    expect(readConsent()).not.toBeNull();
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Cookie consent' })).toBeNull(), { timeout: 3000 });
  });

  it('does not ask again once decided, and can be reopened from the footer link', () => {
    wrap(<CookieConsent />);
    fireEvent.click(screen.getByRole('button', { name: 'Accept all' }));
    expect(hasConsent('analytics')).toBe(true);
    act(() => openCookieSettings());
    const analytics = screen.getByRole('switch', { name: 'Analytics cookies' });
    expect(analytics).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(analytics);
    fireEvent.click(screen.getByRole('button', { name: 'Save choices' }));
    expect(hasConsent('analytics')).toBe(false);
  });

  it('keeps essential cookies locked on', () => {
    wrap(<CookieConsent />);
    fireEvent.click(screen.getByRole('button', { name: 'Choose' }));
    expect(screen.getByRole('switch', { name: 'Essential cookies' })).toBeDisabled();
  });
});

describe('Sign-up agreement text', () => {
  it('links to the terms, privacy policy and data rights page in a new tab', () => {
    wrap(<SignupConsent />);
    expect(screen.getByRole('link', { name: 'Terms of Service' })).toHaveAttribute('href', '/terms');
    expect(screen.getByRole('link', { name: 'Privacy Policy' })).toHaveAttribute('target', '_blank');
    expect(screen.getByRole('link', { name: 'your rights' })).toHaveAttribute('href', '/data-rights');
  });
});

describe('Data rights page', () => {
  it('explains what is missing instead of sending an incomplete request', () => {
    wrap(<DataRightsPage />);
    fireEvent.click(screen.getByLabelText(/Delete my data/));
    fireEvent.click(screen.getByRole('button', { name: 'Prepare my request' }));
    expect(screen.getByText(/Enter your full name/)).toBeInTheDocument();
    expect(screen.getByText(/Enter an email address we can reply to/)).toBeInTheDocument();
    expect(screen.getByText(/Tell us which data/)).toBeInTheDocument();
  });

  it('prepares an email to the privacy mailbox and says it is not sent yet', () => {
    wrap(<DataRightsPage />);
    fireEvent.change(screen.getByLabelText('Full name'), { target: { value: 'Lee Brennan' } });
    fireEvent.change(screen.getByLabelText('Email for our reply'), { target: { value: 'lee@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Prepare my request' }));
    expect(screen.getByText(/not sent yet/)).toBeInTheDocument();
    const mail = screen.getByRole('link', { name: /Open in my email app/ });
    expect(mail.getAttribute('href')).toMatch(/^mailto:privacy@collabov\.com\?subject=/);
  });
});

describe('404 page', () => {
  it('shows the missing address and is not indexed', async () => {
    wrap(<NotFoundPage />, '/no-such-page');
    expect(screen.getByRole('heading', { name: "We can't find that page" })).toBeInTheDocument();
    expect(screen.getByText('/no-such-page')).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex, nofollow'), { timeout: 3000 });
  });
});

describe('AI use statement', () => {
  it('states that AI drafts and people decide, and lists what AI never does', () => {
    wrap(<AiUsePage />);
    expect(screen.getByRole('heading', { name: 'How Collabov uses AI' })).toBeInTheDocument();
    expect(screen.getByText('AI drafts. People decide.')).toBeInTheDocument();
    const never = screen.getByRole('list', { name: 'Things AI never does' });
    expect(never.querySelectorAll('li')).toHaveLength(7);
    expect(screen.getByText(/never used to train any AI model/)).toBeInTheDocument();
  });

  it('gives a way to report a wrong output', () => {
    wrap(<AiUsePage />);
    const mail = screen.getByRole('link', { name: 'Email us about an AI output' });
    expect(mail.getAttribute('href')).toMatch(/^mailto:support@collabov\.com\?subject=AI%20output%20problem/);
  });
});
