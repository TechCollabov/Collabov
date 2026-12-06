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
