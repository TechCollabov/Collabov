import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Send } from 'lucide-react';
import { APPROVALS, KEY_DATES } from '../data';
import { P } from '../paths';
import { useShell } from '../context';
import { AiCard, Btn, Checkbox, Chip, KV, Note, PageHeader, Panel, Sev, SourceChip, TableWrap } from '../ui';
import { cx, softSpring, spring, td, textareaClass, th, trClick, useNarrow } from '../lib';
import { ActivityTimeline, Timeline } from './parts';

/* ====================== Exception detail (P1.15) ====================== */

const DRAFT = `Hello Northbridge team,

Our records show service availability of 99.2% for November against the 99.5% target in Schedule 2, clause 2.1. This is the second miss in six months (June: 99.4%).

Please send a root-cause summary and remediation plan by 9 December so we can review it at the 10 December service review.

Priya Shah, Halden Group`;

function useCountdown(seconds: number) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const id = setInterval(() => setLeft(s => Math.max(0, s - 1)), 1000);
    return () => clearInterval(id);
  }, []);
  const d = Math.floor(left / 86400);
  const h = Math.floor((left % 86400) / 3600);
  const m = Math.floor((left % 3600) / 60);
  const s = left % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d}d ${pad(h)}:${pad(m)}:${pad(s)}`;
}

export function ExceptionDetail() {
  const navigate = useNavigate();
  const { toast } = useShell();
  const clock = useCountdown(2 * 86400 + 4 * 3600 + 12 * 60 + 9);
  const [sent, setSent] = useState(false);
  const [ref, narrow] = useNarrow<HTMLDivElement>(760);

  const timeline = [
    ...(sent ? [{ when: 'Just now', text: 'Email notice sent to Northbridge · copy kept on the record', now: true }] : [{ when: 'Now', text: 'Waiting for the message to Northbridge to be sent', now: true }]),
    { when: '1 Dec 16:40', text: 'Exception raised · owner assigned · response timer started (5 business days)' },
    { when: '1 Dec 16:38', text: "November service report uploaded by Priya Shah on Northbridge's behalf" },
  ];

  return (
    <>
      <div className="mb-5 flex flex-wrap items-start gap-3.5">
        <div className="min-w-[220px] flex-1">
          <div className="flex flex-wrap gap-2"><Chip tone="bad">High</Chip><Chip dot={false}>sla_breach</Chip><Chip tone="accent">{sent ? 'Waiting on supplier' : 'Open'} · L1</Chip></div>
          <h2 className="gv-display mt-2 text-[20px] font-[650]">Service availability below target in November</h2>
          <div className="text-gv-fg2">Northbridge IT · raised 1 Dec by the SLA rule · owner Priya Shah</div>
        </div>
        <Panel className="min-w-[220px]">
          <div className="text-[11.5px] text-gv-fg3">Supplier response due</div>
          <div className="gv-display text-[20px] font-semibold tabular-nums" aria-live="off">{clock}</div>
          <div className="text-[11.5px] text-gv-fg3">Next escalation: L2 · Head of IT (Rachel Wu)</div>
        </Panel>
      </div>

      <div ref={ref} className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1fr)_340px]')}>
        <div className="flex flex-col gap-3">
          <Panel>
            <h3 className="mb-2 text-[14px] font-semibold">What triggered it</h3>
            <KV rows={[
              ['Rule', 'SLA result = breached → raise sla_breach (High for availability)'],
              ['Source record', <SourceChip onClick={() => navigate(P.engagement('service-levels'))}>Service availability · Nov · 99.2% vs 99.5%</SourceChip>],
              ['Contract', 'Schedule 2, clause 2.1'],
              ['Linked', 'SOW-1.02 · Obligation OB-017 (monthly report)'],
            ]} />
          </Panel>
          <Panel>
            <h3 className="mb-2.5 text-[14px] font-semibold">Timeline</h3>
            <ActivityTimeline items={timeline} />
          </Panel>
        </div>

        <AiCard label="Draft message · AI" meta="Edit before sending">
          <textarea className={cx(textareaClass, 'mt-2 text-[12.5px]')} rows={10} defaultValue={DRAFT} aria-label="Message to Northbridge" />
          <div className="mt-2 flex gap-1.5"><SourceChip>Schedule 2 · 2.1</SourceChip><SourceChip>SLA result · Jun</SourceChip></div>
          <Note icon="mail" className="mt-2.5">Northbridge isn't on Collabov yet, so this goes as an email notice and is logged here.</Note>
          <div className="mt-2.5 flex justify-end gap-1.5">
            <Btn size="sm" onClick={() => toast('Resolving needs a reason · form opens here')}>Resolve</Btn>
            <Btn size="sm" variant="primary" icon={<Send />} disabled={sent} onClick={() => { setSent(true); toast('Sent to Northbridge by email notice'); }}>{sent ? 'Sent' : 'Send to supplier'}</Btn>
          </div>
        </AiCard>
      </div>
    </>
  );
}

/* ====================== Approvals inbox (P1.24) ====================== */

export function Approvals() {
  const { toast, setApprovalsWaiting } = useShell();
  const [sel, setSel] = useState(0);
  const [approved, setApproved] = useState<Set<number>>(new Set());
  const [ref, narrow] = useNarrow<HTMLDivElement>(720);
  const a = APPROVALS[sel];
  const done = approved.has(sel);

  const approve = () => {
    const next = new Set(approved).add(sel);
    setApproved(next);
    setApprovalsWaiting(APPROVALS.length - next.size);
    toast('Approved · requester notified');
  };

  return (
    <div ref={ref} className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[340px_minmax(0,1fr)]')}>
      <Panel pad={false} className="h-fit p-1.5">
        {APPROVALS.map((r, i) => (
          <button
            key={r.title}
            type="button"
            onClick={() => setSel(i)}
            className={cx('relative w-full rounded-xl px-3 py-3 text-left transition-colors', i !== sel && 'hover:bg-gv-sunk')}
            aria-current={i === sel}
          >
            {i === sel && <motion.span layoutId="approval-sel" transition={spring} className="absolute inset-0 rounded-xl bg-gv-accent-soft" />}
            <span className="relative flex items-center justify-between gap-2"><b>{r.title}</b>{approved.has(i) && <Chip tone="good">Approved</Chip>}</span>
            <span className="relative text-[12px] text-gv-fg3">{r.type} · {r.requester} · waiting {r.waiting}</span>
          </button>
        ))}
      </Panel>
      <AnimatePresence mode="wait">
        <motion.div key={sel} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }} transition={softSpring}>
          <Panel className="flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="gv-display text-[20px] font-[650]">{a.title}</h2><Chip tone={done ? 'good' : 'warn'}>{done ? 'Approved' : 'Waiting for you'}</Chip></div>
            <KV rows={[['Type', a.type], ['Amount', a.amount], ['Authority band', a.band], ['Requested by', a.requester]]} />
            <div className="rounded-xl bg-gv-sunk px-4 py-3.5">
              <div className="mb-2 text-[11.5px] font-semibold uppercase tracking-[0.04em] text-gv-fg3">Exact request</div>
              <KV rows={a.payload} />
            </div>
            <Note tone="accent" icon="shield">You are approving this version · <span className="gv-mono">{a.hash}</span>. If anything changes after you approve, the approval is cancelled and comes back to you.</Note>
            {!done && (
              <div className="flex flex-wrap justify-end gap-2">
                <Btn onClick={() => toast('Change request sent to ' + a.requester)}>Request changes</Btn>
                <Btn variant="danger" onClick={() => toast('Rejection needs a reason · form opens here')}>Reject</Btn>
                <Btn variant="primary" icon={<Check />} onClick={approve}>Approve</Btn>
              </div>
            )}
          </Panel>
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/* ====================== Key dates and renewal pipeline (P1.17) ====================== */

export function KeyDates() {
  const { toast } = useShell();
  const [owners, setOwners] = useState<Record<number, string>>({});
  return (
    <>
      <PageHeader title="Renewal pipeline" sub="Every date that needs a decision, with the date you must act by." aside={<Chip dot={false}>Next 12 months</Chip>} />
      <Panel className="mb-3.5">
        <Timeline
          label="Key dates over the next 12 months"
          today={2}
          months={[['Dec', 2], ['Feb', 20], ['Apr', 38], ['Jun', 56], ['Aug', 74], ['Oct', 92]]}
          events={[
            { at: 12, label: 'Northbridge · act by 31 Dec', tone: 'bad', up: true },
            { at: 14, label: 'Arden · 5 Jan', tone: 'bad' },
            { at: 30, label: 'Kestrel · 1 Feb', tone: 'neutral', up: true },
            { at: 46, label: 'Pixel Forge · 16 Apr', tone: 'neutral' },
          ]}
        />
      </Panel>
      <Panel pad={false}>
        <TableWrap>
          <table className="w-full border-collapse text-[13px]">
            <thead><tr>{['Supplier', 'Key date', 'Date', 'Act by', 'Notice method', 'Owner'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {KEY_DATES.map((k, i) => {
                const owner = k.owner ?? owners[i];
                return (
                  <tr key={k.what} className={trClick}>
                    <td className={td}><b>{k.supplier}</b></td>
                    <td className={td}>{k.what} {k.autoRenews && <Chip tone="warn" dot={false}>Auto-renews</Chip>}</td>
                    <td className={cx(td, 'tabular-nums')}>{k.date}</td>
                    <td className={cx(td, 'tabular-nums')}>
                      <b className={cx(k.tone === 'bad' && 'text-gv-bad', k.tone === 'warn' && 'text-gv-warn')}>{k.actBy}</b>
                      <div className="text-[11.5px] text-gv-fg3">in {k.inDays}</div>
                    </td>
                    <td className={td}>{k.method}</td>
                    <td className={td}>
                      {owner ? (
                        <motion.span initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="inline-block">{owner}</motion.span>
                      ) : (
                        <Btn size="sm" variant="danger" onClick={e => { e.stopPropagation(); setOwners(o => ({ ...o, [i]: 'Sam Okafor' })); toast('Owner assigned · reminder set for 22 Dec'); }}>Assign owner</Btn>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      </Panel>
    </>
  );
}

/* ====================== Monthly service review pack (P1.15 / M13-R02) ====================== */

const PACK: [string, string, 'bad' | 'warn' | 'good'][] = [
  ['Service levels', '5 of 6 met · availability breached (99.2%)', 'bad'],
  ['Open exceptions', '3 open · 1 high · oldest 9 days', 'warn'],
  ['Overdue obligations', 'Insurance evidence (9 days)', 'warn'],
  ['Evidence gaps', 'None this period', 'good'],
  ['Risks', 'Key-person dependency on service desk lead · moderate', 'warn'],
  ['Key dates', 'Renewal action-by 31 Dec · decision needed', 'bad'],
];

export function ServiceReview() {
  const { toast } = useShell();
  const [included, setIncluded] = useState(PACK.map(() => true));
  const [ref, narrow] = useNarrow<HTMLDivElement>(640);
  return (
    <>
      <PageHeader
        eyebrow="Meeting · 10 December 10:00 · Teams"
        title="December service review pack"
        sub="Drafted by Collabov on 3 December from this month's records. Edit, then share with Northbridge."
        aside={<Btn variant="primary" icon={<Send />} onClick={() => toast('Pack shared · internal notes withheld')}>Share with supplier</Btn>}
      />
      <div ref={ref} className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-2')}>
        {PACK.map(([t, d, tone], i) => (
          <Panel key={t} className={cx('gv-lift flex items-start gap-3 transition-opacity', !included[i] && 'opacity-55')}>
            <Sev tone={tone} />
            <div className="min-w-0 flex-1"><b>{t}</b><div className="text-[12.5px] text-gv-fg2">{d}</div></div>
            <Checkbox checked={included[i]} onChange={v => setIncluded(arr => arr.map((x, j) => (j === i ? v : x)))} label={`Include ${t}`} />
          </Panel>
        ))}
      </div>
      <AiCard label="Proposed agenda · AI" className="mt-3.5">
        <ol className="mb-0 mt-2 list-decimal pl-[18px] leading-[1.8]">
          <li>November availability breach and remediation plan (EX-0142)</li>
          <li>Renewal intent before 31 December</li>
          <li>Outstanding insurance evidence</li>
          <li>Actions from 12 November (2 open)</li>
        </ol>
      </AiCard>
      <Note className="mt-3">After the meeting, upload notes and Collabov drafts minutes and actions for you to approve. Actions become work items with owners and due dates.</Note>
    </>
  );
}
