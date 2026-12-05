/**
 * Cookie consent state (UK PECR / GDPR).
 *
 * Essential cookies (sign-in session, security) need no consent. Anything else
 * — analytics, marketing pixels — must not load until the visitor opts in, so
 * any future analytics script must check `hasConsent('analytics')` first and
 * listen for CONSENT_EVENT to start or stop.
 *
 * The choice is kept in this browser only. Bump CONSENT_VERSION when the
 * categories or their purposes change, so visitors are asked again.
 */

export const CONSENT_VERSION = 1;
const STORAGE_KEY = 'collabov.cookieConsent';
export const CONSENT_EVENT = 'collabov:cookie-consent';
export const OPEN_SETTINGS_EVENT = 'collabov:open-cookie-settings';

export type ConsentCategory = 'analytics' | 'marketing';

export interface CookieConsent {
  version: number;
  analytics: boolean;
  marketing: boolean;
  decidedAt: string;
}

export function readConsent(): CookieConsent | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CookieConsent;
    return parsed.version === CONSENT_VERSION ? parsed : null;
  } catch {
    return null;
  }
}

export function saveConsent(choice: Pick<CookieConsent, 'analytics' | 'marketing'>): CookieConsent {
  const consent: CookieConsent = { version: CONSENT_VERSION, ...choice, decidedAt: new Date().toISOString() };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(consent));
  } catch {
    /* Storage blocked: the choice applies to this visit only. */
  }
  window.dispatchEvent(new CustomEvent(CONSENT_EVENT, { detail: consent }));
  return consent;
}

/** True only when the visitor has opted in to this category. Defaults to false. */
export function hasConsent(category: ConsentCategory): boolean {
  return readConsent()?.[category] === true;
}

/** Reopens the cookie settings dialog, e.g. from the footer link. */
export function openCookieSettings() {
  window.dispatchEvent(new Event(OPEN_SETTINGS_EVENT));
}
