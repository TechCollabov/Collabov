import { useState, type FormEvent } from 'react';
import { Link2, MessageSquare, Plus } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, Note, Panel } from '../ui';
import { cx, inputClass, textareaClass } from '../lib';
import { importDocument } from '../contracts/api';
import { fmtDate, useLoad, useMembers, type Member } from './api';
import { LINE_TYPE, cap, listSowLines, listSowVersions, type SowLine } from './suppliersApi';
import {
  ACCEPTANCE_LABEL, ACCEPTANCE_TONE, EVIDENCE_TYPE, REVIEW_LABEL, REVIEW_TONE, WORK_STATUS, WORK_TONE,
  addComment, addEvidence, addInternalNote, listInternalNotes, type InternalNote, addWorkItem, bulkComplete, cancelEvidenceRequest, confirmDeemed, decideAcceptance, evidenceStale, listAcceptance,
  listComments, listEvidence, listEvidenceRequests, listWorkItems, markConflict, moveWorkItem, relinkEvidence, requestEvidence, resolveConflict,
  reviewEvidence, submitAcceptance, updateWorkItem, withdrawAcceptance,
  type Evidence, type Side, type WorkItem,
} from './deliveryApi';
import { ErrorLine, Loaded, MemberSelect, ReasonForm, useAction } from './parts';

/** What a delivery tab needs to know about the engagement and the viewer. */
export interface EngCtx {
  id: string;            // engagement id
  tenant: string;        // the customer organisation (owner of the records)
  side: Side;            // which side the viewer is on
  participating: boolean; // the supplier works in Collabov on this engagement
  ownerUser?: string | null;
  deemedDays?: number | null;
  deemedConfirmedAt?: string | null;
}

/** Customer reviewers: engagement owner, engagement owners, vendor leads, contract managers, admins. */
export function useCanReview(ctx: EngCtx) {
  const ws = useWorkspace()!;
  return ctx.side === 'customer' && (ctx.ownerUser === ws.userId || ws.hasRole('org_admin', 'vendor_lead', 'engagement_owner', 'contract_manager'));
}

/** The approved SOW's lines (the baseline). */
export function useBaseline(engagement: string) {
  return useLoad(async () => {
    const versions = await listSowVersions(engagement);
    const current = versions.find(v => v.status === 'approved') ?? null;
    return { current, lines: current ? await listSowLines(current.id) : [] };
  }, [engagement]);
}

const lineName = (lines: SowLine[], id: string | null) => {
  const l = lines.find(x => x.id === id);
  return l ? `${l.ref} · ${l.title}` : null;
};

/* ------------------------------------ Work ------------------------------------ */

export function WorkTab({ ctx }: { ctx: EngCtx }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(() => listWorkItems(ctx.id), [ctx.id]);
  const base = useBaseline(ctx.id);
  const { members, name } = useMembers(ws.workspace.id);
  const canReview = useCanReview(ctx);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const lines = base.data?.lines ?? [];
  const reload = () => { void data.reload(); };
  const who = (w: WorkItem) => (w.owner_user ? (members.some(m => m.user_id === w.owner_user) ? name(w.owner_user) : w.owner_side === 'supplier' ? 'Supplier team' : 'Customer team') : w.owner_side === 'supplier' ? 'Supplier (unassigned)' : 'Unassigned');
  const isOwnerSide = (w: WorkItem) => w.owner_user === ws.userId || w.owner_side === ctx.side || (ctx.side === 'customer' && (w.entered_by_customer || !ctx.participating));
  const move = (w: WorkItem, to: Parameters<typeof moveWorkItem>[1], reason?: string, due?: string) =>
    act.run(() => moveWorkItem(w.id, to, reason, due), `${w.ref}: ${WORK_STATUS[to === 'completed' && w.evidence_required ? 'evidence_due' : to]}`).then(ok => { if (ok) reload(); return ok; });

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-[14px] text-gv-fg2">Work status, evidence review and acceptance are separate. Completed work is accepted only through the acceptance cycle.</p>
        {picked.length > 0 && <Btn onClick={() => void act.run(async () => { const n = await bulkComplete(picked); toast(`${n} completed`); setPicked([]); }).then(reload)}>Complete {picked.length} selected</Btn>}
        <Btn variant="primary" icon={<Plus />} onClick={() => setAdding(a => !a)}>Add work item</Btn>
      </div>
      {adding && <WorkForm ctx={ctx} lines={lines} onDone={() => { setAdding(false); reload(); }} />}
      {ctx.side === 'customer' && !ctx.participating && <Note icon="info">The supplier does not use Collabov on this engagement. You can record work on its behalf; it is tagged “entered by customer”.</Note>}
      <ErrorLine error={act.error} />
      <Loaded {...data} empty={l => l.length === 0 && 'No work items yet. Add the tasks, deliverables and milestones being worked on.'}>
        {items => (
          <Panel pad={false}>
            {items.map(w => (
              <div key={w.id} className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
                <div className="flex flex-wrap items-start gap-2">
                  {w.status === 'in_progress' && !w.evidence_required && isOwnerSide(w)
                    ? <Checkbox checked={picked.includes(w.id)} label={`Select ${w.ref}`} onChange={v => setPicked(p => v ? [...p, w.id] : p.filter(x => x !== w.id))} />
                    : <span className="w-5" />}
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setOpen(open === w.id ? null : w.id)}>
                    <b className="block">{w.ref} · {w.title}</b>
                    <span className="block text-[13.5px] text-gv-fg3">
                      {who(w)}{w.due_date ? ` · due ${fmtDate(w.due_date)}` : ''}{w.sow_line_id ? ` · ${lineName(lines, w.sow_line_id) ?? 'linked line'}` : ''}
                      {w.evidence_required ? ' · evidence needed' : ''}{w.jira_key ? ` · Jira ${w.jira_key}${w.jira_status ? ` (${w.jira_status})` : ''}` : ''}
                    </span>
                  </button>
                  {w.entered_by_customer && <Chip tone="neutral" dot={false}>Entered by customer</Chip>}
                  {w.priority !== 'medium' && <Chip tone={w.priority === 'low' ? 'neutral' : 'warn'} dot={false}>{cap(w.priority)}</Chip>}
                  <Chip tone={WORK_TONE[w.status]}>{WORK_STATUS[w.status]}</Chip>
                </div>
                {w.status === 'blocked' && w.blocked_reason && <p className="ml-7 mt-1 text-[14px] text-gv-bad">Blocked: {w.blocked_reason}</p>}
                {w.status === 'rejected_corrective' && <p className="ml-7 mt-1 text-[14px] text-gv-bad">Corrective action due {fmtDate(w.corrective_due)}: {w.rejection_reason}</p>}
                {open === w.id && <WorkDetail w={w} ctx={ctx} canReview={canReview} ownerSide={isOwnerSide(w)} move={move} onChanged={reload} members={members} />}
              </div>
            ))}
          </Panel>
        )}
      </Loaded>
    </div>
  );
}

function WorkForm({ ctx, lines, onDone }: { ctx: EngCtx; lines: SowLine[]; onDone: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const { members } = useMembers(ws.workspace.id);
  const act = useAction(toast);
  const [f, setF] = useState({ title: '', description: '', owner: '', due: '', priority: 'medium', line: '', evidence: false });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.title.trim().length < 2) { act.setError('Give the work item a title.'); return; }
    void act.run(() => addWorkItem(ctx.tenant, ctx.id, {
      title: f.title.trim(), description: f.description.trim(), owner_user: f.owner || null, due_date: f.due || null, priority: f.priority,
      sow_line_id: f.line || null, evidence_required: f.evidence,
    }), 'Work item added').then(ok => { if (ok) onDone(); });
  };
  return (
    <Panel>
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
        <div className="md:col-span-2"><Field label="Title"><input className={inputClass} value={f.title} maxLength={200} onChange={e => setF({ ...f, title: e.target.value })} /></Field></div>
        <Field label="Owner"><MemberSelect members={members} value={f.owner} onChange={v => setF({ ...f, owner: v })} allowNone={ctx.side === 'customer' ? 'Supplier (unassigned)' : 'Unassigned'} /></Field>
        <Field label="Due"><input type="date" className={inputClass} value={f.due} onChange={e => setF({ ...f, due: e.target.value })} /></Field>
        <Field label="Linked SOW line">
          <select className={inputClass} value={f.line} onChange={e => setF({ ...f, line: e.target.value })}>
            <option value="">None</option>{lines.map(l => <option key={l.id} value={l.id}>{l.ref} · {l.title} ({LINE_TYPE[l.line_type]})</option>)}
          </select>
        </Field>
        <Field label="Priority">
          <select className={inputClass} value={f.priority} onChange={e => setF({ ...f, priority: e.target.value })}>
            {['low', 'medium', 'high', 'critical'].map(p => <option key={p} value={p}>{cap(p)}</option>)}
          </select>
        </Field>
        <div className="md:col-span-2"><Field label="Description"><textarea className={textareaClass} rows={2} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} /></Field></div>
        <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-2">
          <Checkbox showLabel checked={f.evidence} onChange={v => setF({ ...f, evidence: v })} label="Needs evidence before it is complete (always on for deliverables and milestones)" />
          <span className="flex gap-2"><Btn onClick={onDone}>Cancel</Btn><Btn type="submit" variant="primary" disabled={act.busy}>Add</Btn></span>
        </div>
      </form>
      <ErrorLine error={act.error} />
    </Panel>
  );
}

function WorkDetail({ w, ctx, canReview, ownerSide, move, onChanged, members }: {
  w: WorkItem; ctx: EngCtx; canReview: boolean; ownerSide: boolean; members: Member[];
  move: (w: WorkItem, to: Parameters<typeof moveWorkItem>[1], reason?: string, due?: string) => Promise<boolean>; onChanged: () => void;
}) {
  const { toast } = useShell();
  const act = useAction(toast);
  const comments = useLoad(() => listComments(w.id), [w.id]);
  const [ask, setAsk] = useState<'block' | 'reject' | null>(null);
  const [due, setDue] = useState('');
  const [comment, setComment] = useState('');
  const [jira, setJira] = useState(w.jira_key ?? '');
  return (
    <div className="ml-7 mt-2 flex flex-col gap-2.5 rounded-xl bg-gv-sunk p-3">
      {w.description && <p className="text-[14px] text-gv-fg2">{w.description}</p>}
      <div className="flex flex-wrap gap-2">
        {ownerSide && w.status === 'planned' && <Btn size="sm" variant="primary" onClick={() => void move(w, 'in_progress')}>Start</Btn>}
        {ownerSide && w.status === 'in_progress' && <Btn size="sm" variant="primary" onClick={() => void move(w, 'completed')}>{w.evidence_required ? 'Done: ask for evidence review' : 'Mark complete'}</Btn>}
        {ownerSide && w.status === 'in_progress' && <Btn size="sm" onClick={() => setAsk('block')}>Blocked…</Btn>}
        {ownerSide && (w.status === 'blocked' || w.status === 'rejected_corrective') && <Btn size="sm" variant="primary" onClick={() => void move(w, 'in_progress')}>{w.status === 'blocked' ? 'Unblock' : 'Restart work'}</Btn>}
        {canReview && (w.status === 'review_required' || w.status === 'completed') && <Btn size="sm" variant="danger" onClick={() => setAsk('reject')}>Reject: corrective action…</Btn>}
        {ownerSide && w.status !== 'accepted' && (
          <MemberSelect members={members} value={members.some(m => m.user_id === w.owner_user) ? w.owner_user ?? '' : ''} label="Owner" allowNone="Change owner…"
                        onChange={v => v && void act.run(() => updateWorkItem(w.id, { owner_user: v }), 'Owner changed').then(ok => { if (ok) onChanged(); })} />
        )}
      </div>
      {w.status === 'evidence_due' && <Note icon="info">Submit evidence in the Evidence tab, linked to {w.ref}. A customer reviewer then accepts it.</Note>}
      {ask === 'block' && <ReasonForm label="What is blocking the work? The customer's engagement owner is told." cta="Mark blocked" onCancel={() => setAsk(null)}
                                      onSubmit={async r => { if (await move(w, 'blocked', r)) setAsk(null); }} />}
      {ask === 'reject' && (
        <div className="flex flex-col gap-2">
          <Field label="Corrective action due"><input type="date" className={inputClass} value={due} onChange={e => setDue(e.target.value)} /></Field>
          <ReasonForm label="Why is the work rejected?" cta="Reject" tone="danger" onCancel={() => setAsk(null)}
                      onSubmit={async r => { if (!due) throw new Error('Set the corrective action due date.'); if (await move(w, 'rejected_corrective', r, due)) setAsk(null); }} />
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Jira issue (optional; Done in Jira changes nothing here)"><input className={inputClass} value={jira} onChange={e => setJira(e.target.value)} placeholder="OPS-42" /></Field>
        <Btn size="sm" icon={<Link2 />} onClick={() => void act.run(() => updateWorkItem(w.id, { jira_key: jira.trim() || null }), 'Saved').then(ok => { if (ok) onChanged(); })}>Save link</Btn>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="flex items-center gap-1.5 text-[13.5px] font-semibold text-gv-fg2"><MessageSquare className="h-4 w-4" aria-hidden />Comments</span>
        <Loaded {...comments}>
          {cs => <>{cs.map(c => <p key={c.id} className="text-[14px]"><b>{c.author_side === ctx.side ? 'You / your team' : c.author_side === 'supplier' ? 'Supplier' : 'Customer'}</b> · <span className="text-gv-fg3">{fmtDate(c.created_at)}</span><br />{c.body}</p>)}</>}
        </Loaded>
        <form className="flex gap-2" onSubmit={e => { e.preventDefault(); if (comment.trim()) void act.run(() => addComment(w.id, comment.trim())).then(ok => { if (ok) { setComment(''); void comments.reload(); } }); }}>
          <input className={inputClass} value={comment} onChange={e => setComment(e.target.value)} placeholder="Add a comment" aria-label="Comment" />
          <Btn type="submit" size="sm">Post</Btn>
        </form>
      </div>
      <ErrorLine error={act.error} />
    </div>
  );
}

/* ---------------------------------- Evidence ---------------------------------- */

export function EvidenceTab({ ctx }: { ctx: EngCtx }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const canReview = useCanReview(ctx);
  const data = useLoad(async () => {
    const [evidence, requests, items] = await Promise.all([listEvidence(ctx.id), listEvidenceRequests(ctx.id), listWorkItems(ctx.id)]);
    return { evidence, requests, items };
  }, [ctx.id]);
  const base = useBaseline(ctx.id);
  const lines = base.data?.lines ?? [];
  const [mode, setMode] = useState<'submit' | 'request' | null>(null);
  const [forRequest, setForRequest] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<{ id: string; decision: 'insufficient' | 'rejected' } | null>(null);
  const [conflictOf, setConflictOf] = useState<string | null>(null);
  const [resolving, setResolving] = useState<string | null>(null);
  const [relinking, setRelinking] = useState<string | null>(null);
  const reload = () => { void data.reload(); };
  const linkText = (e: Evidence, items: WorkItem[]) => [lineName(lines, e.sow_line_id), items.find(i => i.id === e.work_item_id)?.ref].filter(Boolean).join(' · ') || 'Request';

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="min-w-0 flex-1 text-[14px] text-gv-fg2">Evidence backs every claim of delivery. Its review status is separate from work status and from acceptance.</p>
        {ctx.side === 'customer' && canReview && <Btn onClick={() => setMode(m => m === 'request' ? null : 'request')}>Request evidence</Btn>}
        <Btn variant="primary" icon={<Plus />} onClick={() => { setForRequest(null); setMode(m => m === 'submit' ? null : 'submit'); }}>Submit evidence</Btn>
      </div>
      <ErrorLine error={act.error} />
      <Loaded {...data}>
        {({ evidence, requests, items }) => (
          <>
            {mode === 'request' && <RequestForm ctx={ctx} lines={lines} items={items} onDone={() => { setMode(null); reload(); }} />}
            {mode === 'submit' && <EvidenceForm ctx={ctx} tenantForFiles={ws.workspace.id} lines={lines} items={items} requestId={forRequest} requests={requests}
                                                onDone={() => { setMode(null); setForRequest(null); reload(); }} />}
            {requests.filter(r => r.status === 'open').length > 0 && (
              <Panel pad={false}>
                <h3 className="px-3.5 pt-3 text-[15px] font-semibold">Requested evidence</h3>
                {requests.filter(r => r.status === 'open').map(r => (
                  <div key={r.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                    <span className="min-w-0 flex-1"><b>{r.description}</b><span className="block text-[13.5px] text-gv-fg3">{EVIDENCE_TYPE[r.evidence_type] ?? r.evidence_type} · due {fmtDate(r.due_date)}</span></span>
                    <Btn size="sm" variant="primary" onClick={() => { setForRequest(r.id); setMode('submit'); }}>Provide</Btn>
                    {canReview && <Btn size="sm" variant="ghost" onClick={() => void act.run(() => cancelEvidenceRequest(r.id), 'Request cancelled').then(reload)}>Cancel</Btn>}
                  </div>
                ))}
              </Panel>
            )}
            {evidence.length === 0 ? <Note>No evidence yet.</Note> : (
              <Panel pad={false}>
                {evidence.map(e => (
                  <div key={e.id} className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
                    <div className="flex flex-wrap items-start gap-2">
                      <span className="min-w-0 flex-1">
                        <b className="block">{e.title}</b>
                        <span className="block text-[13.5px] text-gv-fg3">
                          {EVIDENCE_TYPE[e.evidence_type] ?? e.evidence_type} · {e.source}{e.source_ref ? ` ${e.source_ref}` : ''} · {e.submitted_side === ctx.side ? 'your side' : e.submitted_side} · {fmtDate(e.captured_at)} · {linkText(e, items)}
                          {e.visibility === 'internal' ? ' · internal' : ''}{e.file_hash ? ` · sha256 ${e.file_hash.slice(0, 10)}…` : ''}
                        </span>
                      </span>
                      {e.inaccessible && <Chip tone="warn" dot={false}>Source no longer accessible</Chip>}
                      {evidenceStale(e) && <Chip tone="warn" dot={false}>Stale</Chip>}
                      {e.conflicting && <Chip tone="bad" dot={false}>Conflicting</Chip>}
                      <Chip tone={REVIEW_TONE[e.review_status]}>{REVIEW_LABEL[e.review_status]}</Chip>
                    </div>
                    {e.review_note && <p className="mt-1 text-[14px] text-gv-fg2">{e.review_note}</p>}
                    {canReview && (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {e.review_status === 'submitted' && !e.conflicting && <Btn size="sm" variant="primary" onClick={() => void act.run(() => reviewEvidence(e.id, 'accepted', null), 'Accepted as evidence').then(reload)}>Accept as evidence</Btn>}
                        {e.review_status === 'submitted' && <Btn size="sm" onClick={() => setReviewing({ id: e.id, decision: 'insufficient' })}>Insufficient…</Btn>}
                        {e.review_status === 'submitted' && <Btn size="sm" variant="danger" onClick={() => setReviewing({ id: e.id, decision: 'rejected' })}>Reject…</Btn>}
                        {!e.conflicting && e.review_status !== 'rejected' && <Btn size="sm" variant="ghost" onClick={() => setConflictOf(conflictOf === e.id ? null : e.id)}>Conflicts with…</Btn>}
                        {e.conflicting && <Btn size="sm" onClick={() => setResolving(e.id)}>This one is valid…</Btn>}
                        <Btn size="sm" variant="ghost" onClick={() => setRelinking(relinking === e.id ? null : e.id)}>Relink…</Btn>
                      </div>
                    )}
                    {reviewing?.id === e.id && <div className="mt-2"><ReasonForm label={reviewing.decision === 'insufficient' ? 'What is missing?' : 'Why is it rejected?'} cta="Save review" tone="danger"
                      onCancel={() => setReviewing(null)} onSubmit={async n => { await reviewEvidence(e.id, reviewing.decision, n); toast('Review saved'); setReviewing(null); reload(); }} /></div>}
                    {resolving === e.id && <div className="mt-2"><ReasonForm label="Why is this source the valid one? The other is marked rejected." cta="Resolve conflict"
                      onCancel={() => setResolving(null)} onSubmit={async n => { await resolveConflict(e.id, n); toast('Conflict resolved'); setResolving(null); reload(); }} /></div>}
                    {conflictOf === e.id && (
                      <div className="mt-2 flex flex-wrap items-end gap-2">
                        <Field label="Conflicts with">
                          <select className={inputClass} defaultValue="" onChange={ev => ev.target.value && void act.run(() => markConflict(e.id, ev.target.value), 'Marked as conflicting').then(() => { setConflictOf(null); reload(); })}>
                            <option value="">Choose evidence…</option>{evidence.filter(x => x.id !== e.id).map(x => <option key={x.id} value={x.id}>{x.title}</option>)}
                          </select>
                        </Field>
                      </div>
                    )}
                    {relinking === e.id && <RelinkForm e={e} lines={lines} items={items} onDone={() => { setRelinking(null); reload(); }} />}
                  </div>
                ))}
              </Panel>
            )}
          </>
        )}
      </Loaded>
    </div>
  );
}

function RelinkForm({ e, lines, items, onDone }: { e: Evidence; lines: SowLine[]; items: WorkItem[]; onDone: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [line, setLine] = useState(e.sow_line_id ?? '');
  const [item, setItem] = useState(e.work_item_id ?? '');
  return (
    <div className="mt-2 grid gap-2 rounded-xl bg-gv-sunk p-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
      <Field label="SOW line"><select className={inputClass} value={line} onChange={x => setLine(x.target.value)}><option value="">None</option>{lines.map(l => <option key={l.id} value={l.id}>{l.ref} · {l.title}</option>)}</select></Field>
      <Field label="Work item"><select className={inputClass} value={item} onChange={x => setItem(x.target.value)}><option value="">None</option>{items.map(i => <option key={i.id} value={i.id}>{i.ref} · {i.title}</option>)}</select></Field>
      <Btn variant="primary" onClick={() => void act.run(() => relinkEvidence(e.id, line || null, item || null, 'Relinked by reviewer'), 'Relinked; the old link is kept in history').then(ok => { if (ok) onDone(); })}>Relink</Btn>
      <ErrorLine error={act.error} />
    </div>
  );
}

function RequestForm({ ctx, lines, items, onDone }: { ctx: EngCtx; lines: SowLine[]; items: WorkItem[]; onDone: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [f, setF] = useState({ description: '', type: 'document', due: '', line: '', item: '' });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.description.trim().length < 3 || !f.due) { act.setError('Say what evidence you need and by when.'); return; }
    void act.run(() => requestEvidence(ctx.tenant, ctx.id, { description: f.description.trim(), evidence_type: f.type, due_date: f.due, sow_line_id: f.line || null, work_item_id: f.item || null }),
      'Evidence requested').then(ok => { if (ok) onDone(); });
  };
  return (
    <Panel>
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
        <div className="md:col-span-2"><Field label="What evidence do you need?"><input className={inputClass} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} /></Field></div>
        <Field label="Type"><select className={inputClass} value={f.type} onChange={e => setF({ ...f, type: e.target.value })}>{Object.entries(EVIDENCE_TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Due"><input type="date" className={inputClass} value={f.due} onChange={e => setF({ ...f, due: e.target.value })} /></Field>
        <Field label="Against SOW line"><select className={inputClass} value={f.line} onChange={e => setF({ ...f, line: e.target.value })}><option value="">None</option>{lines.map(l => <option key={l.id} value={l.id}>{l.ref} · {l.title}</option>)}</select></Field>
        <Field label="Or work item"><select className={inputClass} value={f.item} onChange={e => setF({ ...f, item: e.target.value })}><option value="">None</option>{items.map(i => <option key={i.id} value={i.id}>{i.ref} · {i.title}</option>)}</select></Field>
        <div className="flex justify-end gap-2 md:col-span-2"><Btn onClick={onDone}>Cancel</Btn><Btn type="submit" variant="primary" disabled={act.busy}>Request</Btn></div>
      </form>
      <ErrorLine error={act.error} />
    </Panel>
  );
}

function EvidenceForm({ ctx, tenantForFiles, lines, items, requestId, requests, onDone }: {
  ctx: EngCtx; tenantForFiles: string; lines: SowLine[]; items: WorkItem[]; requestId: string | null; requests: { id: string; description: string }[]; onDone: () => void;
}) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [f, setF] = useState({ title: '', type: 'document', source: 'upload', ref: '', line: '', item: '', request: requestId ?? '', internal: false, note: '', from: '', to: '' });
  const [file, setFile] = useState<File | null>(null);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (f.title.trim().length < 2) { act.setError('Give the evidence a title.'); return; }
    if (!f.line && !f.item && !f.request) { act.setError('Link it to a SOW line, work item or request.'); return; }
    if (f.source === 'jira' && !f.ref.trim()) { act.setError('Enter the Jira issue key.'); return; }
    void act.run(async () => {
      let documentId: string | null = null;
      if (f.source === 'upload' && file) {
        const doc = await importDocument({ tenant: tenantForFiles, agreementId: null, file, docType: 'other', signed: false });
        if (doc.scan && doc.scan.status !== 'clean') throw new Error(`The file did not pass the checks${doc.scan.detail ? `: ${doc.scan.detail}` : ''}.`);
        documentId = doc.id;
      }
      await addEvidence(ctx.tenant, ctx.id, {
        title: f.title.trim(), evidence_type: f.type, source: f.source, source_ref: f.ref.trim() || null, document_id: documentId,
        sow_line_id: f.line || null, work_item_id: f.item || null, request_id: f.request || null, note: f.note.trim(),
        visibility: ctx.side === 'customer' && f.internal ? 'internal' : 'shared', period_start: f.from || null, period_end: f.to || null,
      });
    }, 'Evidence submitted').then(ok => { if (ok) onDone(); });
  };
  return (
    <Panel>
      <form onSubmit={submit} className="grid gap-3 md:grid-cols-2">
        <div className="md:col-span-2"><Field label="Title"><input className={inputClass} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field></div>
        <Field label="Type"><select className={inputClass} value={f.type} onChange={e => setF({ ...f, type: e.target.value })}>{Object.entries(EVIDENCE_TYPE).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Source">
          <select className={inputClass} value={f.source} onChange={e => setF({ ...f, source: e.target.value })}>
            <option value="upload">File upload</option><option value="jira">Jira issue</option><option value="native">Recorded here</option>
          </select>
        </Field>
        {f.source === 'upload' && <div className="md:col-span-2"><Field label="File (PDF, Word, Excel, CSV or image)"><input type="file" className="text-[14px]" onChange={e => setFile(e.target.files?.[0] ?? null)} /></Field></div>}
        {f.source === 'jira' && <Field label="Jira issue key"><input className={inputClass} value={f.ref} onChange={e => setF({ ...f, ref: e.target.value })} placeholder="OPS-42" /></Field>}
        <Field label="SOW line"><select className={inputClass} value={f.line} onChange={e => setF({ ...f, line: e.target.value })}><option value="">None</option>{lines.map(l => <option key={l.id} value={l.id}>{l.ref} · {l.title}</option>)}</select></Field>
        <Field label="Work item"><select className={inputClass} value={f.item} onChange={e => setF({ ...f, item: e.target.value })}><option value="">None</option>{items.map(i => <option key={i.id} value={i.id}>{i.ref} · {i.title}</option>)}</select></Field>
        <Field label="Answers request"><select className={inputClass} value={f.request} onChange={e => setF({ ...f, request: e.target.value })}><option value="">None</option>{requests.map(r => <option key={r.id} value={r.id}>{r.description}</option>)}</select></Field>
        <Field label="Covers period from (optional)"><input type="date" className={inputClass} value={f.from} onChange={e => setF({ ...f, from: e.target.value })} /></Field>
        <Field label="to"><input type="date" className={inputClass} value={f.to} onChange={e => setF({ ...f, to: e.target.value })} /></Field>
        <div className="md:col-span-2"><Field label="Note"><textarea className={textareaClass} rows={2} value={f.note} onChange={e => setF({ ...f, note: e.target.value })} /></Field></div>
        <div className="flex flex-wrap items-center justify-between gap-2 md:col-span-2">
          {ctx.side === 'customer' ? <Checkbox showLabel checked={f.internal} onChange={v => setF({ ...f, internal: v })} label="Internal (the supplier does not see it)" /> : <span className="text-[13.5px] text-gv-fg3">Shared with the customer.</span>}
          <span className="flex gap-2"><Btn onClick={onDone}>Cancel</Btn><Btn type="submit" variant="primary" disabled={act.busy}>{act.busy ? 'Submitting…' : 'Submit'}</Btn></span>
        </div>
      </form>
      <ErrorLine error={act.error} />
    </Panel>
  );
}

/* --------------------------------- Acceptance --------------------------------- */

export function AcceptanceTab({ ctx, onChanged }: { ctx: EngCtx; onChanged?: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const canReview = useCanReview(ctx);
  const base = useBaseline(ctx.id);
  const subs = useLoad(() => listAcceptance(ctx.id), [ctx.id]);
  const subIds = (subs.data ?? []).map(x => x.id).join(',');
  const notes = useLoad(() => (ctx.side === 'customer' && subIds ? listInternalNotes(subIds.split(',')) : Promise.resolve([] as InternalNote[])), [ctx.side, subIds]);
  const [deciding, setDeciding] = useState<{ id: string; decision: 'conditionally_accepted' | 'rejected' } | null>(null);
  const [cond, setCond] = useState({ text: '', due: '', internal: '' });
  const [days, setDays] = useState(String(ctx.deemedDays ?? 10));
  const canSubmit = ctx.side === 'supplier' || (ctx.side === 'customer' && canReview && !ctx.participating);
  const canConfirm = ctx.side === 'customer' && ws.hasRole('contract_manager', 'legal', 'org_admin');
  const reload = () => { void subs.reload(); void notes.reload(); };
  return (
    <div className="flex flex-col gap-3">
      <Note icon="info" tone={ctx.deemedConfirmedAt ? 'accent' : 'neutral'}>
        {ctx.deemedConfirmedAt
          ? <>Deemed acceptance applies: a submission not decided within {ctx.deemedDays} business days is deemed accepted. Warnings go out 3 and 1 business days before.</>
          : <>No deemed-acceptance clause is confirmed, so nothing is ever deemed accepted.</>}
        {canConfirm && (
          <span className="mt-2 flex flex-wrap items-center gap-2">
            <input aria-label="Business days" className={cx(inputClass, 'w-24')} type="number" min={1} max={90} value={days} onChange={e => setDays(e.target.value)} />
            <Btn size="sm" onClick={() => void act.run(() => confirmDeemed(ctx.id, Number(days) || null), 'Clause confirmed').then(ok => { if (ok) onChanged?.(); })}>Confirm the contract's clause</Btn>
            {ctx.deemedConfirmedAt && <Btn size="sm" variant="ghost" onClick={() => void act.run(() => confirmDeemed(ctx.id, null), 'Clause removed').then(ok => { if (ok) onChanged?.(); })}>Remove</Btn>}
          </span>
        )}
      </Note>
      <ErrorLine error={act.error} />
      <Loaded data={base.data && subs.data ? { lines: base.data.lines.filter(l => l.line_type === 'deliverable' || l.line_type === 'milestone'), list: subs.data } : null}
              error={base.error || subs.error} reload={() => { void base.reload(); reload(); }}
              empty={d => d.lines.length === 0 && 'The approved SOW has no deliverables or milestones to accept.'}>
        {({ lines, list }) => (
          <Panel pad={false}>
            {lines.map(l => {
              const mine = list.filter(s => s.sow_line_id === l.id);
              const latest = mine[0];
              const done = latest && ['accepted', 'conditionally_accepted', 'deemed'].includes(latest.status);
              return (
                <div key={l.id} className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
                  <div className="flex flex-wrap items-start gap-2">
                    <span className="min-w-0 flex-1">
                      <b className="block">{l.ref} · {l.title}</b>
                      <span className="block text-[13.5px] text-gv-fg2">Criteria: {l.acceptance_criteria}</span>
                    </span>
                    {latest ? <Chip tone={ACCEPTANCE_TONE[latest.status]}>{ACCEPTANCE_LABEL[latest.status]}{latest.cycle > 1 ? ` · cycle ${latest.cycle}` : ''}</Chip> : <Chip tone="neutral">Not submitted</Chip>}
                  </div>
                  {latest?.status === 'submitted' && latest.deemed_on && <p className="mt-1 text-[13.5px] text-gv-warn">Deemed accepted on {fmtDate(latest.deemed_on)} unless decided.</p>}
                  {latest?.decision_note && <p className="mt-1 text-[14px] text-gv-fg2">{latest.decision_note}{latest.conditions ? ` · Conditions: ${latest.conditions} (by ${fmtDate(latest.condition_due)})` : ''}{latest.status === 'rejected' && latest.condition_due ? ` · Resubmit by ${fmtDate(latest.condition_due)}` : ''}</p>}
                  {latest && (notes.data ?? []).filter(n => n.submission_id === latest.id).map(n => (
                    <p key={n.id} className="mt-1 rounded-lg bg-gv-sunk px-2 py-1 text-[13.5px] text-gv-fg2"><b>Internal note</b> (not shared with the supplier): {n.note}</p>
                  ))}
                  {latest?.issue_exception_id && <p className="mt-1 text-[14px] text-gv-bad">Rejected more than three times: an Issue was raised.</p>}
                  <div className="mt-2 flex flex-wrap gap-2">
                    {canSubmit && !done && latest?.status !== 'submitted' && <Btn size="sm" variant="primary" onClick={() => void act.run(() => submitAcceptance(l.id, null), 'Submitted for acceptance').then(reload)}>Submit for acceptance</Btn>}
                    {latest?.status === 'submitted' && latest.submitted_side === ctx.side && <Btn size="sm" variant="ghost" onClick={() => void act.run(() => withdrawAcceptance(latest.id), 'Withdrawn').then(reload)}>Withdraw</Btn>}
                    {canReview && latest?.status === 'submitted' && (
                      <>
                        <Btn size="sm" variant="primary" onClick={() => void act.run(() => decideAcceptance(latest.id, 'accepted', null), 'Accepted').then(reload)}>Accept</Btn>
                        {l.allow_conditional !== false && <Btn size="sm" onClick={() => setDeciding({ id: latest.id, decision: 'conditionally_accepted' })}>Accept with conditions…</Btn>}
                        <Btn size="sm" variant="danger" onClick={() => setDeciding({ id: latest.id, decision: 'rejected' })}>Reject…</Btn>
                      </>
                    )}
                  </div>
                  {deciding && latest && deciding.id === latest.id && (
                    <div className="mt-2 flex flex-col gap-2">
                      {deciding.decision === 'conditionally_accepted' && (
                        <div className="grid gap-2 md:grid-cols-[1fr_170px]">
                          <Field label="Conditions"><input className={inputClass} value={cond.text} onChange={e => setCond({ ...cond, text: e.target.value })} /></Field>
                          <Field label="Due"><input type="date" className={inputClass} value={cond.due} onChange={e => setCond({ ...cond, due: e.target.value })} /></Field>
                        </div>
                      )}
                      {deciding.decision === 'rejected' && (
                        <div className="w-full md:w-[220px]"><Field label="Resubmit by (shared with the supplier)"><input type="date" className={inputClass} value={cond.due} onChange={e => setCond({ ...cond, due: e.target.value })} /></Field></div>
                      )}
                      <Field label="Internal note (optional, never shared with the supplier)">
                        <textarea className={cx(textareaClass, 'min-h-[64px]')} value={cond.internal} onChange={e => setCond({ ...cond, internal: e.target.value })} />
                      </Field>
                      <ReasonForm label="Reasons (shared with the supplier)" cta={deciding.decision === 'rejected' ? 'Reject' : 'Accept with conditions'} tone={deciding.decision === 'rejected' ? 'danger' : 'primary'}
                                  onCancel={() => setDeciding(null)}
                                  onSubmit={async r => {
                                    await decideAcceptance(latest.id, deciding.decision, r, deciding.decision === 'rejected' ? null : cond.text || null, cond.due || null);
                                    if (cond.internal.trim()) await addInternalNote(latest.id, cond.internal.trim());
                                    toast('Decision recorded'); setDeciding(null); setCond({ text: '', due: '', internal: '' }); reload();
                                  }} />
                    </div>
                  )}
                  {mine.length > 1 && <p className="mt-1 text-[13px] text-gv-fg3">History: {mine.slice(1).map(s => `cycle ${s.cycle} ${ACCEPTANCE_LABEL[s.status].toLowerCase()}`).join(' · ')}</p>}
                </div>
              );
            })}
          </Panel>
        )}
      </Loaded>
      {ctx.side === 'customer' && ctx.participating && <p className="text-[13.5px] text-gv-fg3">The supplier submits deliverables for acceptance. Owner: {ctx.ownerUser ? 'the engagement owner' : 'vendor leads'}.</p>}
    </div>
  );
}
