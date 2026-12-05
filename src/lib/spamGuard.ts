/**
 * Browser-side spam checks for public forms.
 *
 * These stop simple bots only. Anyone can bypass browser code, so when a form
 * starts sending to a server, the same checks must run there as well (plus a
 * CAPTCHA such as Cloudflare Turnstile and per-IP rate limits).
 */

/**
 * Name of the hidden field. Humans never see or fill it; many bots fill every field.
 * Deliberately not a name browsers autofill (like "website" or "url").
 */
export const HONEYPOT_FIELD = 'leave_this_blank';

/** Faster than this from page load to submit is almost certainly a script. */
export const MIN_FILL_MS = 3000;

/** At most this many links in a message; link-stuffing is the commonest contact-form spam. */
export const MAX_LINKS = 2;

/** At most this many messages prepared from one browser within the window. */
export const RATE_LIMIT = { max: 3, windowMs: 10 * 60 * 1000 };
const RATE_KEY = 'collabov.contactAttempts';

export type SpamVerdict =
  | { ok: true }
  | { ok: false; reason: 'honeypot' | 'too-fast' | 'too-many-links' | 'rate-limited' };

export function countLinks(text: string): number {
  return (text.match(/(https?:\/\/|www\.)\S+/gi) ?? []).length;
}

function readAttempts(now: number): number[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RATE_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((t): t is number => typeof t === 'number' && now - t < RATE_LIMIT.windowMs) : [];
  } catch {
    return [];
  }
}

/** Records a successful submission for the rate limit. */
export function recordAttempt(now = Date.now()) {
  try {
    localStorage.setItem(RATE_KEY, JSON.stringify([...readAttempts(now), now]));
  } catch {
    /* Storage blocked: rate limit applies to this page view only. */
  }
}

export function checkSubmission(input: { honeypot: string; startedAt: number; message: string; now?: number }): SpamVerdict {
  const now = input.now ?? Date.now();
  if (input.honeypot.trim() !== '') return { ok: false, reason: 'honeypot' };
  if (now - input.startedAt < MIN_FILL_MS) return { ok: false, reason: 'too-fast' };
  if (countLinks(input.message) > MAX_LINKS) return { ok: false, reason: 'too-many-links' };
  if (readAttempts(now).length >= RATE_LIMIT.max) return { ok: false, reason: 'rate-limited' };
  return { ok: true };
}
