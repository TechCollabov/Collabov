import { useState } from 'react';
import { useWorkspace, type MemberRole } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, Note, PageHeader, Panel } from '../ui';
import { cx, inputClass } from '../lib';
import { ROLES, ago, fmtDate, roleLabel, useLoad } from './api';
import {
  activateSso, addSsoDomain, createScimToken, identityOverview, pendingSsoRegistrations, registerSaml, removeSsoDomain, revokeScimToken,
  saveSsoSettings, scimBaseUrl, setScimRoleMap, setSsoProviderRef, verifySsoDomain, type IdentityOverview, type IdpKind, type Protocol,
} from './identityApi';
import { ErrorLine, Loaded, useAction } from './parts';

/* Single sign-on with Entra ID or Okta, verified email domains, SCIM
 * provisioning and group -> role mapping. Org admins only. */

const IDP: Record<IdpKind, { name: string; protocols: Protocol[] }> = {
  entra_id: { name: 'Microsoft Entra ID', protocols: ['oidc', 'saml'] },
  okta: { name: 'Okta', protocols: ['saml'] },
};
const STATUS: Record<string, { label: string; tone: 'neutral' | 'good' | 'warn' | 'bad' }> = {
  selected: { label: 'Not switched on', tone: 'neutral' }, authorised: { label: 'Not switched on', tone: 'neutral' },
  active: { label: 'On', tone: 'good' }, degraded: { label: 'Degraded', tone: 'warn' }, paused: { label: 'Paused', tone: 'neutral' },
  revoked: { label: 'Revoked', tone: 'bad' },
};
const supabaseUrl = () => import.meta.env.VITE_SUPABASE_URL as string;

function Copyable({ label, value }: { label: string; value: string }) {
  return (
    <Field label={label}>
      <input readOnly className={cx(inputClass, 'font-mono text-[12.5px]')} value={value} onFocus={e => e.target.select()} />
    </Field>
  );
}

export function IdentitySettings() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(() => identityOverview(tenant), [tenant]);
  const [domain, setDomain] = useState('');
  const [newToken, setNewToken] = useState<string | null>(null);
  const reload = () => void data.reload();

  if (!ws.hasRole('org_admin')) {
    return (
      <>
        <PageHeader eyebrow="Settings" title="Single sign-on and provisioning" />
        <Note>Only an org admin manages how people sign in.</Note>
      </>
    );
  }

  return (
    <>
      <PageHeader eyebrow="Settings" title="Single sign-on and provisioning"
                  sub="Let people sign in with your Microsoft Entra ID or Okta account, and keep who has access in step with your directory." />
      <Loaded {...data}>
        {o => (
          <div className="flex flex-col gap-3.5">
            <Note>People can always sign in with their password and MFA too, so work carries on if your identity provider is down. Your identity provider owns who people are; Collabov owns what they can do.</Note>

            <Panel>
              <h2 className="text-[16px] font-semibold">1. Email domains</h2>
              <p className="mt-1 text-[14px] text-gv-fg2">Prove you own each domain your people sign in with. Publish the TXT record in your DNS, then check it.</p>
              <div className="mt-3 flex flex-col gap-2">
                {o.domains.length === 0 && <p className="text-[14px] text-gv-fg3">No domains yet.</p>}
                {o.domains.map(d => (
                  <div key={d.domain} className="rounded-[10px] border-[0.5px] border-gv-line px-3 py-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 flex-1 font-medium">{d.domain}</span>
                      {d.verified_at ? <Chip tone="good">Verified {fmtDate(d.verified_at)}</Chip> : <Chip tone="warn">Not verified</Chip>}
                      {!d.verified_at && (
                        <Btn size="sm" variant="primary" disabled={act.busy}
                             onClick={() => void act.run(async () => {
                               const r = await verifySsoDomain(tenant, d.domain);
                               if (!r.verified) throw new Error(r.error ?? 'Not verified yet');
                             }, 'Domain verified').then(ok => { if (ok) reload(); })}>Check DNS</Btn>
                      )}
                      <Btn size="sm" variant="danger" disabled={act.busy}
                           onClick={() => void act.run(() => removeSsoDomain(tenant, d.domain), 'Domain removed').then(reload)}>Remove</Btn>
                    </div>
                    {!d.verified_at && (
                      <div className="mt-2 grid gap-2 sm:grid-cols-2">
                        <Copyable label="TXT record name" value={d.record} />
                        <Copyable label="TXT record value" value={d.value} />
                      </div>
                    )}
                  </div>
                ))}
              </div>
              <form className="mt-3 flex flex-wrap items-end gap-2"
                    onSubmit={e => { e.preventDefault(); void act.run(() => addSsoDomain(tenant, domain), 'Domain added').then(ok => { if (ok) { setDomain(''); reload(); } }); }}>
                <div className="min-w-[220px] flex-1">
                  <Field label="Add a domain"><input className={inputClass} placeholder="example.com" value={domain} onChange={e => setDomain(e.target.value)} /></Field>
                </div>
                <Btn type="submit" disabled={!domain.trim() || act.busy}>Add domain</Btn>
              </form>
            </Panel>

            <div className="grid gap-3.5 lg:grid-cols-2">
              {(Object.keys(IDP) as IdpKind[]).map(kind => (
                <ProviderPanel key={kind} kind={kind} tenant={tenant} overview={o} act={act} onChange={reload} />
              ))}
            </div>

            <Panel>
              <h2 className="text-[16px] font-semibold">3. Provisioning (SCIM)</h2>
              <p className="mt-1 text-[14px] text-gv-fg2">Add the Collabov app to your directory's provisioning. People you assign get an account; people you remove or deactivate lose access straight away.</p>
              <div className="mt-3 grid gap-2">
                <Copyable label="Tenant URL (SCIM base URL)" value={scimBaseUrl()} />
              </div>
              {newToken && (
                <Note tone="warn" icon="warn" className="mt-3">
                  <span className="block">Copy this token into your directory now. It is not shown again.</span>
                  <input readOnly className={cx(inputClass, 'mt-2 font-mono text-[12.5px]')} value={newToken} onFocus={e => e.target.select()} aria-label="New SCIM token" />
                </Note>
              )}
              <div className="mt-3 flex flex-col gap-1.5">
                {o.tokens.map(t => (
                  <div key={t.id} className="flex flex-wrap items-center gap-2 text-[14px]">
                    <span className="min-w-0 flex-1">{IDP[t.kind].name} token ending {t.hint} · created {fmtDate(t.created_at)} · {t.last_used_at ? `last used ${ago(t.last_used_at)}` : 'not used yet'}</span>
                    <Btn size="sm" variant="danger" disabled={act.busy}
                         onClick={() => void act.run(() => revokeScimToken(t.id), 'Token revoked').then(reload)}>Revoke</Btn>
                  </div>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {(Object.keys(IDP) as IdpKind[]).filter(k => o.providers.some(p => p.kind === k && p.status !== 'revoked')).map(kind => (
                  <Btn key={kind} size="sm" disabled={act.busy}
                       onClick={() => void act.run(async () => setNewToken(await createScimToken(tenant, kind)), 'Token created').then(reload)}>
                    New token for {IDP[kind].name}
                  </Btn>
                ))}
                {!o.providers.length && <p className="text-[14px] text-gv-fg3">Save an identity provider above first.</p>}
              </div>
            </Panel>

            <RoleMapPanel tenant={tenant} overview={o} act={act} onChange={reload} />

            {o.people.length > 0 && (
              <Panel pad={false}>
                <h2 className="px-3.5 pt-3 text-[16px] font-semibold">Provisioned people</h2>
                <table className="mt-2 w-full text-[13.5px]">
                  <tbody>
                    {o.people.map(p => (
                      <tr key={p.user_name} className="border-t-[0.5px] border-gv-line">
                        <td className="px-3.5 py-2">{p.name ?? p.user_name}<span className="block text-[12.5px] text-gv-fg3">{p.user_name}</span></td>
                        <td className="px-2 py-2">{p.active ? <Chip tone="good">Active</Chip> : <Chip tone="bad">Deactivated</Chip>}</td>
                        <td className="px-3.5 py-2 text-gv-fg2">
                          {p.roles.length ? p.roles.map(r => `${roleLabel(r.role)}${r.source === 'scim' ? ' (from group)' : ''}`).join(', ') : 'No access'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
            )}
            <ErrorLine error={act.error} />
          </div>
        )}
      </Loaded>
    </>
  );
}

type Act = ReturnType<typeof useAction>;

function ProviderPanel({ kind, tenant, overview, act, onChange }: { kind: IdpKind; tenant: string; overview: IdentityOverview; act: Act; onChange: () => void }) {
  const p = overview.providers.find(x => x.kind === kind);
  const [protocol, setProtocol] = useState<Protocol>(p?.protocol ?? IDP[kind].protocols[0]);
  const [metadataUrl, setMetadataUrl] = useState(p?.metadata_url ?? '');
  const [idpTenant, setIdpTenant] = useState(p?.idp_tenant ?? '');
  const [role, setRole] = useState<MemberRole>(p?.default_role ?? 'viewer');
  const [jit, setJit] = useState(p?.jit ?? true);
  const [waiting, setWaiting] = useState(false);
  const status = p ? STATUS[p.status] : null;
  const verified = overview.domains.some(d => d.verified_at);
  const saved = !!p?.protocol;
  return (
    <Panel>
      <div className="flex items-start gap-2">
        <h2 className="min-w-0 flex-1 text-[16px] font-semibold">2. {IDP[kind].name}</h2>
        {status && <Chip tone={status.tone}>{status.label}</Chip>}
      </div>
      <form className="mt-3 flex flex-col gap-3"
            onSubmit={e => { e.preventDefault(); void act.run(() => saveSsoSettings(tenant, kind, protocol, metadataUrl, idpTenant, role, jit), 'Settings saved').then(onChange); }}>
        {IDP[kind].protocols.length > 1 && (
          <Field label="How people sign in">
            <select className={inputClass} value={protocol} onChange={e => setProtocol(e.target.value as Protocol)}>
              <option value="oidc">OpenID Connect (recommended)</option><option value="saml">SAML</option>
            </select>
          </Field>
        )}
        {protocol === 'oidc' ? (
          <>
            <Field label="Directory (tenant) ID"><input className={inputClass} placeholder="00000000-0000-0000-0000-000000000000" value={idpTenant} onChange={e => setIdpTenant(e.target.value)} /></Field>
            <p className="text-[13px] text-gv-fg3">Only accounts from this directory get in, even if another directory uses the same email domain. An Entra admin approves the Collabov app the first time someone signs in.</p>
          </>
        ) : (
          <>
            <Field label="SAML metadata URL (from your identity provider)"><input className={inputClass} placeholder="https://…" value={metadataUrl} onChange={e => setMetadataUrl(e.target.value)} /></Field>
            <div className="grid gap-2">
              <Copyable label="Reply URL (Assertion Consumer Service)" value={`${supabaseUrl()}/auth/v1/sso/saml/acs`} />
              <Copyable label="Identifier (Entity ID)" value={`${supabaseUrl()}/auth/v1/sso/saml/metadata`} />
            </div>
          </>
        )}
        <Field label="Role for people who sign in for the first time">
          <select className={inputClass} value={role} onChange={e => setRole(e.target.value as MemberRole)}>
            {ROLES.filter(r => r !== 'org_admin').map(r => <option key={r} value={r}>{roleLabel(r)}</option>)}
          </select>
        </Field>
        <Checkbox checked={jit} onChange={setJit} showLabel label="Give access automatically on first sign-in (otherwise only people you invite or provision get in)" />
        <div className="flex flex-wrap gap-2">
          <Btn type="submit" disabled={act.busy}>Save</Btn>
          {saved && p?.protocol === 'saml' && !p.registered && (
            <Btn type="button" disabled={act.busy || !verified}
                 onClick={() => void act.run(async () => {
                   const r = await registerSaml(tenant, kind);
                   setWaiting(r.status === 'waiting_for_collabov');
                 }).then(onChange)}>Register with Collabov</Btn>
          )}
          {saved && p && p.status !== 'active' && (
            <Btn type="button" variant="primary" disabled={act.busy || !verified || (p.protocol === 'saml' && !p.registered)}
                 onClick={() => void act.run(() => activateSso(tenant, kind), 'Single sign-on is on').then(onChange)}>Switch on</Btn>
          )}
        </div>
        {saved && !verified && <p className="text-[13px] text-gv-fg3">Verify an email domain to switch this on.</p>}
        {waiting && <Note>Collabov will register your identity provider and let you know, usually within one working day.</Note>}
        {p?.last_success_at && <p className="text-[13px] text-gv-fg3">Last sign-in through {IDP[kind].name}: {ago(p.last_success_at)}</p>}
      </form>
    </Panel>
  );
}

function RoleMapPanel({ tenant, overview, act, onChange }: { tenant: string; overview: IdentityOverview; act: Act; onChange: () => void }) {
  const [group, setGroup] = useState('');
  const [roles, setRoles] = useState<MemberRole[]>([]);
  const toggle = (r: MemberRole) => setRoles(rs => (rs.includes(r) ? rs.filter(x => x !== r) : [...rs, r]));
  return (
    <Panel>
      <h2 className="text-[16px] font-semibold">4. Groups and roles</h2>
      <p className="mt-1 text-[14px] text-gv-fg2">Choose which Collabov roles each directory group gives. People in no mapped group get the first-sign-in role. A role you give someone by hand in People and roles is never taken away by the directory.</p>
      <div className="mt-3 flex flex-col gap-1.5">
        {overview.role_map.length === 0 && <p className="text-[14px] text-gv-fg3">No groups mapped yet.</p>}
        {overview.role_map.map(m => (
          <div key={m.group} className="flex flex-wrap items-center gap-2 text-[14px]">
            <span className="min-w-0 flex-1"><span className="font-medium">{m.group}</span> → {m.roles.map(roleLabel).join(', ')}</span>
            <Btn size="sm" onClick={() => { setGroup(m.group); setRoles(m.roles); }}>Change</Btn>
            <Btn size="sm" variant="danger" disabled={act.busy} onClick={() => void act.run(() => setScimRoleMap(tenant, m.group, []), 'Mapping removed').then(onChange)}>Remove</Btn>
          </div>
        ))}
      </div>
      <form className="mt-3 flex flex-col gap-2"
            onSubmit={e => { e.preventDefault(); void act.run(() => setScimRoleMap(tenant, group, roles), 'Mapping saved').then(ok => { if (ok) { setGroup(''); setRoles([]); onChange(); } }); }}>
        <Field label="Directory group">
          <input className={inputClass} list="scim-groups" value={group} onChange={e => setGroup(e.target.value)} placeholder="e.g. Finance team" />
        </Field>
        <datalist id="scim-groups">{overview.groups.map(g => <option key={g.name} value={g.name}>{`${g.members} people`}</option>)}</datalist>
        <fieldset>
          <legend className="mb-1 text-[13.5px] font-medium text-gv-fg2">Roles</legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {ROLES.map(r => <Checkbox key={r} checked={roles.includes(r)} onChange={() => toggle(r)} showLabel label={roleLabel(r)} />)}
          </div>
        </fieldset>
        <div><Btn type="submit" disabled={!group.trim() || roles.length === 0 || act.busy}>Save mapping</Btn></div>
      </form>
    </Panel>
  );
}

/* Collabov staff: register SAML identity providers with Supabase Auth by hand
 * when the management token is not configured. */
export function PlatformSsoPage() {
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(pendingSsoRegistrations, []);
  const [refs, setRefs] = useState<Record<string, string>>({});
  return (
    <>
      <PageHeader title="SSO registrations" sub="SAML identity providers waiting to be registered with Supabase Auth. Register each with the Supabase CLI, then paste the provider ID here." />
      <Loaded {...data}>
        {list => (
          <div className="flex flex-col gap-3">
            {list.length === 0 && <Panel><p className="text-[14px] text-gv-fg3">Nothing waiting.</p></Panel>}
            {list.map(r => (
              <Panel key={r.connector_id}>
                <h2 className="text-[15.5px] font-semibold">{r.organisation} · {IDP[r.kind].name}</h2>
                <p className="mt-1 break-all font-mono text-[12.5px] text-gv-fg2">
                  supabase sso add --type saml --metadata-url '{r.metadata_url}'{r.domains.map(d => ` --domains ${d}`).join('')}
                </p>
                {r.domains.length === 0 && <Note tone="warn" className="mt-2">No verified domain yet; wait for the organisation to verify one.</Note>}
                <form className="mt-2 flex flex-wrap items-end gap-2"
                      onSubmit={e => { e.preventDefault(); void act.run(() => setSsoProviderRef(r.connector_id, refs[r.connector_id] ?? ''), 'Provider recorded').then(ok => { if (ok) void data.reload(); }); }}>
                  <div className="min-w-[280px] flex-1">
                    <Field label="Provider ID from Supabase"><input className={inputClass} value={refs[r.connector_id] ?? ''} onChange={e => setRefs({ ...refs, [r.connector_id]: e.target.value })} /></Field>
                  </div>
                  <Btn type="submit" variant="primary" disabled={act.busy || !(refs[r.connector_id] ?? '').trim()}>Save</Btn>
                </form>
              </Panel>
            ))}
            <ErrorLine error={act.error} />
          </div>
        )}
      </Loaded>
    </>
  );
}
