/**
 * Spec test 2 (product analytics): a visitor who refuses analytics cookies
 * sends no analytics events, and withdrawing consent forgets the visitor ID.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const rpc = vi.fn(() => Promise.resolve({ data: null, error: null }));
vi.mock('@/lib/supabase', () => ({ supabase: { schema: () => ({ rpc }) } }));

import { saveConsent } from '@/lib/cookieConsent';
import { track, trackPageView, watchConsent } from '@/lib/analytics';

beforeEach(() => { localStorage.clear(); rpc.mockClear(); });

describe('Product analytics', () => {
  it('sends nothing before the visitor decides', () => {
    expect(trackPageView('/how-it-works', false)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    expect(localStorage.getItem('collabov.visitor')).toBeNull();
  });

  it('sends nothing when the visitor refuses analytics cookies', () => {
    saveConsent({ analytics: false, marketing: false });
    expect(trackPageView('/how-it-works', false)).toBe(false);
    expect(trackPageView('/pricing', false)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    expect(localStorage.getItem('collabov.visitor')).toBeNull();
  });

  it('records a pseudonymous page view after the visitor opts in', () => {
    saveConsent({ analytics: true, marketing: false });
    expect(trackPageView('/how-it-works', false)).toBe(true);
    const visitor = localStorage.getItem('collabov.visitor');
    expect(visitor).toBeTruthy();
    expect(rpc).toHaveBeenCalledWith('track_event', { p_event: 'page_viewed', p_screen: '/how-it-works', p_props: {}, p_visitor: visitor });
  });

  it('does not record page views for signed-in people', () => {
    saveConsent({ analytics: true, marketing: false });
    expect(trackPageView('/how-it-works', true)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('forgets the visitor ID when consent is withdrawn', () => {
    const stop = watchConsent();
    saveConsent({ analytics: true, marketing: false });
    trackPageView('/', false);
    expect(localStorage.getItem('collabov.visitor')).toBeTruthy();
    saveConsent({ analytics: false, marketing: false });
    expect(localStorage.getItem('collabov.visitor')).toBeNull();
    rpc.mockClear();
    expect(trackPageView('/', false)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
    stop();
  });

  it('in-app events carry the workspace and only the given safe properties', () => {
    track('help_article_opened', 'tenant-1', { article: 'renewals' });
    expect(rpc).toHaveBeenCalledWith('track_event', expect.objectContaining({ p_event: 'help_article_opened', p_tenant: 'tenant-1', p_props: { article: 'renewals' } }));
    rpc.mockClear();
    track('help_article_opened', null);
    expect(rpc).not.toHaveBeenCalled();
  });
});
