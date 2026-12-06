import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Plus, Send } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, KV, LargeScreenOnly, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass, td, textareaClass, th, trClick } from '../lib';
import { fmtDate, fmtDateTime, money, useLoad, useMembers } from './api';
import { listSuppliers } from './suppliersApi';
import { listDemands } from './intakeApi';
import { importDocument } from '../contracts/api';
import { ErrorLine, Loaded, ReasonForm, useAction } from './parts';
import {
  RFX_KIND, RFX_STATUS, RFX_TONE,
  addNegotiationRound, answerClarification, approveRfxAnswer, askRfxQuestion, cancelSourcing, closeSubmissions, commercialComparison,
  confirmProposalPrice, createSourcingEvent, declareCoi, draftAwardLetters, evaluationResults, fmtDeadline, getSourcing, inviteParticipant,
  issueAmendment, listAmendments, listAwardLetters, listClarifications, listCriteria, listEvaluators, listNegotiation, listParticipants,
  listProposals, listQuestions, listScores, listSourcing, markAwardFailed, moderateScore, moderationNeeded, myClarifications, myLetters, myRfx,
  proposalPrecheck, recommendAward, recordProposal, reopenSubmissions, requestClarification, requestRfxPublish, requestShortlist,
  rfxQuestionsFor, sendAwardLetters, setEvaluationPlan, setEvaluators, submitProposal, submitScores, updateSourcingEvent, withdrawParticipant,
  type Criterion, type Evaluator, type Participant, type PricingItem, type Proposal, type RfxDocument, type RfxKind, type SourcingEvent,
} from './lifecycleApi';

/** <input type="datetime-local"> value (local time) to ISO, and back. */
const toLocalInput = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);
const lines = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean);

export function SourcingPage() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const navigate = useNavigate();
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(() => listSourcing(tenant), [tenant]);
  const demands = useLoad(() => listDemands(tenant), [tenant]);
  const can = ws.hasRole('org_admin', 'procurement', 'vendor_lead');
  const [f, setF] = useState<{ demand: string; kind: RfxKind; title: string } | null>(null);
  return (
    <>
      <PageHeader title="Sourcing" sub="RFIs, RFPs and RFQs: a document drafted from the confirmed requirements, a fixed evaluation plan, and an award decided by people."
                  aside={can && <Btn variant="primary" icon={<Plus />} onClick={() => setF(x => x ? null : { demand: '', kind: 'rfp', title: '' })}>New sourcing event</Btn>} />
      {f && (
        <Panel className="mb-3.5">
          <form className="grid gap-3 md:grid-cols-3" onSubmit={e => { e.preventDefault(); let id = ''; void act.run(async () => { id = await createSourcingEvent(tenant, f.demand || null, f.kind, f.title); }, 'Sourcing event drafted').then(ok => { if (ok) navigate(`/app/sourcing/${id}`); }); }}>
            <Field label="From a demand (recommended)">
              <select className={inputClass} value={f.demand} onChange={e => { const d = (demands.data ?? []).find(x => x.id === e.target.value); setF({ ...f, demand: e.target.value, title: f.title || (d?.title ?? '') }); }}>
                <option value="">No demand</option>{(demands.data ?? []).filter(d => d.status === 'open' || d.status === 'submitted').map(d => <option key={d.id} value={d.id}>{d.ref} · {d.title}</option>)}
              </select>
            </Field>
            <Field label="Kind"><select className={inputClass} value={f.kind} onChange={e => setF({ ...f, kind: e.target.value as RfxKind })}><option value="rfi">RFI: information</option><option value="rfp">RFP: proposal</option><option value="rfq">RFQ: quotation</option></select></Field>
            <Field label="Title"><input className={inputClass} required minLength={3} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field>
            <div className="md:col-span-3"><ErrorLine error={act.error} /></div>
            <div className="flex justify-end gap-2 md:col-span-3"><Btn onClick={() => setF(null)}>Cancel</Btn><Btn type="submit" variant="primary">Draft</Btn></div>
          </form>
        </Panel>
      )}
      <Loaded {...data} empty={d => d.length === 0 && 'No sourcing events yet.'}>
        {list => (
          <Panel pad={false}>
            <table className="w-full text-[14px]">
              <thead><tr>{['Event', 'Kind', 'Deadline', 'Status'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>{list.map(e => (
                <tr key={e.id} className={trClick} onClick={() => navigate(`/app/sourcing/${e.id}`)}>
                  <td className={td}><b>{e.ref} · {e.title}</b></td>
                  <td className={td}>{RFX_KIND[e.kind]}</td>
                  <td className={td}>{fmtDeadline(e.deadline, e.time_zone)}</td>
                  <td className={td}><Chip tone={RFX_TONE[e.status]}>{RFX_STATUS[e.status]}</Chip></td>
                </tr>
              ))}</tbody>
            </table>
          </Panel>
        )}
      </Loaded>
    </>
  );
}

type STab = 'overview' | 'document' | 'suppliers' | 'questions' | 'proposals' | 'evaluation' | 'award';

export function SourcingDetailPage() {
  const { id = '', tab = 'overview' } = useParams();
  const navigate = useNavigate();
  const data = useLoad(async () => {
    const ev = await getSourcing(id);
    const [criteria, evaluators, participants] = await Promise.all([listCriteria(id), listEvaluators(id), listParticipants(id)]);
    return { ev, criteria, evaluators, participants };
  }, [id]);
  return (
    <>
      <Link to="/app/sourcing" className="mb-2 inline-block text-[14px] text-gv-accent hover:underline">← All sourcing</Link>
      <Loaded {...data}>
        {ctx => (
          <>
            <PageHeader eyebrow={`${RFX_KIND[ctx.ev.kind]} · deadline ${fmtDeadline(ctx.ev.deadline, ctx.ev.time_zone)}`} title={`${ctx.ev.ref} · ${ctx.ev.title}`}
                        aside={<Chip tone={RFX_TONE[ctx.ev.status]}>{RFX_STATUS[ctx.ev.status]}</Chip>} />
            <div className="mb-3.5 overflow-x-auto">
              <Tabs id="rfx-tab" value={tab as STab} onChange={t => navigate(`/app/sourcing/${id}/${t === 'overview' ? '' : t}`)}
                    items={[['overview', 'Overview'], ['document', 'Document'], ['suppliers', 'Suppliers'], ['questions', 'Q&A'], ['proposals', 'Proposals'], ['evaluation', 'Evaluation'], ['award', 'Award']]} />
            </div>
            {tab === 'overview' && <Overview {...ctx} reload={data.reload} />}
            {tab === 'document' && <DocumentTab ev={ctx.ev} reload={data.reload} />}
            {tab === 'suppliers' && <SuppliersTab ev={ctx.ev} participants={ctx.participants} reload={data.reload} />}
            {tab === 'questions' && <QuestionsTab ev={ctx.ev} participants={ctx.participants} />}
            {tab === 'proposals' && <ProposalsTab ev={ctx.ev} participants={ctx.participants} />}
            {tab === 'evaluation' && <LargeScreenOnly what="score proposals"><EvaluationTab {...ctx} reload={data.reload} /></LargeScreenOnly>}
            {tab === 'award' && <AwardTab {...ctx} reload={data.reload} />}
          </>
        )}
      </Loaded>
    </>
  );
}

interface Ctx { ev: SourcingEvent; criteria: Criterion[]; evaluators: Evaluator[]; participants: Participant[]; reload: () => void }

function Overview({ ev, criteria, evaluators, participants, reload }: Ctx) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const [ask, setAsk] = useState<null | 'reopen' | 'cancel'>(null);
  const [deadline, setDeadline] = useState('');
  const can = ws.hasRole('org_admin', 'procurement', 'vendor_lead');
  const weights = criteria.reduce((s, c) => s + Number(c.weight), 0);
  const invited = participants.filter(p => p.status !== 'excluded');
  const checks: [string, boolean][] = [
    ['Deadline at least a day away', !!ev.deadline && new Date(ev.deadline).getTime() > Date.now() + 86_400_000],
    ['Evaluation plan with weights totalling 100', criteria.length > 0 && Math.round(weights) === 100],
    ['At least one evaluator', evaluators.some(v => !v.removed)],
    ['At least one supplier invited', invited.length > 0],
  ];
  const done = (ok: boolean) => { if (ok) { setAsk(null); reload(); } };
  return (
    <div className="flex flex-col gap-3.5">
      <Panel>
        <KV rows={[
          ['Status', RFX_STATUS[ev.status]], ['Deadline', `${fmtDeadline(ev.deadline, ev.time_zone)}`], ['Document version', `v${ev.doc_version}${ev.ai_drafted ? ' (drafted from the demand)' : ''}`],
          ['Term', `${ev.term_months} months`], ['Responses', ev.response_state ? ev.response_state.replace('_', ' ') : '—'],
          ['Suppliers', `${invited.length} invited, ${participants.filter(p => p.status === 'excluded').length} excluded`],
          ...(ev.cancel_reason ? [['Cancelled', ev.cancel_reason] as [string, string]] : []),
          ...(ev.award_reason ? [['Award', `${participants.find(p => p.id === ev.award_participant_id)?.supplier?.name ?? ''} · ${money(ev.award_value)} · ${ev.award_reason}`] as [string, string]] : []),
        ]} />
        {ev.status === 'draft' && (
          <ul className="mt-3 flex flex-col gap-1 text-[14px]">{checks.map(([l, ok]) => <li key={l}><Chip tone={ok ? 'good' : 'warn'}>{ok ? 'Ready' : 'To do'}</Chip> {l}</li>)}</ul>
        )}
        {can && (
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            {ev.status === 'draft' && <Btn variant="primary" icon={<Send />} disabled={!checks.every(c => c[1])} onClick={() => void act.run(() => requestRfxPublish(ev.id), 'Publication awaiting approval').then(done)}>Ask to publish</Btn>}
            {ev.status === 'pending_publish' && ev.approval_request_id && <Link to={`/app/approvals/${ev.approval_request_id}`}><Btn>Open the approval</Btn></Link>}
            {ev.status === 'published' && <Btn onClick={() => void act.run(async () => { const r = await closeSubmissions(ev.id); toast(r === 'none' ? 'No responses: reopen or cancel' : r === 'single' ? 'One response: continuing needs approval' : 'Submissions closed'); }).then(done)}>Close submissions</Btn>}
            {['closed', 'published'].includes(ev.status) && <Btn onClick={() => { setDeadline(''); setAsk('reopen'); }}>Reopen submissions</Btn>}
            {!['awarded', 'cancelled'].includes(ev.status) && <Btn variant="danger" onClick={() => setAsk('cancel')}>Cancel</Btn>}
          </div>
        )}
        {ev.response_state === 'single' && <Note tone="warn" icon="warn" className="mt-3">Only one supplier responded. Continuing needs approval, which has been requested.</Note>}
        {ask === 'reopen' && (
          <div className="mt-3 flex flex-col gap-2">
            <Field label="New deadline"><input type="datetime-local" className={inputClass} value={deadline} onChange={e => setDeadline(e.target.value)} /></Field>
            <ReasonForm label="Reason (sent to every invited supplier)" cta="Reopen" onCancel={() => setAsk(null)} onSubmit={r => act.run(() => reopenSubmissions(ev.id, fromLocalInput(deadline)!, r), 'Submissions reopened').then(done)} />
          </div>
        )}
        {ask === 'cancel' && <div className="mt-3"><ReasonForm label="Reason (sent to every invited supplier)" cta="Cancel event" tone="danger" onCancel={() => setAsk(null)} onSubmit={r => act.run(() => cancelSourcing(ev.id, r), 'Event cancelled').then(done)} /></div>}
        <ErrorLine error={act.error} />
      </Panel>
    </div>
  );
}

function DocumentTab({ ev, reload }: { ev: SourcingEvent; reload: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const amendments = useLoad(() => listAmendments(ev.id), [ev.id]);
  const can = ws.hasRole('org_admin', 'procurement', 'vendor_lead');
  const draft = ev.status === 'draft';
  const [doc, setDoc] = useState<RfxDocument>(ev.document);
  const [meta, setMeta] = useState({ title: ev.title, kind: ev.kind, deadline: toLocalInput(ev.deadline), tz: ev.time_zone, term: String(ev.term_months), hours: String(ev.hours_per_day) });
  const [summary, setSummary] = useState('');
  const editable = can && ['draft', 'published'].includes(ev.status);
  const save = (e: FormEvent) => {
    e.preventDefault();
    const clean: RfxDocument = { ...doc, questions: doc.questions.filter(q => q.text.trim()).map((q, i) => ({ ...q, id: q.id || `q${i + 1}` })), pricing_schedule: doc.pricing_schedule.filter(p => p.item.trim()) };
    if (draft) {
      void act.run(() => updateSourcingEvent(ev.id, { title: meta.title, kind: meta.kind, document: clean, deadline: fromLocalInput(meta.deadline), timeZone: meta.tz, termMonths: Number(meta.term), hoursPerDay: Number(meta.hours) }), 'Saved').then(ok => { if (ok) reload(); });
    } else {
      const newDeadline = fromLocalInput(meta.deadline);
      void act.run(async () => {
        const d = await issueAmendment(ev.id, summary, clean, newDeadline !== ev.deadline ? newDeadline : null);
        toast(`Amendment issued; deadline ${fmtDeadline(d, ev.time_zone)}`);
      }).then(ok => { if (ok) { setSummary(''); reload(); void amendments.reload(); } });
    }
  };
  return (
    <form className="flex flex-col gap-3.5" onSubmit={save}>
      {!draft && <Note icon="info">The document is published. Changes go out as an amendment to every invited supplier; within 3 business days of the deadline the deadline moves out to give them time.</Note>}
      <Panel>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Title"><input className={inputClass} disabled={!draft || !can} value={meta.title} onChange={e => setMeta({ ...meta, title: e.target.value })} /></Field>
          <Field label="Kind"><select className={inputClass} disabled={!draft || !can} value={meta.kind} onChange={e => setMeta({ ...meta, kind: e.target.value as RfxKind })}><option value="rfi">RFI</option><option value="rfp">RFP</option><option value="rfq">RFQ</option></select></Field>
          <Field label={`Deadline (${meta.tz})`}><input type="datetime-local" className={inputClass} disabled={!editable} value={meta.deadline} onChange={e => setMeta({ ...meta, deadline: e.target.value })} /></Field>
          <Field label="Time zone"><input className={inputClass} disabled={!draft || !can} value={meta.tz} onChange={e => setMeta({ ...meta, tz: e.target.value })} /></Field>
          <Field label="Term (months)"><input type="number" min={1} max={120} className={inputClass} disabled={!draft || !can} value={meta.term} onChange={e => setMeta({ ...meta, term: e.target.value })} /></Field>
          <Field label="Hours per day (for hourly rates)"><input type="number" min={1} max={24} step="0.5" className={inputClass} disabled={!draft || !can} value={meta.hours} onChange={e => setMeta({ ...meta, hours: e.target.value })} /></Field>
        </div>
      </Panel>
      <Panel>
        <h2 className="mb-2 text-[15.5px] font-semibold">Sections</h2>
        {doc.sections.map((s, i) => (
          <div key={i} className="mb-3 flex flex-col gap-1.5">
            <input className={cx(inputClass, 'font-semibold')} disabled={!editable} value={s.title} onChange={e => setDoc({ ...doc, sections: doc.sections.map((x, j) => j === i ? { ...x, title: e.target.value } : x) })} />
            <textarea className={cx(textareaClass, 'min-h-[88px]')} disabled={!editable} value={s.body} onChange={e => setDoc({ ...doc, sections: doc.sections.map((x, j) => j === i ? { ...x, body: e.target.value } : x) })} />
          </div>
        ))}
        {editable && <Btn size="sm" icon={<Plus />} onClick={() => setDoc({ ...doc, sections: [...doc.sections, { title: 'New section', body: '' }] })}>Add section</Btn>}
      </Panel>
      <Panel>
        <h2 className="mb-2 text-[15.5px] font-semibold">Questions</h2>
        {doc.questions.map((q, i) => (
          <div key={i} className="mb-2 flex flex-wrap items-center gap-2">
            <input className={cx(inputClass, 'min-w-0 flex-1')} disabled={!editable} value={q.text} onChange={e => setDoc({ ...doc, questions: doc.questions.map((x, j) => j === i ? { ...x, text: e.target.value } : x) })} />
            <Checkbox showLabel label="Mandatory" checked={!!q.mandatory} onChange={v => editable && setDoc({ ...doc, questions: doc.questions.map((x, j) => j === i ? { ...x, mandatory: v } : x) })} />
          </div>
        ))}
        {editable && <Btn size="sm" icon={<Plus />} onClick={() => setDoc({ ...doc, questions: [...doc.questions, { id: `q${Date.now()}`, text: '', mandatory: false }] })}>Add question</Btn>}
      </Panel>
      <Panel>
        <h2 className="mb-2 text-[15.5px] font-semibold">Pricing schedule</h2>
        {doc.pricing_schedule.map((p, i) => (
          <div key={i} className="mb-2 grid gap-2 md:grid-cols-[1fr_180px]">
            <input className={inputClass} disabled={!editable} value={p.item} onChange={e => setDoc({ ...doc, pricing_schedule: doc.pricing_schedule.map((x, j) => j === i ? { ...x, item: e.target.value } : x) })} />
            <select className={inputClass} disabled={!editable} value={p.basis} onChange={e => setDoc({ ...doc, pricing_schedule: doc.pricing_schedule.map((x, j) => j === i ? { ...x, basis: e.target.value as PricingItem['basis'] } : x) })}>
              <option value="fixed">Fixed for the term</option><option value="monthly">Monthly</option><option value="daily">Day rate</option><option value="hourly">Hourly rate</option>
            </select>
          </div>
        ))}
        {editable && <Btn size="sm" icon={<Plus />} onClick={() => setDoc({ ...doc, pricing_schedule: [...doc.pricing_schedule, { item: '', basis: 'fixed' }] })}>Add pricing line</Btn>}
      </Panel>
      {editable && (
        <Panel>
          {!draft && <Field label="What changed (sent to suppliers)"><input className={inputClass} required value={summary} onChange={e => setSummary(e.target.value)} /></Field>}
          <ErrorLine error={act.error} />
          <div className="mt-2 flex justify-end"><Btn type="submit" variant="primary">{draft ? 'Save draft' : 'Issue amendment'}</Btn></div>
        </Panel>
      )}
      {(amendments.data ?? []).length > 0 && (
        <Panel pad={false}>
          <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Amendments</h2>
          {(amendments.data ?? []).map(a => (
            <div key={a.id} className="border-b-[0.5px] border-gv-line px-3.5 py-2.5 text-[14px] last:border-b-0">
              <b>v{a.version}</b> · {a.summary} <span className="text-gv-fg3">· {fmtDateTime(a.issued_at)}{a.new_deadline && a.new_deadline !== a.old_deadline ? ` · deadline ${fmtDeadline(a.old_deadline, ev.time_zone)} → ${fmtDeadline(a.new_deadline, ev.time_zone)}${a.forced ? ' (moved to give 3 business days)' : ''}` : ''}</span>
            </div>
          ))}
        </Panel>
      )}
    </form>
  );
}

function SuppliersTab({ ev, participants, reload }: { ev: SourcingEvent; participants: Participant[]; reload: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const sups = useLoad(() => listSuppliers(ws.workspace.id), [ws.workspace.id]);
  const can = ws.hasRole('org_admin', 'procurement', 'vendor_lead');
  const [f, setF] = useState({ supplier: '', exclude: false, reason: '', incumbent: false });
  const [withdraw, setWithdraw] = useState<string | null>(null);
  const taken = new Set(participants.map(p => p.supplier_id));
  const open = !['awarded', 'cancelled', 'award_pending'].includes(ev.status);
  return (
    <div className="flex flex-col gap-3.5">
      {can && open && (
        <Panel>
          <form className="grid gap-3 md:grid-cols-2" onSubmit={e => { e.preventDefault(); void act.run(() => inviteParticipant(ev.id, f.supplier, !f.exclude, f.reason || null, f.incumbent), f.exclude ? 'Supplier excluded' : 'Supplier invited').then(ok => { if (ok) { setF({ supplier: '', exclude: false, reason: '', incumbent: false }); reload(); } }); }}>
            <Field label="Supplier">
              <select className={inputClass} required value={f.supplier} onChange={e => setF({ ...f, supplier: e.target.value })}>
                <option value="">Choose…</option>{(sups.data ?? []).filter(s => !taken.has(s.id) && !['exited', 'rejected'].includes(s.status)).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label={f.exclude ? 'Reason for excluding' : 'Note (optional)'}><input className={inputClass} required={f.exclude} value={f.reason} onChange={e => setF({ ...f, reason: e.target.value })} /></Field>
            <div className="flex flex-wrap gap-4"><Checkbox showLabel label="Exclude instead of invite" checked={f.exclude} onChange={v => setF({ ...f, exclude: v })} /><Checkbox showLabel label="Current supplier" checked={f.incumbent} onChange={v => setF({ ...f, incumbent: v })} /></div>
            <div className="flex justify-end"><Btn type="submit" variant="primary">{f.exclude ? 'Exclude' : 'Invite'}</Btn></div>
          </form>
          <p className="mt-2 text-[13.5px] text-gv-fg3">Suppliers on Collabov see the event in their workspace once it is published; others get the document by email.</p>
        </Panel>
      )}
      <Panel pad={false}>
        {participants.length === 0 ? <p className="p-3.5 text-[14px] text-gv-fg3">No suppliers yet.</p> : participants.map(p => (
          <div key={p.id} className="border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1"><b>{p.supplier?.name}</b>{p.incumbent && <span className="text-gv-fg3"> · current supplier</span>}{p.reason && <span className="block text-[13.5px] text-gv-fg3">{p.reason}</span>}</span>
              <Chip tone={p.status === 'excluded' || p.status === 'withdrawn' || p.status === 'unsuccessful' ? 'neutral' : p.status === 'awarded' ? 'good' : p.status === 'shortlisted' ? 'accent' : 'warn'}>{p.status}</Chip>
              {can && open && ['invited', 'responded', 'shortlisted'].includes(p.status) && <Btn size="sm" onClick={() => setWithdraw(p.id)}>Withdraw</Btn>}
            </div>
            {withdraw === p.id && <div className="mt-2"><ReasonForm label="Reason" cta="Withdraw" onCancel={() => setWithdraw(null)} onSubmit={r => act.run(() => withdrawParticipant(p.id, r), 'Supplier withdrawn').then(ok => { if (ok) { setWithdraw(null); reload(); } })} /></div>}
          </div>
        ))}
        <div className="px-3.5"><ErrorLine error={act.error} /></div>
      </Panel>
    </div>
  );
}

function QuestionsTab({ ev, participants }: { ev: SourcingEvent; participants: Participant[] }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(() => listQuestions(ev.id), [ev.id]);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const can = ws.hasRole('org_admin', 'procurement', 'vendor_lead');
  return (
    <div className="flex flex-col gap-3">
      <Note icon="info">Questions come in privately. An approved answer goes to every invited supplier without saying who asked.</Note>
      <Loaded {...data} empty={d => d.length === 0 && 'No questions yet.'}>
        {list => (
          <Panel pad={false}>
            {list.map(q => (
              <div key={q.id} className="border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
                <p className="text-[14px]"><b>Q.</b> {q.question} <span className="text-gv-fg3">· {participants.find(p => p.id === q.participant_id)?.supplier?.name} · {fmtDateTime(q.created_at)}</span></p>
                {q.status === 'approved' ? <p className="mt-1 text-[14px]"><b>A.</b> {q.answer}</p> : can && (
                  <form className="mt-2 flex flex-col gap-2" onSubmit={e => { e.preventDefault(); void act.run(() => approveRfxAnswer(q.id, answers[q.id] ?? q.answer_draft ?? ''), 'Answer sent to every supplier').then(ok => { if (ok) void data.reload(); }); }}>
                    <textarea className={textareaClass} rows={2} required value={answers[q.id] ?? q.answer_draft ?? ''} onChange={e => setAnswers({ ...answers, [q.id]: e.target.value })} placeholder="Answer for every supplier" />
                    <div className="flex justify-end"><Btn type="submit" size="sm" variant="primary">Approve and share</Btn></div>
                  </form>
                )}
              </div>
            ))}
            <div className="px-3.5"><ErrorLine error={act.error} /></div>
          </Panel>
        )}
      </Loaded>
    </div>
  );
}

function ProposalsTab({ ev, participants }: { ev: SourcingEvent; participants: Participant[] }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(async () => {
    const proposals = await listProposals(ev.id);
    return { proposals, clar: await listClarifications(proposals.map(p => p.id)) };
  }, [ev.id]);
  const can = ws.hasRole('org_admin', 'procurement', 'vendor_lead');
  const [rec, setRec] = useState<{ participant: string; file: File | null; pricing: string; currency: string; term: string } | null>(null);
  const record = (e: FormEvent) => {
    e.preventDefault();
    if (!rec) return;
    const pricing: PricingItem[] = lines(rec.pricing).map(l => {
      const [item, amount, basis] = l.split(',').map(x => x.trim());
      return { item, amount: Number(amount), basis: (basis as PricingItem['basis']) || 'fixed', confidence: 0.5 };
    });
    void act.run(async () => {
      const doc = rec.file ? await importDocument({ tenant: ev.tenant_id, agreementId: null, file: rec.file, docType: 'other', signed: false }) : null;
      await recordProposal(rec.participant, { document: doc?.id ?? null, pricing, currency: rec.currency, termMonths: rec.term ? Number(rec.term) : null, assumptions: [], deviations: [], commitments: [] });
    }, 'Proposal recorded; confirm each price').then(ok => { if (ok) { setRec(null); void data.reload(); } });
  };
  const latest = (pid: string, list: Proposal[]) => list.filter(p => p.participant_id === pid).sort((a, b) => b.version - a.version)[0];
  return (
    <div className="flex flex-col gap-3.5">
      {can && ev.status === 'published' && (
        <Panel>
          {!rec ? <Btn onClick={() => setRec({ participant: '', file: null, pricing: '', currency: 'GBP', term: '' })}>Record a proposal received by email</Btn> : (
            <form className="grid gap-3 md:grid-cols-2" onSubmit={record}>
              <Field label="Supplier"><select className={inputClass} required value={rec.participant} onChange={e => setRec({ ...rec, participant: e.target.value })}><option value="">Choose…</option>{participants.filter(p => p.status === 'invited' || p.status === 'responded').map(p => <option key={p.id} value={p.id}>{p.supplier?.name}</option>)}</select></Field>
              <Field label="Proposal file"><input type="file" className="text-[14px]" onChange={e => setRec({ ...rec, file: e.target.files?.[0] ?? null })} /></Field>
              <div className="md:col-span-2"><Field label="Prices: item, amount, basis (fixed / monthly / daily / hourly), one per line"><textarea className={cx(textareaClass, 'font-mono text-[13px]')} rows={3} required value={rec.pricing} onChange={e => setRec({ ...rec, pricing: e.target.value })} placeholder="Total price for the term, 180000, fixed" /></Field></div>
              <Field label="Currency"><input className={inputClass} maxLength={3} value={rec.currency} onChange={e => setRec({ ...rec, currency: e.target.value.toUpperCase() })} /></Field>
              <Field label="Term quoted (months)"><input type="number" className={inputClass} value={rec.term} onChange={e => setRec({ ...rec, term: e.target.value })} /></Field>
              <div className="flex justify-end gap-2 md:col-span-2"><Btn onClick={() => setRec(null)}>Cancel</Btn><Btn type="submit" variant="primary">Record</Btn></div>
            </form>
          )}
          <ErrorLine error={act.error} />
        </Panel>
      )}
      <Loaded {...data} empty={d => d.proposals.length === 0 && 'No proposals yet.'}>
        {({ proposals, clar }) => (
          <>{participants.filter(p => proposals.some(x => x.participant_id === p.id)).map(p => {
            const pr = latest(p.id, proposals);
            return <ProposalCard key={p.id} p={p} pr={pr} clar={clar.filter(c => c.proposal_id === pr.id)} ev={ev} can={can} reload={() => void data.reload()} />;
          })}</>
        )}
      </Loaded>
    </div>
  );
}

function ProposalCard({ p, pr, clar, ev, can, reload }: { p: Participant; pr: Proposal; clar: { id: string; question: string; due_date: string; answer: string | null }[]; ev: SourcingEvent; can: boolean; reload: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [prices, setPrices] = useState<Record<number, string>>({});
  const [q, setQ] = useState<{ question: string; due: string } | null>(null);
  return (
    <Panel>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h3 className="flex-1 text-[15px] font-semibold">{p.supplier?.name} <span className="font-normal text-gv-fg3">· v{pr.version} · {fmtDateTime(pr.submitted_at)} · {pr.submitted_side === 'customer' ? 'recorded by us' : 'submitted in Collabov'}</span></h3>
        {can && <Btn size="sm" onClick={() => setQ(x => x ? null : { question: '', due: '' })}>Ask a clarification</Btn>}
      </div>
      {Object.keys(pr.answers ?? {}).length > 0 && (
        <ul className="mb-2 text-[14px]">{ev.document.questions.map(qq => <li key={qq.id}><b>{qq.text}</b><span className="block text-gv-fg2">{pr.answers[qq.id] || '—'}</span></li>)}</ul>
      )}
      <table className="w-full text-[14px]">
        <thead><tr>{['Item', 'Basis', 'Amount', ''].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
        <tbody>{pr.pricing.map((x, i) => (
          <tr key={i}>
            <td className={td}>{x.item}</td><td className={td}>{x.basis}{x.quantity ? ` × ${x.quantity}` : ''}</td>
            <td className={td}>{money(x.amount ?? null, pr.currency)} {x.confirmed ? <Chip tone="good">Confirmed</Chip> : <Chip tone="warn">Not confirmed</Chip>}</td>
            <td className={td}>{can && !x.confirmed && (
              <span className="flex items-center gap-1.5">
                <input type="number" step="any" aria-label={`Confirmed amount for ${x.item}`} className={cx(inputClass, 'h-8 w-28')} value={prices[i] ?? String(x.amount ?? '')} onChange={e => setPrices({ ...prices, [i]: e.target.value })} />
                <Btn size="sm" onClick={() => void act.run(() => confirmProposalPrice(pr.id, i, Number(prices[i] ?? x.amount ?? 0)), 'Price confirmed').then(ok => { if (ok) reload(); })}>Confirm</Btn>
              </span>
            )}</td>
          </tr>
        ))}</tbody>
      </table>
      {(pr.assumptions.length > 0 || pr.deviations.length > 0) && (
        <p className="mt-2 text-[14px]">{pr.assumptions.length > 0 && <>Assumptions: {pr.assumptions.join('; ')}. </>}{pr.deviations.length > 0 && <>Deviations: {pr.deviations.join('; ')}.</>}</p>
      )}
      {clar.map(c => <p key={c.id} className="mt-2 rounded-xl bg-gv-sunk p-2.5 text-[14px]"><b>Clarification:</b> {c.question} <span className="text-gv-fg3">(due {fmtDate(c.due_date)})</span><span className="block">{c.answer ?? <i className="text-gv-fg3">Awaiting answer</i>}</span></p>)}
      {q && (
        <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={e => { e.preventDefault(); void act.run(() => requestClarification(pr.id, q.question, q.due), 'Clarification sent').then(ok => { if (ok) { setQ(null); reload(); } }); }}>
          <div className="min-w-[260px] flex-1"><Field label="Question"><input className={inputClass} required value={q.question} onChange={e => setQ({ ...q, question: e.target.value })} /></Field></div>
          <Field label="Answer by"><input type="date" className={inputClass} required value={q.due} onChange={e => setQ({ ...q, due: e.target.value })} /></Field>
          <Btn type="submit" variant="primary">Send</Btn>
        </form>
      )}
      <ErrorLine error={act.error} />
    </Panel>
  );
}

function EvaluationTab({ ev, criteria, evaluators, participants, reload }: Ctx) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const { members, name } = useMembers(ws.workspace.id);
  const can = ws.hasRole('org_admin', 'procurement', 'vendor_lead');
  const me = evaluators.find(v => v.user_id === ws.userId && !v.removed);
  const scoring = ['closed', 'evaluating', 'shortlist_pending', 'shortlisted'].includes(ev.status);
  const [plan, setPlan] = useState(() => criteria.length ? criteria.map(c => ({ name: c.name, weight: String(c.weight), pass_fail: c.pass_fail })) : [{ name: 'Quality of approach', weight: '50', pass_fail: false }, { name: 'Price', weight: '30', pass_fail: false }, { name: 'Experience', weight: '20', pass_fail: false }]);
  const [evs, setEvs] = useState<string[]>(evaluators.filter(v => !v.removed).map(v => v.user_id));
  const [coi, setCoi] = useState({ conflict: false, note: '' });
  const total = plan.reduce((s, c) => s + Number(c.weight || 0), 0);
  const extra = useLoad(async () => {
    if (!scoring && !['award_pending', 'awarded'].includes(ev.status)) return null;
    const [scores, mod, results, comp] = await Promise.all([listScores(ev.id), moderationNeeded(ev.id).catch(() => []), evaluationResults(ev.id).catch(() => []), commercialComparison(ev.id).catch(() => null)]);
    return { scores, mod, results, comp };
  }, [ev.id, ev.status]);
  return (
    <div className="flex flex-col gap-3.5">
      <Panel>
        <h2 className="mb-2 text-[15.5px] font-semibold">Evaluation plan {ev.plan_locked && <Chip tone="neutral">Locked: scoring has started</Chip>}</h2>
        {plan.map((c, i) => (
          <div key={i} className="mb-2 grid gap-2 md:grid-cols-[1fr_110px_auto]">
            <input aria-label="Criterion" className={inputClass} disabled={ev.plan_locked || !can} value={c.name} onChange={e => setPlan(plan.map((x, j) => j === i ? { ...x, name: e.target.value } : x))} />
            <input aria-label="Weight" type="number" min={0} max={100} className={inputClass} disabled={ev.plan_locked || !can} value={c.weight} onChange={e => setPlan(plan.map((x, j) => j === i ? { ...x, weight: e.target.value } : x))} />
            <Checkbox showLabel label="Pass/fail" checked={c.pass_fail} onChange={v => !ev.plan_locked && can && setPlan(plan.map((x, j) => j === i ? { ...x, pass_fail: v } : x))} />
          </div>
        ))}
        {!ev.plan_locked && can && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Btn size="sm" icon={<Plus />} onClick={() => setPlan([...plan, { name: '', weight: '0', pass_fail: false }])}>Add criterion</Btn>
            <span className={cx('text-[14px]', Math.round(total) === 100 ? 'text-gv-good' : 'text-gv-bad')}>Weights total {total}</span>
            <Btn variant="primary" onClick={() => void act.run(() => setEvaluationPlan(ev.id, plan.filter(c => c.name.trim()).map(c => ({ name: c.name, weight: Number(c.weight), pass_fail: c.pass_fail }))), 'Evaluation plan saved').then(ok => { if (ok) reload(); })}>Save plan</Btn>
          </div>
        )}
      </Panel>
      <Panel>
        <h2 className="mb-2 text-[15.5px] font-semibold">Evaluators</h2>
        {can && !['awarded', 'cancelled'].includes(ev.status) && (
          <div className="mb-2 flex flex-wrap gap-3">
            {members.map(m => <Checkbox key={m.user_id} showLabel label={m.full_name} checked={evs.includes(m.user_id)} onChange={v => setEvs(v ? [...evs, m.user_id] : evs.filter(x => x !== m.user_id))} />)}
            <Btn size="sm" onClick={() => void act.run(() => setEvaluators(ev.id, evs), 'Evaluators saved').then(ok => { if (ok) reload(); })}>Save evaluators</Btn>
          </div>
        )}
        <ul className="text-[14px]">{evaluators.filter(v => !v.removed).map(v => (
          <li key={v.id}>{name(v.user_id)} · {v.coi_declared_at ? (v.coi_conflict ? <Chip tone="bad">Conflict declared</Chip> : <Chip tone="good">No conflict</Chip>) : <Chip tone="warn">Conflict of interest not declared</Chip>} {v.submitted_at && <Chip tone="accent">Scores submitted</Chip>}</li>
        ))}</ul>
        {me && !me.coi_declared_at && (
          <form className="mt-3 flex flex-col gap-2 rounded-xl bg-gv-sunk p-3" onSubmit={e => { e.preventDefault(); void act.run(() => declareCoi(ev.id, coi.conflict, coi.note), 'Declaration recorded').then(ok => { if (ok) reload(); }); }}>
            <b className="text-[14px]">Declare any conflict of interest before you see proposals or score</b>
            <Checkbox showLabel label="I have a conflict of interest" checked={coi.conflict} onChange={v => setCoi({ ...coi, conflict: v })} />
            {coi.conflict && <input className={inputClass} required placeholder="Describe the conflict" value={coi.note} onChange={e => setCoi({ ...coi, note: e.target.value })} />}
            <div className="flex justify-end"><Btn type="submit" variant="primary">Declare</Btn></div>
          </form>
        )}
      </Panel>
      {me && me.coi_declared_at && !me.coi_conflict && scoring && !me.submitted_at && <ScoreSheet ev={ev} criteria={criteria} participants={participants.filter(p => ['responded', 'shortlisted'].includes(p.status))} evaluator={me.id} reload={() => { reload(); void extra.reload(); }} />}
      {extra.data && <Results ev={ev} criteria={criteria} participants={participants} data={extra.data} can={ws.hasRole('procurement', 'org_admin')} reload={() => void extra.reload()} />}
      <ErrorLine error={act.error} />
    </div>
  );
}

function ScoreSheet({ ev, criteria, participants, evaluator, reload }: { ev: SourcingEvent; criteria: Criterion[]; participants: Participant[]; evaluator: string; reload: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const mine = useLoad(() => listScores(ev.id).then(s => s.filter(x => x.evaluator_id === evaluator)), [ev.id, evaluator]);
  const [s, setS] = useState<Record<string, { score: string; rationale: string }>>({});
  const key = (p: string, c: string) => `${p}:${c}`;
  const value = (p: string, c: string) => s[key(p, c)] ?? (() => { const x = (mine.data ?? []).find(y => y.participant_id === p && y.criterion_id === c); return { score: x ? String(x.score) : '', rationale: x?.rationale ?? '' }; })();
  const payload = () => participants.flatMap(p => criteria.map(c => ({ participant: p.id, criterion: c.id, score: Number(value(p.id, c.id).score), rationale: value(p.id, c.id).rationale })))
    .filter(x => value(x.participant, x.criterion).score !== '');
  return (
    <Panel>
      <h2 className="mb-1 text-[15.5px] font-semibold">Your scores</h2>
      <p className="mb-2 text-[13.5px] text-gv-fg3">Score 0–5 with a reason. Other evaluators’ scores stay hidden until everyone has submitted.</p>
      {participants.map(p => (
        <div key={p.id} className="mb-3">
          <h3 className="mb-1 text-[14.5px] font-semibold">{p.supplier?.name}</h3>
          {criteria.map(c => (
            <div key={c.id} className="mb-1.5 grid gap-2 md:grid-cols-[200px_90px_1fr]">
              <span className="self-center text-[14px]">{c.name} <span className="text-gv-fg3">({c.weight}%)</span></span>
              <select aria-label={`${p.supplier?.name} ${c.name} score`} className={inputClass} value={value(p.id, c.id).score} onChange={e => setS({ ...s, [key(p.id, c.id)]: { ...value(p.id, c.id), score: e.target.value } })}>
                <option value="">—</option>{[0, 1, 2, 3, 4, 5].map(n => <option key={n}>{n}</option>)}
              </select>
              <input aria-label={`${p.supplier?.name} ${c.name} reason`} className={inputClass} placeholder="Reason" value={value(p.id, c.id).rationale} onChange={e => setS({ ...s, [key(p.id, c.id)]: { ...value(p.id, c.id), rationale: e.target.value } })} />
            </div>
          ))}
        </div>
      ))}
      <ErrorLine error={act.error} />
      <div className="flex justify-end gap-2">
        <Btn onClick={() => void act.run(() => submitScores(ev.id, payload(), false), 'Draft saved').then(ok => { if (ok) void mine.reload(); })}>Save draft</Btn>
        <Btn variant="primary" onClick={() => void act.run(() => submitScores(ev.id, payload(), true), 'Scores submitted').then(ok => { if (ok) reload(); })}>Submit scores</Btn>
      </div>
    </Panel>
  );
}

function Results({ ev, criteria, participants, data, can, reload }: {
  ev: SourcingEvent; criteria: Criterion[]; participants: Participant[]; can: boolean; reload: () => void;
  data: { mod: Awaited<ReturnType<typeof moderationNeeded>>; results: Awaited<ReturnType<typeof evaluationResults>>; comp: Awaited<ReturnType<typeof commercialComparison>> | null };
}) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [m, setM] = useState<{ p: string; c: string; score: string } | null>(null);
  const sup = (id: string) => participants.find(p => p.id === id)?.supplier?.name ?? '';
  const crit = (id: string) => criteria.find(c => c.id === id)?.name ?? '';
  const open = data.mod.filter(x => !x.moderated);
  return (
    <>
      {open.length > 0 && (
        <Panel>
          <h2 className="mb-2 text-[15.5px] font-semibold">Scores to moderate (spread over 2 points)</h2>
          {open.map(x => (
            <div key={`${x.participant_id}${x.criterion_id}`} className="mb-2 text-[14px]">
              <div className="flex flex-wrap items-center gap-2"><span className="flex-1">{sup(x.participant_id)} · {crit(x.criterion_id)}: scores {x.scores.join(', ')}</span>
                {can && <Btn size="sm" onClick={() => setM({ p: x.participant_id, c: x.criterion_id, score: String(Math.round((x.low + x.high) / 2)) })}>Moderate</Btn>}</div>
              {m && m.p === x.participant_id && m.c === x.criterion_id && (
                <div className="mt-2 flex flex-col gap-2">
                  <Field label="Agreed score"><input type="number" min={0} max={5} step="0.5" className={inputClass} value={m.score} onChange={e => setM({ ...m, score: e.target.value })} /></Field>
                  <ReasonForm label="Reason for the agreed score" cta="Record" onCancel={() => setM(null)} onSubmit={r => act.run(() => moderateScore(ev.id, m.p, m.c, Number(m.score), r), 'Score moderated').then(ok => { if (ok) { setM(null); reload(); } })} />
                </div>
              )}
            </div>
          ))}
        </Panel>
      )}
      {data.results.length > 0 && (
        <Panel pad={false}>
          <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Results</h2>
          <table className="w-full text-[14px]">
            <thead><tr>{['Supplier', 'Weighted score', 'Pass/fail', 'Pricing', 'Status'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.results.map(r => (
              <tr key={r.participant_id}>
                <td className={td}><b>{r.supplier}</b></td>
                <td className={td}>{r.weighted_score != null ? Number(r.weighted_score).toFixed(1) : 'Hidden until all scores are in'}{r.moderation_outstanding > 0 ? ` (${r.moderation_outstanding} to moderate)` : ''}</td>
                <td className={td}>{r.passed == null ? '—' : r.passed ? 'Pass' : <Chip tone="bad">Fail</Chip>}</td>
                <td className={td}>{r.pricing_confirmed ? 'Confirmed' : <Chip tone="warn">Not confirmed</Chip>}</td>
                <td className={td}>{r.status}</td>
              </tr>
            ))}</tbody>
          </table>
        </Panel>
      )}
      {data.comp && data.comp.suppliers.length > 0 && (
        <Panel>
          <h2 className="mb-2 text-[15.5px] font-semibold">Commercial comparison ({ev.term_months}-month term, GBP)</h2>
          <table className="w-full text-[14px]">
            <thead><tr>{['Supplier', 'Term value', 'Assumptions', 'Deviations', ''].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>{data.comp.suppliers.map(s => (
              <tr key={s.participant_id}><td className={td}><b>{s.supplier}</b> <span className="text-gv-fg3">v{s.version} · {s.currency}</span></td><td className={td}>{money(s.term_value_gbp)}</td><td className={td}>{s.assumptions}</td><td className={td}>{s.deviations}</td><td className={td}>{s.flag && <Chip tone="warn">{s.flag}</Chip>}</td></tr>
            ))}</tbody>
          </table>
          <ul className="mt-2 list-disc pl-5 text-[13px] text-gv-fg3">{data.comp.assumptions.map(a => <li key={a}>{a}</li>)}</ul>
        </Panel>
      )}
      <ErrorLine error={act.error} />
    </>
  );
}

function AwardTab({ ev, participants, reload }: Ctx) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const can = ws.hasRole('org_admin', 'procurement', 'vendor_lead');
  const negotiators = ws.hasRole('procurement', 'legal', 'vendor_lead');
  const letters = useLoad(() => listAwardLetters(ev.id), [ev.id]);
  const rounds = useLoad(() => (negotiators ? listNegotiation(ev.id) : Promise.resolve([])), [ev.id]);
  const responded = participants.filter(p => ['responded', 'shortlisted', 'awarded', 'unsuccessful'].includes(p.status));
  const [short, setShort] = useState<string[]>(participants.filter(p => p.status === 'shortlisted').map(p => p.id));
  const [award, setAward] = useState({ participant: '', value: '' });
  const [ask, setAsk] = useState<null | 'shortlist' | 'award' | 'failed'>(null);
  const [nr, setNr] = useState({ participant: '', kind: 'concession' as 'concession' | 'bafo' | 'playbook' | 'note', summary: '', value: '' });
  const done = (ok: boolean) => { if (ok) { setAsk(null); reload(); void letters.reload(); } };
  const afterClose = ['closed', 'evaluating', 'shortlisted'].includes(ev.status);
  return (
    <div className="flex flex-col gap-3.5">
      <Note icon="shield">Every evaluator must declare any conflict before a shortlist, and the award needs approval at the full-term value. Unsuccessful suppliers see only their own summary.</Note>
      {can && afterClose && (
        <Panel>
          <h2 className="mb-2 text-[15.5px] font-semibold">Shortlist</h2>
          <div className="mb-2 flex flex-wrap gap-3">{responded.map(p => <Checkbox key={p.id} showLabel label={p.supplier?.name ?? ''} checked={short.includes(p.id)} onChange={v => setShort(v ? [...short, p.id] : short.filter(x => x !== p.id))} />)}</div>
          {ask === 'shortlist' ? <ReasonForm label="Reason for the shortlist" cta="Ask for approval" onCancel={() => setAsk(null)} onSubmit={r => act.run(() => requestShortlist(ev.id, short, r), 'Shortlist awaiting approval').then(done)} />
            : <div className="flex justify-end"><Btn disabled={!short.length} onClick={() => setAsk('shortlist')}>Request shortlist</Btn></div>}
        </Panel>
      )}
      {can && afterClose && (
        <Panel>
          <h2 className="mb-2 text-[15.5px] font-semibold">Recommend an award</h2>
          <div className="grid gap-2 md:grid-cols-2">
            <Field label="Supplier"><select className={inputClass} value={award.participant} onChange={e => setAward({ ...award, participant: e.target.value })}><option value="">Choose…</option>{responded.filter(p => ev.status !== 'shortlisted' || p.status === 'shortlisted').map(p => <option key={p.id} value={p.id}>{p.supplier?.name}</option>)}</select></Field>
            <Field label="Full-term value"><input type="number" min={0} step="any" className={inputClass} value={award.value} onChange={e => setAward({ ...award, value: e.target.value })} /></Field>
          </div>
          {ask === 'award' ? <div className="mt-2"><ReasonForm label="Reason for the recommendation" cta="Ask for approval" onCancel={() => setAsk(null)} onSubmit={r => act.run(() => recommendAward(ev.id, award.participant, Number(award.value), r), 'Award awaiting approval').then(done)} /></div>
            : <div className="mt-2 flex justify-end"><Btn variant="primary" disabled={!award.participant || !award.value} onClick={() => setAsk('award')}>Recommend</Btn></div>}
        </Panel>
      )}
      {ev.status === 'award_pending' && ev.approval_request_id && <Panel><Link to={`/app/approvals/${ev.approval_request_id}`}><Btn>Open the award approval</Btn></Link></Panel>}
      {ev.status === 'awarded' && (
        <Panel>
          <h2 className="mb-2 text-[15.5px] font-semibold">Award letters</h2>
          <div className="mb-2 flex flex-wrap justify-end gap-2">
            {can && <Btn onClick={() => void act.run(() => draftAwardLetters(ev.id), 'Letters drafted').then(done)}>Draft letters</Btn>}
            {can && (letters.data ?? []).some(l => l.status === 'draft') && <Btn variant="primary" icon={<Send />} onClick={() => void act.run(() => sendAwardLetters(ev.id), 'Letters sent').then(done)}>Send letters</Btn>}
            {can && <Btn variant="danger" onClick={() => setAsk('failed')}>Award did not complete</Btn>}
          </div>
          {ask === 'failed' && <ReasonForm label="What happened" cta="Record" tone="danger" onCancel={() => setAsk(null)} onSubmit={r => act.run(() => markAwardFailed(ev.id, r), 'Recorded').then(done)} />}
          {ev.award_agreement_id && <p className="mb-2 text-[14px]">A draft agreement was created for the awarded supplier, and it moved to onboarding.</p>}
          {(letters.data ?? []).map(l => (
            <div key={l.id} className="mb-2 rounded-xl bg-gv-sunk p-2.5 text-[14px]">
              <b>{participants.find(p => p.id === l.participant_id)?.supplier?.name}</b> · {l.kind} <Chip tone={l.status === 'sent' ? 'good' : 'neutral'}>{l.status === 'sent' ? `Sent ${fmtDate(l.sent_at)}` : 'Draft'}</Chip>
              <span className="block whitespace-pre-wrap text-gv-fg2">{l.body}</span>
            </div>
          ))}
        </Panel>
      )}
      {negotiators && (
        <Panel>
          <h2 className="mb-2 text-[15.5px] font-semibold">Negotiation <span className="text-[13px] font-normal text-gv-fg3">(procurement, legal and vendor leads only)</span></h2>
          {(rounds.data ?? []).map(r => <p key={r.id} className="text-[14px]">Round {r.round} · {participants.find(p => p.id === r.participant_id)?.supplier?.name} · {r.kind}: {r.summary}{r.value != null ? ` (${money(r.value)})` : ''}</p>)}
          {afterClose || ev.status === 'shortlisted' ? (
            <form className="mt-2 grid gap-2 md:grid-cols-4" onSubmit={e => { e.preventDefault(); void act.run(() => addNegotiationRound(nr.participant, nr.kind, nr.summary, nr.value ? Number(nr.value) : null), 'Round recorded').then(ok => { if (ok) { setNr({ ...nr, summary: '', value: '' }); void rounds.reload(); } }); }}>
              <select aria-label="Supplier" className={inputClass} required value={nr.participant} onChange={e => setNr({ ...nr, participant: e.target.value })}><option value="">Supplier…</option>{responded.map(p => <option key={p.id} value={p.id}>{p.supplier?.name}</option>)}</select>
              <select aria-label="Kind" className={inputClass} value={nr.kind} onChange={e => setNr({ ...nr, kind: e.target.value as typeof nr.kind })}><option value="concession">Concession</option><option value="bafo">Best and final offer</option><option value="playbook">Playbook note</option><option value="note">Note</option></select>
              <input aria-label="Summary" className={inputClass} required minLength={3} placeholder="Summary" value={nr.summary} onChange={e => setNr({ ...nr, summary: e.target.value })} />
              <div className="flex gap-2"><input aria-label="Value" type="number" step="any" className={inputClass} placeholder="Value" value={nr.value} onChange={e => setNr({ ...nr, value: e.target.value })} /><Btn type="submit">Add</Btn></div>
            </form>
          ) : null}
        </Panel>
      )}
      <ErrorLine error={act.error} />
    </div>
  );
}

/* ------------------------------ Supplier side ----------------------------- */

export function SupplierRfxList() {
  const navigate = useNavigate();
  const data = useLoad(() => myRfx(), []);
  return (
    <>
      <PageHeader title="Invitations to bid" sub="RFIs, RFPs and RFQs from your customers. Your proposal is seen only by the customer’s evaluation team." />
      <Loaded {...data} empty={d => d.length === 0 && 'No invitations yet.'}>
        {list => (
          <Panel pad={false}>
            <table className="w-full text-[14px]">
              <thead><tr>{['Event', 'Customer', 'Deadline', 'Your status'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>{list.map(r => (
                <tr key={r.event_id} className={trClick} onClick={() => navigate(`/app/rfx/${r.event_id}`)}>
                  <td className={td}><b>{r.ref} · {r.title}</b> <span className="text-gv-fg3">{RFX_KIND[r.kind]}</span></td>
                  <td className={td}>{r.customer}</td>
                  <td className={td}>{fmtDeadline(r.deadline, r.time_zone)}</td>
                  <td className={td}><Chip tone={r.participant_status === 'awarded' ? 'good' : r.participant_status === 'responded' ? 'accent' : 'neutral'}>{r.latest_version ? `${r.participant_status} · v${r.latest_version}` : r.participant_status}</Chip></td>
                </tr>
              ))}</tbody>
            </table>
          </Panel>
        )}
      </Loaded>
    </>
  );
}

export function SupplierRfxDetail() {
  const { id = '' } = useParams();
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(async () => {
    const list = await myRfx();
    const mine = list.find(r => r.event_id === id);
    if (!mine) throw new Error('Invitation not found');
    const [ev, amendments, questions, proposals, letters, clar] = await Promise.all([
      getSourcing(id), listAmendments(id), rfxQuestionsFor(id), listProposals(id), myLetters(mine.participant_id), myClarifications(mine.participant_id),
    ]);
    return { mine, ev, amendments, questions, proposals, letters, clar };
  }, [id]);
  const [q, setQ] = useState('');
  const [ans, setAns] = useState<Record<string, string>>({});
  return (
    <>
      <Link to="/app/rfx" className="mb-2 inline-block text-[14px] text-gv-accent hover:underline">← All invitations</Link>
      <Loaded {...data}>
        {({ mine, ev, amendments, questions, proposals, letters, clar }) => {
          const open = ev.status === 'published' && !!ev.deadline && new Date(ev.deadline).getTime() > Date.now() && !['withdrawn', 'excluded'].includes(mine.participant_status);
          return (
            <div className="flex flex-col gap-3.5">
              <PageHeader eyebrow={`${mine.customer} · ${RFX_KIND[ev.kind]} · v${ev.doc_version}`} title={`${ev.ref} · ${ev.title}`}
                          aside={<Chip tone={open ? 'accent' : 'neutral'}>{open ? `Closes ${fmtDeadline(ev.deadline, ev.time_zone)}` : `Closed ${fmtDeadline(ev.deadline, ev.time_zone)}`}</Chip>} />
              {letters.map(l => <Note key={l.id} tone={l.kind === 'successful' ? 'good' : 'neutral'} icon="mail"><span className="whitespace-pre-wrap">{l.body}</span></Note>)}
              {amendments.length > 0 && <Note icon="clock">Amended: {amendments.map(a => `v${a.version} ${a.summary}`).join('; ')}</Note>}
              <Panel>
                {ev.document.sections.map((s, i) => <div key={i} className="mb-3"><h2 className="text-[15px] font-semibold">{s.title}</h2><p className="whitespace-pre-wrap text-[14px] text-gv-fg2">{s.body}</p></div>)}
              </Panel>
              <Panel>
                <h2 className="mb-2 text-[15.5px] font-semibold">Questions and answers</h2>
                {questions.length === 0 && <p className="text-[14px] text-gv-fg3">No questions yet.</p>}
                {questions.map(x => <p key={x.id} className="mb-2 text-[14px]"><b>Q.</b> {x.question}{x.mine && <span className="text-gv-fg3"> (yours)</span>}<span className="block"><b>A.</b> {x.answer ?? <i className="text-gv-fg3">Awaiting answer</i>}</span></p>)}
                {open && (
                  <form className="mt-2 flex gap-2" onSubmit={e => { e.preventDefault(); void act.run(() => askRfxQuestion(ev.id, q), 'Question sent').then(ok => { if (ok) { setQ(''); void data.reload(); } }); }}>
                    <input className={inputClass} required minLength={3} placeholder="Ask a question (answers are shared with every bidder, without your name)" value={q} onChange={e => setQ(e.target.value)} />
                    <Btn type="submit">Ask</Btn>
                  </form>
                )}
              </Panel>
              {clar.filter(c => !c.answer).map(c => (
                <Panel key={c.id}>
                  <p className="mb-2 text-[14px]"><b>Clarification requested:</b> {c.question} <span className="text-gv-fg3">(answer by {fmtDate(c.due_date)})</span></p>
                  <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void act.run(() => answerClarification(c.id, ans[c.id] ?? ''), 'Answer sent').then(ok => { if (ok) void data.reload(); }); }}>
                    <input className={inputClass} required value={ans[c.id] ?? ''} onChange={e => setAns({ ...ans, [c.id]: e.target.value })} />
                    <Btn type="submit" variant="primary">Answer</Btn>
                  </form>
                </Panel>
              ))}
              {open ? <ProposalForm ev={ev} latest={proposals.sort((a, b) => b.version - a.version)[0] ?? null} reload={() => void data.reload()} />
                : proposals.length > 0 && <Note icon="info">You submitted version {Math.max(...proposals.map(p => p.version))}.</Note>}
              <ErrorLine error={act.error} />
            </div>
          );
        }}
      </Loaded>
    </>
  );
}

function ProposalForm({ ev, latest, reload }: { ev: SourcingEvent; latest: Proposal | null; reload: () => void }) {
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const [answers, setAnswers] = useState<Record<string, string>>(latest?.answers ?? {});
  const [pricing, setPricing] = useState<PricingItem[]>(() => ev.document.pricing_schedule.map(p => ({ ...p, amount: latest?.pricing.find(x => x.item === p.item)?.amount })));
  const [currency, setCurrency] = useState(latest?.currency ?? 'GBP');
  const [term, setTerm] = useState(String(latest?.term_months ?? ev.term_months));
  const [assumptions, setAssumptions] = useState((latest?.assumptions ?? []).join('\n'));
  const [deviations, setDeviations] = useState((latest?.deviations ?? []).join('\n'));
  const [file, setFile] = useState<File | null>(null);
  const [missing, setMissing] = useState<{ answers: string[]; pricing: boolean } | null>(null);
  const priced = useMemo(() => pricing.filter(p => p.amount != null && !Number.isNaN(p.amount)), [pricing]);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    void act.run(async () => {
      const pre = await proposalPrecheck(ev.id, answers, priced);
      if (pre.missing_answers.length || pre.pricing_missing) {
        setMissing({ answers: pre.missing_answers.map(m => m.text), pricing: pre.pricing_missing });
        throw new Error('Some mandatory parts are missing.');
      }
      setMissing(null);
      const doc = file ? await importDocument({ tenant: ws.workspace.id, agreementId: null, file, docType: 'other', signed: false }) : null;
      const v = await submitProposal(ev.id, { answers, pricing: priced, currency, termMonths: Number(term) || null, document: doc?.id ?? null, assumptions: lines(assumptions), deviations: lines(deviations), commitments: [] });
      toast(`Proposal version ${v} submitted`);
    }).then(ok => { if (ok) reload(); });
  };
  return (
    <Panel>
      <form className="flex flex-col gap-3" onSubmit={submit}>
        <h2 className="text-[15.5px] font-semibold">{latest ? `Your proposal (v${latest.version}): submit a new version` : 'Your proposal'}</h2>
        {ev.document.questions.map(qq => (
          <Field key={qq.id} label={`${qq.text}${qq.mandatory ? ' (mandatory)' : ''}`}>
            <textarea className={textareaClass} rows={3} value={answers[qq.id] ?? ''} onChange={e => setAnswers({ ...answers, [qq.id]: e.target.value })} />
          </Field>
        ))}
        <h3 className="text-[14.5px] font-semibold">Pricing</h3>
        {pricing.map((p, i) => (
          <div key={i} className="grid gap-2 md:grid-cols-[1fr_140px_160px]">
            <span className="self-center text-[14px]">{p.item}</span>
            <span className="self-center text-[13.5px] text-gv-fg3">{p.basis === 'fixed' ? 'Fixed for the term' : p.basis === 'monthly' ? 'Per month' : p.basis === 'daily' ? 'Per day' : 'Per hour'}</span>
            <input aria-label={`Price for ${p.item}`} type="number" min={0} step="any" className={inputClass} value={p.amount ?? ''} onChange={e => setPricing(pricing.map((x, j) => j === i ? { ...x, amount: e.target.value === '' ? undefined : Number(e.target.value) } : x))} />
          </div>
        ))}
        <div className="grid gap-2 md:grid-cols-3">
          <Field label="Currency"><input className={inputClass} maxLength={3} value={currency} onChange={e => setCurrency(e.target.value.toUpperCase())} /></Field>
          <Field label="Term priced (months)"><input type="number" min={1} className={inputClass} value={term} onChange={e => setTerm(e.target.value)} /></Field>
          <Field label="Supporting document"><input type="file" className="text-[14px]" onChange={e => setFile(e.target.files?.[0] ?? null)} /></Field>
        </div>
        <Field label="Assumptions (one per line)"><textarea className={textareaClass} rows={2} value={assumptions} onChange={e => setAssumptions(e.target.value)} /></Field>
        <Field label="Deviations from the requirements (one per line)"><textarea className={textareaClass} rows={2} value={deviations} onChange={e => setDeviations(e.target.value)} /></Field>
        {missing && (
          <Note tone="warn" icon="warn">Before you submit: {missing.answers.length > 0 && <>answer {missing.answers.join('; ')}. </>}{missing.pricing && 'Complete the pricing.'}</Note>
        )}
        <ErrorLine error={act.error} />
        <div className="flex justify-end"><Btn type="submit" variant="primary" icon={<Send />}>Submit proposal</Btn></div>
      </form>
    </Panel>
  );
}
