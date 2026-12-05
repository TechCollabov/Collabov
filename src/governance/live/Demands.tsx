import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Compass as CompassIcon, Plus, Send, Sparkles, Trash2 } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, KV, Note, PageHeader, Panel } from '../ui';
import { cx, inputClass, td, textareaClass, th } from '../lib';
import { fmtDate, money, useLoad, useMembers } from './api';
import {
  CATEGORY, DEMAND_STATUS, REQ_KIND, ROUTE, addRequirement, captureDemand, closeDemand, createDemand, deleteDemand, deleteRequirement,
  demandDuplicates, demandGaps, getDemand, listDemands, listRequirements, routeDemand, submitDemand, updateDemand, updateRequirement,
  type Brief, type Demand,
} from './intakeApi';
import { ErrorLine, Loaded, ReasonForm, useAction } from './parts';

/* P1.4 Conversational demand intake: describe a need in plain words, get an
 * editable brief. AI facts stay labelled until a person confirms them. */

const STATUS_TONE: Record<Demand['status'], 'neutral' | 'warn' | 'good' | 'bad'> = { draft: 'neutral', submitted: 'warn', open: 'good', rejected: 'bad', closed: 'neutral' };

export function budgetText(d: Pick<Demand, 'budget_mode' | 'budget_min' | 'budget_max' | 'budget_cap'>) {
  const base = d.budget_mode === 'unknown' ? 'Not known yet'
    : d.budget_mode === 'range' ? `${money(d.budget_min)}–${money(d.budget_max)}` : money(d.budget_max ?? d.budget_min);
  return d.budget_cap != null ? `${base} · cap ${money(d.budget_cap)}` : base;
}

export default function Demands() {
  const ws = useWorkspace()!;
  const list = useLoad(() => listDemands(ws.workspace.id), [ws.workspace.id]);
  const { name } = useMembers(ws.workspace.id);
  return (
    <>
      <PageHeader title="Demand" sub="IT needs raised in your organisation, from first description to a decision on how to source them."
                  aside={<Link to="/app/demands/new"><Btn variant="primary" icon={<Plus />}>Describe a need</Btn></Link>} />
      <Panel pad={false}>
        <Loaded {...list} empty={d => d.length === 0 && <>No demands yet. <Link className="underline" to="/app/demands/new">Describe a need</Link> in plain words and Collabov drafts the brief.</>}>
          {rows => (
            <div className="overflow-x-auto">
              <table className="w-full text-[14px]">
                <thead><tr><th className={th}>Ref</th><th className={th}>Need</th><th className={th}>Budget</th><th className={th}>Need by</th><th className={th}>Status</th></tr></thead>
                <tbody>
                  {rows.map(d => (
                    <tr key={d.id} className="cursor-pointer hover:bg-gv-sunk">
                      <td className={td}><Link to={`/app/demands/${d.id}`} className="font-semibold text-gv-accent hover:underline">{d.ref}</Link></td>
                      <td className={td}><b>{d.title || 'Untitled draft'}</b><span className="block text-[13px] text-gv-fg3">{d.business_unit ?? 'No business unit'} · {d.category ? CATEGORY[d.category] : 'No category'} · {name(d.requested_by)}</span></td>
                      <td className={td}>{budgetText(d)}</td>
                      <td className={td}>{fmtDate(d.need_by)}</td>
                      <td className={td}><Chip tone={STATUS_TONE[d.status]}>{DEMAND_STATUS[d.status]}</Chip>{d.route && <span className="ml-1 text-[13px] text-gv-fg3">→ {ROUTE[d.route]}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Loaded>
      </Panel>
    </>
  );
}

/** /app/demands/new — the conversation, with the brief filling in beside it. */
export function NewDemand() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const navigate = useNavigate();
  const [messages, setMessages] = useState<{ role: 'user' | 'assistant'; text: string }[]>([]);
  const [text, setText] = useState('');
  const [brief, setBrief] = useState<Brief | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    const next = [...messages, { role: 'user' as const, text: text.trim() }];
    setMessages(next); setText(''); setBusy(true); setNote('');
    const r = await captureDemand(tenant, next);
    setBusy(false);
    if (!r || r.fallback || !r.brief) {
      setNote(r?.message ?? 'AI is delayed; you can continue manually.');
      return;
    }
    if (r.brief.out_of_scope) {
      setMessages([...next, { role: 'assistant', text: 'Collabov release 1 covers IT services only, so this is not something I can raise as a demand.' }]);
      setBrief(null);
      return;
    }
    setBrief(r.brief);
    if (r.brief.next_question) setMessages([...next, { role: 'assistant', text: r.brief.next_question }]);
  };

  const save = async (manual: boolean) => {
    setBusy(true); setError('');
    try {
      const b = manual ? null : brief;
      const d = await createDemand(tenant, {
        title: b?.title ?? (messages[0]?.text.slice(0, 120) || ''), business_unit: b?.business_unit ?? null, need_by: b?.need_by ?? null,
        category: b?.category ?? null, budget_mode: b?.budget_mode ?? 'unknown', budget_min: b?.budget_min ?? null, budget_max: b?.budget_max ?? null,
        description: messages.filter(m => m.role === 'user').map(m => m.text).join('\n\n'), conversation: messages,
      });
      for (const r of b?.requirements ?? []) {
        await addRequirement(tenant, d.id, { kind: r.kind, text: r.text, hard: r.hard, source: r.stated ? 'user_stated' : 'ai_inferred' });
      }
      navigate(`/app/demands/${d.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the brief');
    } finally { setBusy(false); }
  };

  return (
    <>
      <PageHeader eyebrow="Demand" title="Describe a need" sub="Say what you need in your own words. Collabov asks only questions that change the next step, and labels what it inferred." />
      <div className="grid gap-3.5 xl:grid-cols-[minmax(0,1fr)_420px]">
        <Panel>
          <div className="mb-3 flex max-h-[420px] min-h-[160px] flex-col gap-2 overflow-y-auto" aria-live="polite">
            {messages.length === 0 && <p className="text-gv-fg3">For example: “We need a service desk for the Leeds office from March, UK-based staff, budget around £40,000 to £60,000 a year.”</p>}
            {messages.map((m, i) => (
              <div key={i} className={cx('max-w-[85%] rounded-2xl px-3 py-2 text-[14.5px]', m.role === 'user' ? 'self-end bg-gv-accent text-gv-accent-ink' : 'self-start bg-gv-sunk')}>{m.text}</div>
            ))}
            {busy && <p className="text-[13px] text-gv-fg3">Drafting…</p>}
          </div>
          <form onSubmit={e => void send(e)} className="flex gap-2">
            <label htmlFor="intake-msg" className="sr-only">Your message</label>
            <input id="intake-msg" className={inputClass} value={text} onChange={e => setText(e.target.value)} placeholder="Describe the need…" />
            <Btn type="submit" variant="primary" icon={<Send />} disabled={busy || !text.trim()}>Send</Btn>
          </form>
          {note && <Note tone="warn" className="mt-3">{note}</Note>}
        </Panel>
        <Panel>
          <h2 className="mb-2 flex items-center gap-2 text-[15.5px] font-semibold"><Sparkles className="h-4 w-4 text-gv-ai" aria-hidden /> Draft brief</h2>
          {brief ? (
            <>
              <KV rows={[
                ['Title', brief.title ?? '—'], ['Business unit', brief.business_unit ?? '—'], ['Need by', fmtDate(brief.need_by)],
                ['Category', brief.category ? CATEGORY[brief.category] : '—'],
                ['Budget', budgetText({ budget_mode: brief.budget_mode, budget_min: brief.budget_min, budget_max: brief.budget_max, budget_cap: null })],
              ]} />
              {brief.requirements.length > 0 && (
                <ul className="mt-3 flex flex-col gap-1.5 text-[14px]">
                  {brief.requirements.map((r, i) => (
                    <li key={i} className="flex flex-wrap items-center gap-1.5">
                      <Chip dot={false}>{REQ_KIND[r.kind]}</Chip>{r.hard && <Chip tone="warn" dot={false}>Must</Chip>}
                      <span>{r.text}</span>{!r.stated && <Chip tone="ai" dot={false}>AI-drafted</Chip>}
                    </li>
                  ))}
                </ul>
              )}
              <Note tone="ai" className="mt-3">Nothing is saved until you choose to. You can edit everything on the next screen.</Note>
            </>
          ) : <p className="text-gv-fg3">The brief fills in as you talk. Collabov never invents a budget, date or supplier fact.</p>}
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Btn disabled={busy || messages.length === 0} onClick={() => void save(true)}>Fill in the form myself</Btn>
            <Btn variant="primary" disabled={busy || !brief} onClick={() => void save(false)}>Save draft brief</Btn>
          </div>
          <ErrorLine error={error} />
        </Panel>
      </div>
    </>
  );
}

/** /app/demands/:id — edit the brief, confirm AI facts, submit, route. */
export function DemandDetail() {
  const { id = '' } = useParams();
  const ws = useWorkspace()!;
  const navigate = useNavigate();
  const { toast } = useShell();
  const act = useAction(toast);
  const { name } = useMembers(ws.workspace.id);
  const data = useLoad(async () => {
    const [d, reqs, gaps, dups] = await Promise.all([getDemand(id), listRequirements(id), demandGaps(id), demandDuplicates(id)]);
    return { d, reqs, gaps, dups };
  }, [id]);
  const [edit, setEdit] = useState<Partial<Demand> | null>(null);
  const [req, setReq] = useState({ kind: 'functional', text: '', hard: false });
  const [closing, setClosing] = useState(false);
  const reload = () => { void data.reload(); };

  return (
    <>
      <Link to="/app/demands" className="mb-2 inline-block text-[14px] text-gv-accent hover:underline">← All demands</Link>
      <Loaded {...data}>
        {({ d, reqs, gaps, dups }) => {
          const mine = d.requested_by === ws.userId || ws.hasRole('org_admin', 'vendor_lead', 'procurement');
          const editable = mine && (d.status === 'draft' || d.status === 'open' || d.status === 'submitted');
          const f = edit ?? d;
          const set = (k: keyof Demand, v: unknown) => setEdit({ ...f, [k]: v });
          const blocks = (what: string) => gaps.filter(g => g.blocks === what);
          return (
            <div className="flex flex-col gap-3.5">
              <PageHeader eyebrow={`${d.ref} · raised by ${name(d.requested_by)}`} title={d.title || 'Untitled draft'}
                          aside={<Chip tone={STATUS_TONE[d.status]}>{DEMAND_STATUS[d.status]}</Chip>} />
              {d.status === 'draft' && <Note>Draft kept until {fmtDate(d.draft_expires_on)}. Any change keeps it another 30 days.</Note>}
              {d.status === 'rejected' && <Note tone="bad">Not approved: {d.decision_note}</Note>}
              {dups.length > 0 && (
                <Note tone="warn" icon="warn">
                  Already open in the same category and business unit: {dups.map((x, i) => (
                    <span key={x.id}>{i > 0 && ', '}<Link className="font-semibold underline" to={x.kind === 'demand' ? `/app/demands/${x.id}` : `/app/engagements/${x.id}`}>{x.ref} {x.title}</Link> ({name(x.owner)})</span>
                  ))}. Talk to them before raising a second request.
                </Note>
              )}
              <div className="grid gap-3.5 xl:grid-cols-[minmax(0,1fr)_380px]">
                <Panel>
                  <form className="grid gap-3 md:grid-cols-2" onSubmit={e => { e.preventDefault(); if (edit) void act.run(() => updateDemand(d.id, edit), 'Saved').then(ok => { if (ok) { setEdit(null); reload(); } }); }}>
                    <Field label="Title"><input className={inputClass} value={f.title ?? ''} disabled={!editable} onChange={e => set('title', e.target.value)} /></Field>
                    <Field label="Business unit"><input className={inputClass} value={f.business_unit ?? ''} disabled={!editable} onChange={e => set('business_unit', e.target.value)} /></Field>
                    <Field label="Need by"><input type="date" className={inputClass} value={f.need_by ?? ''} disabled={!editable} onChange={e => set('need_by', e.target.value || null)} /></Field>
                    <Field label="Category">
                      <select className={inputClass} value={f.category ?? ''} disabled={!editable} onChange={e => set('category', e.target.value || null)}>
                        <option value="">Choose…</option>
                        {Object.entries(CATEGORY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                      </select>
                    </Field>
                    <Field label="Budget">
                      <select className={inputClass} value={f.budget_mode} disabled={!editable} onChange={e => set('budget_mode', e.target.value)}>
                        <option value="unknown">Not known yet</option><option value="fixed">A figure</option><option value="range">A range</option>
                      </select>
                    </Field>
                    {f.budget_mode !== 'unknown' && (
                      <div className="grid grid-cols-2 gap-2">
                        <Field label={f.budget_mode === 'range' ? 'From (£)' : 'Amount (£)'}><input type="number" min={0} className={inputClass} value={f.budget_min ?? ''} disabled={!editable} onChange={e => set('budget_min', e.target.value === '' ? null : Number(e.target.value))} /></Field>
                        {f.budget_mode === 'range' && <Field label="To (£)"><input type="number" min={0} className={inputClass} value={f.budget_max ?? ''} disabled={!editable} onChange={e => set('budget_max', e.target.value === '' ? null : Number(e.target.value))} /></Field>}
                      </div>
                    )}
                    <Field label="Budget cap (£), needed before award"><input type="number" min={0} className={inputClass} value={f.budget_cap ?? ''} disabled={!editable} onChange={e => set('budget_cap', e.target.value === '' ? null : Number(e.target.value))} /></Field>
                    <div className="md:col-span-2"><Field label="Description"><textarea className={textareaClass} rows={3} value={f.description ?? ''} disabled={!editable} onChange={e => set('description', e.target.value)} /></Field></div>
                    {edit && <div className="flex justify-end gap-2 md:col-span-2"><Btn onClick={() => setEdit(null)}>Cancel</Btn><Btn type="submit" variant="primary">Save</Btn></div>}
                  </form>
                  {d.status !== 'draft' && edit && (edit.budget_min !== d.budget_min || edit.budget_max !== d.budget_max || edit.budget_cap !== d.budget_cap) && d.approval_request_id && (
                    <Note tone="warn" className="mt-2">Changing the budget voids the budget approval. You will need to submit again.</Note>
                  )}
                </Panel>
                <div className="flex flex-col gap-3.5">
                  <Panel>
                    <h2 className="mb-2 text-[15.5px] font-semibold">Next steps</h2>
                    {gaps.length > 0 && (
                      <ul className="mb-3 flex flex-col gap-1 text-[14px]">
                        {gaps.map(g => <li key={g.field}><span className="text-gv-bad">Missing {g.field.replace(/_/g, ' ')}</span> <span className="text-gv-fg3">blocks {g.blocks}</span></li>)}
                      </ul>
                    )}
                    {d.status === 'draft' && mine && (
                      <Btn variant="primary" className="w-full justify-center" disabled={blocks('submit').length > 0 || !!edit}
                           onClick={() => void act.run(async () => { const s = await submitDemand(d.id); toast(s === 'open' ? 'Opened. No budget approval needed until you set a budget.' : 'Sent for budget approval'); }).then(reload)}>
                        Submit{d.budget_mode !== 'unknown' ? ' for budget approval' : ''}
                      </Btn>
                    )}
                    {d.status === 'submitted' && <Note tone="warn">Waiting for budget approval. <Link className="underline" to="/app/approvals">Approvals</Link></Note>}
                    {!['rejected', 'closed'].includes(d.status) && (
                      <div className="mt-3 flex flex-col gap-2">
                        <p className="text-[13.5px] text-gv-fg3">Route {d.route ? `(now: ${ROUTE[d.route]})` : ''}. A budget is not needed to compare options or look for suppliers.</p>
                        <Btn icon={<CompassIcon />} onClick={() => void act.run(() => routeDemand(d.id, 'compass')).then(ok => { if (ok) navigate(`/app/compass?demand=${d.id}`); })}>Compare delivery options</Btn>
                        <Btn onClick={() => void act.run(() => routeDemand(d.id, 'discovery')).then(ok => { if (ok) navigate('/app/directory'); })}>Look for suppliers</Btn>
                        <Btn onClick={() => void act.run(() => routeDemand(d.id, 'byov')).then(ok => { if (ok) navigate('/app/suppliers/new'); })}>Use a supplier we already have</Btn>
                        <Btn disabled title="Formal RFx arrives in Phase 2">RFx (Phase 2)</Btn>
                      </div>
                    )}
                    {mine && !['rejected', 'closed'].includes(d.status) && (
                      closing
                        ? <ReasonForm label="Why close it?" cta="Close demand" tone="danger" onSubmit={async r => { await act.run(() => closeDemand(d.id, r), 'Closed'); setClosing(false); reload(); }} onCancel={() => setClosing(false)} />
                        : <div className="mt-3 flex justify-between">
                            <button type="button" className="text-[14px] text-gv-fg3 hover:underline" onClick={() => setClosing(true)}>Close this demand</button>
                            {d.status === 'draft' && <button type="button" className="text-[14px] text-gv-bad hover:underline" onClick={() => void act.run(() => deleteDemand(d.id), 'Draft deleted').then(ok => { if (ok) navigate('/app/demands'); })}>Delete draft</button>}
                          </div>
                    )}
                    <ErrorLine error={act.error} />
                  </Panel>
                  <Panel><KV rows={[['Budget', budgetText(d)], ['Budget approved', d.budget_approved ? 'Yes' : 'No'], ['Submitted', fmtDate(d.submitted_at)]]} /></Panel>
                </div>
              </div>
              <Panel pad={false}>
                <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Requirements</h2>
                {reqs.length === 0 && <p className="px-3.5 pb-2 pt-1 text-gv-fg3">No requirements yet.</p>}
                {reqs.map(r => (
                  <div key={r.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5">
                    <Chip dot={false}>{REQ_KIND[r.kind]}</Chip>
                    <Chip tone={r.hard ? 'warn' : 'neutral'} dot={false}>{r.hard ? 'Must' : 'Nice to have'}</Chip>
                    <span className="min-w-0 flex-1">{r.text}</span>
                    {r.source === 'ai_inferred' && !r.confirmed && <Chip tone="ai" dot={false}>AI-drafted · not confirmed</Chip>}
                    {r.source === 'ai_inferred' && r.confirmed && <Chip tone="good" dot={false}>AI-drafted · confirmed</Chip>}
                    {editable && r.source === 'ai_inferred' && !r.confirmed && <Btn size="sm" onClick={() => void act.run(() => updateRequirement(r.id, { confirmed: true }), 'Confirmed').then(reload)}>Confirm</Btn>}
                    {editable && <button type="button" aria-label={`Remove ${r.text}`} className="text-gv-fg3 hover:text-gv-bad" onClick={() => void act.run(() => deleteRequirement(r.id)).then(reload)}><Trash2 className="h-4 w-4" /></button>}
                  </div>
                ))}
                {editable && (
                  <form className="flex flex-wrap items-end gap-2 px-3.5 py-3" onSubmit={e => { e.preventDefault(); void act.run(() => addRequirement(d.tenant_id, d.id, req), 'Added').then(ok => { if (ok) { setReq({ ...req, text: '' }); reload(); } }); }}>
                    <Field label="Kind"><select className={inputClass} value={req.kind} onChange={e => setReq({ ...req, kind: e.target.value })}>{Object.entries(REQ_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
                    <div className="min-w-[240px] flex-1"><Field label="Requirement"><input className={inputClass} required minLength={2} value={req.text} onChange={e => setReq({ ...req, text: e.target.value })} /></Field></div>
                    <Checkbox showLabel checked={req.hard} label="Must have" onChange={v => setReq({ ...req, hard: v })} />
                    <Btn type="submit">Add</Btn>
                  </form>
                )}
              </Panel>
            </div>
          );
        }}
      </Loaded>
    </>
  );
}
