import { useEffect, useState } from 'react';
import { useWorkspace, type MemberRole } from '../workspace';
import { useShell } from '../context';
import { Btn, Chip, Field, KV, Note, PageHeader, Panel } from '../ui';
import { inputClass } from '../lib';
import {
  ROLES, ROLE_LABEL, addDelegation, endDelegation, fmtDate, getSettings, listBands, listDelegations, money, saveBand, saveSettings,
  useLoad, useMembers, type Band,
} from './api';
import { ErrorLine, Loaded, MemberSelect, useAction } from './parts';

/** Organisation defaults (P1.1 progressive setup) and approval rules (P1.24). */
export default function OrgSettings() {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const tenant = ws.workspace.id;
  const isAdmin = ws.hasRole('org_admin');
  const settings = useLoad(() => getSettings(tenant), [tenant]);
  const bands = useLoad(() => listBands(tenant), [tenant]);
  const delegations = useLoad(() => listDelegations(tenant), [tenant]);
  const { members, name } = useMembers(tenant);
  const act = useAction(toast);

  const [orgName, setOrgName] = useState('');
  const [buffer, setBuffer] = useState(30);
  const [sla, setSla] = useState(3);
  useEffect(() => {
    if (settings.data) { setOrgName(settings.data.name); setBuffer(settings.data.key_date_buffer_days); setSla(settings.data.approval_sla_days); }
  }, [settings.data]);

  const [d, setD] = useState({ from: '', to: '', role: 'finance' as MemberRole, starts: new Date().toISOString().slice(0, 10), ends: '' });

  return (
    <>
      <PageHeader eyebrow="Settings" title="Organisation and approval rules" sub="Sensible defaults are set for you. Change them here when your policies differ." />
      {!isAdmin && <Note tone="warn" icon="warn" className="mb-3.5">Only an org admin can change these settings.</Note>}

      <Loaded {...settings}>
        {s => (
          <Panel className="mb-3.5">
            <h2 className="mb-3 text-[15.5px] font-semibold">Organisation</h2>
            <div className="grid gap-3 md:grid-cols-3">
              <Field label="Organisation name"><input className={inputClass} value={orgName} onChange={e => setOrgName(e.target.value)} disabled={!isAdmin} maxLength={120} /></Field>
              <Field label="Key date buffer (days)"><input type="number" min={0} max={365} className={inputClass} value={buffer} onChange={e => setBuffer(Number(e.target.value))} disabled={!isAdmin} /></Field>
              <Field label="Approval due within (business days)"><input type="number" min={1} max={30} className={inputClass} value={sla} onChange={e => setSla(Number(e.target.value))} disabled={!isAdmin} /></Field>
            </div>
            <div className="mt-3"><KV rows={[['Data residency', s.data_residency === 'uk' ? 'United Kingdom (fixed)' : 'European Union (fixed)'], ['Currency', s.currency]]} /></div>
            {isAdmin && (
              <div className="mt-3 flex justify-end">
                <Btn variant="primary" disabled={act.busy} onClick={() => void act.run(() => saveSettings(tenant, { name: orgName.trim(), key_date_buffer_days: buffer, approval_sla_days: sla }), 'Settings saved').then(ok => { if (ok) void settings.reload(); })}>Save</Btn>
              </div>
            )}
            <p className="mt-2 text-[13.5px] text-gv-fg3">The buffer is how long before a notice deadline you want to decide. It applies to key dates added from now on; change a single date on the Key dates page.</p>
          </Panel>
        )}
      </Loaded>

      <Panel className="mb-3.5">
        <h2 className="mb-1 text-[15.5px] font-semibold">Authority bands</h2>
        <p className="mb-3 text-[14px] text-gv-fg3">Each amount routes to the roles in its band, in order. Nobody approves their own request or two levels of the same one. A vacant role routes to an org admin.</p>
        <Loaded {...bands}>
          {list => <div className="flex flex-col gap-3">{list.map((b, i) => <BandRow key={b.id} band={b} nextId={list[i + 1]?.id} editable={isAdmin} onSaved={() => { toast('Band saved'); void bands.reload(); }} />)}</div>}
        </Loaded>
      </Panel>

      <Panel>
        <h2 className="mb-1 text-[15.5px] font-semibold">Delegations</h2>
        <p className="mb-3 text-[14px] text-gv-fg3">Cover for leave: a delegate holds the role for up to 60 days, and only while the person delegating holds it.</p>
        <Loaded {...delegations} empty={l => l.length === 0 && !isAdmin && 'No active delegations.'}>
          {list => (
            <>
              {list.map(x => (
                <div key={x.id} className="flex flex-wrap items-center justify-between gap-2 border-b-[0.5px] border-gv-line py-2.5 last:border-b-0">
                  <span><b>{name(x.from_user)}</b> → <b>{name(x.to_user)}</b> as {ROLE_LABEL[x.role]} · {fmtDate(x.starts_at)} to {fmtDate(x.ends_at)}</span>
                  {isAdmin && <Btn size="sm" variant="ghost-danger" onClick={() => void act.run(() => endDelegation(x.id), 'Delegation ended').then(ok => { if (ok) void delegations.reload(); })}>End</Btn>}
                </div>
              ))}
              {isAdmin && (
                <div className="mt-3 grid items-end gap-3 md:grid-cols-5">
                  <Field label="From"><MemberSelect members={members} value={d.from} onChange={v => setD({ ...d, from: v })} allowNone="Choose…" /></Field>
                  <Field label="To"><MemberSelect members={members} value={d.to} onChange={v => setD({ ...d, to: v })} allowNone="Choose…" /></Field>
                  <Field label="Role">
                    <select className={inputClass} value={d.role} onChange={e => setD({ ...d, role: e.target.value as MemberRole })}>
                      {ROLES.filter(r => r !== 'viewer').map(r => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                    </select>
                  </Field>
                  <Field label="Starts"><input type="date" className={inputClass} value={d.starts} onChange={e => setD({ ...d, starts: e.target.value })} /></Field>
                  <Field label="Ends"><input type="date" className={inputClass} value={d.ends} onChange={e => setD({ ...d, ends: e.target.value })} /></Field>
                  <div className="md:col-span-5 flex justify-end">
                    <Btn variant="primary" disabled={!d.from || !d.to || !d.ends || act.busy} onClick={() => void act.run(() => addDelegation(tenant, {
                      ...d, starts: new Date(`${d.starts}T00:00:00`).toISOString(), ends: new Date(`${d.ends}T23:59:59`).toISOString(),
                    }), 'Delegation added').then(ok => { if (ok) void delegations.reload(); })}>Add delegation</Btn>
                  </div>
                </div>
              )}
            </>
          )}
        </Loaded>
        <ErrorLine error={act.error} />
      </Panel>
    </>
  );
}

function BandRow({ band, nextId, editable, onSaved }: { band: Band; nextId?: string; editable: boolean; onSaved: () => void }) {
  const { toast } = useShell();
  const [levels, setLevels] = useState<MemberRole[]>(band.levels);
  const [max, setMax] = useState(band.max_amount == null ? '' : String(band.max_amount));
  const act = useAction(toast);
  const dirty = levels.join() !== band.levels.join() || max !== (band.max_amount == null ? '' : String(band.max_amount));
  return (
    <div className="rounded-xl bg-gv-sunk p-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Chip tone="accent" dot={false}>Band {band.code}</Chip>
        <span className="font-medium">{money(band.min_amount)} {band.max_amount == null ? 'and above' : `up to ${money(band.max_amount)}`}</span>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        {levels.map((r, i) => (
          <Field key={i} label={`Level ${i + 1}`}>
            <select className={inputClass} value={r} disabled={!editable} onChange={e => setLevels(l => l.map((x, j) => (j === i ? e.target.value as MemberRole : x)))}>
              {ROLES.filter(x => x !== 'viewer').map(x => <option key={x} value={x}>{ROLE_LABEL[x]}</option>)}
            </select>
          </Field>
        ))}
        {editable && levels.length < 3 && <Btn size="sm" onClick={() => setLevels(l => [...l, 'org_admin'])}>Add level</Btn>}
        {editable && levels.length > 1 && <Btn size="sm" variant="ghost-danger" onClick={() => setLevels(l => l.slice(0, -1))}>Remove last level</Btn>}
        {editable && band.max_amount != null && (
          <Field label="Upper limit (£)"><input type="number" min={0} className={inputClass} value={max} onChange={e => setMax(e.target.value)} /></Field>
        )}
        {editable && dirty && <Btn size="sm" variant="primary" disabled={act.busy} onClick={() => void act.run(() => saveBand(band.id, levels, max === '' ? null : Number(max), nextId)).then(ok => { if (ok) void onSaved(); })}>Save band</Btn>}
      </div>
      <ErrorLine error={act.error} />
    </div>
  );
}
