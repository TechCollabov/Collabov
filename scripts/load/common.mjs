// Shared helpers for the load test and its seed. Plain Node 18+, no packages.

export const PROD_REF = 'wxaqktctykpmeeavocil';

export function env(name, fallback) {
  const v = process.env[name] ?? fallback;
  if (v === undefined || v === '') {
    console.error(`Missing ${name}. See scripts/load/README.md.`);
    process.exit(2);
  }
  return v;
}

export function isProduction(url) {
  return url.includes(PROD_REF) || /collabov\.onrender\.com|collabov\.com/.test(url);
}

export function args() {
  const out = {};
  for (const a of process.argv.slice(2)) {
    const m = /^--([a-z-]+)(?:=(.*))?$/.exec(a);
    if (m) out[m[1]] = m[2] ?? true;
  }
  return out;
}

import crypto from 'node:crypto';
import fs from 'node:fs';

/** Authenticator secrets for the load-test users, written by seed.mjs (never committed). */
export const SECRETS_FILE = new URL('./.mfa-secrets.json', import.meta.url);

export function readSecrets() {
  try {
    return JSON.parse(fs.readFileSync(SECRETS_FILE, 'utf8'));
  } catch {
    return {};
  }
}

export function writeSecrets(secrets) {
  fs.writeFileSync(SECRETS_FILE, JSON.stringify(secrets, null, 2), { mode: 0o600 });
}

function base32(s) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const c of s.replace(/=+$/, '').toUpperCase()) bits += alphabet.indexOf(c).toString(2).padStart(5, '0');
  const out = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) out.push(parseInt(bits.slice(i, i + 8), 2));
  return Buffer.from(out);
}

/** The current 6-digit authenticator code (RFC 6238, 30-second steps). */
export function totp(secret, at = Date.now()) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30000)));
  const h = crypto.createHmac('sha1', base32(secret)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}

async function auth(url, anonKey, token, path, body) {
  const res = await fetch(`${url}/auth/v1/${path}`, {
    method: 'POST',
    headers: { apikey: anonKey, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`);
  return res.json();
}

/** Completes the authenticator step every account needs; returns the MFA (aal2) access token. */
export async function verifyMfa(url, anonKey, token, factorId, secret) {
  const challenge = await auth(url, anonKey, token, `factors/${factorId}/challenge`);
  const session = await auth(url, anonKey, token, `factors/${factorId}/verify`, { challenge_id: challenge.id, code: totp(secret) });
  return session.access_token;
}

/** Sets up an authenticator for a load-test user; returns { factorId, secret }. */
export async function enrolMfa(url, anonKey, token) {
  const f = await auth(url, anonKey, token, 'factors', { factor_type: 'totp', friendly_name: `load ${Date.now()}` });
  return { factorId: f.id, secret: f.totp.secret };
}

/** Password sign-in followed by the authenticator code, as the app does. */
export async function signInWithMfa(url, anonKey, email, password, mfa) {
  const token = await signIn(url, anonKey, email, password);
  if (!mfa) throw new Error(`No authenticator secret for ${email}; run seed.mjs first`);
  return verifyMfa(url, anonKey, token, mfa.factorId, mfa.secret);
}

export async function signIn(url, anonKey, email, password) {
  const res = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error(`Sign-in failed for ${email}: ${res.status} ${await res.text()}`);
  return (await res.json()).access_token;
}

export function govHeaders(anonKey, token, write = false) {
  return {
    apikey: anonKey,
    Authorization: `Bearer ${token ?? anonKey}`,
    'Content-Type': 'application/json',
    [write ? 'Content-Profile' : 'Accept-Profile']: 'gov',
    ...(write ? { 'Accept-Profile': 'gov' } : {}),
  };
}

export function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, i)];
}
