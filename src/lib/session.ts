import type { Session } from '@supabase/supabase-js';

/** Sessions end 12 hours after sign-in, whatever the activity (spec: authentication). */
export const SESSION_MAX_MS = 12 * 60 * 60 * 1000;

type AmrEntry = { method: string; timestamp: number };

/** Reads the session's authentication methods from its access token. */
export function sessionAmr(s: Session | null): AmrEntry[] {
  try {
    const part = s?.access_token?.split('.')[1];
    if (!part) return [];
    const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
    return Array.isArray(json.amr) ? json.amr : [];
  } catch {
    return [];
  }
}

/**
 * Sign-ins through the customer's identity provider (SAML, or Entra ID over
 * OIDC) rely on that provider's MFA, so Collabov does not ask again.
 */
export function signedInWithSso(s: Session | null): boolean {
  const amr = sessionAmr(s);
  if (amr.some(a => a.method === 'sso/saml')) return true;
  const providers = (s?.user?.app_metadata?.providers as string[] | undefined) ?? [];
  return amr.some(a => a.method === 'oauth') && providers.includes('azure');
}

/** When the person first proved who they are in this session (seconds since epoch, or null). */
export function sessionStartedAt(s: Session | null): number | null {
  const amr = sessionAmr(s);
  if (amr.length === 0) return null;
  return Math.min(...amr.map(a => a.timestamp));
}
