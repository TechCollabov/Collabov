import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Chip, Field, KV, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass, textareaClass } from '../lib';
import {
  EXCEPTION_KIND, EXCEPTION_STATUS, ago, fmtDate, getException, listExceptions, money, moveException, raiseException, raiseToSupplier, respondException,
  updateException, useLoad, useMembers, waiveException, type ExceptionRow, type Severity,
} from './api';
import { RecordThreads } from './Messages';
import { ErrorLine, Loaded, MemberSelect, ReasonForm, SevChip, useAction } from './parts';

const SEV_ORDER: Severity[] = ['critical', 'high', 'medium', 'low'];

/** P1.15: exceptions with a clear owner, severity and age. */
export default function Exceptions() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const [view, setView] = useState<'open' | 'all'>('open');
  const list = useLoad(() => listExceptions(tenant, view === 'open'), [tenant, view]);
  const { name } = useMembers(tenant);
  const [params] = useSearchParams();
  const [raising, setRaising] = useState(params.get('new') === '1');
  const canRaise = !ws.workspace.roles.every(r => r === 'viewer');
  const sevFilter = params.get('severity');
  const ageFilter = params.get('age');
  const bizAge = (iso: string) => {
    let n = 0;
    for (let d = new Date(iso); d < new Date(); d.setDate(d.getDate() + 1)) if (d.getDay() % 6 !== 0) n++;
    return Math.max(0, n - 1);
  };
  const inAge = (iso: string) => {
    if (!ageFilter) return true;
    const n = bizAge(iso);
    return ageFilter === '0-5' ? n <= 5 : ageFilter === '6-15' ? n > 5 && n <= 15 : n > 15;
  };
  const sorted = [...(list.data ?? [])].filter(e => (!sevFilter || e.severity === sevFilter) && inAge(e.created_at)).sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity) || a.created_at.localeCompare(b.created_at));

  return (
    <>
      <PageHeader title="Exceptions" sub="Anything that slipped: missed obligations, breaches, overdue evidence and undecided renewals. Each has an owner."
                  aside={canRaise && <Btn variant="primary" icon={<Plus />} onClick={() => setRaising(r => !r)}>Raise exception</Btn>} />
      {raising && <RaiseForm tenant={tenant} onDone={() => { setRaising(false); void list.reload(); }} />}
      <div className="mb-3"><Tabs id="ex-view" value={view} onChange={setView} items={[['open', 'Open'], ['all', 'All']]} /></div>
      {(sevFilter || ageFilter) && <p className="mb-2 text-[14px] text-gv-fg2">Showing {sevFilter ?? 'all'} exceptions{ageFilter ? `, ${ageFilter} business days old` : ''}. <Link className="text-gv-accent underline" to="/app/exceptions">Clear filter</Link></p>}
      <Loaded {...list} empty={l => l.length === 0 && (view === 'open' ? 'No open exceptions.' : 'No exceptions yet.')}>
        {() => (
          <Panel pad={false}>
            {sorted.map(e => (
              <Link key={e.id} to={`/app/exceptions/${e.id}`} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b-[0.5px] border-gv-line px-3.5 py-3 transition-colors last:border-b-0 hover:bg-gv-sunk">
                <SevChip s={e.severity} />
                <span className="min-w-0">
                  <b className="block truncate">{e.ref} · {e.title}</b>
                  <span className="block truncate text-[13.5px] text-gv-fg3">{EXCEPTION_KIND[e.kind] ?? e.kind} · owner {name(e.owner_user)} · raised {ago(e.created_at)}{e.due_at ? ` · due ${fmtDate(e.due_at)}` : ''}</span>
                </span>
                <Chip tone={['closed', 'waived', 'resolved'].includes(e.status) ? 'good' : e.status === 'detected' ? 'warn' : 'accent'}>{EXCEPTION_STATUS[e.status]}{e.escalation_level ? ` · L${e.escalation_level}` : ''}</Chip>
              </Link>
            ))}
          </Panel>
        )}
      </Loaded>
    </>
  );
}

function RaiseForm({ tenant, onDone, entity, entityId, defaultTitle }: { tenant: string; onDone: (e?: ExceptionRow) => void; entity?: string; entityId?: string; defaultTitle?: string }) {
  const { toast } = useShell();
  const { members } = useMembers(tenant);
  const act = useAction(toast);
  const [f, setF] = useState({ title: defaultTitle ?? '', kind: 'other', severity: 'medium' as Severity, owner: '', due: '', detail: '' });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.title.trim()) { act.setError('Give the exception a title.'); return; }
    let row: ExceptionRow | undefined;
    if (await act.run(async () => { row = await raiseException(tenant, { ...f, title: f.title.trim(), owner: f.owner || null, due: f.due || null, entity, entityId }); }, 'Exception raised')) onDone(row);
  };
  return (
    <Panel className="mb-3.5">
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
        <Field label="What happened"><input className={inputClass} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} maxLength={200} /></Field>
        <Field label="Type">
          <select className={inputClass} value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}>
            {Object.entries(EXCEPTION_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <Field label="Severity">
          <select className={inputClass} value={f.severity} onChange={e => setF({ ...f, severity: e.target.value as Severity })}>
            {SEV_ORDER.map(s => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}
          </select>
        </Field>
        <Field label="Owner"><MemberSelect members={members} value={f.owner} onChange={v => setF({ ...f, owner: v })} allowNone="Choose an owner…" /></Field>
        <Field label="Due"><input type="date" className={inputClass} value={f.due} onChange={e => setF({ ...f, due: e.target.value })} /></Field>
        <Field label="Details"><textarea className={textareaClass} value={f.detail} onChange={e => setF({ ...f, detail: e.target.value })} rows={2} /></Field>
        <div className="flex justify-end gap-2 md:col-span-2"><Btn onClick={() => onDone()}>Cancel</Btn><Btn type="submit" variant="primary" disabled={act.busy}>Raise</Btn></div>
      </form>
      <ErrorLine error={act.error} />
    </Panel>
  );
}
export { RaiseForm as RaiseExceptionForm };

type Ask = 'resolve' | 'close' | 'waive' | 'raise' | 'response' | null;

export function ExceptionDetail() {
  const { id = '' } = useParams();
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const navigate = useNavigate();
  const ex = useLoad(() => getException(id), [id]);
  const { members, name } = useMembers(ws.workspace.id);
  const act = useAction(toast);
  const [ask, setAsk] = useState<Ask>(null);
  const [impact, setImpact] = useState('');
  const done = (msg: string) => { toast(msg); setAsk(null); void ex.reload(); };

  return (
    <>
      <button type="button" className="mb-2 text-[14px] text-gv-accent hover:underline" onClick={() => navigate('/app/exceptions')}>← All exceptions</button>
      <Loaded {...ex}>
        {e => {
          const open = !['closed', 'waived'].includes(e.status);
          const waiverPending = !!e.waiver_request_id && open;
          return (
            <>
            <Panel className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2"><SevChip s={e.severity} /><h1 className="gv-display text-[22px] font-[650]">{e.ref} · {e.title}</h1></div>
              {e.detail && <p className="whitespace-pre-wrap text-gv-fg2">{e.detail}</p>}
              <Lifecycle status={e.status} />
              <KV rows={[
                ['Type', EXCEPTION_KIND[e.kind] ?? e.kind],
                ['Status', `${EXCEPTION_STATUS[e.status]}${e.escalation_level ? ` · escalation level ${e.escalation_level}` : ''}`],
                ['Raised', `${fmtDate(e.created_at)} by ${e.created_by ? name(e.created_by) : 'Collabov'}`],
                ['Owner due', fmtDate(e.due_at)],
                ...(e.engagement_id ? [['Engagement', <Link key="g" className="text-gv-accent hover:underline" to={`/app/engagements/${e.engagement_id}`}>Open engagement</Link>] as [string, JSX.Element]] : []),
                ...(e.entity === 'key_date' ? [['Related', <Link key="r" className="text-gv-accent hover:underline" to="/app/key-dates">Key dates</Link>] as [string, JSX.Element]] : []),
                ...(e.raised_at ? [['Raised to supplier', `${fmtDate(e.raised_at)}${e.response_due && e.status === 'raised' ? ` · response due ${fmtDate(e.response_due)}` : ''}`] as [string, string]] : []),
                ...(e.supplier_response ? [['Supplier response', `${e.supplier_response} (${fmtDate(e.responded_at)})`] as [string, string]] : []),
                ...(e.impact_amount ? [['Impact', money(e.impact_amount)] as [string, string]] : []),
                ...(e.resolution ? [['Resolution', e.resolution] as [string, string]] : []),
                ...(e.closed_at ? [['Closed', `${fmtDate(e.closed_at)} · ${e.close_note ?? ''}`] as [string, string]] : []),
              ]} />
              {waiverPending && <Note tone="warn" icon="info">A waiver is waiting for approval: {e.waiver_reason}</Note>}
              {e.notice_request_id && e.status === 'triaged' && <Note icon="info">A notice to the supplier is waiting for approval. It is emailed once approved.</Note>}
              {open && (
                <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
                  <Field label="Owner"><MemberSelect members={members} value={e.owner_user ?? ''} allowNone="Unassigned" onChange={v => void act.run(() => updateException(e.id, { owner_user: v || null }), 'Owner updated').then(ok => { if (ok) void ex.reload(); })} /></Field>
                  <div className="flex flex-wrap gap-2">
                    {(e.status === 'detected' || e.status === 'resolved') && <Btn variant="primary" onClick={() => void act.run(() => moveException(e.id, 'triaged'), e.status === 'resolved' ? 'Reopened' : 'Triaged').then(ok => { if (ok) void ex.reload(); })}>{e.status === 'resolved' ? 'Reopen' : 'Triage'}</Btn>}
                    {(e.status === 'triaged' || e.status === 'responded') && e.supplier_id && <Btn onClick={() => setAsk('raise')}>Raise to supplier…</Btn>}
                    {e.status === 'raised' && <Btn onClick={() => setAsk('response')}>Record supplier reply…</Btn>}
                    {['triaged', 'raised', 'responded'].includes(e.status) && <Btn variant="primary" onClick={() => setAsk('resolve')}>Resolve…</Btn>}
                    {(e.status === 'detected' || e.status === 'resolved') && <Btn onClick={() => setAsk('close')}>Close…</Btn>}
                    {!waiverPending && <Btn variant="ghost" onClick={() => setAsk('waive')}>Waive…</Btn>}
                  </div>
                </div>
              )}
              {ask === 'raise' && <ReasonForm label="Message to the supplier (a non-participating supplier gets an email notice after approval)" cta="Raise to supplier" onCancel={() => setAsk(null)}
                                              onSubmit={async m => { const r = await raiseToSupplier(e.id, m); done(r === 'raised' ? 'Raised; the supplier has 5 business days to respond' : 'Notice sent for approval'); }} />}
              {ask === 'response' && <ReasonForm label="What did the supplier reply?" cta="Record reply" onCancel={() => setAsk(null)} onSubmit={async r => { await respondException(e.id, r); done('Reply recorded; escalation stopped'); }} />}
              {ask === 'resolve' && <ReasonForm label="How was it resolved?" cta="Resolve" onCancel={() => setAsk(null)} onSubmit={async n => { await moveException(e.id, 'resolved', n); done('Resolved'); }} />}
              {ask === 'close' && <ReasonForm label={e.status === 'detected' ? 'Why close without action (e.g. corrected at source)?' : 'Closing note'} cta="Close exception" onCancel={() => setAsk(null)}
                                              onSubmit={async n => { await moveException(e.id, 'closed', n); done('Closed'); }} />}
              {ask === 'waive' && (
                <div className="flex flex-col gap-2">
                  <Field label="Financial impact (above the organisation's threshold the waiver needs approval)"><input className={inputClass} inputMode="decimal" value={impact} onChange={x => setImpact(x.target.value)} placeholder={e.impact_amount ? String(e.impact_amount) : '0'} /></Field>
                  <ReasonForm label="Why is it being waived?" cta="Waive" onCancel={() => setAsk(null)}
                              onSubmit={async n => { const r = await waiveException(e.id, n, impact ? Number(impact) : null); done(r === 'waived' ? 'Waived' : 'Waiver sent for approval'); }} />
                </div>
              )}
              {!open && <Note tone="good" icon="info">This exception is {EXCEPTION_STATUS[e.status].toLowerCase()}.</Note>}
              <ErrorLine error={act.error} />
            </Panel>
            <div className="mt-3.5"><RecordThreads entity="exception" id={e.id} title={`${e.ref} ${e.title}`} sharedWithSupplier={e.shared_with_supplier} /></div>
            </>
          );
        }}
      </Loaded>
    </>
  );
}

const STEPS = ['detected', 'triaged', 'raised', 'responded', 'resolved', 'closed'] as const;
function Lifecycle({ status }: { status: ExceptionRow['status'] }) {
  const at = status === 'waived' ? -1 : STEPS.indexOf(status as typeof STEPS[number]);
  return (
    <ol className="flex flex-wrap gap-1.5 text-[12.5px]" aria-label="Exception lifecycle">
      {STEPS.map((s, i) => <li key={s} className={cx('rounded-full px-2 py-0.5', i === at ? 'bg-gv-accent text-white' : i < at ? 'bg-gv-sunk text-gv-fg2' : 'border-[0.5px] border-gv-line text-gv-fg3')}>{EXCEPTION_STATUS[s]}</li>)}
      {status === 'waived' && <li className="rounded-full bg-gv-accent px-2 py-0.5 text-white">Waived</li>}
    </ol>
  );
}
