#!/usr/bin/env node
// Load test: signed-in users reading the busiest screens, checked against the
// targets (API reads 95% under 500 ms, under 1% errors).
//
//   LOAD_SUPABASE_URL=https://<staging-ref>.supabase.co LOAD_ANON_KEY=... \
//   LOAD_USERS=loadtest+1@example.com,loadtest+2@example.com LOAD_PASSWORD=... \
//   node scripts/load/run.mjs --vus=50 --duration=120
//
// Production is refused, except --smoke (2 users, 30 seconds) to check the
// runner itself. Exit code 1 when a threshold is missed.
import { args, env, govHeaders, isProduction, percentile, readSecrets, signInWithMfa } from './common.mjs';

const a = args();
const url = env('LOAD_SUPABASE_URL').replace(/\/+$/, '');
const anonKey = env('LOAD_ANON_KEY');
const users = env('LOAD_USERS').split(',').map(s => s.trim()).filter(Boolean);
const password = env('LOAD_PASSWORD');
let vus = Number(a.vus ?? 20);
let duration = Number(a.duration ?? 60);
const p95Target = Number(a['p95-ms'] ?? 500);
const errorTarget = Number(a['max-error-pct'] ?? 1);
const thinkMs = Number(a['think-ms'] ?? 1000);

if (isProduction(url)) {
  if (!a.smoke) {
    console.error('Refusing to load test production. Use the staging project, or --smoke for a 2-user, 30-second check.');
    process.exit(2);
  }
  vus = Math.min(vus, 2);
  duration = Math.min(duration, 30);
}

// Each scenario step is one API call a screen makes.
const steps = [
  { name: 'rpc/command_centre', run: (s) => rpc(s, 'command_centre', { p_tenant: s.tenant }) },
  { name: 'engagements', run: (s) => get(s, `engagements?tenant_id=eq.${s.tenant}&select=id,title,status,supplier_id&order=created_at.desc&limit=50`) },
  { name: 'suppliers', run: (s) => get(s, `suppliers?tenant_id=eq.${s.tenant}&select=id,name,status&order=name&limit=50`) },
  { name: 'notifications', run: (s) => get(s, 'notifications?select=id,title,created_at&order=created_at.desc&limit=20') },
];

async function get(s, path) {
  return fetch(`${url}/rest/v1/${path}`, { headers: govHeaders(anonKey, s.token) });
}
async function rpc(s, fn, body) {
  return fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: govHeaders(anonKey, s.token, true), body: JSON.stringify(body) });
}

const timings = new Map(steps.map(st => [st.name, []]));
const errors = new Map();
let total = 0;
let failed = 0;

const secrets = readSecrets();

async function session(i) {
  const email = users[i % users.length];
  const token = await signInWithMfa(url, anonKey, email, password, secrets[email]);
  const m = await fetch(`${url}/rest/v1/memberships?select=tenant_id&limit=1`, { headers: govHeaders(anonKey, token) });
  const tenant = (await m.json())[0]?.tenant_id;
  if (!tenant) throw new Error(`${email} belongs to no organisation; run seed.mjs first`);
  return { token, tenant };
}

async function vu(i, until) {
  const s = await session(i);
  while (Date.now() < until) {
    for (const st of steps) {
      if (Date.now() >= until) break;
      const t0 = performance.now();
      let ok = false;
      let status = 'network';
      try {
        const res = await st.run(s);
        status = res.status;
        ok = res.ok;
        await res.arrayBuffer();
      } catch {
        ok = false;
      }
      const ms = performance.now() - t0;
      total++;
      timings.get(st.name).push(ms);
      if (!ok) {
        failed++;
        const k = `${st.name} ${status}`;
        errors.set(k, (errors.get(k) ?? 0) + 1);
      }
      await new Promise(r => setTimeout(r, thinkMs * (0.5 + Math.random())));
    }
  }
}

console.log(`Load test: ${vus} users for ${duration}s against ${new URL(url).host}`);
const until = Date.now() + duration * 1000;
const started = Date.now();
const results = await Promise.allSettled(Array.from({ length: vus }, (_, i) =>
  new Promise(r => setTimeout(r, (i * 1000 * Math.min(10, duration / 4)) / vus)).then(() => vu(i, until))));
const setupFailures = results.filter(r => r.status === 'rejected');
for (const f of setupFailures.slice(0, 3)) console.error('Session failed:', f.reason?.message ?? f.reason);

const all = [...timings.values()].flat().sort((x, y) => x - y);
const p95 = percentile(all, 95);
const errorPct = total ? (100 * failed) / total : 100;
const secs = (Date.now() - started) / 1000;
console.log('\nstep                      count    p50    p95    max');
for (const [name, list] of timings) {
  const s = [...list].sort((x, y) => x - y);
  console.log(`${name.padEnd(24)} ${String(s.length).padStart(6)} ${percentile(s, 50).toFixed(0).padStart(6)} ${percentile(s, 95).toFixed(0).padStart(6)} ${(s.at(-1) ?? 0).toFixed(0).padStart(6)}`);
}
console.log(`\n${total} requests in ${secs.toFixed(0)}s (${(total / secs).toFixed(1)}/s); p95 ${p95.toFixed(0)} ms (target ${p95Target}); errors ${errorPct.toFixed(2)}% (target under ${errorTarget}%)`);
for (const [k, n] of errors) console.log(`  error: ${k} x${n}`);

const pass = setupFailures.length < vus && p95 <= p95Target && errorPct < errorTarget;
console.log(pass ? 'PASS' : 'FAIL');
process.exit(pass ? 0 : 1);
