/** Feature: session limits (12 hours; 30 minutes idle for admin roles) and SSO counts as MFA. */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useIdleSignOut, ADMIN_IDLE_MS } from '@/lib/sessionLimits';
import { sessionStartedAt, signedInWithSso } from '@/lib/session';

const token = (claims: object) => `x.${btoa(JSON.stringify(claims)).replace(/=+$/, '')}.y`;
const session = (claims: object, providers: string[] = []) =>
  ({ access_token: token(claims), user: { app_metadata: { providers } } }) as never;

describe('Feature: session limits', () => {
  afterEach(() => vi.useRealTimers());

  it('reads when the person first signed in from the token', () => {
    expect(sessionStartedAt(session({ amr: [{ method: 'totp', timestamp: 2000 }, { method: 'password', timestamp: 1000 }] }))).toBe(1000);
    expect(sessionStartedAt(null)).toBeNull();
  });

  it('treats SAML and Entra ID sign-ins as MFA, but not other social sign-ins', () => {
    expect(signedInWithSso(session({ amr: [{ method: 'sso/saml', timestamp: 1 }] }))).toBe(true);
    expect(signedInWithSso(session({ amr: [{ method: 'oauth', timestamp: 1 }] }, ['azure']))).toBe(true);
    expect(signedInWithSso(session({ amr: [{ method: 'oauth', timestamp: 1 }] }, ['github']))).toBe(false);
    expect(signedInWithSso(session({ amr: [{ method: 'password', timestamp: 1 }] }))).toBe(false);
  });

  it('signs an admin out after 30 minutes idle, warning 2 minutes before', () => {
    vi.useFakeTimers();
    const out = vi.fn();
    const warn = vi.fn();
    renderHook(() => useIdleSignOut(true, out, warn));
    act(() => { vi.advanceTimersByTime(ADMIN_IDLE_MS - 60_000); });
    expect(warn).toHaveBeenCalled();
    expect(out).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(90_000); });
    expect(out).toHaveBeenCalledTimes(1);
  });

  it('activity resets the idle clock', () => {
    vi.useFakeTimers();
    const out = vi.fn();
    renderHook(() => useIdleSignOut(true, out));
    act(() => { vi.advanceTimersByTime(20 * 60_000); });
    act(() => { window.dispatchEvent(new Event('keydown')); });
    act(() => { vi.advanceTimersByTime(20 * 60_000); });
    expect(out).not.toHaveBeenCalled();
  });

  it('does nothing for people without an admin role', () => {
    vi.useFakeTimers();
    const out = vi.fn();
    renderHook(() => useIdleSignOut(false, out));
    act(() => { vi.advanceTimersByTime(ADMIN_IDLE_MS * 2); });
    expect(out).not.toHaveBeenCalled();
  });
});
