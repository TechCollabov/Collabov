import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Lock, Send } from 'lucide-react';
import { ACCESS_GRANTS, EVALUATORS, EVAL_CRITERIA, EXIT_ITEMS, MODERATION_SCORES, PROPOSALS, RENEWAL_OPTIONS } from '../../data2';
import { P } from '../../paths';
import { useShell } from '../../context';
import { AiCard, Btn, Checkbox, Chip, Field, KV, Note, OptionCard, PageHeader, Panel, ProgressBar, SourceChip, Tabs, Toggle } from '../../ui';
import { cx, gbp, inputClass, softSpring, td, textareaClass, th, useNarrow } from '../../lib';

/* ====================== P2.10 Renewal, exit and re-sourcing (Journey H) ====================== */

type RenewalTab = 'decision' | 'exit' | 'resourcing';
type RenewalChoice = (typeof RENEWAL_OPTIONS)[number]['key'];

export function Renewal() {
  const { tab = 'decision' } = useParams();
  const navigate = useNavigate();
  const active = (['decision', 'exit', 'resourcing'].includes(tab) ? tab : 'decision') as RenewalTab;
  return (
    <>
      <PageHeader
        eyebrow="Phase 2 · renewals and exit · Northbridge IT"
        title={<span className="flex flex-wrap items-center gap-2">Renewal of the managed IT service <Chip tone="bad">Act by 31 Dec · 29 days</Chip></span>}
        sub="Term ends 31 Mar 2027. Auto-renews for 12 months unless 90 days' notice is served (MSA 14.1)."
      />
      <Tabs id="renewal" items={[['decision', 'Renewal decision'], ['exit', 'Exit plan'], ['resourcing', 'Re-sourcing']]} value={active} onChange={k => navigate(P.renewal(k), { replace: true })} />
      <AnimatePresence mode="wait">
        <motion.div key={active} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={softSpring}>
          {active === 'decision' && <RenewalDecision />}
          {active === 'exit' && <ExitPlan />}
          {active === 'resourcing' && <Resourcing />}
        </motion.div>
      </AnimatePresence>
    </>
  );
}

function RenewalDecision() {
  const { toast } = useShell();
  const [choice, setChoice] = useState<RenewalChoice>('renegotiate');
  const [ref, narrow] = useNarrow<HTMLDivElement>(780);
  return (
    <div ref={ref} className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]')}>
      <div className="flex flex-col gap-3.5">
        <AiCard label="Renewal brief · AI-drafted 90 business days before the action-by date" meta="From 6 sources">
          <div className="mt-2 grid grid-cols-2 gap-2.5 md:grid-cols-4">
            {([['Availability', '10 of 12 months met'], ['Spend', '£482,000 / 12 months'], ['Exceptions', '5 this year · 3 open'], ['Disputes', 'None']] as const).map(([k, v]) => (
              <div key={k} className="rounded-xl bg-gv-sunk px-3 py-2.5"><div className="text-[13px] text-gv-fg3">{k}</div><div className="font-semibold">{v}</div></div>
            ))}
          </div>
          <p className="mb-0 mt-2.5 text-[14px]">Compliance: insurance evidence missing, sub-processor list missing. Value recovered this quarter: £1,360.</p>
          <div className="mt-2 flex flex-wrap gap-1.5"><SourceChip>SLA results</SourceChip><SourceChip>Spend view</SourceChip><SourceChip>Compliance matrix</SourceChip></div>
        </AiCard>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {RENEWAL_OPTIONS.map(o => (
            <OptionCard key={o.key} selected={choice === o.key} onSelect={() => setChoice(o.key)} title={o.title} description={<ul className="mt-1 list-disc pl-4">{o.evidence.map(e => <li key={e}>{e}</li>)}</ul>} />
          ))}
        </div>
      </div>
      <div className="flex flex-col gap-3.5">
        <Panel className="flex flex-col gap-3">
          <h3 className="text-[15.5px] font-semibold">Decision</h3>
          <KV rows={[['Next-term value', '£240,000 (12 months)'], ['Authority band', 'C (£100k–£500k)'], ['Approver', 'Chief Financial Officer'], ['Must be recorded by', '31 Dec 2026']]} />
          <Field label="Rationale"><textarea className={textareaClass} rows={3} defaultValue="Renegotiate rates to the median and add a service credit for P2 resolution. Fall back to a protective non-renewal notice if not agreed by 18 Dec." /></Field>
          {choice === 'renegotiate' && <Note>If negotiation isn't finished by 31 Dec, you must choose between a protective non-renewal notice and accepting auto-renewal. That choice is recorded.</Note>}
          <Btn variant="primary" className="self-end" onClick={() => toast('Renewal decision sent to the CFO for approval')}>Submit decision for approval</Btn>
        </Panel>
        <Panel className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between"><h3 className="text-[15.5px] font-semibold">Non-renewal notice</h3><Chip>Draft</Chip></div>
          <KV rows={[['Method', 'Recorded delivery (clause 22)'], ['Address', 'Company Secretary, Northbridge IT Services Ltd, 12 Wellington St, Leeds LS1 4DL'], ['Proof of delivery', 'Upload after sending']]} />
          <Btn size="sm" className="self-end" onClick={() => toast('Notice needs approval before it can be sent')}>Request approval to send</Btn>
        </Panel>
      </div>
    </div>
  );
}

function ExitPlan() {
  const { toast } = useShell();
  const [items, setItems] = useState(EXIT_ITEMS);
  const [grants, setGrants] = useState(ACCESS_GRANTS);
  const [hypercare, setHypercare] = useState(true);
  const open = items.filter(i => !i.done).length;
  const done = items.length - open;
  return (
    <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <Panel className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-[15.5px] font-semibold">Exit plan · if the decision is exit or re-source</h3><span className="text-[13.5px] tabular-nums text-gv-fg3">{done} of {items.length} done</span></div>
        <ProgressBar value={(done / items.length) * 100} />
        {items.map((it, i) => (
          <div key={it.item} className="flex items-start gap-2.5 border-b-[0.5px] border-gv-line py-2.5 text-[14px] last:border-b-0">
            <Checkbox checked={it.done} onChange={v => setItems(list => list.map((x, j) => (j === i ? { ...x, done: v } : x)))} label={it.item} />
            <span className="min-w-0 flex-1"><span className={cx(it.done && 'text-gv-fg3 line-through')}>{it.item}</span><div className="text-[13px] text-gv-fg3">{it.owner} · due {it.due}</div></span>
          </div>
        ))}
        <div className="mt-1 flex flex-wrap items-center justify-between gap-2">
          {open > 0 ? <span className="text-[13.5px] text-gv-fg3">{open} open item{open > 1 ? 's' : ''}. The supplier can be marked Exited only when every item is done.</span> : <span className="text-[13.5px] text-gv-good">All items done.</span>}
          <Btn variant="primary" disabled={open > 0} onClick={() => toast('Northbridge marked Exited · records kept per retention rules')}>Mark supplier as Exited</Btn>
        </div>
      </Panel>
      <div className="flex flex-col gap-3.5">
        <Panel className="flex flex-col gap-2">
          <h3 className="text-[15.5px] font-semibold">Access revocation</h3>
          <p className="m-0 text-[13.5px] text-gv-fg3">Each access grant is confirmed revoked by its system owner.</p>
          {grants.map(([g, owner, revoked], i) => (
            <div key={g} className="flex items-center justify-between gap-2 border-t-[0.5px] border-gv-line pt-2 text-[14px]">
              <span><span className="font-medium">{g}</span><div className="text-[13px] text-gv-fg3">{owner}</div></span>
              {revoked ? <Chip tone="good">Revoked</Chip> : <Btn size="sm" onClick={() => setGrants(gs => gs.map((x, j) => (j === i ? [x[0], x[1], true] : x)))}>Confirm revoked</Btn>}
            </div>
          ))}
        </Panel>
        <Panel className="flex items-center justify-between gap-3">
          <span><b>Hypercare for the new supplier</b><div className="text-[13.5px] text-gv-fg3">Ends after 10 business days with no critical exceptions</div></span>
          <Toggle checked={hypercare} onChange={setHypercare} label="Hypercare period" />
        </Panel>
      </div>
    </div>
  );
}

function Resourcing() {
  const navigate = useNavigate();
  const { toast } = useShell();
  const [incumbent, setIncumbent] = useState<'invite' | 'exclude'>('invite');
  return (
    <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
      <Panel className="flex flex-col gap-3">
        <h3 className="text-[15.5px] font-semibold">Re-sourcing demand · pre-filled</h3>
        <KV rows={[['From SOW', '12 SOW lines as draft requirements'], ['From SLAs', '6 service levels with current targets'], ['From rate card', '14 roles as the pricing schedule'], ['Lessons recorded', 'Availability misses in Jun and Nov; P2 resolution had no credit']]} />
        <Note>The new sourcing event is linked to this renewal decision, and its mobilisation shares a cut-over date with the exit plan.</Note>
      </Panel>
      <Panel className="flex flex-col gap-3">
        <h3 className="text-[15.5px] font-semibold">Incumbent</h3>
        <OptionCard selected={incumbent === 'invite'} onSelect={() => setIncumbent('invite')} title="Invite Northbridge to bid" description="They compete on the same terms as everyone else." />
        <OptionCard selected={incumbent === 'exclude'} onSelect={() => setIncumbent('exclude')} title="Exclude Northbridge" description="A reason is required and kept on the record." />
        {incumbent === 'exclude' && <Field label="Reason"><input className={inputClass} placeholder="Why the incumbent is excluded" /></Field>}
        <Btn variant="primary" className="self-end" onClick={() => { toast('Re-sourcing demand created'); navigate(P.sourcing('evaluation')); }}>Create sourcing event</Btn>
      </Panel>
    </div>
  );
}

/* ====================== P2.11 Full sourcing ====================== */

type SourcingTab = 'evaluation' | 'rfx' | 'proposals' | 'award';

export function Sourcing() {
  const { tab = 'evaluation' } = useParams();
  const navigate = useNavigate();
  const active = (['evaluation', 'rfx', 'proposals', 'award'].includes(tab) ? tab : 'evaluation') as SourcingTab;
  return (
    <>
      <PageHeader
        eyebrow="Phase 2 · sourcing · from approved demand (budget cap £180,000)"
        title="Azure finance migration"
        sub="AI drafts and normalises. People choose, score and award."
      />
      <Tabs id="sourcing" items={[['evaluation', 'Evaluation plan'], ['rfx', 'RFP'], ['proposals', 'Proposals'], ['award', 'Award']]} value={active} onChange={k => navigate(P.sourcing(k), { replace: true })} />
      <AnimatePresence mode="wait">
        <motion.div key={active} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={softSpring}>
          {active === 'evaluation' && <EvaluationPlan />}
          {active === 'rfx' && <Rfx />}
          {active === 'proposals' && <Proposals />}
          {active === 'award' && <Award />}
        </motion.div>
      </AnimatePresence>
    </>
  );
}

function EvaluationPlan() {
  const { toast } = useShell();
  const [weights, setWeights] = useState(EVAL_CRITERIA.map(c => c.weight));
  const total = weights.reduce((s, w) => s + w, 0);
  return (
    <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <Panel pad={false}>
        <div className="flex items-center justify-between px-[18px] pb-1 pt-4"><h3 className="text-[15.5px] font-semibold">Criteria</h3><Chip tone="neutral" dot={false}>Unlocked · no scores yet</Chip></div>
        <table className="w-full border-collapse text-[14.5px]">
          <thead><tr><th className={th}>Criterion</th><th className={cx(th, 'w-[110px]')}>Weight</th></tr></thead>
          <tbody>
            {EVAL_CRITERIA.map((c, i) => (
              <tr key={c.name}>
                <td className={td}><b>{c.name}</b>{c.passFail && <span className="ml-2"><Chip dot={false}>Pass / fail</Chip></span>}</td>
                <td className={td}>
                  {c.passFail ? <span className="text-gv-fg3">—</span> : (
                    <input type="number" min={0} max={100} aria-label={`Weight for ${c.name}`} className={cx(inputClass, 'h-8 w-20 tabular-nums')} value={weights[i]} onChange={e => setWeights(ws => ws.map((w, j) => (j === i ? Number(e.target.value) || 0 : w)))} />
                  )}
                </td>
              </tr>
            ))}
            <tr className="[&>td]:border-b-0">
              <td className={cx(td, 'font-semibold')}>Total</td>
              <td className={cx(td, 'font-semibold tabular-nums', total === 100 ? 'text-gv-good' : 'text-gv-bad')}>{total}</td>
            </tr>
          </tbody>
        </table>
        {total !== 100 && <Note tone="bad" icon="warn" className="mx-[18px] mb-4">Weights must total exactly 100. They total {total}.</Note>}
      </Panel>
      <Panel className="flex flex-col gap-2">
        <h3 className="text-[15.5px] font-semibold">Evaluators</h3>
        {EVALUATORS.map(([n, role, coi]) => (
          <div key={n} className="flex items-center justify-between gap-2 border-t-[0.5px] border-gv-line pt-2 text-[14px]">
            <span><b>{n}</b><div className="text-[13px] text-gv-fg3">{role}</div></span>
            {coi ? <Chip tone="good">No conflict declared</Chip> : <Chip tone="warn">Declaration due</Chip>}
          </div>
        ))}
        <Note className="mt-1">Scores are 0–5 per criterion with a rationale, hidden from other evaluators until all have submitted. The plan locks when the first score is submitted.</Note>
        <Btn variant="primary" className="self-end" disabled={total !== 100} onClick={() => toast('Evaluation plan approved')}>Approve plan</Btn>
      </Panel>
    </div>
  );
}

function Rfx() {
  const { toast } = useShell();
  const [amended, setAmended] = useState(false);
  return (
    <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
      <AiCard label="RFP · AI-drafted from the approved requirements" meta="Version 1">
        <ol className="mb-0 mt-2 list-decimal pl-[18px] leading-[1.9] text-[14px]">
          <li>Background and current system (Sage Intacct, 60 users)</li>
          <li>Scope: migration to Azure, cut-over by June 2027</li>
          <li>Hard requirements: UK data residency, ISO 27001</li>
          <li>Questions (18) and evidence requested</li>
          <li>Pricing schedule: fixed price + 3 years of support</li>
          <li>Evaluation criteria and weights</li>
        </ol>
      </AiCard>
      <div className="flex flex-col gap-3.5">
        <Panel className="flex flex-col gap-2.5">
          <KV rows={[['Type', 'RFP · invited suppliers only'], ['Invited', 'Cirrus Lane, Harrow Digital, Ottery Cloud'], ['Deadline', amended ? <span className="text-gv-warn">Fri 22 Jan 2027, 17:00 Europe/London (moved)</span> : 'Fri 15 Jan 2027, 17:00 Europe/London'], ['Submissions', 'Lock at the deadline; 17:01 is refused']]} />
          {amended && <Note tone="warn" icon="warn">Amendment 1 was issued less than 3 business days before the deadline, so the deadline moved to at least 3 business days after it. All participants were notified.</Note>}
          <div className="flex flex-wrap justify-end gap-1.5">
            <Btn size="sm" disabled={amended} onClick={() => { setAmended(true); toast('Amendment 1 issued · deadline moved'); }}>Issue amendment (13 Jan)</Btn>
            <Btn size="sm" variant="primary" icon={<Send />} onClick={() => toast('Publishing is external · sent for approval')}>Publish</Btn>
          </div>
        </Panel>
        <Panel className="flex flex-col gap-2">
          <h3 className="text-[15.5px] font-semibold">Clarifications · 2</h3>
          <div className="rounded-xl bg-gv-sunk px-3 py-2.5 text-[14px]"><b>A supplier asked:</b> Is the payroll module in scope?<div className="mt-1 text-gv-fg2"><b>Draft answer:</b> Yes. Payroll data for 900 employees moves with the finance system.</div></div>
          <div className="text-[13px] text-gv-fg3">Questions are anonymised; approved answers go to every participant.</div>
        </Panel>
      </div>
    </div>
  );
}

function Proposals() {
  const [ref, narrow] = useNarrow<HTMLDivElement>(780);
  const spread = Math.max(...MODERATION_SCORES.map(([, s]) => s)) - Math.min(...MODERATION_SCORES.map(([, s]) => s));
  return (
    <div ref={ref} className="flex flex-col gap-3.5">
      <Panel pad={false}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-[18px] pb-1 pt-4"><h3 className="text-[15.5px] font-semibold">Commercial comparison · normalised to 3 years incl. support</h3><Chip tone="ai" dot={false}>AI-normalised · assumptions shown</Chip></div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[14.5px]">
            <thead><tr>{['Supplier', 'As quoted', 'Normalised', 'Assumptions', 'Deviations'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {PROPOSALS.map(p => (
                <tr key={p.supplier} className="[&:last-child>td]:border-b-0">
                  <td className={td}><b>{p.supplier}</b>{!p.confirmed && <div className="mt-1"><Chip tone="warn">Pricing not confirmed</Chip></div>}</td>
                  <td className={cx(td, 'text-gv-fg2')}>{p.quoted}</td>
                  <td className={cx(td, 'font-semibold tabular-nums')}>{p.confirmed ? gbp(p.normalised) : '—'}</td>
                  <td className={cx(td, 'text-[13.5px] text-gv-fg2')}>{p.assumptions.join('; ')}</td>
                  <td className={cx(td, 'text-[13.5px]')}>{p.deviations}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-[18px] pb-4 text-[13.5px] text-gv-fg3">Prices extracted below 0.80 confidence must be confirmed before they're compared. The comparison never ranks suppliers for you.</div>
      </Panel>
      <div className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-2')}>
        <Panel className="flex flex-col gap-2">
          <div className="flex items-center justify-between"><h3 className="text-[15.5px] font-semibold">Scores</h3><Chip>2 of 3 evaluators submitted</Chip></div>
          <div className="flex items-center gap-2 rounded-xl bg-gv-sunk px-3 py-3 text-[14px] text-gv-fg2"><Lock className="h-4 w-4" aria-hidden />Scores stay hidden until Dan Moss submits.</div>
        </Panel>
        <Panel className="flex flex-col gap-2">
          <div className="flex items-center justify-between"><h3 className="text-[15.5px] font-semibold">Moderation · Migration approach</h3>{spread > 2 && <Chip tone="warn">Needed · spread {spread}</Chip>}</div>
          <div className="flex gap-2">{MODERATION_SCORES.map(([n, s]) => <div key={n} className="flex-1 rounded-xl bg-gv-sunk px-3 py-2 text-center"><div className="gv-display text-[24px] font-bold">{s}</div><div className="text-[12.5px] text-gv-fg3">{n}</div></div>)}</div>
          <Field label="Moderated score and reason"><input className={inputClass} placeholder="e.g. 4 · plan covers cut-over but not rollback" /></Field>
        </Panel>
      </div>
    </div>
  );
}

function Award() {
  const { toast } = useShell();
  const [approved, setApproved] = useState(false);
  return (
    <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
      <Panel className="flex flex-col gap-3">
        <div className="flex items-center justify-between"><h3 className="text-[15.5px] font-semibold">Award recommendation</h3><Chip tone={approved ? 'good' : 'warn'}>{approved ? 'Approved' : 'Awaiting approval'}</Chip></div>
        <KV rows={[['Supplier', 'Cirrus Lane · proposal version 2 (after BAFO)'], ['Full-term value', '£180,000 over 3 years'], ['Authority band', 'B · routed on £180,000'], ['Evaluation', 'Moderated · weighted 4.1 of 5'], ['Next', 'Draft agreement, then Phase 1 contract and onboarding']]} />
        <Note>The recommendation is a person's choice. Collabov never selects or awards.</Note>
        <Btn variant="primary" className="self-end" icon={<Check />} disabled={approved} onClick={() => { setApproved(true); toast('Award approved · draft agreement created'); }}>Approve award</Btn>
      </Panel>
      <div className="flex flex-col gap-3.5">
        <AiCard label="Letters · AI-drafted" meta="Sent only after award approval">
          <ul className="mb-0 mt-2 flex flex-col gap-1.5 text-[14px]">
            <li>Successful: Cirrus Lane</li>
            <li>Unsuccessful: Harrow Digital (sees only its own score summary)</li>
            <li>Unsuccessful: Ottery Cloud (sees only its own score summary)</li>
          </ul>
          <Btn size="sm" variant="primary" className="mt-2.5" icon={<Send />} disabled={!approved} onClick={() => toast('3 letters sent')}>Send letters</Btn>
        </AiCard>
        <Panel className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between"><h3 className="text-[15.5px] font-semibold">Negotiation record</h3><Chip dot={false}><Lock className="h-3 w-3" aria-hidden />Procurement, legal and vendor lead only</Chip></div>
          <div className="text-[14px] text-gv-fg2">BAFO round 1: Cirrus Lane moved year-1 support into the fixed price and accepted a 125% liability cap.</div>
        </Panel>
      </div>
    </div>
  );
}
