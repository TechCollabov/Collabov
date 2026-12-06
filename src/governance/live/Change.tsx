import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Flag, Plus, Trash2 } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, KV, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass, td, textareaClass, th, trClick } from '../lib';
import { fmtDate, money, useLoad, useMembers } from './api';
import { cap } from './suppliersApi';
import { useBaseline, useCanReview, type EngCtx } from './Delivery';
import {
  CHANGE_LABEL, CHANGE_TONE, COMMITMENT_STATUS, CREDIT_LABEL, CREDIT_TONE, RAG_TONE,
  addChangeLine, assessChange, changeLineCost, commitments, dismissSlippageFlag, executeChange, getChange, listChangeLines, listChanges,
  listCreditClaims, listSlippageFlags, markCreditReceived, markCreditSent, raiseChange, removeChangeLine, requestChangeApproval, respondChange,
  sendChangeForSignature, submitChange, submitCreditClaim, updateCommitment, updateCreditLetter, withdrawChange,
  type ChangeLine, type ChangeRequest, type Commitment, type CreditClaim,
} from './moneyApi';
import { ErrorLine, Loaded, MemberSelect, ReasonForm, useAction } from './parts';
import { DocuSignPanel } from './Signing';

/* P2.1 commitments, P2.2 service credits, P2.3 change control. */

const variance = (d: number | null) => (d === null ? '—' : d > 0 ? `+${d} business days` : d === 0 ? 'On baseline' : `${d} business days`);

/* ------------------------------- Commitments ------------------------------ */

export function CommitmentsTab({ ctx }: { ctx: EngCtx }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const canEdit = useCanReview(ctx);
  const { members, name } = useMembers(ctx.side === 'customer' ? ctx.tenant : '');
  const data = useLoad(async () => {
    const list = await commitments(ctx.id);
    const flags = ctx.side === 'customer' ? await listSlippageFlags(list.map(c => c.sow_line_id)) : [];
    return { list, flags };
  }, [ctx.id, ctx.side]);
  const [editing, setEditing] = useState<string | null>(null);
  return (
    <Loaded {...data} empty={d => d.list.length === 0 && 'No approved scope yet. Commitments come from the approved SOW lines.'}>
      {({ list, flags }) => (
        <div className="flex flex-col gap-3.5">
          <Note icon="clock">Variance is counted in business days from the baseline. Amber is 1 to 5 days late, red is more than 5. A slippage flag is a warning only; it never changes a status or a date.</Note>
          <Panel pad={false}>
            <div className="overflow-x-auto">
              <table className="w-full text-[14px]">
                <thead><tr>{['Commitment', 'Baseline', 'Forecast / actual', 'Variance', 'Status', 'Evidence', 'Receipted', ''].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody>
                  {list.map(c => (
                    <CommitmentRow key={c.sow_line_id} c={c} flags={flags.filter(f => f.sow_line_id === c.sow_line_id).length}
                                   canEdit={canEdit} onEdit={() => setEditing(editing === c.sow_line_id ? null : c.sow_line_id)} owner={name(c.owner_user)} />
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
          {editing && (() => {
            const c = list.find(x => x.sow_line_id === editing)!;
            return <CommitmentEditor key={editing} c={c} members={members} onCancel={() => setEditing(null)}
                                     onSave={p => act.run(() => updateCommitment(c.sow_line_id, p), 'Commitment updated').then(ok => { if (ok) { setEditing(null); void data.reload(); } })} />;
          })()}
          {flags.length > 0 && (
            <Panel pad={false}>
              <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Slippage warnings</h2>
              {flags.map(f => {
                const c = list.find(x => x.sow_line_id === f.sow_line_id);
                return (
                  <div key={f.id} className="flex flex-wrap items-start gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                    <Flag className="mt-0.5 h-4 w-4 text-gv-warn" aria-hidden />
                    <span className="min-w-0 flex-1"><b>{c ? `${c.ref} · ${c.title}` : 'Commitment'}</b>
                      <span className="block text-[13.5px] text-gv-fg2">{f.reason}</span>
                      {f.evidence.length > 0 && <span className="block text-[13px] text-gv-fg3">Based on: {f.evidence.map(e => e.title ?? e.kind).join(', ')}</span>}
                    </span>
                    <Chip tone="ai">{f.source === 'ai' ? 'AI warning' : 'Rule'}</Chip>
                    {canEdit && <Btn size="sm" onClick={() => void act.run(() => dismissSlippageFlag(f.id), 'Warning dismissed').then(ok => { if (ok) void data.reload(); })}>Dismiss</Btn>}
                  </div>
                );
              })}
            </Panel>
          )}
          <ErrorLine error={act.error} />
        </div>
      )}
    </Loaded>
  );
}

function CommitmentRow({ c, flags, canEdit, onEdit, owner }: { c: Commitment; flags: number; canEdit: boolean; onEdit: () => void; owner: string }) {
  return (
    <tr>
      <td className={td}><b>{c.ref} · {c.title}</b>
        <span className="block text-[13px] text-gv-fg3">{cap(c.line_type)}{c.amount != null ? ` · ${money(c.amount)}` : ''}{c.owner_user ? ` · ${owner}` : ''}{c.baseline_changed ? ' · baseline moved by a change' : ''}</span>
        {c.customer_dependency && <span className="block text-[13px] text-gv-fg2">Depends on us: {c.customer_dependency}{c.customer_dependency_late_days > 0 ? ` (${c.customer_dependency_late_days} business days late)` : ''}</span>}
        {c.next_decision && <span className="block text-[13px] text-gv-fg2">Next decision: {c.next_decision}</span>}
      </td>
      <td className={td}>{fmtDate(c.baseline_date)}</td>
      <td className={td}>{c.actual_date ? <>Accepted {fmtDate(c.actual_date)}</> : c.forecast_date ? fmtDate(c.forecast_date) : c.blocked ? 'Blocked: no forecast' : '—'}</td>
      <td className={td}>
        <Chip tone={RAG_TONE[c.rag]}>{variance(c.variance_days)}</Chip>
        {c.cause && <span className="mt-1 block text-[13px] text-gv-fg3">{c.cause === 'customer_dependency' ? 'Customer dependency' : 'Supplier'}</span>}
      </td>
      <td className={td}>{COMMITMENT_STATUS[c.status]}{flags > 0 && <span className="block text-[13px] text-gv-warn">{flags} warning{flags > 1 ? 's' : ''}</span>}</td>
      <td className={td}>{c.evidence_pct != null ? `${c.evidence_pct}%` : '—'}<span className="block text-[13px] text-gv-fg3">{c.evidence_accepted} of {c.evidence_requested}</span></td>
      <td className={td}>{c.receipted ? money(c.receipted) : '—'}</td>
      <td className={td}>{canEdit && <Btn size="sm" onClick={onEdit}>Update</Btn>}</td>
    </tr>
  );
}

function CommitmentEditor({ c, members, onSave, onCancel }: {
  c: Commitment; members: ReturnType<typeof useMembers>['members']; onCancel: () => void;
  onSave: (p: Parameters<typeof updateCommitment>[1]) => void;
}) {
  const [f, setF] = useState({ forecast: c.forecast_date ?? '', owner: c.owner_user ?? '', nextDecision: c.next_decision ?? '', dependency: c.customer_dependency ?? '', dependencyDue: '', dependencyDone: '' });
  const set = (k: keyof typeof f, v: string) => setF(x => ({ ...x, [k]: v }));
  return (
    <Panel>
      <h2 className="mb-2 text-[15.5px] font-semibold">Update {c.ref} · {c.title}</h2>
      <form className="grid gap-3 md:grid-cols-3" onSubmit={e => { e.preventDefault(); onSave(f); }}>
        <Field label="Forecast date"><input type="date" className={inputClass} value={f.forecast} onChange={e => set('forecast', e.target.value)} /></Field>
        <Field label="Owner"><MemberSelect members={members} value={f.owner} onChange={v => set('owner', v)} allowNone="No owner" label="Owner" /></Field>
        <Field label="Next decision"><input className={inputClass} value={f.nextDecision} onChange={e => set('nextDecision', e.target.value)} /></Field>
        <Field label="What the supplier needs from us"><input className={inputClass} value={f.dependency} onChange={e => set('dependency', e.target.value)} /></Field>
        <Field label="Needed by"><input type="date" className={inputClass} value={f.dependencyDue} onChange={e => set('dependencyDue', e.target.value)} /></Field>
        <Field label="Provided on"><input type="date" className={inputClass} value={f.dependencyDone} onChange={e => set('dependencyDone', e.target.value)} /></Field>
        <div className="flex justify-end gap-2 md:col-span-3"><Btn onClick={onCancel}>Cancel</Btn><Btn type="submit" variant="primary">Save</Btn></div>
      </form>
    </Panel>
  );
}

/* ------------------------------ Service credits ---------------------------- */

export function CreditsTab({ ctx }: { ctx: EngCtx }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(() => listCreditClaims(ctx.tenant, ctx.id), [ctx.tenant, ctx.id]);
  return (
    <Loaded {...data} empty={d => d.length === 0 && (ctx.side === 'customer'
      ? 'No service credits. When a service level is breached and the contract has a credit rule, a claim is drafted here for you to check.'
      : 'No service credit claims from this customer.')}>
      {list => (
        <div className="flex flex-col gap-3.5">
          {list.map(c => <CreditCard key={c.id} c={c} side={ctx.side} finance={ws.hasRole('finance')} run={act.run} reload={data.reload} />)}
          <ErrorLine error={act.error} />
        </div>
      )}
    </Loaded>
  );
}

export function CreditCard({ c, side, finance, run, reload, showEngagement }: {
  c: CreditClaim; side: 'customer' | 'supplier'; finance: boolean; showEngagement?: boolean;
  run: ReturnType<typeof useAction>['run']; reload: () => void;
}) {
  const [letter, setLetter] = useState(c.letter);
  const [received, setReceived] = useState(String(c.amount));
  const cur = c.engagement?.currency ?? 'GBP';
  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="flex-1 text-[15.5px] font-semibold">{c.ref} · {c.definition?.name ?? 'Service credit'} · {money(c.amount, cur)}
          {showEngagement && c.engagement && <span className="font-normal text-gv-fg3"> · <Link className="hover:underline" to={`/app/engagements/${c.engagement_id}/credits`}>{c.engagement.ref} {c.engagement.title}</Link></span>}
        </h2>
        <Chip tone={CREDIT_TONE[c.status]}>{CREDIT_LABEL[c.status]}</Chip>
      </div>
      {c.calc.steps != null && (
        <p className="mt-1 text-[13.5px] text-gv-fg2">
          Shortfall {c.calc.shortfall} → {c.calc.steps} step{c.calc.steps === 1 ? '' : 's'} × {(c.calc.percent ?? 0) / (c.calc.steps || 1)}% of {money(c.calc.monthly_charge ?? 0, cur)} = {money(c.calc.credit_before_cap ?? 0, cur)}
          {c.calc.cap_applied ? `, capped at ${money(c.calc.credit ?? 0, cur)}` : ''}
        </p>
      )}
      {side === 'customer' && c.status === 'draft' ? (
        <textarea aria-label="Claim letter" className={cx(textareaClass, 'mt-2 min-h-[120px]')} value={letter} onChange={e => setLetter(e.target.value)} />
      ) : <p className="mt-2 whitespace-pre-wrap rounded-xl bg-gv-sunk p-3 text-[14px]">{c.letter}</p>}
      {side === 'customer' && (
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          {c.status === 'draft' && letter !== c.letter && <Btn onClick={() => void run(() => updateCreditLetter(c.id, letter), 'Letter saved').then(ok => { if (ok) reload(); })}>Save letter</Btn>}
          {c.status === 'draft' && <Btn variant="primary" onClick={() => void run(async () => { if (letter !== c.letter) await updateCreditLetter(c.id, letter); await submitCreditClaim(c.id); }, 'Sent for approval').then(ok => { if (ok) reload(); })}>Send for approval</Btn>}
          {c.status === 'approved' && <Btn variant="primary" onClick={() => void run(() => markCreditSent(c.id), 'Claim sent to the supplier').then(ok => { if (ok) reload(); })}>Send to the supplier</Btn>}
          {c.status === 'sent' && finance && (
            <span className="flex items-center gap-2">
              <label htmlFor={`rcv-${c.id}`} className="text-[14px] text-gv-fg2">Credit received</label>
              <input id={`rcv-${c.id}`} type="number" step="0.01" className={cx(inputClass, 'w-32')} value={received} onChange={e => setReceived(e.target.value)} />
              <Btn variant="primary" onClick={() => void run(() => markCreditReceived(c.id, Number(received)), 'Credit recorded as received').then(ok => { if (ok) reload(); })}>Record</Btn>
            </span>
          )}
        </div>
      )}
      {c.status === 'received' && <p className="mt-1 text-[13.5px] text-gv-fg3">Received {money(c.received_amount, cur)} on {fmtDate(c.received_at)}</p>}
    </Panel>
  );
}

export function CreditsPage() {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(() => listCreditClaims(ws.workspace.id), [ws.workspace.id]);
  return (
    <>
      <PageHeader title="Service credits" sub="Drafted from service-level breaches. Nothing is claimed until a person approves it, and nothing is deducted by Collabov." />
      <Loaded {...data} empty={d => d.length === 0 && 'No service credit claims yet.'}>
        {list => (
          <div className="flex flex-col gap-3.5">
            {list.map(c => <CreditCard key={c.id} c={c} side="customer" finance={ws.hasRole('finance')} run={act.run} reload={data.reload} showEngagement />)}
            <ErrorLine error={act.error} />
          </div>
        )}
      </Loaded>
    </>
  );
}

/* ------------------------------ Change control ----------------------------- */

export function ChangesTab({ ctx }: { ctx: EngCtx }) {
  const navigate = useNavigate();
  const data = useLoad(() => listChanges(ctx.tenant, ctx.id), [ctx.tenant, ctx.id]);
  const [raising, setRaising] = useState(false);
  const canRaise = useCanReview(ctx) || ctx.side === 'supplier';
  const base = ctx.side === 'customer' ? '/app/changes' : `/app/customers/engagements/${ctx.id}/changes`;
  return (
    <div className="flex flex-col gap-3.5">
      {canRaise && (
        <div className="flex justify-end">
          <Btn variant="primary" icon={<Plus />} onClick={() => setRaising(r => !r)}>Raise a change</Btn>
        </div>
      )}
      {raising && <RaiseChange engagement={ctx.id} onDone={id => { setRaising(false); if (ctx.side === 'customer') navigate(`/app/changes/${id}`); else void data.reload(); }} />}
      <Loaded {...data} empty={d => d.length === 0 && 'No changes on this engagement.'}>
        {list => ctx.side === 'customer' ? <ChangeTable list={list} onOpen={id => navigate(`${base}/${id}`)} /> : (
          <div className="flex flex-col gap-3.5">{list.map(c => <ChangeView key={c.id} id={c.id} side="supplier" onChanged={data.reload} />)}</div>
        )}
      </Loaded>
    </div>
  );
}

function ChangeTable({ list, onOpen, showEngagement }: { list: ChangeRequest[]; onOpen: (id: string) => void; showEngagement?: boolean }) {
  return (
    <Panel pad={false}>
      <div className="overflow-x-auto">
        <table className="w-full text-[14px]">
          <thead><tr>{['Change', ...(showEngagement ? ['Engagement'] : []), 'Raised by', 'Cost impact', 'Status'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {list.map(c => (
              <tr key={c.id} className={trClick} onClick={() => onOpen(c.id)}>
                <td className={td}><b>{c.ref} · {c.title}</b>{c.retrospective && <span className="block text-[13px] text-gv-warn">Retrospective: work already done</span>}</td>
                {showEngagement && <td className={td}>{c.engagement?.ref} {c.engagement?.title}</td>}
                <td className={td}>{c.raised_side === 'rules' ? 'Detected by a rule' : cap(c.raised_side)}</td>
                <td className={td}>{money(c.cost_impact, c.engagement?.currency)}</td>
                <td className={td}><Chip tone={CHANGE_TONE[c.status]}>{CHANGE_LABEL[c.status]}</Chip></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function RaiseChange({ engagement, onDone }: { engagement: string; onDone: (id: string) => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [f, setF] = useState({ title: '', description: '', reason: '', retrospective: false });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    let id = '';
    const ok = await act.run(async () => { id = await raiseChange({ engagement, ...f }); }, 'Change drafted');
    if (ok) onDone(id);
  };
  return (
    <Panel>
      <form className="flex flex-col gap-3" onSubmit={e => void submit(e)}>
        <Field label="What should change"><input className={inputClass} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} required minLength={3} /></Field>
        <Field label="Details"><textarea className={cx(textareaClass, 'min-h-[72px]')} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} /></Field>
        <Field label="Why"><input className={inputClass} value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} /></Field>
        <Checkbox showLabel label="The work has already been done (needs one extra approval level)" checked={f.retrospective} onChange={v => setF({ ...f, retrospective: v })} />
        <ErrorLine error={act.error} />
        <div className="flex justify-end"><Btn type="submit" variant="primary" disabled={act.busy}>Draft the change</Btn></div>
      </form>
    </Panel>
  );
}

export function ChangesPage() {
  const ws = useWorkspace()!;
  const navigate = useNavigate();
  const [view, setView] = useState<'open' | 'all'>('open');
  const data = useLoad(() => listChanges(ws.workspace.id), [ws.workspace.id]);
  return (
    <>
      <PageHeader title="Changes" sub="Scope, cost and date changes. Each is assessed, answered by the supplier, approved by delegation of authority and signed before it changes the baseline." />
      <div className="mb-3"><Tabs id="chg-view" value={view} onChange={setView} items={[['open', 'Open'], ['all', 'All']]} /></div>
      <Loaded {...data} empty={d => d.length === 0 && 'No changes yet. Raise one from an engagement.'}>
        {list => <ChangeTable showEngagement list={view === 'all' ? list : list.filter(c => !['executed', 'rejected', 'withdrawn'].includes(c.status))} onOpen={id => navigate(`/app/changes/${id}`)} />}
      </Loaded>
    </>
  );
}

export function ChangeDetailPage() {
  const { id = '' } = useParams();
  return (
    <>
      <Link to="/app/changes" className="mb-2 inline-block text-[14px] text-gv-accent hover:underline">← All changes</Link>
      <ChangeView id={id} side="customer" />
    </>
  );
}

/** One change with its lines and the actions open to the viewer's side. */
export function ChangeView({ id, side, onChanged }: { id: string; side: 'customer' | 'supplier'; onChanged?: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(async () => {
    const c = await getChange(id);
    return { c, lines: await listChangeLines(id) };
  }, [id]);
  const [ask, setAsk] = useState<null | 'withdraw' | 'counter' | 'reject' | 'approval'>(null);
  const [effective, setEffective] = useState(new Date().toISOString().slice(0, 10));
  const after = (ok: boolean) => { if (ok) { setAsk(null); void data.reload(); onChanged?.(); } };
  const manager = ws.hasRole('org_admin', 'vendor_lead', 'engagement_owner', 'contract_manager');
  const signer = ws.hasRole('org_admin', 'vendor_lead', 'contract_manager', 'legal');
  return (
    <Loaded {...data}>
      {({ c, lines }) => {
        const current = lines.filter(l => l.counter_version === c.counter_version);
        const counter = c.supplier_response === 'counter_proposed' && c.counter_version > 0;
        const editable = ['draft', 'submitted', 'impact_assessment'].includes(c.status)
          && (side === 'customer' ? c.raised_side !== 'supplier' && !counter : c.raised_side === 'supplier' || counter);
        const cur = c.engagement?.currency ?? 'GBP';
        return (
          <div className="flex flex-col gap-3.5">
            {side === 'customer' ? (
              <PageHeader eyebrow={<Link to={`/app/engagements/${c.engagement_id}/changes`} className="hover:underline">{c.engagement?.ref} · {c.engagement?.title}</Link>}
                          title={`${c.ref} · ${c.title}`} aside={<Chip tone={CHANGE_TONE[c.status]}>{CHANGE_LABEL[c.status]}</Chip>} />
            ) : (
              <div className="flex flex-wrap items-center gap-2"><h2 className="flex-1 text-[15.5px] font-semibold">{c.ref} · {c.title}</h2><Chip tone={CHANGE_TONE[c.status]}>{CHANGE_LABEL[c.status]}</Chip></div>
            )}
            {c.raised_side === 'rules' && c.status === 'draft' && <Note tone="ai" icon="info">Detected by a rule ({c.detection_rule?.replace(/_/g, ' ')}). It stays a draft until a person checks and submits it.</Note>}
            <Panel>
              <KV rows={[
                ['Raised by', c.raised_side === 'rules' ? 'Detected by a rule' : cap(c.raised_side)],
                ['Why', c.reason || '—'],
                ['Details', c.description || '—'],
                ['Cost impact', money(c.cost_impact, cur)],
                ['Schedule impact', c.schedule_days ? `${c.schedule_days} business days` : 'None'],
                ...(c.retrospective ? [['Retrospective', 'Work already done: one extra approval level'] as [string, string]] : []),
                ...(c.response_due ? [['Supplier response due', fmtDate(c.response_due)] as [string, string]] : []),
                ...(c.supplier_response ? [['Supplier response', `${cap(c.supplier_response)}${c.supplier_response_note ? `: ${c.supplier_response_note}` : ''}`] as [string, string]] : []),
                ...(c.effective_date ? [['Effective from', fmtDate(c.effective_date)] as [string, string]] : []),
              ]} />
            </Panel>
            <ChangeLines change={c} lines={current} editable={editable} reload={data.reload} />
            {c.counter_version > 0 && <Note icon="info">This is counter-proposal {c.counter_version} of at most 3.</Note>}
            {side === 'customer' && signer && c.status === 'sent_for_signature' && (
              <DocuSignPanel tenant={c.tenant_id} changeId={c.id}
                             onSigned={doc => void act.run(() => executeChange(c.id, effective, doc), 'Change executed: the new SOW is the baseline').then(after)} />
            )}
            <Panel>
              <div className="flex flex-wrap justify-end gap-2">
                {side === 'customer' && manager && c.status === 'draft' && c.raised_side !== 'supplier' &&
                  <Btn variant="primary" onClick={() => void act.run(() => submitChange(c.id), 'Change submitted').then(after)}>Submit{c.raised_side === 'customer' ? ' to the supplier' : ''}</Btn>}
                {side === 'supplier' && c.status === 'draft' && c.raised_side === 'supplier' &&
                  <Btn variant="primary" onClick={() => void act.run(() => submitChange(c.id), 'Proposed to the customer').then(after)}>Propose to the customer</Btn>}
                {side === 'customer' && manager && c.status === 'impact_assessment' &&
                  <Btn onClick={() => void act.run(() => assessChange(c.id), 'Impact recalculated').then(after)}>Recalculate impact</Btn>}
                {side === 'customer' && manager && c.status === 'impact_assessment' && c.supplier_response !== 'rejected' &&
                  <Btn variant="primary" onClick={() => setAsk('approval')}>Ask for approval</Btn>}
                {side === 'supplier' && c.status === 'impact_assessment' && c.raised_side === 'customer' && (<>
                  <Btn variant="primary" onClick={() => void act.run(() => respondChange(c.id, 'accepted'), 'Change accepted').then(after)}>Accept</Btn>
                  {c.counter_version < 3 && <Btn onClick={() => setAsk('counter')}>Counter-propose</Btn>}
                  <Btn variant="danger" onClick={() => setAsk('reject')}>Reject</Btn>
                </>)}
                {side === 'customer' && signer && c.status === 'approved' && !c.signature_request_id &&
                  <Btn variant="primary" onClick={() => void act.run(() => sendChangeForSignature(c.id), 'Signature send is awaiting approval').then(after)}>Send for signature</Btn>}
                {side === 'customer' && c.status === 'approved' && c.signature_request_id && <Link to={`/app/approvals/${c.signature_request_id}`}><Btn>Signature approval</Btn></Link>}
                {side === 'customer' && c.approval_request_id && c.status === 'awaiting_approval' && <Link to={`/app/approvals/${c.approval_request_id}`}><Btn>Open the approval</Btn></Link>}
                {side === 'customer' && signer && c.status === 'sent_for_signature' && (
                  <span className="flex items-center gap-2">
                    <label htmlFor={`eff-${c.id}`} className="text-[14px] text-gv-fg2">Signed; effective from</label>
                    <input id={`eff-${c.id}`} type="date" className={cx(inputClass, 'w-auto')} value={effective} onChange={e => setEffective(e.target.value)} />
                    <Btn variant="primary" onClick={() => void act.run(() => executeChange(c.id, effective), 'Change executed: the new SOW is the baseline').then(after)}>Record signature and execute</Btn>
                  </span>
                )}
                {!['executed', 'rejected', 'withdrawn'].includes(c.status) && (side === 'customer' ? c.raised_side !== 'supplier' || ws.hasRole('org_admin') : c.raised_side === 'supplier') &&
                  <Btn variant="ghost-danger" onClick={() => setAsk('withdraw')}>Withdraw</Btn>}
              </div>
              {ask === 'withdraw' && <div className="mt-2"><ReasonForm label="Why withdraw this change?" cta="Withdraw" tone="danger" onCancel={() => setAsk(null)}
                onSubmit={r => act.run(() => withdrawChange(c.id, r), 'Change withdrawn').then(after)} /></div>}
              {ask === 'counter' && <div className="mt-2"><ReasonForm label="What do you propose instead? You can edit the lines after." cta="Counter-propose" onCancel={() => setAsk(null)}
                onSubmit={r => act.run(() => respondChange(c.id, 'counter_proposed', r), 'Counter-proposal started').then(after)} /></div>}
              {ask === 'reject' && <div className="mt-2"><ReasonForm label="Why reject this change?" cta="Reject" tone="danger" onCancel={() => setAsk(null)}
                onSubmit={r => act.run(() => respondChange(c.id, 'rejected', r), 'Change rejected').then(after)} /></div>}
              {ask === 'approval' && <div className="mt-2"><ReasonForm label="Change control note (CCN) text for the approver and the signed record" cta="Ask for approval"
                placeholder="CCN 4: extend the senior engineer by 15 days at the rate card rate" onCancel={() => setAsk(null)}
                onSubmit={r => act.run(() => requestChangeApproval(c.id, r), 'Sent for approval').then(after)} /></div>}
              <ErrorLine error={act.error} />
            </Panel>
          </div>
        );
      }}
    </Loaded>
  );
}

function ChangeLines({ change, lines, editable, reload }: { change: ChangeRequest; lines: ChangeLine[]; editable: boolean; reload: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const base = useBaseline(change.engagement_id);
  const blank = { action: 'add' as ChangeLine['action'], sow_line_id: '', title: '', line_type: 'deliverable', quantity: '', unit: 'day', rate: '', amount: '', schedule_days: '0' };
  const [f, setF] = useState(blank);
  const cur = change.engagement?.currency ?? 'GBP';
  const add = (e: FormEvent) => {
    e.preventDefault();
    const target = base.data?.lines.find(l => l.id === f.sow_line_id);
    void act.run(() => addChangeLine(change.id, {
      action: f.action, sow_line_id: f.action === 'add' ? null : f.sow_line_id || null, title: f.title || target?.title || 'Line',
      line_type: f.action === 'add' ? f.line_type : target?.line_type ?? 'deliverable',
      quantity: f.quantity ? Number(f.quantity) : null, unit: f.quantity ? f.unit : null, rate: f.rate ? Number(f.rate) : null,
      amount: f.amount ? Number(f.amount) : null, schedule_days: Number(f.schedule_days || 0), counter_version: change.counter_version,
    }), 'Line added').then(ok => { if (ok) { setF(blank); reload(); } });
  };
  return (
    <Panel pad={false}>
      <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">What changes</h2>
      {lines.length === 0 && <p className="px-3.5 pb-2 pt-1 text-gv-fg3">No lines yet. Add what is added, modified or removed.</p>}
      {lines.map(l => (
        <div key={l.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
          <span className="min-w-0 flex-1"><b>{cap(l.action)}: {l.title}</b>
            <span className="block text-[13px] text-gv-fg3">
              {l.amount != null ? money(l.amount, cur) : `${l.quantity ?? 0} ${l.unit ?? ''} × ${l.rate != null ? money(l.rate, cur) : 'rate card'}`}
              {l.schedule_days ? ` · ${l.schedule_days > 0 ? '+' : ''}${l.schedule_days} business days` : ''}
            </span>
          </span>
          <b>{l.rate == null && l.amount == null ? 'From the rate card' : money(changeLineCost(l), cur)}</b>
          {editable && <Btn size="sm" variant="ghost-danger" aria-label={`Remove ${l.title}`} icon={<Trash2 />} onClick={() => void act.run(() => removeChangeLine(l.id)).then(ok => { if (ok) reload(); })} />}
        </div>
      ))}
      {editable && (
        <form onSubmit={add} className="grid gap-2 border-t-[0.5px] border-gv-line px-3.5 py-3 md:grid-cols-4">
          <Field label="Action">
            <select className={inputClass} value={f.action} onChange={e => setF({ ...f, action: e.target.value as ChangeLine['action'] })}>
              <option value="add">Add</option><option value="modify">Modify</option><option value="remove">Remove</option>
            </select>
          </Field>
          {f.action === 'add' ? (<>
            <Field label="Title"><input className={inputClass} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field>
            <Field label="Type">
              <select className={inputClass} value={f.line_type} onChange={e => setF({ ...f, line_type: e.target.value })}>
                {['deliverable', 'milestone', 'service', 'role', 'capacity'].map(t => <option key={t} value={t}>{cap(t)}</option>)}
              </select>
            </Field>
          </>) : (
            <Field label="SOW line">
              <select className={inputClass} value={f.sow_line_id} onChange={e => setF({ ...f, sow_line_id: e.target.value })} required>
                <option value="">Choose…</option>
                {(base.data?.lines ?? []).map(l => <option key={l.id} value={l.id}>{l.ref} · {l.title}</option>)}
              </select>
            </Field>
          )}
          <Field label="Fixed amount"><input type="number" step="0.01" className={inputClass} value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} placeholder="or quantity × rate" /></Field>
          <Field label="Quantity"><input type="number" step="0.01" className={inputClass} value={f.quantity} onChange={e => setF({ ...f, quantity: e.target.value })} /></Field>
          <Field label="Unit"><select className={inputClass} value={f.unit} onChange={e => setF({ ...f, unit: e.target.value })}>{['day', 'hour', 'month', 'unit'].map(u => <option key={u}>{u}</option>)}</select></Field>
          <Field label="Rate"><input type="number" step="0.01" className={inputClass} value={f.rate} onChange={e => setF({ ...f, rate: e.target.value })} placeholder="blank = SOW rate" /></Field>
          <Field label="Schedule (business days)"><input type="number" className={inputClass} value={f.schedule_days} onChange={e => setF({ ...f, schedule_days: e.target.value })} /></Field>
          <div className="flex items-end justify-end md:col-span-4"><Btn type="submit" icon={<Plus />} disabled={act.busy}>Add line</Btn></div>
        </form>
      )}
      <ErrorLine error={act.error} />
    </Panel>
  );
}
