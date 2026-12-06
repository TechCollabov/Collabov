import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Plus, Trash2 } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, KV, LargeScreenOnly, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass, td, textareaClass, th } from '../lib';
import { listAgreements } from '../contracts/api';
import { daysFromToday, fmtDate, money, useLoad, useMembers } from './api';
import {
  ENGAGEMENT_TYPE, LINE_TYPE, STATUS_TONE, cap, acknowledgeNoContract, addAccess, addEngagement, addMobilisation, addSowLine, addWorkOrder,
  deleteSowLine, getEngagement, lineValue, listAccess, listEngagements, listMobilisation, listSowLines, listSowVersions, listSuppliers,
  listWorkOrders, newSowVersion, requestGoLive, setAccessStatus, setMobilisationStatus, setWorkOrderStatus, submitSow, updateEngagement, updateSow,
  type Engagement, type LineInput, type LineType, type SowLine, type SowVersion,
} from './suppliersApi';
import { ErrorLine, Loaded, MemberSelect, useAction } from './parts';
import { shareEngagement } from './supplierSideApi';
import { AcceptanceTab, EvidenceTab, WorkTab, type EngCtx } from './Delivery';
import { GovernanceTab, IssuesTab, ServiceLevelsTab, TeamTab } from './Service';
import { HEALTH_LABEL, HEALTH_TONE, engagementHealth } from './deliveryApi';
import { ChangesTab, CommitmentsTab, CreditsTab } from './Change';
import { InvoicesTab } from './Finance';
import { LifecycleTab } from './Lifecycle';

/** P1.8: engagements across suppliers. */
export default function Engagements() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const navigate = useNavigate();
  const list = useLoad(() => listEngagements(tenant), [tenant]);
  const { name } = useMembers(tenant);
  const [view, setView] = useState<'live' | 'all'>('live');
  const canAdd = ws.hasRole('org_admin', 'vendor_lead', 'procurement', 'contract_manager', 'engagement_owner');
  const shown = (list.data ?? []).filter(e => view === 'all' || !['closed', 'cancelled'].includes(e.status));
  return (
    <>
      <PageHeader title="Engagements" sub="What each supplier is doing for you: scope, work orders, mobilisation and go-live."
                  aside={canAdd && <Btn variant="primary" icon={<Plus />} onClick={() => navigate('/app/engagements/new')}>New engagement</Btn>} />
      <div className="mb-3"><Tabs id="eng-view" value={view} onChange={setView} items={[['live', 'Current'], ['all', 'All']]} /></div>
      <Loaded {...list} empty={l => l.length === 0 && 'No engagements yet. Add a supplier first, then record what they do for you.'}>
        {() => (
          <Panel pad={false}>
            {shown.length === 0 && <p className="p-4 text-gv-fg3">Nothing here.</p>}
            {shown.map(e => (
              <Link key={e.id} to={`/app/engagements/${e.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b-[0.5px] border-gv-line px-3.5 py-3 transition-colors last:border-b-0 hover:bg-gv-sunk">
                <span className="min-w-0">
                  <b className="block truncate">{e.ref} · {e.title}</b>
                  <span className="block truncate text-[13.5px] text-gv-fg3">{e.supplier?.name} · {ENGAGEMENT_TYPE[e.engagement_type]} · owner {name(e.owner_user)}</span>
                </span>
                <span className="flex flex-wrap justify-end gap-1.5">
                  {e.status !== 'active' && e.status !== 'closed' && e.status !== 'cancelled' && <Chip tone={STATUS_TONE[e.readiness]}>{cap(e.readiness)}</Chip>}
                  <Chip tone={STATUS_TONE[e.status]}>{cap(e.status)}</Chip>
                </span>
              </Link>
            ))}
          </Panel>
        )}
      </Loaded>
    </>
  );
}

export function NewEngagement() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { toast } = useShell();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const suppliers = useLoad(() => listSuppliers(tenant), [tenant]);
  const agreements = useLoad(() => listAgreements(tenant), [tenant]);
  const { members } = useMembers(tenant);
  const act = useAction(toast);
  const [f, setF] = useState({
    title: '', supplier_id: params.get('supplier') ?? '', engagement_type: 'managed_service', owner_user: ws.userId ?? '', existing: true,
    start_date: '', end_date: '', go_live_date: '', agreement_id: '',
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF(p => ({ ...p, [k]: v }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (f.title.trim().length < 2) { act.setError('Give the engagement a title.'); return; }
    if (!f.supplier_id) { act.setError('Choose the supplier.'); return; }
    let row: Engagement | undefined;
    const ok = await act.run(async () => {
      row = await addEngagement(tenant, {
        title: f.title.trim(), supplier_id: f.supplier_id, engagement_type: f.engagement_type, owner_user: f.owner_user || null, existing: f.existing,
        start_date: f.start_date || null, end_date: f.end_date || null, go_live_date: f.existing ? null : f.go_live_date || null, agreement_id: f.agreement_id || null,
      });
    }, 'Engagement created');
    if (ok && row) navigate(`/app/engagements/${row.id}`);
  };
  const available = (suppliers.data ?? []).filter(s => s.status !== 'rejected' && s.status !== 'offboarded');
  return (
    <>
      <PageHeader eyebrow={<Link to="/app/engagements" className="hover:underline">Engagements</Link>} title="New engagement" />
      <Panel>
        <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
          <div className="md:col-span-2">
            <Tabs id="eng-kind" value={f.existing ? 'existing' : 'new'} onChange={v => set('existing', v === 'existing')}
                  items={[['existing', 'Already in delivery'], ['new', 'Starting new work']]} />
          </div>
          <Field label="Title"><input className={inputClass} value={f.title} onChange={e => set('title', e.target.value)} maxLength={200} /></Field>
          <Field label="Supplier">
            <select className={inputClass} value={f.supplier_id} onChange={e => set('supplier_id', e.target.value)}>
              <option value="">Choose…</option>
              {available.map(s => <option key={s.id} value={s.id}>{s.name}{s.status === 'onboarding' ? ' (onboarding)' : ''}</option>)}
            </select>
          </Field>
          <Field label="Type">
            <select className={inputClass} value={f.engagement_type} onChange={e => set('engagement_type', e.target.value)}>
              {Object.entries(ENGAGEMENT_TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <Field label="Engagement owner"><MemberSelect members={members} value={f.owner_user} onChange={v => set('owner_user', v)} allowNone="Choose…" /></Field>
          <Field label="Start"><input type="date" className={inputClass} value={f.start_date} onChange={e => set('start_date', e.target.value)} /></Field>
          <Field label="End"><input type="date" className={inputClass} value={f.end_date} onChange={e => set('end_date', e.target.value)} /></Field>
          {!f.existing && <Field label="Planned go-live"><input type="date" className={inputClass} value={f.go_live_date} onChange={e => set('go_live_date', e.target.value)} /></Field>}
          <Field label="Contract">
            <select className={inputClass} value={f.agreement_id} onChange={e => set('agreement_id', e.target.value)}>
              <option value="">None linked</option>
              {(agreements.data ?? []).map(a => <option key={a.id} value={a.id}>{a.title}</option>)}
            </select>
          </Field>
          <Note tone="accent" icon="info" className="md:col-span-2">
            {f.existing ? 'Work already in delivery is marked ready straight away; no mobilisation plan is needed.' : 'New work starts in draft. Add mobilisation actions, then request go-live once every mandatory action is done.'}
          </Note>
          <div className="flex justify-end gap-2 md:col-span-2">
            <Btn onClick={() => navigate('/app/engagements')}>Cancel</Btn>
            <Btn type="submit" variant="primary" disabled={act.busy}>Create engagement</Btn>
          </div>
        </form>
        <ErrorLine error={act.error} />
      </Panel>
    </>
  );
}

type Tab = 'summary' | 'sow' | 'work-orders' | 'mobilisation' | 'access' | 'work' | 'evidence' | 'acceptance' | 'service-levels' | 'team' | 'governance' | 'issues'
  | 'commitments' | 'changes' | 'credits' | 'invoices' | 'lifecycle';

function engCtx(eng: Engagement): EngCtx {
  return {
    id: eng.id, tenant: eng.tenant_id, side: 'customer',
    participating: eng.supplier?.participation === 'full_account' && eng.shared_with_supplier,
    ownerUser: eng.owner_user, deemedDays: eng.deemed_acceptance_days ?? null, deemedConfirmedAt: eng.deemed_confirmed_at ?? null,
  };
}

function HealthChip({ id }: { id: string }) {
  const h = useLoad(() => engagementHealth(id), [id]);
  if (!h.data) return null;
  return <Chip tone={HEALTH_TONE[h.data]}>{HEALTH_LABEL[h.data]}</Chip>;
}

export function EngagementDetail() {
  const { id = '', tab = 'summary' } = useParams();
  const navigate = useNavigate();
  const e = useLoad(() => getEngagement(id), [id]);
  return (
    <>
      <Link to="/app/engagements" className="mb-2 inline-block text-[14px] text-gv-accent hover:underline">← All engagements</Link>
      <Loaded {...e}>
        {eng => (
          <>
            <PageHeader eyebrow={<Link to={`/app/suppliers/${eng.supplier_id}`} className="hover:underline">{eng.supplier?.name}</Link>} title={`${eng.ref} · ${eng.title}`}
                        aside={<span className="flex gap-1.5"><HealthChip id={eng.id} />{eng.status !== 'active' && <Chip tone={STATUS_TONE[eng.readiness]}>{cap(eng.readiness)}</Chip>}<Chip tone={STATUS_TONE[eng.status]}>{cap(eng.status)}</Chip></span>} />
            <div className="mb-3.5 overflow-x-auto">
              <Tabs id="eng-tab" value={tab as Tab} onChange={t => navigate(`/app/engagements/${id}/${t === 'summary' ? '' : t}`)}
                    items={[['summary', 'Summary'], ['sow', 'Scope (SOW)'], ['work-orders', 'Work orders'], ['mobilisation', 'Mobilisation'], ['access', 'Access'],
                           ['work', 'Work'], ['commitments', 'Commitments'], ['evidence', 'Evidence'], ['acceptance', 'Acceptance'], ['service-levels', 'Service levels'], ['credits', 'Credits'], ['team', 'Team & time'], ['changes', 'Changes'], ['invoices', 'Invoices'], ['governance', 'Governance'], ['issues', 'Exceptions'], ['lifecycle', 'Lifecycle']]} />
            </div>
            {tab === 'summary' && <Summary eng={eng} reload={e.reload} />}
            {tab === 'sow' && <LargeScreenOnly what="edit SOW lines"><SowTab eng={eng} /></LargeScreenOnly>}
            {tab === 'work-orders' && <WorkOrdersTab eng={eng} />}
            {tab === 'mobilisation' && <MobilisationTab eng={eng} reload={e.reload} />}
            {tab === 'access' && <AccessTab eng={eng} />}
            {tab === 'work' && <WorkTab ctx={engCtx(eng)} />}
            {tab === 'evidence' && <EvidenceTab ctx={engCtx(eng)} />}
            {tab === 'acceptance' && <AcceptanceTab ctx={engCtx(eng)} onChanged={e.reload} />}
            {tab === 'service-levels' && <ServiceLevelsTab ctx={engCtx(eng)} />}
            {tab === 'team' && <TeamTab ctx={engCtx(eng)} />}
            {tab === 'governance' && <GovernanceTab ctx={engCtx(eng)} />}
            {tab === 'issues' && <IssuesTab ctx={engCtx(eng)} />}
            {tab === 'commitments' && <CommitmentsTab ctx={engCtx(eng)} />}
            {tab === 'changes' && <ChangesTab ctx={engCtx(eng)} />}
            {tab === 'credits' && <CreditsTab ctx={engCtx(eng)} />}
            {tab === 'invoices' && <InvoicesTab ctx={engCtx(eng)} />}
            {tab === 'lifecycle' && <LifecycleTab engagement={eng.id} />}
          </>
        )}
      </Loaded>
    </>
  );
}

function Summary({ eng, reload }: { eng: Engagement; reload: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const { members, name } = useMembers(eng.tenant_id);
  const act = useAction(toast);
  const canManage = ws.hasRole('org_admin', 'vendor_lead', 'procurement', 'contract_manager', 'engagement_owner');
  return (
    <div className="grid gap-3.5 lg:grid-cols-2">
      <Panel>
        <KV rows={[
          ['Type', ENGAGEMENT_TYPE[eng.engagement_type]],
          ['Owner', canManage
            ? <MemberSelect key="o" label="Engagement owner" members={members} value={eng.owner_user ?? ''} allowNone="Unassigned" onChange={v => void act.run(() => updateEngagement(eng.id, { owner_user: v || null }), 'Owner updated').then(ok => { if (ok) void reload(); })} />
            : name(eng.owner_user)],
          ['Dates', `${fmtDate(eng.start_date)} to ${fmtDate(eng.end_date)}`],
          ['Go-live', fmtDate(eng.go_live_date)],
          ['Readiness', eng.readiness_reason ?? cap(eng.readiness)],
          ['Contract', eng.agreement_id ? 'Linked' : eng.no_contract_ack_at ? `No contract (acknowledged ${fmtDate(eng.no_contract_ack_at)})` : 'None linked'],
        ]} />
        <ErrorLine error={act.error} />
      </Panel>
      <div className="flex flex-col gap-3">
        {eng.supplier?.status === 'onboarding' && <Note tone="warn" icon="warn">The supplier is still in onboarding. Go-live needs them approved first.</Note>}
        {!eng.agreement_id && !eng.no_contract_ack_at && (
          <Note tone="warn" icon="warn">
            No contract is linked. Import the contract, or if this is an informal arrangement a contract manager can acknowledge it.
            {ws.hasRole('contract_manager', 'legal', 'org_admin') && (
              <> <button type="button" className="font-semibold underline" onClick={() => void act.run(() => acknowledgeNoContract(eng.id), 'Acknowledged').then(ok => { if (ok) void reload(); })}>Acknowledge no contract</button></>
            )}
          </Note>
        )}
        {eng.existing && <Note tone="good" icon="info">Recorded as an existing engagement already in delivery.</Note>}
        {canManage && (
          <Note tone={eng.personal_data ? 'accent' : 'neutral'} icon="info">
            {eng.personal_data ? 'Involves personal data: the supplier is asked for a data processing agreement and its sub-processor list.' : 'No personal data recorded for this engagement.'}{' '}
            <button type="button" className="font-semibold underline" onClick={() => void act.run(() => updateEngagement(eng.id, { personal_data: !eng.personal_data }), 'Saved').then(ok => { if (ok) void reload(); })}>
              {eng.personal_data ? 'It does not involve personal data' : 'It involves personal data'}
            </button>
          </Note>
        )}
        {eng.supplier?.participation === 'full_account' && canManage && (
          <Note tone={eng.shared_with_supplier ? 'accent' : 'neutral'} icon="info">
            {eng.shared_with_supplier ? 'Shared with the supplier: they see its agreed scope, issued work orders and their own actions.' : 'Not shared with the supplier.'}{' '}
            <button type="button" className="font-semibold underline" onClick={() => void act.run(() => shareEngagement(eng.id, !eng.shared_with_supplier), eng.shared_with_supplier ? 'No longer shared' : 'Shared with the supplier').then(ok => { if (ok) void reload(); })}>
              {eng.shared_with_supplier ? 'Stop sharing' : 'Share with the supplier'}
            </button>
          </Note>
        )}
      </div>
    </div>
  );
}

/* --------------------------------- SOW --------------------------------- */

function SowTab({ eng }: { eng: Engagement }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const navigate = useNavigate();
  const versions = useLoad(() => listSowVersions(eng.id), [eng.id]);
  const [pick, setPick] = useState<string | null>(null);
  const act = useAction(toast);
  const canEdit = ws.hasRole('org_admin', 'vendor_lead', 'procurement', 'contract_manager', 'engagement_owner');
  const list = versions.data ?? [];
  const current = list.find(v => v.id === pick) ?? list[0];
  const hasDraft = list.some(v => v.status === 'draft' || v.status === 'submitted');
  const start = () => void act.run(async () => { const id = await newSowVersion(eng.id); setPick(id); await versions.reload(); }, 'New version started');

  return (
    <Loaded {...versions} empty={l => l.length === 0 && (
      <span>No statement of work yet. {canEdit && <button type="button" className="font-semibold underline" onClick={start}>Start version 1</button>}<ErrorLine error={act.error} /></span>
    )}>
      {() => current && (
        <div className="flex flex-col gap-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-[14px] text-gv-fg2">Version
              <select className={cx(inputClass, 'h-9 w-auto')} value={current.id} onChange={e => setPick(e.target.value)}>
                {list.map(v => <option key={v.id} value={v.id}>v{v.version} · {v.status}</option>)}
              </select>
            </label>
            <Chip tone={STATUS_TONE[current.status]}>{cap(current.status)}</Chip>
            {current.executed && <Chip tone="good">Executed</Chip>}
            {canEdit && !hasDraft && <Btn size="sm" className="ml-auto" icon={<Plus />} onClick={start}>New version</Btn>}
            {current.approval_request_id && current.status === 'submitted' && (
              <Btn size="sm" className="ml-auto" onClick={() => navigate(`/app/approvals/${current.approval_request_id}`)}>Open approval</Btn>
            )}
          </div>
          <SowEditor key={current.id} tenant={eng.tenant_id} sow={current} editable={canEdit && current.status === 'draft'} onChanged={versions.reload} />
          <ErrorLine error={act.error} />
        </div>
      )}
    </Loaded>
  );
}

function SowEditor({ tenant, sow, editable, onChanged }: { tenant: string; sow: SowVersion; editable: boolean; onChanged: () => void }) {
  const { toast } = useShell();
  const navigate = useNavigate();
  const lines = useLoad(() => listSowLines(sow.id), [sow.id]);
  const act = useAction(toast);
  const [text, setText] = useState({ objective: sow.objective, in_scope: sow.in_scope, out_of_scope: sow.out_of_scope, acceptance_window_days: sow.acceptance_window_days });
  const [adding, setAdding] = useState(false);
  const total = (lines.data ?? []).reduce((s, l) => s + lineValue(l), 0);
  const dirty = text.objective !== sow.objective || text.in_scope !== sow.in_scope || text.out_of_scope !== sow.out_of_scope || text.acceptance_window_days !== sow.acceptance_window_days;

  return (
    <>
      <Panel className="grid gap-3 md:grid-cols-2">
        <Field label="Objective"><textarea className={textareaClass} rows={2} value={text.objective} disabled={!editable} onChange={e => setText({ ...text, objective: e.target.value })} /></Field>
        <Field label="Acceptance window (days)"><input type="number" min={1} max={90} className={inputClass} value={text.acceptance_window_days} disabled={!editable} onChange={e => setText({ ...text, acceptance_window_days: Number(e.target.value) })} /></Field>
        <Field label="In scope"><textarea className={textareaClass} rows={3} value={text.in_scope} disabled={!editable} onChange={e => setText({ ...text, in_scope: e.target.value })} /></Field>
        <Field label="Out of scope"><textarea className={textareaClass} rows={3} value={text.out_of_scope} disabled={!editable} onChange={e => setText({ ...text, out_of_scope: e.target.value })} /></Field>
        {editable && dirty && <div className="flex justify-end md:col-span-2"><Btn variant="primary" onClick={() => void act.run(() => updateSow(sow.id, text), 'Saved').then(ok => { if (ok) void onChanged(); })}>Save</Btn></div>}
      </Panel>
      <Panel pad={false}>
        <div className="flex items-center justify-between px-3.5 py-3">
          <h2 className="text-[15.5px] font-semibold">Lines</h2>
          <span className="text-[14px] text-gv-fg2">Total <b className="tabular-nums">{money(total)}</b></span>
        </div>
        <Loaded {...lines} empty={l => l.length === 0 && !adding && 'No lines yet. Each deliverable and milestone needs acceptance criteria.'}>
          {l => l.length > 0 && (
            <div className="overflow-x-auto">
              <table className="w-full text-[14px]">
                <thead><tr><th className={th}>Ref</th><th className={th}>Line</th><th className={th}>Acceptance</th><th className={th}>Value</th>{editable && <th className={th}><span className="sr-only">Actions</span></th>}</tr></thead>
                <tbody>
                  {l.map(x => (
                    <tr key={x.id}>
                      <td className={td}>{x.ref}</td>
                      <td className={td}><b>{x.title}</b><span className="block text-[13px] text-gv-fg3">{LINE_TYPE[x.line_type]}{x.price_basis !== 'fixed' ? ` · ${money(x.rate)} × ${x.quantity} ${x.unit ?? ''}` : ''}{x.depends_on.length ? ` · after ${x.depends_on.map(d => l.find(o => o.id === d)?.ref ?? '?').join(', ')}` : ''}</span></td>
                      <td className={cx(td, 'max-w-[280px] text-gv-fg2')}>{x.acceptance_criteria || '—'}</td>
                      <td className={cx(td, 'tabular-nums')}>{money(lineValue(x))}</td>
                      {editable && <td className={td}><button type="button" aria-label={`Remove ${x.ref}`} className="text-gv-fg3 hover:text-gv-bad" onClick={() => void act.run(() => deleteSowLine(x.id), 'Line removed').then(ok => { if (ok) void lines.reload(); })}><Trash2 className="h-4 w-4" /></button></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>
        {editable && (
          <div className="px-3.5 pb-3.5">
            {adding
              ? <LineForm existing={lines.data ?? []} onCancel={() => setAdding(false)} onSave={async l => { await addSowLine(tenant, sow.id, l); setAdding(false); toast('Line added'); void lines.reload(); }} />
              : <Btn size="sm" icon={<Plus />} onClick={() => setAdding(true)}>Add line</Btn>}
          </div>
        )}
      </Panel>
      {editable && (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {dirty && <span className="text-[14px] text-gv-warn">Save your changes before submitting.</span>}
          <Btn variant="primary" disabled={dirty || !(lines.data ?? []).length || act.busy}
               onClick={() => void act.run(async () => { const req = await submitSow(sow.id); onChanged(); navigate(`/app/approvals/${req}`); }, 'Submitted for approval')}>
            Submit v{sow.version} for approval
          </Btn>
        </div>
      )}
      {sow.status === 'submitted' && <Note tone="accent" icon="info">Waiting for approval. To change it, withdraw the approval request first.</Note>}
      {sow.status === 'approved' && <Note tone="good" icon="info">Approved {fmtDate(sow.approved_at)}. Changes need a new version, which goes through approval again.</Note>}
      <ErrorLine error={act.error} />
    </>
  );
}

function LineForm({ existing, onSave, onCancel }: { existing: SowLine[]; onSave: (l: LineInput) => Promise<void>; onCancel: () => void }) {
  const next = `L${existing.length + 1}`;
  const [f, setF] = useState({ ref: next, line_type: 'deliverable' as LineType, title: '', price_basis: 'fixed' as 'fixed' | 'unit' | 'rate_line', amount: '', rate: '', quantity: '', unit: '', acceptance_criteria: '', depends_on: '' });
  const [err, setErr] = useState('');
  const needsCriteria = f.line_type === 'deliverable' || f.line_type === 'milestone';
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) { setErr('Give the line a title.'); return; }
    if (needsCriteria && !f.acceptance_criteria.trim()) { setErr('Deliverables and milestones need acceptance criteria.'); return; }
    try {
      await onSave({
        ref: f.ref.trim() || next, line_type: f.line_type, title: f.title.trim(), description: '', price_basis: f.price_basis,
        amount: f.price_basis === 'fixed' ? Number(f.amount || 0) : null, rate: f.price_basis === 'fixed' ? null : Number(f.rate || 0),
        quantity: f.price_basis === 'fixed' ? null : Number(f.quantity || 0), unit: f.price_basis === 'fixed' ? null : f.unit || null,
        acceptance_criteria: f.acceptance_criteria.trim() || null, planned_start: null, planned_end: null, depends_on: f.depends_on ? [f.depends_on] : [],
      });
    } catch (x) { setErr(x instanceof Error ? x.message : 'That did not work'); }
  };
  return (
    <form onSubmit={submit} className="grid gap-2.5 rounded-xl bg-gv-sunk p-3 md:grid-cols-4">
      <Field label="Ref"><input className={inputClass} value={f.ref} onChange={e => setF({ ...f, ref: e.target.value })} /></Field>
      <Field label="Line type">
        <select className={inputClass} value={f.line_type} onChange={e => setF({ ...f, line_type: e.target.value as LineType })}>
          {Object.entries(LINE_TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
      </Field>
      <div className="md:col-span-2"><Field label="Line title"><input className={inputClass} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field></div>
      <Field label="Pricing">
        <select className={inputClass} value={f.price_basis} onChange={e => setF({ ...f, price_basis: e.target.value as typeof f.price_basis })}>
          <option value="fixed">Fixed price</option><option value="unit">Rate × quantity</option>
        </select>
      </Field>
      {f.price_basis === 'fixed'
        ? <Field label="Amount (£)"><input type="number" min={0} step="0.01" className={inputClass} value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} /></Field>
        : (
          <>
            <Field label="Rate (£)"><input type="number" min={0} step="0.01" className={inputClass} value={f.rate} onChange={e => setF({ ...f, rate: e.target.value })} /></Field>
            <Field label="Quantity"><input type="number" min={0} className={inputClass} value={f.quantity} onChange={e => setF({ ...f, quantity: e.target.value })} /></Field>
            <Field label="Unit"><input className={inputClass} value={f.unit} onChange={e => setF({ ...f, unit: e.target.value })} placeholder="month, day…" /></Field>
          </>
        )}
      <Field label="Depends on">
        <select className={inputClass} value={f.depends_on} onChange={e => setF({ ...f, depends_on: e.target.value })}>
          <option value="">Nothing</option>
          {existing.map(l => <option key={l.id} value={l.id}>{l.ref} · {l.title}</option>)}
        </select>
      </Field>
      <div className="md:col-span-4"><Field label={needsCriteria ? 'Acceptance criteria' : 'Acceptance criteria (optional)'}><textarea className={textareaClass} rows={2} value={f.acceptance_criteria} onChange={e => setF({ ...f, acceptance_criteria: e.target.value })} /></Field></div>
      {err && <p role="alert" className="text-[14px] text-gv-bad md:col-span-4">{err}</p>}
      <div className="flex justify-end gap-2 md:col-span-4"><Btn onClick={onCancel}>Cancel</Btn><Btn type="submit" variant="primary">Add line</Btn></div>
    </form>
  );
}

/* ------------------------------ Work orders ------------------------------ */

function WorkOrdersTab({ eng }: { eng: Engagement }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const data = useLoad(async () => {
    const [orders, versions] = await Promise.all([listWorkOrders(eng.id), listSowVersions(eng.id)]);
    const approved = versions.find(v => v.status === 'approved') ?? null;
    const lines = approved ? await listSowLines(approved.id) : [];
    return { orders, approved, total: lines.reduce((s, l) => s + lineValue(l), 0) };
  }, [eng.id]);
  const act = useAction(toast);
  const [f, setF] = useState({ title: '', value: '', start_date: '' });
  const canEdit = ws.hasRole('org_admin', 'vendor_lead', 'procurement', 'contract_manager', 'engagement_owner');
  return (
    <Loaded {...data}>
      {({ orders, approved, total }) => {
        const used = orders.filter(o => o.status !== 'cancelled').reduce((s, o) => s + Number(o.value), 0);
        return (
          <div className="flex flex-col gap-3.5">
            {!approved
              ? <Note tone="warn" icon="warn">Work orders need an approved statement of work. <Link className="font-semibold underline" to={`/app/engagements/${eng.id}/sow`}>Go to the SOW</Link></Note>
              : <Note icon="info">SOW v{approved.version}: {money(total)} approved, {money(used)} committed in work orders, {money(Math.max(total - used, 0))} remaining.</Note>}
            <Panel pad={false}>
              {orders.length === 0 && <p className="p-4 text-gv-fg3">No work orders yet.</p>}
              {orders.map(o => (
                <div key={o.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
                  <span className="min-w-0 flex-1"><b>{o.ref} · {o.title}</b><span className="block text-[13.5px] text-gv-fg3">{money(o.value)}{o.start_date ? ` · starts ${fmtDate(o.start_date)}` : ''}{o.supplier_accepted_at ? ` · accepted ${fmtDate(o.supplier_accepted_at)}` : ''}</span></span>
                  <Chip tone={o.status === 'started' || o.status === 'completed' ? 'good' : o.status === 'cancelled' ? 'bad' : 'accent'}>{cap(o.status)}</Chip>
                  {canEdit && o.status === 'draft' && <Btn size="sm" onClick={() => void act.run(() => setWorkOrderStatus(o.id, 'issued'), 'Issued').then(ok => { if (ok) void data.reload(); })}>Issue</Btn>}
                  {canEdit && o.status === 'issued' && <Btn size="sm" onClick={() => void act.run(() => setWorkOrderStatus(o.id, 'accepted'), 'Supplier acceptance recorded').then(ok => { if (ok) void data.reload(); })}>Record supplier acceptance</Btn>}
                  {canEdit && o.status === 'accepted' && <Btn size="sm" variant="primary" onClick={() => void act.run(() => setWorkOrderStatus(o.id, 'started'), 'Started').then(ok => { if (ok) void data.reload(); })}>Start</Btn>}
                  {canEdit && ['draft', 'issued'].includes(o.status) && <Btn size="sm" variant="ghost-danger" onClick={() => void act.run(() => setWorkOrderStatus(o.id, 'cancelled'), 'Cancelled').then(ok => { if (ok) void data.reload(); })}>Cancel</Btn>}
                </div>
              ))}
            </Panel>
            {canEdit && approved && (
              <Panel>
                <form className="grid gap-2.5 md:grid-cols-[minmax(0,1fr)_160px_170px_auto] md:items-end" onSubmit={e => {
                  e.preventDefault();
                  if (!f.title.trim() || !f.value) { act.setError('Give the work order a title and value.'); return; }
                  void act.run(() => addWorkOrder(eng.tenant_id, { engagement_id: eng.id, sow_version_id: approved.id, ref: `WO-${orders.length + 1}`, title: f.title.trim(), value: Number(f.value), start_date: f.start_date || null }), 'Work order created')
                    .then(ok => { if (ok) { setF({ title: '', value: '', start_date: '' }); void data.reload(); } });
                }}>
                  <Field label="Work order"><input className={inputClass} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field>
                  <Field label="Value (£)"><input type="number" min={0} step="0.01" className={inputClass} value={f.value} onChange={e => setF({ ...f, value: e.target.value })} /></Field>
                  <Field label="Start date"><input type="date" className={inputClass} value={f.start_date} onChange={e => setF({ ...f, start_date: e.target.value })} /></Field>
                  <Btn type="submit" variant="primary">Create</Btn>
                </form>
              </Panel>
            )}
            <ErrorLine error={act.error} />
          </div>
        );
      }}
    </Loaded>
  );
}

/* ------------------------------ Mobilisation ------------------------------ */

function MobilisationTab({ eng, reload }: { eng: Engagement; reload: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const navigate = useNavigate();
  const actions = useLoad(() => listMobilisation(eng.id), [eng.id]);
  const { members, name } = useMembers(eng.tenant_id);
  const act = useAction(toast);
  const [f, setF] = useState({ title: '', owner_user: ws.userId ?? '', due_date: '', mandatory: true, for_supplier: false });
  const canEdit = ws.hasRole('org_admin', 'vendor_lead', 'procurement', 'contract_manager', 'engagement_owner');
  const refresh = () => { void actions.reload(); reload(); };

  if (eng.existing) return <Note tone="good" icon="info">This engagement was already in delivery when it was recorded, so it needs no mobilisation plan.</Note>;
  return (
    <div className="flex flex-col gap-3.5">
      {eng.readiness === 'blocked' && <Note tone="bad" icon="warn">{eng.readiness_reason ?? 'A mandatory action is overdue.'}</Note>}
      <Loaded {...actions} empty={l => l.length === 0 && 'No mobilisation actions yet. Add what must happen before go-live, each with an owner and a date.'}>
        {l => (
          <Panel pad={false}>
            {l.map(a => {
              const late = a.status !== 'done' ? -daysFromToday(a.due_date) : 0;
              return (
                <div key={a.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
                  <span className="min-w-0 flex-1">
                    <b className={cx(a.status === 'done' && 'text-gv-fg3 line-through')}>{a.title}</b>
                    <span className="block text-[13.5px] text-gv-fg3">{name(a.owner_user)} · due {fmtDate(a.due_date)}{a.mandatory ? ' · mandatory' : ''}{a.for_supplier ? ' · supplier' : ''}</span>
                  </span>
                  {late > 0 && <Chip tone="bad">{late} d overdue</Chip>}
                  {canEdit && <Checkbox checked={a.status === 'done'} label={`Done: ${a.title}`} onChange={v => void act.run(() => setMobilisationStatus(a.id, v ? 'done' : 'open')).then(ok => { if (ok) void refresh(); })} />}
                </div>
              );
            })}
          </Panel>
        )}
      </Loaded>
      {canEdit && eng.status !== 'active' && (
        <Panel>
          <form className="grid gap-2.5 md:grid-cols-[minmax(0,1fr)_220px_160px] md:items-end" onSubmit={e => {
            e.preventDefault();
            if (!f.title.trim() || !f.owner_user || !f.due_date) { act.setError('Each action needs a title, an owner and a due date.'); return; }
            void act.run(() => addMobilisation(eng.tenant_id, { engagement_id: eng.id, ...f, title: f.title.trim() }), 'Action added')
              .then(ok => { if (ok) { setF({ ...f, title: '', due_date: '' }); refresh(); } });
          }}>
            <Field label="Action"><input className={inputClass} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field>
            <Field label="Owner"><MemberSelect members={members} value={f.owner_user} onChange={v => setF({ ...f, owner_user: v })} allowNone="Choose…" /></Field>
            <Field label="Due"><input type="date" className={inputClass} value={f.due_date} onChange={e => setF({ ...f, due_date: e.target.value })} /></Field>
            <div className="flex flex-wrap items-center gap-3 md:col-span-3">
              <Checkbox checked={f.mandatory} onChange={v => setF({ ...f, mandatory: v })} label="Mandatory for go-live" showLabel />
              <Checkbox checked={f.for_supplier} onChange={v => setF({ ...f, for_supplier: v })} label="Supplier action" showLabel />
              <Btn type="submit" className="ml-auto" icon={<Plus />}>Add action</Btn>
            </div>
          </form>
        </Panel>
      )}
      {canEdit && (eng.status === 'draft' || eng.status === 'mobilising') && (
        <div className="flex justify-end">
          <Btn variant="primary" disabled={act.busy} onClick={() => void act.run(async () => { const req = await requestGoLive(eng.id); navigate(`/app/approvals/${req}`); }, 'Go-live sent for approval')}>Request go-live</Btn>
        </div>
      )}
      <ErrorLine error={act.error} />
    </div>
  );
}

/* --------------------------------- Access --------------------------------- */

function AccessTab({ eng }: { eng: Engagement }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const grants = useLoad(() => listAccess(eng.id), [eng.id]);
  const { members, name } = useMembers(eng.tenant_id);
  const act = useAction(toast);
  const [f, setF] = useState({ person_name: '', person_email: '', system_name: '', system_owner: '', existing: eng.existing, provisioned_on: '' });
  const canAdd = ws.hasRole('org_admin', 'vendor_lead', 'procurement', 'contract_manager', 'engagement_owner');
  const move = (id: string, status: string, msg: string) => void act.run(() => setAccessStatus(id, status), msg).then(ok => { if (ok) void grants.reload(); });
  return (
    <div className="flex flex-col gap-3.5">
      <Loaded {...grants} empty={l => l.length === 0 && 'No supplier access recorded. Each grant names the system owner, who approves and confirms it; access is reviewed every 90 days.'}>
        {l => (
          <Panel pad={false}>
            {l.map(g => {
              const mine = g.system_owner === ws.userId;
              return (
                <div key={g.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
                  <span className="min-w-0 flex-1"><b>{g.person_name} → {g.system_name}</b>
                    <span className="block text-[13.5px] text-gv-fg3">System owner {name(g.system_owner)}{g.provisioned_on ? ` · since ${fmtDate(g.provisioned_on)}` : ''}{g.review_due ? ` · review ${fmtDate(g.review_due)}` : ''}</span>
                  </span>
                  <Chip tone={g.status === 'provisioned' ? 'good' : g.status === 'rejected' || g.status === 'revoked' ? 'bad' : 'accent'}>{cap(g.status)}</Chip>
                  {mine && g.status === 'requested' && <><Btn size="sm" onClick={() => move(g.id, 'approved', 'Approved')}>Approve</Btn><Btn size="sm" variant="ghost-danger" onClick={() => move(g.id, 'rejected', 'Rejected')}>Reject</Btn></>}
                  {mine && g.status === 'approved' && <Btn size="sm" variant="primary" onClick={() => move(g.id, 'provisioned', 'Provisioning confirmed')}>Confirm provisioned</Btn>}
                  {mine && g.status === 'provisioned' && <Btn size="sm" variant="ghost-danger" onClick={() => move(g.id, 'revoked', 'Revoked')}>Revoke</Btn>}
                </div>
              );
            })}
          </Panel>
        )}
      </Loaded>
      {canAdd && (
        <Panel>
          <form className="grid gap-2.5 md:grid-cols-2" onSubmit={e => {
            e.preventDefault();
            if (!f.person_name.trim() || !f.system_name.trim() || !f.system_owner) { act.setError('Name the person, the system and its owner.'); return; }
            if (f.existing && !f.provisioned_on) { act.setError('When was the access granted?'); return; }
            void act.run(() => addAccess(eng.tenant_id, { engagement_id: eng.id, person_name: f.person_name.trim(), person_email: f.person_email.trim() || null, system_name: f.system_name.trim(), system_owner: f.system_owner, existing: f.existing, provisioned_on: f.existing ? f.provisioned_on : null }), f.existing ? 'Existing access recorded' : 'Access requested')
              .then(ok => { if (ok) { setF({ ...f, person_name: '', person_email: '', system_name: '', provisioned_on: '' }); void grants.reload(); } });
          }}>
            <Field label="Supplier person"><input className={inputClass} value={f.person_name} onChange={e => setF({ ...f, person_name: e.target.value })} /></Field>
            <Field label="Their email"><input type="email" className={inputClass} value={f.person_email} onChange={e => setF({ ...f, person_email: e.target.value })} /></Field>
            <Field label="System"><input className={inputClass} value={f.system_name} onChange={e => setF({ ...f, system_name: e.target.value })} /></Field>
            <Field label="System owner"><MemberSelect members={members} value={f.system_owner} onChange={v => setF({ ...f, system_owner: v })} allowNone="Choose…" /></Field>
            <div className="flex flex-wrap items-end gap-3 md:col-span-2">
              <Checkbox checked={f.existing} onChange={v => setF({ ...f, existing: v })} label="They already have this access" showLabel />
              {f.existing && <Field label="Granted on"><input type="date" className={inputClass} value={f.provisioned_on} onChange={e => setF({ ...f, provisioned_on: e.target.value })} /></Field>}
              <Btn type="submit" className="ml-auto" icon={<Plus />}>{f.existing ? 'Record access' : 'Request access'}</Btn>
            </div>
          </form>
        </Panel>
      )}
      <ErrorLine error={act.error} />
    </div>
  );
}
