import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Calendar, Check, FileText, LineChart, Link2, Mail, Plus, Upload, X } from 'lucide-react';
import { SLA_AVAILABILITY, SLA_MONTHS, SLA_RESULTS, SOW_LINES, WORK_BOARD, type SowLine } from '../data';
import { P } from '../paths';
import { useShell } from '../context';
import { AiCard, Avatar, Btn, Chip, Field, KV, Note, Panel, RagStatus, SupplierMark, TableWrap, Tabs } from '../ui';
import { cx, inputClass, softSpring, td, textareaClass, th, trClick, useNarrow } from '../lib';
import { ActivityTimeline, PdfIcon, Timeline } from './parts';

const TABS = [
  ['summary', 'Summary'],
  ['sow', 'SOW and commitments'],
  ['delivery', 'Delivery'],
  ['service-levels', 'Service levels'],
  ['exceptions', 'Exceptions'],
  ['governance', 'Governance'],
  ['documents', 'Documents'],
  ['history', 'History'],
] as const;
type TabKey = (typeof TABS)[number][0];

/** P1.8 / P1.11 Engagement overview — one record for contract, SOW, work, evidence, SLAs and exceptions. */
export default function Engagement() {
  const { tab = 'summary' } = useParams();
  const navigate = useNavigate();
  const { openInspector, closeInspector, toast } = useShell();
  const active = (TABS.some(([k]) => k === tab) ? tab : 'summary') as TabKey;

  const invite = () =>
    openInspector({
      title: 'Invite Northbridge IT',
      subtitle: 'External invitation · needs approval',
      body: (
        <div className="flex flex-col gap-3">
          <Field label="Supplier contact"><input className={inputClass} defaultValue="ops-lead@northbridge.example" /></Field>
          <h4 className="text-[15.5px] font-semibold">They will see</h4>
          <ul className="flex flex-col gap-1.5 text-[14px]">
            {['Engagement summary and key dates', 'SOW lines and acceptance criteria', 'Exceptions raised to them', 'Evidence requests'].map(x => (
              <li key={x} className="flex items-center gap-2"><Check className="h-4 w-4 text-gv-good" aria-hidden />{x}</li>
            ))}
          </ul>
          <h4 className="text-[15.5px] font-semibold">They will not see</h4>
          <ul className="flex flex-col gap-1.5 text-[14px] text-gv-fg2">
            {['Internal notes', 'Risk register', 'Other suppliers'].map(x => (
              <li key={x} className="flex items-center gap-2"><X className="h-4 w-4 text-gv-bad" aria-hidden />{x}</li>
            ))}
          </ul>
          <div className="flex justify-end"><Btn variant="primary" onClick={() => { closeInspector(); toast('Sent for approval · see Approvals'); }}>Request approval</Btn></div>
        </div>
      ),
    });

  return (
    <>
      <div className="mb-5 flex flex-wrap items-start gap-3.5">
        <SupplierMark color="#2E86AB" mark="NB" size={46} />
        <div className="min-w-[220px] flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="gv-display text-[22px] font-[650]">Northbridge IT · Managed IT services</h2>
            <Chip tone="good">Active</Chip>
            <Chip dot={false}>Not on Collabov</Chip>
          </div>
          <div className="mt-1 tabular-nums text-gv-fg2">£960,000 contract value (£20,000 a month) · 1 Apr 2023 to 31 Mar 2027 · Engagement owner Priya Shah</div>
        </div>
        <Btn icon={<Mail />} onClick={invite}>Invite supplier</Btn>
      </div>

      <Tabs id="engagement" items={TABS.map(([k, l]) => [k, l] as [TabKey, string])} value={active} onChange={k => navigate(P.engagement(k), { replace: true })} />

      <AnimatePresence mode="wait">
        <motion.div key={active} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, transition: { duration: 0.1 } }} transition={softSpring}>
          {active === 'summary' && <SummaryTab />}
          {active === 'sow' && <SowTab />}
          {active === 'delivery' && <DeliveryTab />}
          {active === 'service-levels' && <ServiceLevelsTab />}
          {active === 'exceptions' && <ExceptionsTab />}
          {active === 'governance' && <GovernanceTab />}
          {active === 'documents' && <DocumentsTab />}
          {active === 'history' && <HistoryTab />}
        </motion.div>
      </AnimatePresence>
    </>
  );
}

/* ---------- Summary ---------- */

function SummaryTab() {
  const navigate = useNavigate();
  const [ref, narrow] = useNarrow<HTMLDivElement>(700);
  return (
    <div ref={ref}>
      <div className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]')}>
        <Panel>
          <div className="flex items-center justify-between"><h3 className="text-[15.5px] font-semibold">Key dates</h3><Btn size="sm" variant="ghost" onClick={() => navigate(P.keyDates)}>All key dates</Btn></div>
          <Timeline
            label="Key dates from December 2026 to March 2027"
            today={1.5}
            months={[['Dec', 2], ['Jan', 25], ['Feb', 50], ['Mar', 75], ['Apr', 97]]}
            events={[
              { at: 7, label: 'Service review · 10 Dec', tone: 'accent', up: true },
              { at: 24, label: 'Action-by · 31 Dec', tone: 'bad' },
              { at: 51, label: 'Fast-track checks · 31 Jan', tone: 'warn', up: true },
              { at: 93, label: 'Term ends', tone: 'neutral' },
            ]}
          />
          <Note tone="warn" icon="clock" className="mt-1.5">To stop auto-renewal you must serve 90 days notice by <b>31 December</b> under MSA 14.1, by recorded delivery to the address in clause 22.</Note>
        </Panel>
        <Panel className="flex flex-col gap-3">
          <div className="flex items-center justify-between"><h3 className="text-[15.5px] font-semibold">Health</h3><RagStatus rag="r" /></div>
          <ul className="flex flex-col gap-2 text-[14px]">
            <li className="flex items-center gap-2"><LineChart className="h-4 w-4 text-gv-bad" aria-hidden />Availability breached in Nov (99.2%)</li>
            <li className="flex items-center gap-2"><Calendar className="h-4 w-4 text-gv-bad" aria-hidden />Renewal decision not recorded</li>
            <li className="flex items-center gap-2"><FileText className="h-4 w-4 text-gv-warn" aria-hidden />4 contract items to confirm</li>
          </ul>
          <div className="h-px bg-gv-line" />
          <h3 className="text-[15.5px] font-semibold">Last governance meeting</h3>
          <div className="text-[14px] text-gv-fg2">Monthly service review · 12 Nov · 6 actions, 4 closed</div>
          <Btn size="sm" className="self-start" onClick={() => navigate(P.serviceReview)}>Prepare December pack</Btn>
        </Panel>
      </div>
      <div className={cx('mt-3.5 grid gap-3.5', narrow ? 'grid-cols-2' : 'grid-cols-4')}>
        {([['Obligations', 41, '38 on track'], ['SLA definitions', 6, '1 breached in Nov'], ['SOW lines', 12, '3 need acceptance criteria'], ['Open exceptions', 3, '1 high']] as const).map(([k, v, s]) => (
          <div key={k} className="flex min-w-0 flex-col gap-1.5 rounded-[14px] border-[0.5px] border-gv-line bg-gv-card px-4 py-3.5 shadow-gv-sm">
            <span className="text-[13.5px] font-medium text-gv-fg2">{k}</span>
            <span className="gv-display text-[30px] font-bold leading-none tabular-nums">{v}</span>
            <span className="text-[13px] text-gv-fg3">{s}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- SOW line editor (P1.8) ---------- */

function SowTab() {
  const { openInspector, closeInspector, toast } = useShell();
  const [lines, setLines] = useState<SowLine[]>(SOW_LINES);

  const editLine = (line: SowLine) => {
    const draft = { ...line };
    openInspector({
      title: line.ref,
      subtitle: `${line.type} · SOW version 1`,
      body: <SowLineEditor draft={draft} onSave={() => { setLines(ls => ls.map(l => (l.ref === line.ref ? { ...draft } : l))); closeInspector(); toast('Line saved to draft version 2'); }} />,
    });
  };

  return (
    <>
      <Note tone="accent" className="mb-3">SOW version 1 · approved 4 Apr 2023. Changing a description, acceptance criteria or price creates version 2 and needs approval.</Note>
      <Panel pad={false}>
        <TableWrap>
          <table className="w-full border-collapse text-[14.5px]">
            <thead><tr>{['Reference', 'Description', 'Type', 'Acceptance criteria', 'Due', 'Owner', 'Obligations'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {lines.map(l => (
                <tr key={l.ref} className={trClick} onClick={() => editLine(l)}>
                  <td className={cx(td, 'gv-mono')}>{l.ref}</td>
                  <td className={td}><b>{l.description}</b></td>
                  <td className={td}><Chip dot={false}>{l.type}</Chip></td>
                  <td className={cx(td, 'max-w-[260px]')}>{l.acceptance || <Chip tone="warn">Missing</Chip>}</td>
                  <td className={cx(td, 'tabular-nums')}>{l.due}</td>
                  <td className={td}>{l.owner}</td>
                  <td className={cx(td, 'tabular-nums')}>{l.obligations}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </Panel>
      <div className="mt-3.5 flex justify-end gap-2">
        <Btn onClick={() => toast('Draft saved')}>Save draft</Btn>
        <Btn variant="primary" onClick={() => toast('SOW version 2 sent for approval')}>Submit for approval</Btn>
      </div>
    </>
  );
}

const SUGGESTED_CRITERIA = 'Change log shows all tenant admin requests closed within 2 business days; monthly report lists any exceptions.';

function SowLineEditor({ draft, onSave }: { draft: SowLine; onSave: () => void }) {
  const [desc, setDesc] = useState(draft.description);
  const [acc, setAcc] = useState(draft.acceptance);
  const material = desc !== draft.description || acc !== draft.acceptance;
  return (
    <div className="flex flex-col gap-3">
      <Field label="Description"><input className={inputClass} value={desc} onChange={e => setDesc(e.target.value)} /></Field>
      <Field label="Acceptance criteria"><textarea className={textareaClass} rows={3} value={acc} placeholder="What evidence proves this is done?" onChange={e => setAcc(e.target.value)} /></Field>
      <div className="grid grid-cols-2 gap-2.5">
        <Field label="Due"><input className={inputClass} defaultValue={draft.due} /></Field>
        <Field label="Owner"><input className={inputClass} defaultValue={draft.owner} /></Field>
      </div>
      <AnimatePresence>
        {material && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            <Note tone="warn" icon="warn">This is a material change. Saving creates SOW version 2 and the current approval no longer covers it.</Note>
          </motion.div>
        )}
      </AnimatePresence>
      {!acc && (
        <AiCard label="Suggested criteria" className="!px-3.5 !py-3">
          <p className="mb-0 mt-1.5 text-[14px]">"{SUGGESTED_CRITERIA}"</p>
          <div className="mt-2 flex gap-1.5"><Btn size="sm" onClick={() => setAcc(SUGGESTED_CRITERIA)}>Use this</Btn></div>
        </AiCard>
      )}
      <div className="flex justify-end">
        <Btn variant="primary" onClick={() => { draft.description = desc; draft.acceptance = acc; onSave(); }}>Save line</Btn>
      </div>
    </div>
  );
}

/* ---------- Delivery board (P1.11 work item status model) ---------- */

function DeliveryTab() {
  const navigate = useNavigate();
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-gv-fg2">Work items for Northbridge · native tracking, Jira optional</span>
        <span className="flex gap-1.5">
          <Chip dot={false}><Link2 className="h-3 w-3" aria-hidden />Jira · not connected</Chip>
          <Btn size="sm" icon={<Plus />}>Work item</Btn>
        </span>
      </div>
      <div className="grid grid-cols-[repeat(5,minmax(200px,1fr))] gap-3 overflow-x-auto pb-1.5">
        {Object.entries(WORK_BOARD).map(([col, items]) => (
          <div key={col} className="min-w-0 rounded-[14px] bg-gv-sunk p-2.5">
            <h4 className="mx-1 mb-2.5 mt-0.5 flex items-center gap-1.5 text-[13.5px] font-semibold">{col}<span className="font-medium text-gv-fg3">{items.length}</span></h4>
            {items.map((w, i) => (
              <motion.div
                key={w.ref}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...softSpring, delay: i * 0.05 }}
                drag
                dragSnapToOrigin
                whileDrag={{ scale: 1.04, rotate: -1.5, zIndex: 10, boxShadow: '0 20px 40px -12px rgba(0,0,0,0.35)' }}
                className="gv-lift mb-2 cursor-grab rounded-[11px] border-[0.5px] border-gv-line bg-gv-card px-3 py-2.5 text-[14px] shadow-gv-sm active:cursor-grabbing"
              >
                <div className="gv-mono text-[12.5px] text-gv-fg3">{w.ref} · {w.line}</div>
                <div className="mb-1.5 mt-0.5 font-semibold">{w.title}</div>
                {w.blockedReason && <div className="mb-1.5 rounded-lg bg-gv-bad-soft px-2 py-1.5 text-[13px] text-gv-bad">{w.blockedReason}</div>}
                <div className="flex flex-wrap items-center gap-1.5 text-[13px] text-gv-fg3">
                  <Avatar initials={w.owner} size={20} />
                  {w.evidence && <Chip tone="warn" dot={false}>{w.evidence}</Chip>}
                  {w.completedNotAccepted && <Chip dot={false}>Completed, not accepted</Chip>}
                </div>
              </motion.div>
            ))}
          </div>
        ))}
      </div>
      <Note className="mt-3">
        Completed and Accepted are separate. A Jira issue marked Done never accepts anything; acceptance only happens in the{' '}
        <button type="button" className="font-semibold text-gv-accent underline-offset-2 hover:underline" onClick={() => navigate(P.evidence)}>evidence review</button>.
      </Note>
    </>
  );
}

/* ---------- Service levels (P1.14) ---------- */

function AvailabilityChart() {
  const W = 720, H = 220, pl = 44, pr = 14, pt = 14, pb = 28, min = 98.8, max = 100;
  const x = (i: number) => pl + ((i + 0.5) * (W - pl - pr)) / 12;
  const y = (v: number) => pt + ((max - v) / (max - min)) * (H - pt - pb);
  const pts = SLA_AVAILABILITY.map((v, i) => `${x(i)},${y(v)}`).join(' ');
  return (
    <svg className="gv-chart block h-[250px] w-full" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Monthly availability, December 2025 to November 2026. November is 99.2%, below the 99.5% target. June was 99.4%.">
      <defs>
        <linearGradient id="gv-area" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" style={{ stopColor: 'var(--gv-accent)', stopOpacity: 0.22 }} />
          <stop offset="1" style={{ stopColor: 'var(--gv-accent)', stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      {[99, 99.5, 100].map(v => (
        <g key={v}>
          <line x1={pl} x2={W - pr} y1={y(v)} y2={y(v)} style={{ stroke: 'var(--gv-line)' }} />
          <text x={pl - 8} y={y(v) + 3.5} textAnchor="end">{v.toFixed(1)}%</text>
        </g>
      ))}
      <line x1={pl} x2={W - pr} y1={y(99.5)} y2={y(99.5)} style={{ stroke: 'var(--gv-bad)' }} strokeDasharray="4 4" strokeWidth={1.5} />
      <polygon points={`${x(0)},${y(min)} ${pts} ${x(11)},${y(min)}`} fill="url(#gv-area)" />
      <motion.polyline
        points={pts}
        style={{ fill: 'none', stroke: 'var(--gv-accent)' }}
        strokeWidth={2.2}
        strokeLinejoin="round"
        strokeLinecap="round"
        initial={{ pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={{ duration: 1.2, ease: [0.2, 0.8, 0.2, 1] }}
      />
      {SLA_AVAILABILITY.map((v, i) => (
        <circle key={i} cx={x(i)} cy={y(v)} r={i === 11 ? 5.5 : 3.5} strokeWidth={2} style={{ fill: v < 99.5 ? 'var(--gv-bad)' : 'var(--gv-card)', stroke: v < 99.5 ? 'var(--gv-bad)' : 'var(--gv-accent)' }} />
      ))}
      <text x={x(11)} y={y(99.2) + 18} textAnchor="middle" style={{ fill: 'var(--gv-bad)', fontWeight: 600 }}>99.2%</text>
      {SLA_MONTHS.map((m, i) => <text key={m} x={x(i)} y={H - 8} textAnchor="middle">{m}</text>)}
    </svg>
  );
}

function ServiceLevelsTab() {
  const navigate = useNavigate();
  const { openInspector, toast } = useShell();
  const detail = () =>
    openInspector({
      title: 'Service availability · November',
      subtitle: 'Calculation detail',
      body: (
        <div className="flex flex-col gap-3">
          <KV rows={[
            ['Formula', <span className="gv-mono">(scheduled − unplanned down) ÷ scheduled</span>],
            ['Formula version', 'v1 · from Schedule 2, clause 2.1'],
            ['Scheduled minutes', '43,200'],
            ['Planned maintenance', '240 min · excluded'],
            ['Unplanned downtime', '345 min'],
            ['Result', <span className="text-gv-bad">99.20% · breached</span>],
            ['Source', 'Northbridge_Service_Report_Nov.xlsx · uploaded by Priya Shah'],
          ]} />
          <Note>Service credits are calculated in Phase 2. This period is recorded and an exception has been raised.</Note>
          <Btn variant="primary" className="self-start" onClick={() => navigate(P.exception)}>Open EX-0142</Btn>
        </div>
      ),
    });

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="flex gap-1.5"><Chip dot={false}>Period · November 2026</Chip><Chip dot={false}>Template v1</Chip></span>
        <span className="flex gap-1.5">
          <Btn size="sm" icon={<Upload />} onClick={() => toast('Upload opens here once the backend is connected')}>Upload service report</Btn>
          <Btn size="sm" variant="primary" icon={<AlertTriangle />} onClick={() => navigate(P.exception)}>Open exception</Btn>
        </span>
      </div>
      <Panel className="mb-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[15.5px] font-semibold">Service availability · last 12 months</h3>
          <span className="flex gap-3 text-[13px] text-gv-fg2">
            <span className="flex items-center gap-1.5"><i className="block h-0.5 w-3.5 bg-gv-accent" />Attained</span>
            <span className="flex items-center gap-1.5"><i className="block h-0 w-3.5 border-t-[1.5px] border-dashed border-gv-bad" />Target 99.5%</span>
          </span>
        </div>
        <div className="overflow-x-auto"><div className="min-w-[520px]"><AvailabilityChart /></div></div>
      </Panel>
      <Panel pad={false}>
        <TableWrap>
          <table className="w-full border-collapse text-[14.5px]">
            <thead><tr><th className={th}>Service level</th><th className={th}>Target</th><th className={th}>Attained</th><th className={th}>Result</th><th className={th}><span className="sr-only">Details</span></th></tr></thead>
            <tbody>
              {SLA_RESULTS.map(r => (
                <tr key={r.name} className={trClick} onClick={detail}>
                  <td className={td}><b>{r.name}</b></td>
                  <td className={cx(td, 'tabular-nums')}>{r.target}</td>
                  <td className={cx(td, 'tabular-nums')}>{r.attained}</td>
                  <td className={td}><Chip tone={r.tone}>{r.result}</Chip></td>
                  <td className={cx(td, 'text-right text-gv-fg3')}>Details ›</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </Panel>
    </>
  );
}

/* ---------- Exceptions, governance, documents, history ---------- */

function ExceptionsTab() {
  const navigate = useNavigate();
  const rows: [string, string, string, 'bad' | 'warn', string, string, string][] = [
    ['EX-0142', 'SLA breach · availability Nov', 'High', 'bad', 'Priya Shah', '1 d', 'L1'],
    ['EX-0140', 'Renewal key date not actioned', 'Medium', 'warn', 'Priya Shah', '6 d', 'L1'],
    ['EX-0137', 'Supplier insurance evidence missing', 'Medium', 'warn', 'Sam Okafor', '9 d', 'L2'],
  ];
  return (
    <Panel pad={false}>
      <TableWrap>
        <table className="w-full border-collapse text-[14.5px]">
          <thead><tr>{['Ref', 'Exception', 'Severity', 'Owner', 'Age', 'Escalation'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r[0]} className={trClick} onClick={() => navigate(P.exception)}>
                <td className={cx(td, 'gv-mono')}>{r[0]}</td>
                <td className={td}><b>{r[1]}</b></td>
                <td className={td}><Chip tone={r[3]}>{r[2]}</Chip></td>
                <td className={td}>{r[4]}</td>
                <td className={cx(td, 'tabular-nums')}>{r[5]}</td>
                <td className={td}>{r[6]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableWrap>
    </Panel>
  );
}

function GovernanceTab() {
  const navigate = useNavigate();
  return (
    <Panel className="flex flex-wrap items-center justify-between gap-3">
      <span><b>Monthly service review · 10 December</b><div className="text-[13.5px] text-gv-fg3">Pack drafted 3 Dec · 5 business days before the meeting</div></span>
      <Btn variant="primary" onClick={() => navigate(P.serviceReview)}>Open pack</Btn>
    </Panel>
  );
}

function DocumentsTab() {
  const docs: [string, string, string, 'PDF' | 'XLS'][] = [
    ['MSA_Northbridge_2023_signed.pdf', 'v1 · imported 26 Nov', 'e3b0…c442', 'PDF'],
    ['Schedule2_Service_Levels.pdf', 'v1 · imported 26 Nov', '9a7f…01dd', 'PDF'],
    ['Order_Form_Apr2023.pdf', 'v1 · imported 26 Nov', '4c1e…aa90', 'PDF'],
    ['Northbridge_Service_Report_Nov.xlsx', 'Service report · template v1', '77b2…3f10', 'XLS'],
  ];
  return (
    <Panel pad={false}>
      {docs.map(([n, m, h, k]) => (
        <div key={n} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 border-b-[0.5px] border-gv-line px-3.5 py-3 last:border-b-0">
          <PdfIcon kind={k} />
          <div className="min-w-0"><b className="block truncate">{n}</b><div className="text-[13.5px] text-gv-fg3">{m} · <span className="gv-mono">sha256 {h}</span></div></div>
          <Btn size="sm">Open</Btn>
        </div>
      ))}
    </Panel>
  );
}

function HistoryTab() {
  return (
    <Panel>
      <ActivityTimeline items={[
        { when: 'Today 07:02', text: 'Collabov summary generated from 14 records', now: true },
        { when: '1 Dec 16:40', text: 'Priya Shah raised EX-0142 from the November SLA result' },
        { when: '1 Dec 16:38', text: "Service report uploaded on the supplier's behalf" },
        { when: '28 Nov 11:12', text: 'Dan Moss resolved notice-period conflict (MSA 14.1 applies)' },
        { when: '26 Nov 09:30', text: 'Contracts imported · 41 obligations proposed' },
        { when: '26 Nov 09:05', text: 'Northbridge added via BYOV fast-track · screening clear' },
      ]} />
    </Panel>
  );
}
