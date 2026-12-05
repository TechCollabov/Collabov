import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Chip, Field, KV, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass, textareaClass } from '../lib';
import {
  EXCEPTION_KIND, ago, fmtDate, getException, listExceptions, raiseException, updateException, useLoad, useMembers,
  type ExceptionRow, type Severity,
} from './api';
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
  const sorted = [...(list.data ?? [])].sort((a, b) => SEV_ORDER.indexOf(a.severity) - SEV_ORDER.indexOf(b.severity) || a.created_at.localeCompare(b.created_at));

  return (
    <>
      <PageHeader title="Exceptions" sub="Anything that slipped: missed obligations, breaches, overdue evidence and undecided renewals. Each has an owner."
                  aside={canRaise && <Btn variant="primary" icon={<Plus />} onClick={() => setRaising(r => !r)}>Raise exception</Btn>} />
      {raising && <RaiseForm tenant={tenant} onDone={() => { setRaising(false); void list.reload(); }} />}
      <div className="mb-3"><Tabs id="ex-view" value={view} onChange={setView} items={[['open', 'Open'], ['all', 'All']]} /></div>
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
                <Chip tone={e.status === 'closed' || e.status === 'waived' ? 'good' : e.status === 'in_progress' ? 'accent' : 'warn'}>{e.status.replace('_', ' ')}</Chip>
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

export function ExceptionDetail() {
  const { id = '' } = useParams();
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const navigate = useNavigate();
  const ex = useLoad(() => getException(id), [id]);
  const { members, name } = useMembers(ws.workspace.id);
  const act = useAction(toast);
  const [closing, setClosing] = useState<'closed' | 'waived' | null>(null);

  return (
    <>
      <button type="button" className="mb-2 text-[14px] text-gv-accent hover:underline" onClick={() => navigate('/app/exceptions')}>← All exceptions</button>
      <Loaded {...ex}>
        {e => {
          const open = e.status === 'open' || e.status === 'in_progress';
          return (
            <Panel className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2"><SevChip s={e.severity} /><h1 className="gv-display text-[22px] font-[650]">{e.ref} · {e.title}</h1></div>
              {e.detail && <p className="text-gv-fg2">{e.detail}</p>}
              <KV rows={[
                ['Type', EXCEPTION_KIND[e.kind] ?? e.kind],
                ['Status', e.status.replace('_', ' ')],
                ['Raised', `${fmtDate(e.created_at)} by ${e.created_by ? name(e.created_by) : 'Collabov'}`],
                ['Due', fmtDate(e.due_at)],
                ...(e.entity === 'key_date' ? [['Related', <Link key="r" className="text-gv-accent hover:underline" to="/app/key-dates">Key dates</Link>] as [string, JSX.Element]] : []),
                ...(e.closed_at ? [['Closed', `${fmtDate(e.closed_at)} · ${e.close_note ?? ''}`] as [string, string]] : []),
              ]} />
              {open && (
                <div className={cx('grid gap-2 md:grid-cols-[minmax(0,1fr)_auto] md:items-end')}>
                  <Field label="Owner"><MemberSelect members={members} value={e.owner_user ?? ''} allowNone="Unassigned" onChange={v => void act.run(() => updateException(e.id, { owner_user: v || null }), 'Owner updated').then(ok => { if (ok) void ex.reload(); })} /></Field>
                  <div className="flex flex-wrap gap-2">
                    {e.status === 'open' && <Btn onClick={() => void act.run(() => updateException(e.id, { status: 'in_progress' }), 'Marked in progress').then(ok => { if (ok) void ex.reload(); })}>Start working on it</Btn>}
                    <Btn variant="primary" onClick={() => setClosing('closed')}>Close</Btn>
                    <Btn variant="ghost" onClick={() => setClosing('waived')}>Waive</Btn>
                  </div>
                </div>
              )}
              {closing && (
                <ReasonForm label={closing === 'closed' ? 'How was it resolved?' : 'Why is it being waived?'} cta={closing === 'closed' ? 'Close exception' : 'Waive'}
                            onCancel={() => setClosing(null)}
                            onSubmit={async note => { await updateException(e.id, { status: closing, close_note: note }); toast('Exception closed'); setClosing(null); void ex.reload(); }} />
              )}
              {!open && <Note tone="good" icon="info">This exception is {e.status}.</Note>}
              <ErrorLine error={act.error} />
            </Panel>
          );
        }}
      </Loaded>
    </>
  );
}
