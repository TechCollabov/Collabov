#!/usr/bin/env node
// Creates load-test users, each with an organisation holding suppliers and
// engagements, in the STAGING project only. Refuses production.
//
//   LOAD_SUPABASE_URL=https://<staging-ref>.supabase.co LOAD_ANON_KEY=... \
//   LOAD_SERVICE_ROLE_KEY=... LOAD_PASSWORD=... \
//   node scripts/load/seed.mjs --users=10 --suppliers=40 --engagements=200
//
// Prints the LOAD_USERS value for run.mjs. Users are named
// loadtest+<n>@example.com so they are easy to find and remove.
import { args, env, govHeaders, isProduction, signIn } from './common.mjs';

const a = args();
const url = env('LOAD_SUPABASE_URL').replace(/\/+$/, '');
if (isProduction(url)) {
  console.error('Refusing to seed production. Point LOAD_SUPABASE_URL at the staging project.');
  process.exit(2);
}
const anonKey = env('LOAD_ANON_KEY');
const serviceKey = env('LOAD_SERVICE_ROLE_KEY');
const password = env('LOAD_PASSWORD');
const nUsers = Number(a.users ?? 10);
const nSuppliers = Number(a.suppliers ?? 40);
const nEngagements = Number(a.engagements ?? 200);

const admin = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };

async function ensureUser(email) {
  const res = await fetch(`${url}/auth/v1/admin/users`, {
    method: 'POST', headers: admin, body: JSON.stringify({ email, password, email_confirm: true }),
  });
  if (!res.ok && res.status !== 422) throw new Error(`Creating ${email}: ${res.status} ${await res.text()}`);
}

async function insert(table, rows) {
  const out = [];
  for (let i = 0; i < rows.length; i += 500) {
    const res = await fetch(`${url}/rest/v1/${table}`, {
      method: 'POST', headers: { ...govHeaders(serviceKey, serviceKey, true), Prefer: 'return=representation' },
      body: JSON.stringify(rows.slice(i, i + 500)),
    });
    if (!res.ok) throw new Error(`Inserting into ${table}: ${res.status} ${await res.text()}`);
    out.push(...(await res.json()));
  }
  return out;
}

const emails = [];
for (let n = 1; n <= nUsers; n++) {
  const email = `loadtest+${n}@example.com`;
  emails.push(email);
  await ensureUser(email);
  const token = await signIn(url, anonKey, email, password);
  const m = await fetch(`${url}/rest/v1/memberships?select=tenant_id&limit=1`, { headers: govHeaders(anonKey, token) });
  if ((await m.json()).length) { console.log(`${email}: already seeded`); continue; }
  const r = await fetch(`${url}/rest/v1/rpc/create_tenant`, {
    method: 'POST', headers: govHeaders(anonKey, token, true), body: JSON.stringify({ p_name: `Load test org ${n}` }),
  });
  if (!r.ok) throw new Error(`create_tenant for ${email}: ${r.status} ${await r.text()}`);
  const tenant = await r.json();
  const suppliers = await insert('suppliers', Array.from({ length: nSuppliers }, (_, i) => ({ tenant_id: tenant, name: `Load supplier ${n}-${i + 1}` })));
  await insert('engagements', Array.from({ length: nEngagements }, (_, i) => ({
    tenant_id: tenant, title: `Load engagement ${n}-${i + 1}`, supplier_id: suppliers[i % suppliers.length].id,
  })));
  console.log(`${email}: organisation with ${nSuppliers} suppliers and ${nEngagements} engagements`);
}
console.log(`\nLOAD_USERS=${emails.join(',')}`);
