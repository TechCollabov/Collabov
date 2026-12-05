/**
 * Feature: contact form spam protection (browser-side) and honest send flow.
 */
import { describe, it, expect, beforeAll, beforeEach, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import ContactPage from '@/pages/ContactPage';
import { HONEYPOT_FIELD, MIN_FILL_MS, RATE_LIMIT, checkSubmission, countLinks, recordAttempt } from '@/lib/spamGuard';

beforeAll(() => {
  // The shared setup mocks IntersectionObserver with an arrow function, which
  // can't be constructed; the page's scroll animations construct one.
  globalThis.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() { return []; }
  } as unknown as typeof IntersectionObserver;
});
beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

describe('spamGuard', () => {
  const base = { honeypot: '', startedAt: 0, message: 'Hello, I need help with an MSP contract.', now: 10_000 };

  it('passes a normal human submission', () => {
    expect(checkSubmission(base)).toEqual({ ok: true });
  });
  it('rejects a filled bot-trap field', () => {
    expect(checkSubmission({ ...base, honeypot: 'https://spam.example' })).toEqual({ ok: false, reason: 'honeypot' });
  });
  it(`rejects a form submitted in under ${MIN_FILL_MS / 1000} seconds`, () => {
    expect(checkSubmission({ ...base, startedAt: 9_000 })).toEqual({ ok: false, reason: 'too-fast' });
  });
  it('rejects link-stuffed messages', () => {
    expect(countLinks('see https://a.example and www.b.example and http://c.example')).toBe(3);
    expect(checkSubmission({ ...base, message: 'https://a.example https://b.example https://c.example' })).toEqual({ ok: false, reason: 'too-many-links' });
  });
  it(`limits one browser to ${RATE_LIMIT.max} messages in 10 minutes`, () => {
    for (let i = 0; i < RATE_LIMIT.max; i++) recordAttempt(base.now - 1000);
    expect(checkSubmission(base)).toEqual({ ok: false, reason: 'rate-limited' });
    expect(checkSubmission({ ...base, now: base.now + RATE_LIMIT.windowMs })).toEqual({ ok: true });
  });
});

describe('Contact form', () => {
  const renderPage = () => render(<HelmetProvider><MemoryRouter><ContactPage /></MemoryRouter></HelmetProvider>);
  const fill = () => {
    fireEvent.change(screen.getByLabelText('First Name'), { target: { value: 'Priya' } });
    fireEvent.change(screen.getByLabelText('Last Name'), { target: { value: 'Shah' } });
    fireEvent.change(screen.getByLabelText('Email Address'), { target: { value: 'priya@halden.example' } });
    fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'support' } });
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Our invoice import shows an error.' } });
  };

  it('never claims the message was sent, and prepares an email to the right inbox', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    renderPage();
    fill();
    vi.setSystemTime(Date.now() + MIN_FILL_MS + 1);
    fireEvent.click(screen.getByRole('button', { name: /Prepare Message/ }));
    expect(screen.getByText(/not sent yet/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open in my email app/ }).getAttribute('href')).toMatch(/^mailto:support@collabov\.com\?subject=Technical%20Support/);
  });

  it('asks a too-fast submitter to press again, then lets them through', () => {
    renderPage();
    fill();
    fireEvent.click(screen.getByRole('button', { name: /Prepare Message/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('That was quick');
    fireEvent.click(screen.getByRole('button', { name: /Prepare Message/ }));
    expect(screen.getByText(/not sent yet/)).toBeInTheDocument();
  });

  it('refuses when the hidden bot-trap field is filled', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const { container } = renderPage();
    fill();
    fireEvent.change(container.querySelector(`#${HONEYPOT_FIELD}`)!, { target: { value: 'http://spam.example' } });
    vi.setSystemTime(Date.now() + MIN_FILL_MS + 1);
    fireEvent.click(screen.getByRole('button', { name: /Prepare Message/ }));
    expect(screen.getByRole('alert')).toHaveTextContent('email us directly');
    expect(screen.queryByText(/not sent yet/)).toBeNull();
  });

  it('keeps the bot-trap field away from keyboard and screen-reader users', () => {
    const { container } = renderPage();
    const trap = container.querySelector(`#${HONEYPOT_FIELD}`)!;
    expect(trap).toHaveAttribute('tabindex', '-1');
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull();
  });

  it('explains missing fields', () => {
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: /Prepare Message/ }));
    expect(screen.getByText('Enter your first name.')).toBeInTheDocument();
    expect(screen.getByText(/Choose what your message is about/)).toBeInTheDocument();
  });
});
