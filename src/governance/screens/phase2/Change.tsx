import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, PenLine, Lock, Pause, Send } from 'lucide-react';
import { DISPUTE_CHRONOLOGY, DISPUTE_LADDER, DISPUTE_STATES } from '../../data2';
import { useShell } from '../../context';
import { AiCard, Btn, Chip, Field, KV, Note, OptionCard, PageHeader, Panel, SourceChip, Stepper } from '../../ui';
import { cx, gbp, inputClass, softSpring, spring, td, textareaClass, th, useNarrow } from '../../lib';

/* ====================== P2.3 Change control (Journey G) ====================== */

const CHANGE_STATES = ['Draft', 'Submitted', 'Impact assessed', 'Awaiting approval', 'Approved', 'Sent for signature', 'Executed'];

export function ChangeRequest() {
  const { toast } = useShell();
  const [state, setState] = useState(4); // index into CHANGE_STATES, 1-based for the Stepper
  const [ref, narrow] = useNarrow<HTMLDivElement>(780);
  const days = 15;
  const rate = 650;
  const cost = days * rate;

  const advance = () => {
    const next = state + 1;
    setState(next);
    toast(next === 5 ? 'Approved by Finance Director · signature needs a separate send approval' : next === 6 ? 'Sent to DocuSign for signature' : 'Executed · SOW version 2 is the baseline from 1 Jan 2027');
  };

  return (
    <>
      <PageHeader
        eyebrow="Phase 2 · change control · Northbridge IT"
        title={<span className="flex flex-wrap items-center gap-2">CR-007 · Intune migration support <Chip tone="warn">Retrospective change</Chip></span>}
        sub="Detected by rule: 15 timesheet days logged against no SOW line for more than 10 business days."
      />
      <Stepper steps={CHANGE_STATES} current={state} />

      <div ref={ref} className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1fr)_minmax(0,1fr)]')}>
        <div className="flex flex-col gap-3.5">
          <Panel className="flex flex-col gap-3">
            <h3 className="text-[15.5px] font-semibold">Impact</h3>
            <div className="flex items-end justify-between rounded-xl bg-gv-sunk px-4 py-3">
              <span className="text-[14px] text-gv-fg2">{days} days × {gbp(rate)} (rate line RL-07, Schedule 4)</span>
              <span className="gv-display text-[26px] font-bold tabular-nums">{gbp(cost)}</span>
            </div>
            <KV rows={[
              ['Schedule impact', '0 business days · work already done'],
              ['Affected SOW lines', 'New line SOW-1.07 (Intune migration support)'],
              ['Affected SLAs', 'None'],
              ['Affected obligations', 'Monthly report must include SOW-1.07'],
              ['Authority band', 'A (up to £25,000) → routed to B because the change is retrospective'],
              ['Approver', 'Finance Director (Ade Bello)'],
            ]} />
            <Note tone="warn" icon="warn">The work was done before approval, so this is a retrospective change and needs one approval level higher than its cost would.</Note>
          </Panel>
          <Panel className="flex flex-col gap-2">
            <h3 className="text-[15.5px] font-semibold">Supplier response</h3>
            <div className="flex items-center justify-between gap-2"><span>Northbridge accepted the cost on 3 Dec (by email, logged here)</span><Chip tone="good">Accepted</Chip></div>
            <div className="text-[13.5px] text-gv-fg3">Responses are due within 5 business days. Up to 3 counter-proposals, then an issue is proposed.</div>
          </Panel>
        </div>

        <AiCard label="Contract change note · AI-drafted" meta="Edit before approval">
          <textarea className={cx(textareaClass, 'mt-2 text-[14px]')} rows={12} aria-label="Contract change note" defaultValue={`Contract Change Note CCN-007

Agreement: Master Services Agreement between Halden Group plc and Northbridge IT Services Ltd dated 1 April 2023.

1. A new SOW line SOW-1.07 "Intune migration support" is added, delivered 2 to 27 November 2026.
2. Charges: 15 days at the Senior engineer rate in Schedule 4 (£650.00 per day), total ${gbp(cost)} excluding VAT.
3. No change to service levels or the term.
4. SOW version 2 takes effect from 1 January 2027. Evidence recorded under SOW version 1 stays on version 1.`} />
          <div className="mt-2 flex gap-1.5"><SourceChip>Schedule 4 · RL-07</SourceChip><SourceChip>Timesheets TS-1102</SourceChip></div>
          <div className="mt-3 flex flex-wrap justify-end gap-1.5">
            {state <= 4 && <><Btn size="sm" variant="danger">Reject</Btn><Btn size="sm" variant="primary" icon={<Check />} onClick={advance}>Approve {gbp(cost)}</Btn></>}
            {state === 5 && <Btn size="sm" variant="primary" icon={<PenLine />} onClick={advance}>Approve sending for signature</Btn>}
            {state === 6 && <Btn size="sm" variant="primary" onClick={advance}>Mark signed (DocuSign)</Btn>}
            {state === 7 && <Chip tone="good">Executed · SOW v2</Chip>}
          </div>
        </AiCard>
      </div>
    </>
  );
}

/* ====================== P2.6 Dispute ====================== */

export function DisputeRecord() {
  const { toast, openInspector, closeInspector } = useShell();
  const [stage, setStage] = useState(4); // Evidenced breach
  const [noticeApproved, setNoticeApproved] = useState(false);
  const [ref, narrow] = useNarrow<HTMLDivElement>(780);

  const toDispute = () =>
    openInspector({
      title: 'Move to dispute',
      subtitle: 'Needs the vendor lead and legal',
      body: (
        <div className="flex flex-col gap-3">
          <Note>Moving to dispute needs approval from both the vendor lead (Priya Shah) and legal (Dan Moss). Each step records who, when and why.</Note>
          <Field label="Reason"><textarea className={textareaClass} rows={3} defaultValue="Kestrel has not responded to the evidenced breach within 10 business days." /></Field>
          <div className="flex justify-end gap-2">
            <Btn onClick={closeInspector}>Cancel</Btn>
            <Btn variant="primary" onClick={() => { setStage(5); closeInspector(); toast('Sent to Priya Shah and Dan Moss for approval'); }}>Request both approvals</Btn>
          </div>
        </div>
      ),
    });

  return (
    <>
      <PageHeader
        eyebrow="Phase 2 · disputes · Kestrel Data"
        title={<span className="flex flex-wrap items-center gap-2">DS-003 · Timesheet days not worked <Chip tone="accent">Negotiation</Chip></span>}
        sub="8 days billed while the data platform was frozen for audit (1–7 Oct). £5,200.00 in question."
      />

      <Panel className="mb-3.5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2"><h3 className="text-[15.5px] font-semibold">Issue ladder</h3><span className="text-[13.5px] text-gv-fg3">States: {DISPUTE_STATES.join(' → ')}, or Settled / Withdrawn</span></div>
        <Stepper steps={[...DISPUTE_LADDER]} current={stage} />
        <div className="flex flex-wrap gap-2 text-[14px] text-gv-fg2">
          <span>Potential breach cites <b>MSA clause 7.3</b> (required).</span>
          <span>Evidenced breach links <b>EV-0981</b> (required).</span>
        </div>
        {stage < 5 && <Btn size="sm" className="mt-3" onClick={toDispute}>Move to dispute</Btn>}
      </Panel>

      <div ref={ref} className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]')}>
        <AiCard label="Chronology · AI-drafted from records" meta="A person confirms it">
          <ol className="mt-2 flex flex-col gap-2.5">
            {DISPUTE_CHRONOLOGY.map(c => (
              <li key={c.date} className="grid grid-cols-[96px_minmax(0,1fr)] gap-2 text-[14px]">
                <span className="tabular-nums text-gv-fg3">{c.date}</span>
                <span>{c.text}{c.cite && <span className="ml-1.5"><SourceChip>{c.cite}</SourceChip></span>}</span>
              </li>
            ))}
          </ol>
          <Note className="mt-3">AI drafts a neutral record. It never decides who is right, never threatens and never sends anything.</Note>
          <div className="mt-2.5 flex justify-end gap-1.5"><Btn size="sm">Edit</Btn><Btn size="sm" variant="primary" icon={<Lock />} onClick={() => toast('Evidence bundle sealed · sha256 7d1a…c0e4')}>Confirm and seal bundle</Btn></div>
        </AiCard>

        <div className="flex flex-col gap-3.5">
          <Panel pad={false}>
            <div className="flex items-center justify-between px-[18px] pb-1 pt-4"><h3 className="text-[15.5px] font-semibold">Held invoice lines</h3><Chip tone="warn" dot={false}><Pause className="h-3 w-3" aria-hidden />Excluded from exports</Chip></div>
            <table className="w-full border-collapse text-[14.5px]">
              <thead><tr><th className={th}>Line</th><th className={th}>Description</th><th className={cx(th, 'text-right')}>Amount</th></tr></thead>
              <tbody>
                <tr><td className={cx(td, 'gv-mono')}>KD-1107 / 2</td><td className={td}>Contractor A · 5 days</td><td className={cx(td, 'text-right tabular-nums')}>{gbp(3250)}</td></tr>
                <tr className="[&>td]:border-b-0"><td className={cx(td, 'gv-mono')}>KD-1107 / 4</td><td className={td}>Contractor C · 3 days</td><td className={cx(td, 'text-right tabular-nums')}>{gbp(1950)}</td></tr>
              </tbody>
            </table>
            <div className="px-[18px] pb-4 text-[13.5px] text-gv-fg3">Released on settlement or withdrawal. If it ends without settlement, finance releases or rejects them.</div>
          </Panel>
          <Panel className="flex flex-col gap-2.5">
            <div className="flex items-center justify-between"><h3 className="text-[15.5px] font-semibold">Formal notice</h3><Chip tone={noticeApproved ? 'accent' : 'neutral'}>{noticeApproved ? 'Approved · ready to send' : 'Not sent'}</Chip></div>
            <KV rows={[['Method', 'Email and recorded delivery (clause 19)'], ['Address', 'legal@kestreldata.example · 4 Quay St, Bristol'], ['Proof of delivery', 'Uploaded after sending']]} />
            <div className="flex flex-wrap justify-end gap-1.5">
              {!noticeApproved ? <Btn size="sm" onClick={() => { setNoticeApproved(true); toast('Notice approved by Dan Moss (legal)'); }}>Request approval</Btn> : <Btn size="sm" variant="primary" icon={<Send />} onClick={() => toast('Notice sent · upload proof of delivery')}>Send notice</Btn>}
            </div>
          </Panel>
          <Panel className="flex flex-col gap-2">
            <h3 className="text-[15.5px] font-semibold">Settlement</h3>
            <Field label="Proposed terms"><input className={inputClass} defaultValue="Credit note for 8 days (£5,200.00)" /></Field>
            <div className="text-[13.5px] text-gv-fg3">A settlement with money recovered creates a value entry for finance to validate.</div>
          </Panel>
        </div>
      </div>
    </>
  );
}

/* ====================== Supplier: respond to a change request ====================== */

export function SupplierChangeResponse() {
  const { toast, supplierCustomer } = useShell();
  const [choice, setChoice] = useState<'accept' | 'counter' | 'reject'>('counter');
  const [sent, setSent] = useState(false);
  return (
    <>
      <PageHeader
        eyebrow={`Change request from ${supplierCustomer} · respond by 9 Dec (5 business days)`}
        title={<span className="flex flex-wrap items-center gap-2">CR-011 · Add Apple Pay to checkout <Chip tone={sent ? 'good' : 'warn'}>{sent ? 'Response sent' : 'Awaiting your response'}</Chip></span>}
      />
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
        <Panel className="flex flex-col gap-3">
          <h3 className="text-[15.5px] font-semibold">What they asked for</h3>
          <p className="m-0 text-gv-fg2">Add Apple Pay as a payment option in the checkout built under milestone 2. Must pass the same regression suite.</p>
          <KV rows={[['Their estimate', '6 days × £720 = £4,320.00'], ['Affects', 'M2 Payments and SSO · acceptance criteria'], ['Schedule', 'Up to +3 business days on M2']]} />
        </Panel>
        <Panel className="flex flex-col gap-3">
          <h3 className="text-[15.5px] font-semibold">Your response</h3>
          {([['accept', 'Accept as proposed', 'The change goes to their approval at £4,320.00.'], ['counter', 'Counter-propose', 'Version 1 of 3. After 3 versions, an issue is proposed.'], ['reject', 'Reject', 'Give a reason the customer can see.']] as const).map(([k, t, d]) => (
            <OptionCard key={k} selected={choice === k} onSelect={() => setChoice(k)} title={t} description={d} />
          ))}
          <AnimatePresence>
            {choice === 'counter' && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} transition={softSpring} className="grid grid-cols-2 gap-2.5">
                <Field label="Days"><input className={inputClass} defaultValue="8" /></Field>
                <Field label="Day rate"><input className={inputClass} defaultValue="£720.00" /></Field>
              </motion.div>
            )}
          </AnimatePresence>
          <Btn variant="primary" className="self-end" disabled={sent} onClick={() => { setSent(true); toast('Response sent to ' + supplierCustomer); }}>Send response</Btn>
          {sent && <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={spring}><Note>Internal notes from {supplierCustomer} are never shown to you; you see their decision and reason.</Note></motion.div>}
        </Panel>
      </div>
    </>
  );
}
