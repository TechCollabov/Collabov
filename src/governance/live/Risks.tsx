import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Chip, Field, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass, td, textareaClass, th } from '../lib';
import { fmtDate, useLoad, useMembers } from './api';
import { listEngagements, listSuppliers } from './suppliersApi';
import { requestRiskAcceptance } from './lifecycleApi';
import {
  BAND_TONE, EVENT_TYPE, bandOf, decideSupplierEvent, listRisks, listSupplierEvents, recordSupplierEvent, saveRisk,
  type Band, type Risk, type SupplierEvent,
} from './deliveryApi';
import { ErrorLine, Loaded, MemberSelect, ReasonForm, useAction } from './parts';

const BAND_LABEL: Record<Band, string> = { low: 'Low', moderate: 'Moderate', high: 'High', critical: 'Critical', unrated: 'Not rated' };
const SCALE = [1, 2, 3, 4, 5];

/** P1.16: the risk register (likelihood × impact) and supplier events awaiting review. */
export default function Risks() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const [view, setView] = useState<'register' | 'events'>('register');
  return (
    <>
      <PageHeader title="Risks" sub="Score each risk by likelihood and impact (1 to 5). Review dates keep the register honest." />
      <div className="mb-3"><Tabs id="risk-view" value={view} onChange={setView} items={[['register', 'Risk register'], ['events', 'Supplier events']]} /></div>
      {view === 'register' ? <Register tenant={tenant} /> : <Events tenant={tenant} />}
    </>
  );
}

function Register({ tenant }: { tenant: string }) {
  const ws = useWorkspace()!;
  const risks = useLoad(() => listRisks(tenant), [tenant]);
  const { name } = useMembers(tenant);
  const [edit, setEdit] = useState<Risk | 'new' | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const canEdit = ws.hasRole('risk_compliance', 'vendor_lead', 'engagement_owner', 'org_admin');
  const list = (risks.data ?? []).filter(r => showClosed || r.status !== 'closed');
  return (
    <div className="grid gap-3.5 xl:grid-cols-[minmax(0,1fr)_400px]">
      <Panel pad={false}>
        <div className="flex flex-wrap items-center gap-2 px-3.5 pt-3">
          <h2 className="flex-1 text-[15.5px] font-semibold">Register</h2>
          <label className="flex items-center gap-1.5 text-[13.5px] text-gv-fg2"><input type="checkbox" checked={showClosed} onChange={e => setShowClosed(e.target.checked)} /> Show closed</label>
          {canEdit && <Btn size="sm" variant="primary" onClick={() => setEdit('new')}>Add a risk</Btn>}
        </div>
        <Loaded {...risks} empty={() => list.length === 0 && 'No risks recorded.'}>
          {() => (
            <div className="overflow-x-auto">
              <table className="mt-2 w-full text-[14px]">
                <thead><tr><th className={th}>Ref</th><th className={th}>Risk</th><th className={th}>Score</th><th className={th}>Owner</th><th className={th}>Review</th></tr></thead>
                <tbody>
                  {list.map(r => {
                    const overdue = r.status === 'open' && r.review_date < new Date().toISOString().slice(0, 10);
                    return (
                      <tr key={r.id} className={cx('cursor-pointer hover:bg-gv-sunk', r.status === 'closed' && 'opacity-60')} onClick={() => setEdit(r)}>
                        <td className={cx(td, 'whitespace-nowrap')}>{r.ref}</td>
                        <td className={td}><b>{r.title}</b>{r.status === 'accepted' && <> <Chip tone="accent">Accepted</Chip></>}<span className="block text-[13px] text-gv-fg3">{r.supplier?.name}{r.engagement ? ` · ${r.engagement.ref}` : ''}</span></td>
                        <td className={td}><Chip tone={BAND_TONE[r.band]}>{r.score ?? '—'} · {BAND_LABEL[r.band]}</Chip></td>
                        <td className={td}>{r.owner_user ? name(r.owner_user) : <span className="text-gv-bad">none</span>}</td>
                        <td className={cx(td, overdue && 'text-gv-bad')}>{fmtDate(r.review_date)}{overdue ? ' · overdue' : ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>
      </Panel>
      {edit && <RiskForm key={edit === 'new' ? 'new' : edit.id} tenant={tenant} risk={edit === 'new' ? null : edit} canEdit={canEdit}
                         onDone={() => { setEdit(null); void risks.reload(); }} onCancel={() => setEdit(null)} />}
    </div>
  );
}

function AcceptRisk({ risk, onDone }: { risk: Risk; onDone: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [open, setOpen] = useState(false);
  const [f, setF] = useState({ rationale: '', band: 'moderate', review: '' });
  if (!open) return <div className="mt-3 flex justify-end"><Btn size="sm" onClick={() => setOpen(true)}>Accept this risk</Btn></div>;
  return (
    <form className="mt-3 flex flex-col gap-2 rounded-xl bg-gv-sunk p-3" onSubmit={e => { e.preventDefault(); void act.run(() => requestRiskAcceptance(risk.id, f.rationale, f.band, f.review), 'Acceptance awaiting approval').then(ok => { if (ok) onDone(); }); }}>
      <b className="text-[14px]">Accept the remaining risk</b>
      <p className="text-[13px] text-gv-fg3">Needs approval from risk and compliance, plus a vendor lead for a high or critical residual risk. Review within 12 months.</p>
      <Field label="Why it is acceptable"><textarea className={textareaClass} rows={2} required minLength={10} value={f.rationale} onChange={e => setF({ ...f, rationale: e.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Residual risk"><select className={inputClass} value={f.band} onChange={e => setF({ ...f, band: e.target.value })}>{['low', 'moderate', 'high', 'critical'].map(b => <option key={b} value={b}>{b}</option>)}</select></Field>
        <Field label="Review by"><input type="date" className={inputClass} required value={f.review} onChange={e => setF({ ...f, review: e.target.value })} /></Field>
      </div>
      <ErrorLine error={act.error} />
      <div className="flex justify-end gap-2"><Btn onClick={() => setOpen(false)}>Cancel</Btn><Btn type="submit" variant="primary">Ask for approval</Btn></div>
    </form>
  );
}

function RiskForm({ tenant, risk, canEdit, onDone, onCancel }: { tenant: string; risk: Risk | null; canEdit: boolean; onDone: () => void; onCancel: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const { members } = useMembers(tenant);
  const sups = useLoad(() => listSuppliers(tenant), [tenant]);
  const engs = useLoad(() => listEngagements(tenant), [tenant]);
  const [f, setF] = useState({
    title: risk?.title ?? '', description: risk?.description ?? '', supplier_id: risk?.supplier_id ?? '', engagement_id: risk?.engagement_id ?? '',
    likelihood: risk?.likelihood ?? 3, impact: risk?.impact ?? 3, owner_user: risk?.owner_user ?? '', mitigation: risk?.mitigation ?? '',
    review_date: risk?.review_date ?? '',
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });
  const band = bandOf(f.likelihood, f.impact);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run(() => saveRisk(tenant, risk?.id ?? null, {
      title: f.title, description: f.description, supplier_id: f.supplier_id || null, engagement_id: f.engagement_id || null,
      likelihood: f.likelihood, impact: f.impact, owner_user: f.owner_user || null, mitigation: f.mitigation,
      ...(f.review_date ? { review_date: f.review_date } : {}),
    }), risk ? 'Risk updated' : 'Risk added').then(ok => { if (ok) onDone(); });
  };
  return (
    <Panel>
      <form onSubmit={submit} className="flex flex-col gap-3">
        <h2 className="text-[15.5px] font-semibold">{risk ? `${risk.ref} · edit` : 'New risk'}</h2>
        <Field label="Title"><input className={inputClass} required minLength={2} value={f.title} disabled={!canEdit} onChange={e => set('title', e.target.value)} /></Field>
        <Field label="Description"><textarea className={textareaClass} rows={2} value={f.description} disabled={!canEdit} onChange={e => set('description', e.target.value)} /></Field>
        <Field label="Supplier">
          <select className={inputClass} value={f.supplier_id} disabled={!canEdit} onChange={e => set('supplier_id', e.target.value)}>
            <option value="">From the engagement</option>
            {(sups.data ?? []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </Field>
        <Field label="Engagement (optional)">
          <select className={inputClass} value={f.engagement_id} disabled={!canEdit} onChange={e => set('engagement_id', e.target.value)}>
            <option value="">None</option>
            {(engs.data ?? []).filter(x => !f.supplier_id || x.supplier_id === f.supplier_id).map(x => <option key={x.id} value={x.id}>{x.ref} · {x.title}</option>)}
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Likelihood (1–5)">
            <select className={inputClass} value={f.likelihood} disabled={!canEdit} onChange={e => set('likelihood', Number(e.target.value))}>{SCALE.map(n => <option key={n}>{n}</option>)}</select>
          </Field>
          <Field label="Impact (1–5)">
            <select className={inputClass} value={f.impact} disabled={!canEdit} onChange={e => set('impact', Number(e.target.value))}>{SCALE.map(n => <option key={n}>{n}</option>)}</select>
          </Field>
        </div>
        <p className="text-[14px]">Score <b>{f.likelihood * f.impact}</b> <Chip tone={BAND_TONE[band]}>{BAND_LABEL[band]}</Chip></p>
        <MemberSelect members={members} value={f.owner_user} onChange={v => set('owner_user', v)} label="Owner" allowNone="No owner yet" disabled={!canEdit} />
        <Field label="Mitigation"><textarea className={textareaClass} rows={2} value={f.mitigation} disabled={!canEdit} onChange={e => set('mitigation', e.target.value)} /></Field>
        <Field label="Next review"><input type="date" className={inputClass} value={f.review_date} disabled={!canEdit} onChange={e => set('review_date', e.target.value)} /></Field>
        {!f.supplier_id && !f.engagement_id && <Note tone="warn">Choose a supplier or an engagement.</Note>}
        <div className="flex flex-wrap justify-end gap-2">
          <Btn onClick={onCancel}>Close</Btn>
          {canEdit && risk && risk.status !== 'accepted' && <Btn onClick={() => void act.run(() => saveRisk(tenant, risk.id, { status: risk.status === 'open' ? 'closed' : 'open' }), risk.status === 'open' ? 'Risk closed' : 'Risk reopened').then(ok => { if (ok) onDone(); })}>{risk.status === 'open' ? 'Close risk' : 'Reopen'}</Btn>}
          {canEdit && <Btn type="submit" variant="primary" disabled={!f.supplier_id && !f.engagement_id}>Save</Btn>}
        </div>
        <ErrorLine error={act.error} />
      </form>
      {risk && risk.status === 'open' && canEdit && <AcceptRisk risk={risk} onDone={onDone} />}
      {risk && risk.status === 'accepted' && <Note icon="shield" className="mt-3">Accepted until its review date. When the acceptance expires the risk reopens and its owner is told.</Note>}
    </Panel>
  );
}

const EVENT_TONE: Record<SupplierEvent['status'], 'warn' | 'bad' | 'neutral' | 'good'> = { pending_review: 'warn', confirmed: 'bad', not_a_match: 'neutral', dismissed: 'neutral' };
const EVENT_STATUS: Record<SupplierEvent['status'], string> = { pending_review: 'Needs review', confirmed: 'Confirmed', not_a_match: 'Not a match', dismissed: 'Dismissed' };

function Events({ tenant }: { tenant: string }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const events = useLoad(() => listSupplierEvents(tenant), [tenant]);
  const sups = useLoad(() => listSuppliers(tenant), [tenant]);
  const canRecord = ws.hasRole('risk_compliance', 'vendor_lead', 'engagement_owner', 'org_admin');
  const canDecide = ws.hasRole('risk_compliance');
  const [why, setWhy] = useState<{ id: string; d: 'not_a_match' | 'dismissed' } | null>(null);
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ supplier: '', type: 'adverse_news', date: new Date().toISOString().slice(0, 10), title: '', detail: '', severity: 'medium' });
  const [sev, setSev] = useState<Record<string, string>>({});
  const add = (e: FormEvent) => {
    e.preventDefault();
    void act.run(() => recordSupplierEvent(f.supplier, f.type, f.date, f.title, f.detail, f.severity), 'Event recorded').then(ok => { if (ok) { setAdding(false); void events.reload(); } });
  };
  const decide = (id: string, d: 'confirmed' | 'not_a_match' | 'dismissed', note: string | null = null) =>
    act.run(() => decideSupplierEvent(id, d, d === 'confirmed' ? (sev[id] ?? 'medium') : null, note), 'Decision recorded').then(ok => { if (ok) { setWhy(null); void events.reload(); } });
  return (
    <div className="flex flex-col gap-3.5">
      <Panel pad={false}>
        <div className="flex items-center gap-2 px-3.5 pt-3">
          <h2 className="flex-1 text-[15.5px] font-semibold">Supplier events</h2>
          {canRecord && <Btn size="sm" variant="primary" onClick={() => setAdding(a => !a)}>Record an event</Btn>}
        </div>
        {adding && (
          <form onSubmit={add} className="grid gap-3 px-3.5 py-3 md:grid-cols-2">
            <Field label="Supplier">
              <select className={inputClass} required value={f.supplier} onChange={e => setF({ ...f, supplier: e.target.value })}>
                <option value="">Choose…</option>
                {(sups.data ?? []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label="Type">
              <select className={inputClass} value={f.type} onChange={e => setF({ ...f, type: e.target.value })}>{Object.entries(EVENT_TYPE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            </Field>
            <Field label="Date"><input type="date" className={inputClass} required value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></Field>
            <Field label="Suggested severity">
              <select className={inputClass} value={f.severity} onChange={e => setF({ ...f, severity: e.target.value })}>{['low', 'medium', 'high', 'critical'].map(s => <option key={s}>{s}</option>)}</select>
            </Field>
            <Field label="Title"><input className={inputClass} required minLength={2} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field>
            <Field label="Detail"><input className={inputClass} value={f.detail} onChange={e => setF({ ...f, detail: e.target.value })} /></Field>
            <div className="flex justify-end gap-2 md:col-span-2"><Btn onClick={() => setAdding(false)}>Cancel</Btn><Btn type="submit" variant="primary">Record</Btn></div>
          </form>
        )}
        <Loaded {...events} empty={d => d.length === 0 && 'No supplier events. Screening hits and manual reports appear here for review.'}>
          {list => list.map(ev => (
            <div key={ev.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
              <span className="min-w-0 flex-1">
                <b>{ev.supplier?.name} · {ev.title}</b>
                <span className="block text-[13.5px] text-gv-fg3">{EVENT_TYPE[ev.event_type] ?? ev.event_type} · {fmtDate(ev.event_date)} · {ev.source}{ev.report_count > 1 ? ` · reported ${ev.report_count}×` : ''}{ev.suggested_severity ? ` · suggested ${ev.suggested_severity}` : ''}</span>
                {ev.detail && <span className="block text-[13.5px] text-gv-fg2">{ev.detail}</span>}
              </span>
              <Chip tone={EVENT_TONE[ev.status]}>{EVENT_STATUS[ev.status]}{ev.severity ? ` · ${ev.severity}` : ''}</Chip>
              {ev.risk_id && <Link to="/app/risks" className="text-[13.5px] text-gv-accent hover:underline">Risk linked</Link>}
              {ev.status === 'confirmed' && <Link to={`/app/incidents?supplier=${ev.supplier_id}`} className="text-[13.5px] text-gv-accent hover:underline">Open an incident</Link>}
              {canDecide && ev.status === 'pending_review' && (
                <span className="flex flex-wrap items-center gap-1.5">
                  <select aria-label="Severity" className={cx(inputClass, 'h-8 w-28')} value={sev[ev.id] ?? ev.suggested_severity ?? 'medium'} onChange={e => setSev({ ...sev, [ev.id]: e.target.value })}>
                    {['low', 'medium', 'high', 'critical'].map(s => <option key={s}>{s}</option>)}
                  </select>
                  <Btn size="sm" variant="primary" onClick={() => void decide(ev.id, 'confirmed')}>Confirm</Btn>
                  <Btn size="sm" onClick={() => setWhy({ id: ev.id, d: 'not_a_match' })}>Not a match</Btn>
                  <Btn size="sm" onClick={() => setWhy({ id: ev.id, d: 'dismissed' })}>Dismiss</Btn>
                </span>
              )}
              {why?.id === ev.id && (
                <div className="w-full">
                  <ReasonForm label={why.d === 'dismissed' ? 'Why dismiss it?' : 'Why is it not this supplier?'} cta="Record decision"
                              onSubmit={async r => { await decide(ev.id, why.d, r); }} onCancel={() => setWhy(null)} />
                </div>
              )}
            </div>
          ))}
        </Loaded>
        <ErrorLine error={act.error} />
      </Panel>
    </div>
  );
}
