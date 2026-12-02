import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Download, Pause, Sparkles, X } from 'lucide-react';
import {
  CHECK_NAMES, COMMITMENTS, INVOICE, INVOICES, SPEND_BY_SUPPLIER, UNMANAGED_PAYEES, VALUE_LEDGER, varianceTone,
  type CheckResult, type Decision, type InvoiceLine,
} from '../../data2';
import { P } from '../../paths';
import { useShell } from '../../context';
import { AiCard, Btn, Chip, KV, Note, PageHeader, Panel, ProgressBar, SourceChip, Tabs } from '../../ui';
import { cx, gbp, gbp0, softSpring, spring, td, textareaClass, th, trClick, useNarrow } from '../../lib';


/* ====================== P2.1 Commitments and variance ====================== */

export function Commitments() {
  const { openInspector } = useShell();
  const [filter, setFilter] = useState<'all' | 'risk'>('all');
  const rows = COMMITMENTS.filter(c => filter === 'all' || c.variance > 0);

  const open = (ref: string) => {
    const c = COMMITMENTS.find(x => x.ref === ref)!;
    openInspector({
      title: `${c.ref} · ${c.title}`,
      subtitle: `${c.engagement} · SOW ${c.sowVersion}`,
      body: (
        <div className="flex flex-col gap-3">
          <KV rows={[
            ['Baseline', c.baseline],
            ['Actual or forecast', c.forecast],
            ['Variance', <span className={cx(varianceTone(c) === 'bad' && 'text-gv-bad', varianceTone(c) === 'warn' && 'text-gv-warn')}>{c.variance > 0 ? `+${c.variance}` : c.variance} business days</span>],
            ['Evidence received', `${c.evidence}%`],
            ['Owner', c.owner],
            ['Dependency', c.dependency ?? 'None'],
            ['Receipt', c.receipt ?? 'None until accepted'],
          ]} />
          {c.customerDependency && <Note tone="accent">The delay comes from a Halden dependency, so the variance is attributed to the customer and shown separately. The supplier is not marked late for it.</Note>}
          {c.receipt && <Note>Invoice lines mapped to this milestone pass the acceptance check only up to {c.receipt}. A line for £22,000.00 would fail by £2,000.00.</Note>}
          <Note>Variance = actual or forecast date − baseline, in business days on the engagement calendar. Amber at +1 to +5, red above +5.</Note>
        </div>
      ),
    });
  };

  return (
    <>
      <PageHeader eyebrow="Phase 2 · commitment monitoring" title="Commitments" sub="Every SOW line and obligation against its approved baseline. Accepted work creates a receipt that invoice checks use." aside={<Tabs id="cm-filter" items={[['all', 'All'], ['risk', 'Slipping']]} value={filter} onChange={setFilter} />} />
      {COMMITMENTS.some(c => c.slippageFlag) && (
        <AiCard label="Possible slippage · AI" meta="Never changes status or dates" className="mb-3.5">
          <p className="mb-2 mt-1.5"><b>PF-M3 Account area</b> may slip: 3 of 7 linked work items are blocked and no work item has moved in 6 business days.</p>
          <div className="flex gap-1.5"><SourceChip>Work items WI-311 to WI-317</SourceChip><Btn size="sm" variant="ghost">Dismiss</Btn></div>
        </AiCard>
      )}
      <Panel pad={false}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[13px]">
            <thead><tr>{['Commitment', 'Baseline', 'Actual / forecast', 'Variance', 'Evidence', 'Status'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {rows.map(c => (
                <tr key={c.ref} className={trClick} onClick={() => open(c.ref)}>
                  <td className={td}><b>{c.title}</b><div className="text-[12px] text-gv-fg3"><span className="gv-mono">{c.ref}</span> · {c.engagement} · SOW {c.sowVersion}</div></td>
                  <td className={cx(td, 'tabular-nums')}>{c.baseline}</td>
                  <td className={cx(td, 'tabular-nums')}>{c.forecast}</td>
                  <td className={td}>
                    <Chip tone={varianceTone(c)} dot={false}>{c.variance > 0 ? `+${c.variance}` : '0'} days</Chip>
                    {c.customerDependency && <div className="mt-1 text-[11.5px] text-gv-accent">Customer dependency</div>}
                  </td>
                  <td className={cx(td, 'w-[120px]')}><ProgressBar value={c.evidence} /><div className="mt-1 text-[11.5px] text-gv-fg3">{c.evidence}%</div></td>
                  <td className={td}><Chip tone={c.status === 'Accepted' ? 'good' : c.status === 'Late' ? 'bad' : c.status === 'At risk' ? 'warn' : 'accent'}>{c.status}</Chip>{c.receipt && <div className="mt-1 text-[11.5px] text-gv-fg3">Receipt {c.receipt}</div>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

/* ====================== P2.4 Invoice inbox ====================== */

export function Invoices() {
  const navigate = useNavigate();
  return (
    <>
      <PageHeader eyebrow="Phase 2 · invoice validation" title="Invoices" sub="Every line is checked against what was agreed and delivered. Collabov never pays, holds or moves money; approved lines go to finance as a file." />
      <div className="mb-3.5 grid grid-cols-2 gap-3 md:grid-cols-4">
        {([['Money at risk', '£23,640', 'Held lines + unclaimed credits + open exception impact', 'bad'], ['Waiting for review', '4', 'Oldest 7 days', 'warn'], ['Rejected this quarter', '£1,360', '3 lines', ''], ['Exported this month', '£50,184', 'Xero-import CSV', '']] as const).map(([k, v, s, tone]) => (
          <div key={k} className="flex min-w-0 flex-col gap-1.5 rounded-[14px] border-[0.5px] border-gv-line bg-gv-card px-4 py-3.5 shadow-gv-sm">
            <span className="text-[12px] font-medium text-gv-fg2">{k}</span>
            <span className={cx('gv-display text-[26px] font-bold leading-none tabular-nums', tone === 'bad' && 'text-gv-bad', tone === 'warn' && 'text-gv-warn')}>{v}</span>
            <span className="text-[11.5px] text-gv-fg3">{s}</span>
          </div>
        ))}
      </div>
      <Panel pad={false}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse text-[13px]">
            <thead><tr>{['Invoice', 'Supplier', 'Amount', 'Received', 'Status'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {INVOICES.map(i => (
                <tr key={i.number} className={trClick} onClick={() => navigate(P.invoice)}>
                  <td className={cx(td, 'gv-mono')}>{i.number}</td>
                  <td className={td}><b>{i.supplier}</b></td>
                  <td className={cx(td, 'tabular-nums')}>{i.amount}</td>
                  <td className={td}>{i.received}</td>
                  <td className={td}><Chip tone={i.tone}>{i.status}</Chip></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

/* ====================== P2.4 Invoice line-by-line checks (Journey F) ====================== */

const resultStyle: Record<CheckResult, [string, string]> = {
  pass: ['bg-gv-good-soft text-gv-good', 'Pass'],
  fail: ['bg-gv-bad-soft text-gv-bad', 'Fail'],
  warn: ['bg-gv-warn-soft text-gv-warn', 'Check'],
  insufficient: ['bg-gv-warn-soft text-gv-warn', 'Evidence'],
  na: ['bg-gv-sunk text-gv-fg3', 'N/A'],
};
const categoryTone = { Matched: 'good', Exception: 'bad', 'Insufficient evidence': 'warn', 'Out of scope': 'neutral' } as const;
const decisionLabel: Record<Decision, string> = { approve: 'Approved', reject: 'Rejected', hold: 'Held' };
const decisionTone: Record<Decision, 'good' | 'bad' | 'warn'> = { approve: 'good', reject: 'bad', hold: 'warn' };

export function InvoiceDetail() {
  const { toast, openInspector, closeInspector } = useShell();
  const navigate = useNavigate();
  const [decisions, setDecisions] = useState<Record<number, Decision>>({});
  const [selected, setSelected] = useState(2);
  const [exports, setExports] = useState(0);
  const [format, setFormat] = useState('Xero-import CSV');
  const [ref, narrow] = useNarrow<HTMLDivElement>(820);

  const lines = INVOICE.lines;
  const subtotal = lines.reduce((s, l) => s + l.amount, 0);
  const decided = Object.keys(decisions).length;
  const approved = lines.filter(l => decisions[l.no] === 'approve');
  const header = useMemo(() => {
    if (decided < lines.length) return { label: `${decided} of ${lines.length} lines decided`, tone: 'neutral' as const };
    if (approved.length === lines.length) return { label: 'Approved', tone: 'good' as const };
    if (approved.length === 0) return { label: 'Not approved', tone: 'bad' as const };
    return { label: 'Partially approved', tone: 'warn' as const };
  }, [decided, approved.length, lines.length]);
  const line = lines.find(l => l.no === selected)!;

  const decide = (no: number, d: Decision) => setDecisions(x => ({ ...x, [no]: d }));
  const applySuggested = () => setDecisions(Object.fromEntries(lines.map(l => [l.no, l.suggested])));

  const exportFile = () => {
    if (exports === 0) {
      setExports(1);
      toast(`Export approved · ${approved.length} lines in ${format}`);
      return;
    }
    openInspector({
      title: 'Duplicate export',
      subtitle: 'Needs finance confirmation',
      body: (
        <div className="flex flex-col gap-3">
          <Note tone="warn" icon="warn">These {approved.length} lines were already exported on 3 Dec at 10:14. Exporting again could pay them twice.</Note>
          <div className="flex justify-end gap-2">
            <Btn onClick={closeInspector}>Cancel</Btn>
            <Btn variant="primary" onClick={() => { setExports(e => e + 1); closeInspector(); toast('Repeat export recorded as "duplicate export" and confirmed by finance'); }}>Confirm as finance</Btn>
          </div>
        </div>
      ),
    });
  };

  return (
    <>
      <PageHeader
        eyebrow={`${INVOICE.supplier} · ${INVOICE.period} · received ${INVOICE.received}`}
        title={<span className="flex flex-wrap items-center gap-2">Invoice <span className="gv-mono text-[18px]">{INVOICE.number}</span> <Chip tone={header.tone}>{header.label}</Chip></span>}
        sub={<span className="tabular-nums">Lines {gbp(subtotal)} · VAT {gbp(subtotal * INVOICE.vatRate)} · Total {gbp(subtotal * (1 + INVOICE.vatRate))}</span>}
        aside={<Btn onClick={applySuggested} icon={<Sparkles />}>Apply suggested decisions</Btn>}
      />

      <Note tone="bad" icon="warn" className="mb-3.5">
        <b>credit_not_applied:</b> the November availability credit of £1,000.00 is not deducted. <button type="button" className="font-semibold underline-offset-2 hover:underline" onClick={() => navigate(P.creditClaim)}>See credit claim CC-014</button>
      </Note>

      <div ref={ref} className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]')}>
        <Panel pad={false} className="h-fit">
          {lines.map(l => (
            <LineRow key={l.no} line={l} decision={decisions[l.no]} selected={selected === l.no} onSelect={() => setSelected(l.no)} />
          ))}
        </Panel>

        <AnimatePresence mode="wait">
          <motion.div key={selected} initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={softSpring}>
            <Panel className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-[14px] font-semibold">Line {line.no} · {line.description}</h3>
                <Chip tone={categoryTone[line.category]}>{line.category}</Chip>
              </div>
              <div className="text-[12.5px] text-gv-fg2">Mapped to {line.mappedTo} · confidence {line.confidence.toFixed(2)}{line.confidence < 0.85 && <span className="text-gv-warn"> · below 0.85, mapping needs a person</span>}</div>
              <ul className="grid grid-cols-1 gap-1.5">
                {CHECK_NAMES.map(n => {
                  const [r, cite] = line.checks[n] ?? ['na', '—'];
                  return (
                    <li key={n} className="grid grid-cols-[92px_64px_minmax(0,1fr)] items-start gap-2 text-[12.5px]">
                      <span className="font-medium">{n}</span>
                      <span className={cx('rounded-[5px] px-1.5 py-px text-center text-[10.5px] font-semibold', resultStyle[r][0])}>{resultStyle[r][1]}</span>
                      <span className="text-gv-fg2">{cite}</span>
                    </li>
                  );
                })}
              </ul>
              <div className="text-[11.5px] text-gv-fg3">Rule version 2026.11 · each result cites the term it used</div>
              <div className="flex flex-wrap justify-end gap-1.5">
                <Btn size="sm" variant="danger" icon={<X />} onClick={() => decide(line.no, 'reject')}>Reject</Btn>
                <Btn size="sm" icon={<Pause />} onClick={() => decide(line.no, 'hold')}>Hold</Btn>
                <Btn size="sm" variant="primary" icon={<Check />} onClick={() => decide(line.no, 'approve')}>Approve</Btn>
              </div>
              <Note>The supplier sees the decision and the cited reason, never internal notes.</Note>
            </Panel>
          </motion.div>
        </AnimatePresence>
      </div>

      <Panel className="mt-3.5 flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[14px] font-semibold">Finance export</h3>
          <span className="text-[12px] text-gv-fg3">Only approved lines are exported. Held and rejected lines never are.</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {['Generic CSV', 'Xero-import CSV', 'QuickBooks-import CSV', 'Sage-import CSV', 'XLSX'].map(f => (
            <button key={f} type="button" aria-pressed={format === f} onClick={() => setFormat(f)}><Chip tone={format === f ? 'accent' : 'neutral'} dot={false}>{f}</Chip></button>
          ))}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-gv-sunk px-4 py-3 text-[12.5px]">
          <span><b className="tabular-nums">{approved.length}</b> lines · <b className="tabular-nums">{gbp(approved.reduce((s, l) => s + l.amount, 0))}</b> before VAT{exports > 0 && <span className="text-gv-warn"> · exported {exports}×</span>}</span>
          <Btn variant="primary" icon={<Download />} disabled={approved.length === 0} onClick={exportFile}>{exports === 0 ? 'Approve export' : 'Export again'}</Btn>
        </div>
      </Panel>
    </>
  );
}

function LineRow({ line, decision, selected, onSelect }: { line: InvoiceLine; decision?: Decision; selected: boolean; onSelect: () => void }) {
  const fails = Object.values(line.checks).filter(([r]) => r === 'fail' || r === 'insufficient').length;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected}
      className={cx('relative grid w-full grid-cols-[28px_minmax(0,1fr)_auto] items-center gap-3 border-b-[0.5px] border-gv-line px-3.5 py-3 text-left last:border-b-0', !selected && 'hover:bg-gv-sunk')}
    >
      {selected && <motion.span layoutId="inv-line" transition={spring} className="absolute inset-0 bg-gv-accent-soft" />}
      <span className="relative grid h-6 w-6 place-items-center rounded-md bg-gv-sunk text-[11.5px] font-semibold tabular-nums">{line.no}</span>
      <span className="relative min-w-0">
        <b className="block truncate">{line.description}</b>
        <span className="text-[12px] text-gv-fg3">{line.qty} {line.unit} · {fails ? `${fails} check${fails > 1 ? 's need' : ' needs'} attention` : line.category === 'Out of scope' ? 'Out of scope for automated comparison' : 'All checks pass'}</span>
      </span>
      <span className="relative flex flex-col items-end gap-1">
        <b className="tabular-nums">{gbp(line.amount)}</b>
        {decision ? <Chip tone={decisionTone[decision]}>{decisionLabel[decision]}</Chip> : <Chip tone={categoryTone[line.category]} dot={false}>{line.category}</Chip>}
      </span>
    </button>
  );
}

/* ====================== P2.2 Service credit claim ====================== */

export function CreditClaim() {
  const { toast } = useShell();
  const [requested, setRequested] = useState(false);
  const shortfall = 99.5 - 99.2;
  const steps = Math.ceil(shortfall / 0.5 - 1e-9);
  const credit = 20000 * 0.05 * steps;
  return (
    <>
      <PageHeader
        eyebrow="Phase 2 · service credits · Northbridge IT"
        title={<span className="flex flex-wrap items-center gap-2">Credit claim CC-014 <Chip tone={requested ? 'accent' : 'warn'}>{requested ? 'Waiting for approval to send' : 'Drafted, not sent'}</Chip></span>}
        sub="From EX-0142: service availability 99.2% against 99.5% in November."
      />
      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Panel className="flex flex-col gap-3">
          <h3 className="text-[14px] font-semibold">Calculation</h3>
          <ol className="flex flex-col gap-2 text-[12.5px]">
            {[
              ['Shortfall', `99.5% − 99.2% = ${shortfall.toFixed(1)}%`],
              ['Rule (Schedule 2, 2.6)', '5% of the monthly charge per 0.5% shortfall, rounded up'],
              ['Steps', `${shortfall.toFixed(1)} ÷ 0.5, rounded up = ${steps}`],
              ['Monthly charge', '£20,000.00'],
              ['Credit', `£20,000.00 × 5% × ${steps} = ${gbp(credit)}`],
              ['Cap (Schedule 2, 2.7)', '15% of monthly charge = £3,000.00 · not reached'],
              ['Earn-back', 'Not defined in this contract'],
            ].map(([k, v], i) => (
              <motion.li key={k} initial={{ opacity: 0, x: -6 }} animate={{ opacity: 1, x: 0 }} transition={{ ...softSpring, delay: i * 0.06 }} className="grid grid-cols-[150px_minmax(0,1fr)] gap-2 border-b-[0.5px] border-gv-line pb-2 last:border-b-0">
                <span className="text-gv-fg3">{k}</span><span className="font-medium tabular-nums">{v}</span>
              </motion.li>
            ))}
          </ol>
          <div className="flex items-center justify-between rounded-xl bg-gv-accent-soft px-4 py-3 text-gv-accent">
            <span className="font-semibold">Credit due</span><span className="gv-display text-[24px] font-bold tabular-nums">{gbp(credit)}</span>
          </div>
          <Note>Nothing is deducted automatically. The credit is checked on the next invoice; if it is missing, the credit check fails.</Note>
        </Panel>
        <AiCard label="Claim letter · AI-drafted" meta="Edit before sending">
          <textarea className={cx(textareaClass, 'mt-2 text-[12.5px]')} rows={11} aria-label="Claim letter" defaultValue={`Dear Northbridge IT,

Under Schedule 2, clause 2.6 of our Master Services Agreement dated 1 April 2023, service availability for November 2026 was 99.2% against a target of 99.5%.

The service credit is ${gbp(credit)} (5% of the monthly charge of £20,000.00 for one 0.5% step of shortfall). Please apply it to your next invoice.

The calculation and the service report are attached.

Priya Shah, Halden Group`} />
          <div className="mt-2 flex gap-1.5"><SourceChip>Schedule 2 · 2.6</SourceChip><SourceChip>Service report Nov</SourceChip></div>
          <Note icon="mail" className="mt-2.5">Northbridge is not on Collabov, so this goes by email to the contract notice address after approval.</Note>
          <div className="mt-2.5 flex justify-end">
            <Btn variant="primary" disabled={requested} onClick={() => { setRequested(true); toast('Approval requested · sending waits for it'); }}>{requested ? 'Approval requested' : 'Request approval to send'}</Btn>
          </div>
        </AiCard>
      </div>
    </>
  );
}

/* ====================== P2.5 Spend and value ====================== */

export function SpendValue() {
  const { toast } = useShell();
  const [ledger, setLedger] = useState(VALUE_LEDGER);
  const governed = SPEND_BY_SUPPLIER.reduce((s, [, v]) => s + v, 0);
  const unmanaged = UNMANAGED_PAYEES.reduce((s, [, v]) => s + v, 0);
  const coverage = Math.round((governed / (governed + unmanaged)) * 100);
  const counted = ledger.filter(v => v.validated && !v.blocked).reduce((s, v) => s + v.amount, 0);
  const max = Math.max(...SPEND_BY_SUPPLIER.map(([, v]) => v));
  const [ref, narrow] = useNarrow<HTMLDivElement>(760);

  return (
    <>
      <PageHeader eyebrow="Phase 2 · spend and value · last 12 months" title="Spend and value" sub="Spend comes from approved invoice lines. Value counts only after finance validates it." />
      <div className="mb-3.5 grid grid-cols-2 gap-3 md:grid-cols-4">
        {([['Governed spend', gbp0(governed), 'Approved lines, 4 suppliers'], ['Total spend', gbp0(governed + unmanaged), 'Includes payment-file payees'], ['Coverage', `${coverage}%`, 'Governed ÷ total'], ['Value validated', gbp0(counted), 'Finance-validated entries only']] as const).map(([k, v, s]) => (
          <div key={k} className="flex min-w-0 flex-col gap-1.5 rounded-[14px] border-[0.5px] border-gv-line bg-gv-card px-4 py-3.5 shadow-gv-sm">
            <span className="text-[12px] font-medium text-gv-fg2">{k}</span>
            <span className="gv-display text-[26px] font-bold leading-none tabular-nums">{v}</span>
            <span className="text-[11.5px] text-gv-fg3">{s}</span>
          </div>
        ))}
      </div>
      <div ref={ref} className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]')}>
        <Panel>
          <h3 className="mb-3 text-[14px] font-semibold">Spend by supplier</h3>
          <div role="table" aria-label="Spend by supplier" className="flex flex-col gap-2.5">
            {SPEND_BY_SUPPLIER.map(([name, v, color], i) => (
              <div key={name} role="row" className="grid grid-cols-[120px_minmax(0,1fr)_90px] items-center gap-3">
                <span role="cell" className="font-medium">{name}</span>
                <span role="cell" className="h-3 overflow-hidden rounded-md bg-gv-sunk">
                  <motion.i className="block h-full rounded-md" style={{ background: color }} initial={{ width: 0 }} animate={{ width: `${(v / max) * 100}%` }} transition={{ type: 'spring', stiffness: 90, damping: 18, delay: i * 0.06 }} />
                </span>
                <b role="cell" className="text-right tabular-nums">{gbp0(v)}</b>
              </div>
            ))}
          </div>
        </Panel>
        <Panel>
          <div className="mb-2 flex items-center justify-between"><h3 className="text-[14px] font-semibold">Unmanaged suppliers</h3><Chip tone="warn" dot={false}>{gbp0(unmanaged)}</Chip></div>
          <p className="mb-2 mt-0 text-[12.5px] text-gv-fg2">Payees in your imported payment files with no supplier record. Add them to bring the spend under governance.</p>
          {UNMANAGED_PAYEES.map(([n, v]) => (
            <div key={n} className="flex items-center justify-between gap-2 border-t-[0.5px] border-gv-line py-2">
              <span>{n}</span>
              <span className="flex items-center gap-2"><span className="tabular-nums text-gv-fg2">{gbp0(v)}</span><Btn size="sm" onClick={() => toast(`${n} added as a supplier`)}>Add</Btn></span>
            </div>
          ))}
        </Panel>
      </div>

      <Panel pad={false} className="mt-3.5">
        <div className="px-[18px] pb-1 pt-4"><h3 className="text-[14px] font-semibold">Value ledger</h3></div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] border-collapse text-[13px]">
            <thead><tr>{['Date', 'Type', 'Description', 'Amount', 'Source', 'Finance'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {ledger.map((v, i) => (
                <tr key={i} className={cx('[&:last-child>td]:border-b-0', v.blocked && 'opacity-60')}>
                  <td className={td}>{v.date}</td>
                  <td className={td}><Chip dot={false} tone={v.type === 'Cost avoided' ? 'accent' : v.type.startsWith('Credit') ? 'ai' : 'good'}>{v.type}</Chip></td>
                  <td className={td}>{v.description}{v.blocked && <div className="text-[11.5px] text-gv-bad">{v.blocked}</div>}</td>
                  <td className={cx(td, 'tabular-nums')}>{gbp(v.amount)}</td>
                  <td className={cx(td, 'text-gv-fg2')}>{v.source}</td>
                  <td className={td}>
                    {v.blocked ? <Chip tone="bad">Blocked</Chip> : v.validated ? <Chip tone="good">Validated</Chip> : (
                      <Btn size="sm" onClick={() => { setLedger(l => l.map((x, j) => (j === i ? { ...x, validated: true } : x))); toast('Value entry validated by finance'); }}>Validate</Btn>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </>
  );
}

