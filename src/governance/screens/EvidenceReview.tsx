import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Plus } from 'lucide-react';
import { ACCEPTANCE_CRITERIA, EVIDENCE, type EvidenceItem } from '../data';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Eyebrow, KV, Note, Panel } from '../ui';
import { cx, softSpring, spring } from '../lib';

/** P1.13 Evidence review and acceptance. Work, evidence and acceptance statuses stay separate. */
export default function EvidenceReview({ supplierView = false }: { supplierView?: boolean }) {
  const { toast, supplierCustomer } = useShell();
  const [evidence, setEvidence] = useState<EvidenceItem[]>(EVIDENCE);
  const [sel, setSel] = useState(0);
  const [criteria, setCriteria] = useState([true, true, false, false]);
  const [accepted, setAccepted] = useState(false);

  const conflict = evidence[2].tone !== 'good';
  const acceptedCount = evidence.filter(e => e.tone === 'good').length;
  const canAccept = criteria.every(Boolean) && !conflict && !accepted;
  const e = evidence[sel];

  const acceptEvidence = () => {
    setEvidence(list => list.map((x, i) => (i === sel ? { ...x, status: 'Accepted as evidence', tone: 'good' } : x)));
    setCriteria(c => c.map((v, i) => (i === 2 ? true : v)));
    toast('Deployment record accepted as evidence');
  };

  return (
    <>
      <div className="mb-5 flex flex-wrap items-start gap-3.5">
        <div className="min-w-[220px] flex-1">
          <Eyebrow>Pixel Forge · Customer portal rebuild · SOW version 1</Eyebrow>
          <h2 className="gv-display text-[20px] font-[650]">Milestone 2 · Payments and SSO</h2>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            <Chip tone="accent">Work: Completed</Chip>
            <Chip tone={acceptedCount === 3 ? 'good' : 'warn'}>Evidence: {acceptedCount} of 3 accepted</Chip>
            <Chip tone={accepted ? 'good' : 'neutral'}>Acceptance: {accepted ? 'Accepted' : 'Submitted'}</Chip>
          </div>
        </div>
        <div className="flex items-center gap-3 rounded-xl bg-gv-warn-soft p-3 text-gv-warn">
          <svg className="h-[42px] w-[42px] flex-none" viewBox="0 0 42 42" aria-hidden>
            <circle cx="21" cy="21" r="17" fill="none" stroke="currentColor" strokeOpacity={0.2} strokeWidth={4} />
            <motion.circle cx="21" cy="21" r="17" fill="none" stroke="currentColor" strokeWidth={4} strokeLinecap="round" transform="rotate(-90 21 21)" initial={{ pathLength: 0 }} animate={{ pathLength: 0.3 }} transition={{ duration: 1, ease: 'easeOut' }} />
          </svg>
          <div><b>Deemed accepted on 16 Dec</b><div className="text-[12px]">10 business days · clause 8.3</div></div>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-3.5 md:grid-cols-[220px_minmax(0,1fr)] xl:grid-cols-[260px_minmax(0,1fr)_300px]">
        <div>
          <Eyebrow className="mx-1 mb-2">Evidence</Eyebrow>
          {evidence.map((ev, i) => (
            <button
              key={ev.name}
              type="button"
              onClick={() => setSel(i)}
              className={cx('relative mb-2 w-full rounded-xl border-[0.5px] bg-gv-card p-3 text-left transition-[border-color,box-shadow]', i === sel ? 'border-gv-accent shadow-[0_0_0_3px_var(--gv-accent-soft)]' : 'border-gv-line')}
            >
              <b className="block text-[12.5px]">{ev.name}</b>
              <span className="mt-1.5 flex flex-wrap gap-1.5"><Chip dot={false}>{ev.source}</Chip><Chip tone={ev.tone}>{ev.status}</Chip></span>
            </button>
          ))}
          {!supplierView && <Btn size="sm" variant="ghost" icon={<Plus />} onClick={() => toast('Evidence request form opens here')}>Request more evidence</Btn>}
        </div>

        <AnimatePresence mode="wait">
          <motion.div key={sel} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }} transition={softSpring} className="min-h-[340px] min-w-0 rounded-[14px] border-[0.5px] border-gv-line bg-gv-card p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><b>{e.name}</b><Chip tone={e.tone}>{e.status}</Chip></div>
            {e.source === 'Jira' ? (
              <>
                <KV rows={[['Issue', <span className="gv-mono">PF-1182</span>], ['Status in Jira', 'Done'], ['Fix version', '2.4'], ['Released', '4 Dec 2026'], ['Prod deploy', <span className="text-gv-bad">Not recorded</span>]]} />
                <Note tone="bad" className="mt-3">Marked insufficient by Priya Shah: {e.reason}.</Note>
                <Note className="mt-2">Jira "Done" does not accept anything in Collabov. It only links evidence.</Note>
              </>
            ) : (
              <>
                <div className="overflow-x-auto rounded-[10px] bg-gv-sunk p-4 text-[12.5px]">
                  <Eyebrow className="mb-2">Preview</Eyebrow>
                  <table className="w-full">
                    <tbody>
                      {(sel === 0 ? [['Suite', 'Passed', 'Failed'], ['Payments', '142', '0'], ['SSO', '38', '0'], ['Checkout', '96', '0']] : [['Environment', 'Version', 'Deployed'], ['Staging', '2.4', '2 Dec 14:10'], ['Production', '2.4', '3 Dec 22:40']]).map((r, i) => (
                        <tr key={i}>{r.map(c => (i ? <td key={c} className="border-b-[0.5px] border-gv-line py-2 tabular-nums">{c}</td> : <th key={c} className="py-1.5 text-left text-[11.5px] font-semibold text-gv-fg3">{c}</th>))}</tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {e.tone === 'warn' && !supplierView && (
                  <div className="mt-3 flex justify-end gap-1.5">
                    <Btn size="sm" variant="danger" onClick={() => toast('Insufficient needs a reason · form opens here')}>Insufficient</Btn>
                    <Btn size="sm" variant="primary" icon={<Check />} onClick={acceptEvidence}>Accept as evidence</Btn>
                  </div>
                )}
                {supplierView && e.tone === 'bad' && <Btn size="sm" variant="primary" className="mt-3">Upload a replacement</Btn>}
              </>
            )}
          </motion.div>
        </AnimatePresence>

        <Panel className="md:col-span-2 xl:col-span-1">
          <h3 className="mb-1.5 text-[14px] font-semibold">Acceptance criteria</h3>
          {ACCEPTANCE_CRITERIA.map((c, i) => (
            <div key={c} className="flex items-start gap-2.5 border-b-[0.5px] border-gv-line py-2 text-[12.5px] last:border-b-0">
              <Checkbox checked={criteria[i]} onChange={v => !supplierView && setCriteria(cs => cs.map((x, j) => (j === i ? v : x)))} label={c} />
              <span>{c}</span>
            </div>
          ))}
          <AnimatePresence>
            {conflict && (
              <motion.div initial={false} exit={{ opacity: 0, height: 0, marginTop: 0, marginBottom: 0 }} transition={spring} className="my-2.5">
                <Note tone="warn" icon="warn">Decision blocked: the Jira record and the deployment file disagree on the release date.</Note>
              </motion.div>
            )}
          </AnimatePresence>
          {supplierView ? (
            <Note className="mt-2.5">{supplierCustomer} decides acceptance. You'll be notified of the outcome.</Note>
          ) : (
            <div className="mt-2.5 flex flex-col gap-1.5">
              <Btn variant="primary" className="justify-center" disabled={!canAccept} onClick={() => { setAccepted(true); toast('Milestone 2 accepted under SOW version 1'); }}>{accepted ? 'Accepted' : 'Accept milestone'}</Btn>
              <Btn className="justify-center" disabled={accepted}>Conditionally accept</Btn>
              <Btn variant="danger" className="justify-center" disabled={accepted}>Reject with reasons</Btn>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}
