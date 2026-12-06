import { useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Download, FileCheck2, Plus, Scale, Upload } from 'lucide-react';
import { useWorkspace } from '../workspace';
import { useShell } from '../context';
import { Btn, Checkbox, Chip, Field, KV, Note, PageHeader, Panel, Tabs } from '../ui';
import { cx, inputClass, td, textareaClass, th, trClick } from '../lib';
import { fmtDate, fmtDateTime, money, useLoad, useMembers } from './api';
import { cap, listEngagements, listSuppliers } from './suppliersApi';
import { useBaseline, type EngCtx } from './Delivery';
import { listEvidence } from './deliveryApi';
import {
  CHECK_LABEL, CHECK_TONE, DECISION_TONE, DISPUTE_LABEL, DISPUTE_TONE, FX_LABEL, FX_TONE, INVOICE_LABEL, INVOICE_TONE, LAYOUT_LABEL, RESULT_LABEL,
  RESULT_TONE, STAGES, STAGE_LABEL, VALUE_KIND, VALUE_SOURCE,
  addInvoice, addValueEntry, advanceDispute, budgetVariance, buildEvidenceBundle, checkInvoice, confirmChronology, confirmDuplicateExport,
  decideInvoiceLine, downloadRows, engagementSupplierId, draftChronology, fileHash, financeExportRows, getDispute, getInvoice, heldLines, holdInvoiceLines, importPayments,
  listBudgets, listBundles, listChronology, listDisputeNotices, listDisputeSteps, listDisputes, listFinanceExports, listInvoiceLines, listInvoices,
  listValueEntries, mapInvoiceLine, moneyAtRisk, openDispute, parsePaymentCsv, recordNoticeSent, releaseHold, requestCreditNote, requestDisputeNotice,
  requestFinanceExport, saveBudget, setDisputeStatus, setLineCategory, setPaymentStatus, settleDispute, spendCoverage, spendLines, spendView,
  supersedeInvoice, validateValueEntry, valueSummary,
  type Dispute, type DisputeStage, type DisputeStatus, type ExportLayout, type Invoice, type InvoiceLine, type NewInvoiceLine, type SpendGroup, type ValueKind,
} from './moneyApi';
import { ErrorLine, Loaded, ReasonForm, useAction } from './parts';
import { clearInvoiceRiskReview } from './lifecycleApi';

/* P2.4 invoices and finance handoff, P2.5 spend and value, P2.6 disputes. */

const yearStart = () => `${new Date().getFullYear()}-01-01`;
const today = () => new Date().toISOString().slice(0, 10);
const pct = (n: number | null | undefined) => (n == null ? '—' : `${Math.round(n * 1000) / 10}%`);

/* --------------------------------- Invoices -------------------------------- */

export function InvoicesPage() {
  const ws = useWorkspace()!;
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [view, setView] = useState<'open' | 'all'>('open');
  const [adding, setAdding] = useState(params.get('new') === '1');
  const data = useLoad(() => listInvoices(ws.workspace.id), [ws.workspace.id]);
  const canAdd = ws.hasRole('org_admin', 'vendor_lead', 'finance');
  return (
    <>
      <PageHeader title="Invoices" sub="Every line is checked against what was agreed and delivered, with the reason shown. Collabov never pays or holds money."
                  aside={canAdd && <Btn variant="primary" icon={<Upload />} onClick={() => setAdding(a => !a)}>Add an invoice</Btn>} />
      {adding && <div className="mb-3.5"><InvoiceForm tenant={ws.workspace.id} side="customer" onDone={id => navigate(`/app/invoices/${id}`)} onCancel={() => setAdding(false)} /></div>}
      <div className="mb-3"><Tabs id="inv-view" value={view} onChange={setView} items={[['open', 'To decide'], ['all', 'All']]} /></div>
      <Loaded {...data} empty={d => d.length === 0 && 'No invoices yet. Suppliers submit them through their portal, or add one here.'}>
        {list => <InvoiceTable list={view === 'all' ? list : list.filter(i => ['received', 'checking', 'held'].includes(i.status))} onOpen={id => navigate(`/app/invoices/${id}`)} />}
      </Loaded>
    </>
  );
}

function InvoiceTable({ list, onOpen }: { list: Invoice[]; onOpen?: (id: string) => void }) {
  if (list.length === 0) return <Note>Nothing here.</Note>;
  return (
    <Panel pad={false}>
      <div className="overflow-x-auto">
        <table className="w-full text-[14px]">
          <thead><tr>{['Invoice', 'Supplier', 'Date', 'Net', 'Status', 'Payment'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody>
            {list.map(i => (
              <tr key={i.id} className={onOpen ? trClick : undefined} onClick={onOpen ? () => onOpen(i.id) : undefined}>
                <td className={td}><b>{i.invoice_number}</b>{i.credit_note && <Chip tone="accent" className="ml-1.5">Credit note</Chip>}
                  <span className="block text-[13px] text-gv-fg3">{i.ref}{i.engagement ? ` · ${i.engagement.ref ?? ''} ${i.engagement.title}` : ''}</span></td>
                <td className={td}>{i.supplier?.name}</td>
                <td className={td}>{fmtDate(i.invoice_date)}</td>
                <td className={td}>{money((i.credit_note ? -1 : 1) * (i.net_total ?? 0), i.currency)}</td>
                <td className={td}><Chip tone={INVOICE_TONE[i.status]}>{INVOICE_LABEL[i.status]}</Chip></td>
                <td className={td}>{cap(i.payment_status)}{i.paid_on ? ` ${fmtDate(i.paid_on)}` : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

type LineDraft = { description: string; quantity: string; unit: string; unit_price: string; amount: string; tax_rate: string; sow_line_id: string; period_start: string; period_end: string };
const blankLine = (): LineDraft => ({ description: '', quantity: '', unit: 'day', unit_price: '', amount: '', tax_rate: '20', sow_line_id: '', period_start: '', period_end: '' });

/** Add an invoice by hand or from an uploaded file (customer), or submit one through the portal (supplier). */
export function InvoiceForm({ tenant, side, engagement, supplier, onDone, onCancel }: {
  tenant: string; side: 'customer' | 'supplier'; engagement?: string; supplier?: string; onDone: (id: string) => void; onCancel: () => void;
}) {
  const { toast } = useShell();
  const act = useAction(toast);
  const opts = useLoad(async () => side === 'customer'
    ? { suppliers: await listSuppliers(tenant), engagements: await listEngagements(tenant) }
    : { suppliers: [], engagements: [] }, [tenant, side]);
  const [h, setH] = useState({ supplier: supplier ?? '', engagement: engagement ?? '', number: '', date: today(), due: '', currency: 'GBP', po: '', creditNote: false, businessUnit: '' });
  const [hash, setHash] = useState<string | null>(null);
  const [lines, setLines] = useState<LineDraft[]>([blankLine()]);
  const base = useBaseline(h.engagement || '00000000-0000-0000-0000-000000000000');
  const setLine = (i: number, k: keyof LineDraft, v: string) => setLines(ls => ls.map((l, j) => {
    if (j !== i) return l;
    const n = { ...l, [k]: v };
    if ((k === 'quantity' || k === 'unit_price') && n.quantity && n.unit_price) n.amount = String(Math.round(Number(n.quantity) * Number(n.unit_price) * 100) / 100);
    return n;
  }));
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    let id = '';
    const ls: NewInvoiceLine[] = lines.filter(l => l.description && l.amount).map(l => ({
      description: l.description, quantity: l.quantity ? Number(l.quantity) : null, unit: l.quantity ? l.unit : null, unit_price: l.unit_price ? Number(l.unit_price) : null,
      amount: Number(l.amount), tax_rate: l.tax_rate === '' ? null : Number(l.tax_rate), sow_line_id: l.sow_line_id || null,
      period_start: l.period_start || null, period_end: l.period_end || null,
    }));
    const ok = await act.run(async () => {
      if (!ls.length) throw new Error('Add at least one line');
      id = await addInvoice({ tenant, supplier: h.supplier, engagement: h.engagement || null, number: h.number, date: h.date, due: h.due || null, currency: h.currency,
                              po: h.po || null, creditNote: h.creditNote, businessUnit: h.businessUnit || null, fileHash: hash, source: side === 'supplier' ? 'portal' : 'upload' }, ls);
    }, side === 'supplier' ? 'Invoice submitted' : 'Invoice added');
    if (ok) onDone(id);
  };
  const engs = (opts.data?.engagements ?? []).filter(x => !h.supplier || x.supplier_id === h.supplier);
  return (
    <Panel>
      <form className="flex flex-col gap-3" onSubmit={e => void submit(e)}>
        <div className="grid gap-3 md:grid-cols-4">
          {side === 'customer' && (<>
            <Field label="Supplier">
              <select className={inputClass} value={h.supplier} onChange={e => setH({ ...h, supplier: e.target.value, engagement: '' })} required>
                <option value="">Choose…</option>
                {(opts.data?.suppliers ?? []).map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label="Engagement">
              <select className={inputClass} value={h.engagement} onChange={e => setH({ ...h, engagement: e.target.value })}>
                <option value="">Several or none</option>
                {engs.map(x => <option key={x.id} value={x.id}>{x.ref} · {x.title}</option>)}
              </select>
            </Field>
          </>)}
          <Field label="Invoice number"><input className={inputClass} value={h.number} onChange={e => setH({ ...h, number: e.target.value })} required /></Field>
          <Field label="Invoice date"><input type="date" className={inputClass} value={h.date} onChange={e => setH({ ...h, date: e.target.value })} required /></Field>
          <Field label="Due date"><input type="date" className={inputClass} value={h.due} onChange={e => setH({ ...h, due: e.target.value })} /></Field>
          <Field label="Currency"><select className={inputClass} value={h.currency} onChange={e => setH({ ...h, currency: e.target.value })}>{['GBP', 'EUR', 'USD'].map(c => <option key={c}>{c}</option>)}</select></Field>
          <Field label="PO number"><input className={inputClass} value={h.po} onChange={e => setH({ ...h, po: e.target.value })} placeholder="If you use POs" /></Field>
          {side === 'customer' && <Field label="Business unit"><input className={inputClass} value={h.businessUnit} onChange={e => setH({ ...h, businessUnit: e.target.value })} /></Field>}
          <Field label="Invoice file">
            <input type="file" accept=".pdf,.png,.jpg,.jpeg,.xml" className="text-[14px]" onChange={e => { const f = e.target.files?.[0]; if (f) void fileHash(f).then(setHash); }} />
          </Field>
        </div>
        <Checkbox showLabel label="This is a credit note" checked={h.creditNote} onChange={v => setH({ ...h, creditNote: v })} />
        <h3 className="text-[14.5px] font-semibold">Lines</h3>
        {lines.map((l, i) => (
          <div key={i} className="grid gap-2 rounded-xl bg-gv-sunk p-2.5 md:grid-cols-6">
            <div className="md:col-span-2"><Field label={`Line ${i + 1} description`}><input className={inputClass} value={l.description} onChange={e => setLine(i, 'description', e.target.value)} /></Field></div>
            <Field label="Quantity"><input type="number" step="0.01" className={inputClass} value={l.quantity} onChange={e => setLine(i, 'quantity', e.target.value)} /></Field>
            <Field label="Unit price"><input type="number" step="0.0001" className={inputClass} value={l.unit_price} onChange={e => setLine(i, 'unit_price', e.target.value)} /></Field>
            <Field label="Net amount"><input type="number" step="0.01" className={inputClass} value={l.amount} onChange={e => setLine(i, 'amount', e.target.value)} /></Field>
            <Field label="VAT %"><input type="number" step="0.01" className={inputClass} value={l.tax_rate} onChange={e => setLine(i, 'tax_rate', e.target.value)} /></Field>
            {h.engagement && (
              <div className="md:col-span-2"><Field label="For SOW line">
                <select className={inputClass} value={l.sow_line_id} onChange={e => setLine(i, 'sow_line_id', e.target.value)}>
                  <option value="">Not mapped</option>
                  {(base.data?.lines ?? []).map(s => <option key={s.id} value={s.id}>{s.ref} · {s.title}</option>)}
                </select>
              </Field></div>
            )}
            <Field label="Period from"><input type="date" className={inputClass} value={l.period_start} onChange={e => setLine(i, 'period_start', e.target.value)} /></Field>
            <Field label="Period to"><input type="date" className={inputClass} value={l.period_end} onChange={e => setLine(i, 'period_end', e.target.value)} /></Field>
          </div>
        ))}
        <div><Btn icon={<Plus />} onClick={() => setLines(ls => [...ls, blankLine()])}>Add a line</Btn></div>
        <ErrorLine error={act.error} />
        <div className="flex justify-end gap-2"><Btn onClick={onCancel}>Cancel</Btn><Btn type="submit" variant="primary" disabled={act.busy}>{side === 'supplier' ? 'Submit invoice' : 'Add invoice'}</Btn></div>
      </form>
    </Panel>
  );
}

export function InvoiceDetailPage() {
  const { id = '' } = useParams();
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(async () => ({ inv: await getInvoice(id), lines: await listInvoiceLines(id) }), [id]);
  const decider = ws.hasRole('finance', 'vendor_lead', 'org_admin');
  const finance = ws.hasRole('finance');
  return (
    <>
      <Link to="/app/invoices" className="mb-2 inline-block text-[14px] text-gv-accent hover:underline">← All invoices</Link>
      <Loaded {...data}>
        {({ inv, lines }) => (
          <div className="flex flex-col gap-3.5">
            <PageHeader eyebrow={inv.supplier?.name} title={`${inv.credit_note ? 'Credit note' : 'Invoice'} ${inv.invoice_number}`}
                        aside={<Chip tone={INVOICE_TONE[inv.status]}>{INVOICE_LABEL[inv.status]}</Chip>} />
            <Panel>
              <KV rows={[
                ['Reference', inv.ref], ['Dated', fmtDate(inv.invoice_date)], ['Due', fmtDate(inv.due_date)],
                ['Engagement', inv.engagement ? <Link className="text-gv-accent hover:underline" to={`/app/engagements/${inv.engagement_id}`}>{inv.engagement.ref} · {inv.engagement.title}</Link> : 'Several or none'],
                ['Net / VAT / gross', `${money(inv.net_total, inv.currency)} / ${money(inv.tax_total, inv.currency)} / ${money(inv.gross_total, inv.currency)}`],
                ['Received through', inv.submitted_side === 'supplier' ? 'Supplier portal' : cap(inv.source)],
                ['Payment', `${cap(inv.payment_status)}${inv.paid_on ? ` on ${fmtDate(inv.paid_on)}` : ''}`],
              ]} />
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                {decider && inv.status !== 'superseded' && <Btn icon={<FileCheck2 />} onClick={() => void act.run(() => checkInvoice(inv.id), 'Checks run').then(ok => { if (ok) void data.reload(); })}>Run the checks</Btn>}
                {finance && inv.status !== 'superseded' && (
                  <select aria-label="Payment status" className={cx(inputClass, 'w-auto')} value={inv.payment_status}
                          onChange={e => void act.run(() => setPaymentStatus(inv.id, e.target.value as Invoice['payment_status']), 'Payment status saved').then(ok => { if (ok) void data.reload(); })}>
                    <option value="unpaid">Unpaid</option><option value="scheduled">Scheduled</option><option value="part_paid">Part paid</option><option value="paid">Paid</option>
                  </select>
                )}
                {finance && inv.status !== 'superseded' && <Btn variant="ghost-danger" onClick={() => void act.run(() => supersedeInvoice(inv.id), 'Marked as replaced by a corrected invoice').then(ok => { if (ok) void data.reload(); })}>Replaced by a corrected invoice</Btn>}
              </div>
              <ErrorLine error={act.error} />
            </Panel>
            {inv.risk_review === 'pending' && (
              <Panel>
                <Note tone="bad" icon="warn">The supplier is restricted after an incident, so no line can be approved until risk and compliance clears this invoice.</Note>
                {ws.hasRole('risk_compliance') && <div className="mt-2"><ReasonForm label="Why this invoice can proceed" cta="Clear risk review" onCancel={() => undefined}
                  onSubmit={r => act.run(() => clearInvoiceRiskReview(inv.id, r), 'Risk review cleared').then(ok => { if (ok) void data.reload(); })} /></div>}
              </Panel>
            )}
            {inv.created_by === ws.userId && <Note icon="shield">You added this invoice, so someone else decides its lines.</Note>}
            {lines.map(l => <InvoiceLineCard key={l.id} l={l} inv={inv} canDecide={decider && inv.created_by !== ws.userId && inv.status !== 'superseded'} reload={data.reload} />)}
          </div>
        )}
      </Loaded>
    </>
  );
}

function InvoiceLineCard({ l, inv, canDecide, reload }: { l: InvoiceLine; inv: Invoice; canDecide: boolean; reload: () => void }) {
  const { toast } = useShell();
  const act = useAction(toast);
  const [open, setOpen] = useState(l.result === 'exception');
  const [ask, setAsk] = useState<null | 'approved' | 'rejected' | 'held'>(null);
  const base = useBaseline(l.engagement_id ?? inv.engagement_id ?? '00000000-0000-0000-0000-000000000000');
  const fails = l.checks.filter(c => c.status === 'fail' || c.status === 'insufficient');
  const after = (ok: boolean) => { if (ok) { setAsk(null); reload(); } };
  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1"><b>{l.line_no}. {l.description}</b>
          <span className="block text-[13px] text-gv-fg3">
            {l.quantity != null ? `${l.quantity} ${l.unit ?? ''} × ${money(l.unit_price, inv.currency)} · ` : ''}{money(l.amount, inv.currency)}{l.tax_rate != null ? ` + VAT ${l.tax_rate}%` : ''}
            {l.period_start ? ` · ${fmtDate(l.period_start)} to ${fmtDate(l.period_end)}` : ''}
          </span>
        </span>
        {l.result && <Chip tone={RESULT_TONE[l.result]}>{RESULT_LABEL[l.result]}</Chip>}
        <Chip tone={DECISION_TONE[l.decision]}>{l.hold_dispute_id ? 'Held by a dispute' : cap(l.decision)}</Chip>
        {l.exported_at && <Chip tone="neutral">Exported {fmtDate(l.exported_at)}</Chip>}
      </div>
      {fails.length > 0 && !open && <p className="mt-1.5 text-[13.5px] text-gv-bad">{fails.map(c => `${CHECK_LABEL[c.check] ?? c.check}: ${c.detail}`).join(' · ')}</p>}
      {l.decision_note && <p className="mt-1 text-[13.5px] text-gv-fg2">Note: {l.decision_note}</p>}
      {l.checks.length > 0 && <button type="button" className="mt-1.5 text-[13.5px] text-gv-accent hover:underline" onClick={() => setOpen(o => !o)}>{open ? 'Hide' : 'Show'} the {l.checks.length} checks</button>}
      {open && (
        <ul className="mt-2 flex flex-col gap-1.5">
          {l.checks.map(c => (
            <li key={c.check} className="flex flex-wrap items-start gap-2 text-[13.5px]">
              <Chip tone={CHECK_TONE[c.status]}>{CHECK_LABEL[c.check] ?? c.check}</Chip>
              <span className="min-w-0 flex-1">{c.detail}{c.variance != null ? ` (variance ${money(c.variance, inv.currency)})` : ''}
                {c.citation && <span className="block text-gv-fg3">Source: {c.citation}{c.rule_version ? ` · rule ${c.rule_version}` : ''}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {canDecide && !l.sow_line_id && !l.rate_line_id && l.decision === 'pending' && (base.data?.lines.length ?? 0) > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label htmlFor={`map-${l.id}`} className="text-[13.5px] text-gv-fg2">Map to</label>
          <select id={`map-${l.id}`} className={cx(inputClass, 'w-auto')} defaultValue="" onChange={e => e.target.value && void act.run(async () => { await mapInvoiceLine(l.id, { sow_line_id: e.target.value }); await checkInvoice(inv.id); }, 'Line mapped and checked').then(ok => { if (ok) reload(); })}>
            <option value="">Choose a SOW line…</option>
            {base.data!.lines.map(s => <option key={s.id} value={s.id}>{s.ref} · {s.title}</option>)}
          </select>
        </div>
      )}
      {canDecide && !l.exported_at && !l.hold_dispute_id && (
        <div className="mt-2 flex flex-wrap justify-end gap-2">
          {l.decision !== 'approved' && <Btn size="sm" variant="primary" onClick={() => l.result === 'matched' ? void act.run(() => decideInvoiceLine(l.id, 'approved'), 'Line approved').then(after) : setAsk('approved')}>Approve</Btn>}
          {l.decision !== 'rejected' && <Btn size="sm" variant="danger" onClick={() => setAsk('rejected')}>Reject</Btn>}
          {l.decision !== 'held' && <Btn size="sm" onClick={() => setAsk('held')}>Hold</Btn>}
          {l.decision !== 'pending' && <Btn size="sm" variant="ghost" onClick={() => void act.run(() => decideInvoiceLine(l.id, 'pending'), 'Decision cleared').then(after)}>Undo</Btn>}
        </div>
      )}
      {ask && <div className="mt-2"><ReasonForm label={ask === 'approved' ? 'This line did not pass its checks. Why approve it?' : ask === 'rejected' ? 'Why reject this line?' : 'Why hold this line?'}
        cta={cap(ask === 'approved' ? 'approve' : ask === 'rejected' ? 'reject' : 'hold')} tone={ask === 'rejected' ? 'danger' : 'primary'}
        onCancel={() => setAsk(null)} onSubmit={r => act.run(() => decideInvoiceLine(l.id, ask, r)).then(after)} /></div>}
      <ErrorLine error={act.error} />
    </Panel>
  );
}

/** Invoices on one engagement: the customer's list, or the supplier's submissions. */
export function InvoicesTab({ ctx }: { ctx: EngCtx }) {
  const navigate = useNavigate();
  const [adding, setAdding] = useState(false);
  const data = useLoad(() => listInvoices(ctx.tenant, ctx.id), [ctx.tenant, ctx.id]);
  const sup = useLoad(() => ctx.side === 'supplier' ? engagementSupplierId(ctx.id) : Promise.resolve(null), [ctx.id, ctx.side]);
  const supplier = sup.data ?? undefined;
  return (
    <div className="flex flex-col gap-3.5">
      {ctx.side === 'supplier' && supplier && (
        <div className="flex justify-end"><Btn variant="primary" icon={<Upload />} onClick={() => setAdding(a => !a)}>Submit an invoice</Btn></div>
      )}
      {adding && supplier && <InvoiceForm tenant={ctx.tenant} side="supplier" engagement={ctx.id} supplier={supplier} onCancel={() => setAdding(false)} onDone={() => { setAdding(false); void data.reload(); }} />}
      <Loaded {...data} empty={d => d.length === 0 && 'No invoices on this engagement.'}>
        {list => <InvoiceTable list={list} onOpen={ctx.side === 'customer' ? id => navigate(`/app/invoices/${id}`) : undefined} />}
      </Loaded>
    </div>
  );
}

/* ----------------------------- Finance handoff ----------------------------- */

export function FinanceExportsPage() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { toast } = useShell();
  const act = useAction(toast);
  const { name } = useMembers(tenant);
  const data = useLoad(() => listFinanceExports(tenant), [tenant]);
  const budgets = useLoad(() => listBudgets(tenant), [tenant]);
  const [layout, setLayout] = useState<ExportLayout>('generic');
  const [format, setFormat] = useState<'csv' | 'xlsx'>('csv');
  const [csv, setCsv] = useState('');
  const [b, setB] = useState({ unit: '', period: today().slice(0, 8) + '01', amount: '' });
  const [range, setRange] = useState({ from: yearStart(), to: today() });
  const variance = useLoad(() => budgetVariance(tenant, range.from, range.to), [tenant, range.from, range.to]);
  const finance = ws.hasRole('finance');
  const fetchRows = (id: string) => void act.run(async () => {
    const r = await financeExportRows(id);
    downloadRows(r.rows, `invoice-lines-${r.layout}-${today()}`, r.format);
    void data.reload();
  });
  return (
    <>
      <PageHeader title="Finance handoff" sub="Approved invoice lines go to your finance system as a file. Each export needs approval; held lines never go." />
      <div className="flex flex-col gap-3.5">
        <Panel>
          <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
            <Field label="Layout"><select className={inputClass} value={layout} onChange={e => setLayout(e.target.value as ExportLayout)}>{Object.entries(LAYOUT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
            <Field label="Format"><select className={inputClass} value={format} onChange={e => setFormat(e.target.value as 'csv' | 'xlsx')}><option value="csv">CSV</option><option value="xlsx">Excel</option></select></Field>
            <Btn variant="primary" icon={<Download />} onClick={() => void act.run(async () => {
              const r = await requestFinanceExport(tenant, layout, format);
              void data.reload();
              toast(r.duplicate ? 'Some lines were exported before: finance must confirm' : `${r.lines} lines (${money(r.total)}) sent for approval`);
            })}>Export approved lines</Btn>
          </div>
          <ErrorLine error={act.error} />
        </Panel>
        <Loaded {...data} empty={d => d.length === 0 && 'No exports yet.'}>
          {list => (
            <Panel pad={false}>
              <div className="overflow-x-auto">
                <table className="w-full text-[14px]">
                  <thead><tr>{['Requested', 'Layout', 'Lines', 'Total', 'Status', ''].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                  <tbody>
                    {list.map(x => (
                      <tr key={x.id}>
                        <td className={td}>{fmtDateTime(x.created_at)}<span className="block text-[13px] text-gv-fg3">{name(x.requested_by)}</span></td>
                        <td className={td}>{LAYOUT_LABEL[x.layout]} · {x.format.toUpperCase()}</td>
                        <td className={td}>{x.line_ids.length}</td>
                        <td className={td}>{money(x.total)}</td>
                        <td className={td}><Chip tone={FX_TONE[x.status]}>{FX_LABEL[x.status]}</Chip>{x.duplicate && x.status !== 'awaiting_confirmation' && <span className="block text-[13px] text-gv-warn">Duplicate export</span>}</td>
                        <td className={td}>
                          {x.status === 'awaiting_confirmation' && finance && <Btn size="sm" onClick={() => void act.run(() => confirmDuplicateExport(x.id), 'Confirmed; sent for approval').then(ok => { if (ok) void data.reload(); })}>Confirm duplicate</Btn>}
                          {(x.status === 'approved' || x.status === 'downloaded') && <Btn size="sm" icon={<Download />} onClick={() => fetchRows(x.id)}>Download</Btn>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </Loaded>
        {finance && (
          <Panel>
            <h2 className="mb-1 text-[15.5px] font-semibold">Payment run import</h2>
            <p className="mb-2 text-[13.5px] text-gv-fg2">Paste your payment-run file as CSV with columns payee, amount, paid_on and optionally invoice_number. Matching invoices are marked paid; payees with no supplier record count towards coverage as unmanaged.</p>
            <textarea aria-label="Payment CSV" className={cx(textareaClass, 'min-h-[96px] font-mono text-[13px]')} value={csv} onChange={e => setCsv(e.target.value)}
                      placeholder={'payee,amount,paid_on,invoice_number\nNorthbridge IT Services Ltd,6800,2027-02-28,NB-1001'} />
            <div className="mt-2 flex justify-end"><Btn icon={<Upload />} onClick={() => void act.run(async () => {
              const r = await importPayments(tenant, parsePaymentCsv(csv));
              toast(`${r.rows} payments imported: ${r.matched} matched to invoices, ${r.unmanaged} to unmanaged payees`);
              setCsv('');
            })}>Import payments</Btn></div>
          </Panel>
        )}
        <Panel>
          <h2 className="mb-2 text-[15.5px] font-semibold">Budgets</h2>
          {finance && (
            <form className="mb-3 grid gap-2 md:grid-cols-[2fr_1fr_1fr_auto] md:items-end" onSubmit={e => { e.preventDefault(); void act.run(() => saveBudget(tenant, b.unit || 'Unassigned', b.period, Number(b.amount)), 'Budget saved').then(ok => { if (ok) { void budgets.reload(); void variance.reload(); } }); }}>
              <Field label="Business unit"><input className={inputClass} value={b.unit} onChange={e => setB({ ...b, unit: e.target.value })} placeholder="Unassigned" /></Field>
              <Field label="Month"><input type="month" className={inputClass} value={b.period.slice(0, 7)} onChange={e => setB({ ...b, period: `${e.target.value}-01` })} /></Field>
              <Field label="Budget"><input type="number" step="0.01" className={inputClass} value={b.amount} onChange={e => setB({ ...b, amount: e.target.value })} required /></Field>
              <Btn type="submit">Save</Btn>
            </form>
          )}
          <div className="mb-2 flex flex-wrap gap-2">
            <Field label="From"><input type="date" className={inputClass} value={range.from} onChange={e => setRange({ ...range, from: e.target.value })} /></Field>
            <Field label="To"><input type="date" className={inputClass} value={range.to} onChange={e => setRange({ ...range, to: e.target.value })} /></Field>
          </div>
          <Loaded {...variance} empty={d => d.length === 0 && 'No budgets or approved spend in this period.'}>
            {rowsV => (
              <table className="w-full text-[14px]">
                <thead><tr>{['Business unit', 'Month', 'Budget', 'Approved spend', 'Variance'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody>{rowsV.map(r => (
                  <tr key={`${r.business_unit}-${r.period}`}>
                    <td className={td}>{r.business_unit}</td><td className={td}>{fmtDate(r.period).replace(/^1 /, '')}</td><td className={td}>{money(r.budget)}</td>
                    <td className={td}>{money(r.spend)}</td><td className={cx(td, r.variance > 0 && 'text-gv-bad')}>{r.variance > 0 ? '+' : ''}{money(r.variance)}</td>
                  </tr>
                ))}</tbody>
              </table>
            )}
          </Loaded>
        </Panel>
      </div>
    </>
  );
}

/* ------------------------------ Spend and value ---------------------------- */

export function SpendValuePage() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const { toast } = useShell();
  const act = useAction(toast);
  const { name } = useMembers(tenant);
  const [range, setRange] = useState({ from: yearStart(), to: today() });
  const [group, setGroup] = useState<SpendGroup>('supplier');
  const [tab, setTab] = useState<'spend' | 'value' | 'lines'>('spend');
  const lead = ws.hasRole('org_admin', 'vendor_lead', 'finance');
  const finance = ws.hasRole('finance');
  const spend = useLoad(() => spendView(tenant, range.from, range.to, group), [tenant, range.from, range.to, group]);
  const cov = useLoad(() => lead ? spendCoverage(tenant, range.from, range.to) : Promise.resolve(null), [tenant, range.from, range.to, lead]);
  const value = useLoad(() => lead ? Promise.all([valueSummary(tenant, range.from, range.to), listValueEntries(tenant)]) : Promise.resolve(null), [tenant, range.from, range.to, lead]);
  const lines = useLoad(() => tab === 'lines' ? spendLines(tenant, range.from, range.to) : Promise.resolve([]), [tenant, range.from, range.to, tab]);
  const risk = useLoad(() => moneyAtRisk(tenant), [tenant]);
  const totals = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of spend.data ?? []) m.set(r.grp, (m.get(r.grp) ?? 0) + Number(r.amount));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [spend.data]);
  const max = totals[0]?.[1] ?? 0;
  const [v, setV] = useState<{ kind: ValueKind; amount: string; description: string; baseline: string } | null>(null);
  return (
    <>
      <PageHeader title="Spend and value" sub="Spend from approved invoice lines, in GBP at each invoice's date. Value counts only once finance validates it." />
      <div className="mb-3 flex flex-wrap items-end gap-2">
        <Field label="From"><input type="date" className={inputClass} value={range.from} onChange={e => setRange({ ...range, from: e.target.value })} /></Field>
        <Field label="To"><input type="date" className={inputClass} value={range.to} onChange={e => setRange({ ...range, to: e.target.value })} /></Field>
        <div className="flex-1" />
        <Tabs id="sv-tab" value={tab} onChange={setTab} items={[['spend', 'Spend'], ['lines', 'Lines'], ...(lead ? [['value', 'Value']] as ['value', string][] : [])]} />
      </div>
      {risk.data && risk.data.total > 0 && (
        <Note tone="warn" icon="warn" className="mb-3">Money at risk {money(risk.data.total)}: open exceptions {money(risk.data.exceptions)}, unclaimed credits {money(risk.data.unclaimed_credits)}, held invoice lines {money(risk.data.held_lines)}.</Note>
      )}
      {tab === 'spend' && (
        <div className="flex flex-col gap-3.5">
          {cov.data && (
            <Panel>
              <div className="flex flex-wrap items-baseline gap-3">
                <h2 className="text-[15.5px] font-semibold">Coverage {pct(cov.data.coverage)}</h2>
                <span className="text-[13.5px] text-gv-fg3">{money(cov.data.governed)} governed of {money(cov.data.governed + cov.data.unmanaged)} paid</span>
              </div>
              {cov.data.unmanaged_payees.length > 0 && (<>
                <p className="mt-2 text-[13.5px] text-gv-fg2">Unmanaged suppliers: paid, but with no supplier record. Add them to bring the spend under governance.</p>
                <ul className="mt-1 flex flex-col gap-1 text-[14px]">
                  {cov.data.unmanaged_payees.map(p => <li key={p.payee} className="flex gap-2"><span className="flex-1">{p.payee}</span><span>{money(p.amount)}</span>
                    <Link to={`/app/suppliers/new?name=${encodeURIComponent(p.payee)}`} className="text-gv-accent hover:underline">Add as a supplier</Link></li>)}
                </ul>
              </>)}
            </Panel>
          )}
          <Panel>
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h2 className="flex-1 text-[15.5px] font-semibold">Approved spend</h2>
              <Tabs id="sv-group" value={group} onChange={setGroup} items={[['supplier', 'Supplier'], ['category', 'Category'], ['business_unit', 'Business unit'], ['engagement', 'Engagement']]} />
            </div>
            <Loaded {...spend} empty={d => d.length === 0 && 'No approved spend in this period.'}>
              {() => (
                <ul className="flex flex-col gap-2">
                  {totals.map(([g, amt]) => (
                    <li key={g}>
                      <div className="flex justify-between text-[14px]"><span>{g}</span><b>{money(amt)}</b></div>
                      <div className="mt-1 h-2 rounded bg-gv-sunk"><div className="h-2 rounded bg-gv-accent" style={{ width: `${max ? Math.max(2, (amt / max) * 100) : 0}%` }} /></div>
                    </li>
                  ))}
                </ul>
              )}
            </Loaded>
          </Panel>
        </div>
      )}
      {tab === 'lines' && (
        <Loaded {...lines} empty={d => d.length === 0 && 'No approved lines in this period.'}>
          {ls => (
            <Panel pad={false}>
              <div className="overflow-x-auto">
                <table className="w-full text-[14px]">
                  <thead><tr>{['Invoice', 'Supplier', 'Line', 'GBP', 'Category'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
                  <tbody>{ls.map(l => (
                    <tr key={l.line_id}>
                      <td className={td}><Link className="text-gv-accent hover:underline" to={`/app/invoices/${l.invoice_id}`}>{l.invoice_number}</Link><span className="block text-[13px] text-gv-fg3">{fmtDate(l.invoice_date)}</span></td>
                      <td className={td}>{l.supplier}</td>
                      <td className={td}>{l.description}{l.currency !== 'GBP' && <span className="block text-[13px] text-gv-fg3">{money(l.amount, l.currency)}</span>}</td>
                      <td className={td}>{money(l.amount_gbp)}</td>
                      <td className={td}>
                        {l.category ?? (lead ? (
                          <span className="flex items-center gap-1.5">
                            {l.category_suggestion && <Btn size="sm" onClick={() => void act.run(() => setLineCategory(l.line_id, l.category_suggestion!), 'Category set').then(ok => { if (ok) void lines.reload(); })}>Use “{l.category_suggestion}”</Btn>}
                            <input aria-label={`Category for ${l.description}`} className={cx(inputClass, 'h-8 w-36')} placeholder="Uncategorised"
                                   onKeyDown={e => { if (e.key === 'Enter' && e.currentTarget.value) { const val = e.currentTarget.value; void act.run(() => setLineCategory(l.line_id, val), 'Category set').then(ok => { if (ok) void lines.reload(); }); } }} />
                          </span>
                        ) : 'Uncategorised')}
                      </td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </Panel>
          )}
        </Loaded>
      )}
      {tab === 'value' && lead && (
        <Loaded {...value}>
          {d => d && (() => {
            const [s, entries] = d;
            return (
              <div className="flex flex-col gap-3.5">
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                  {([['Leakage recovered', s.leakage_recovered], ['Credits claimed', s.credits_claimed], ['Credits received', s.credits_received], ['Costs avoided', s.cost_avoided], ['Hard savings', s.hard_savings]] as [string, number][]).map(([k, n]) => (
                    <Panel key={k}><p className="text-[13px] text-gv-fg3">{k}</p><p className="text-[20px] font-semibold">{money(n)}</p></Panel>
                  ))}
                </div>
                <Note icon="shield">Validated value {money(s.total)}. {s.pending_validation} entr{s.pending_validation === 1 ? 'y is' : 'ies are'} waiting for finance and not counted yet.</Note>
                <div className="flex justify-end"><Btn icon={<Plus />} onClick={() => setV(x => x ? null : { kind: 'cost_avoided', amount: '', description: '', baseline: '' })}>Record value</Btn></div>
                {v && (
                  <Panel>
                    <form className="grid gap-3 md:grid-cols-4" onSubmit={e => { e.preventDefault(); void act.run(() => addValueEntry({ tenant, kind: v.kind, amount: Number(v.amount), description: v.description, source: 'other', baseline: v.baseline ? Number(v.baseline) : null }), 'Recorded; waiting for finance validation').then(ok => { if (ok) { setV(null); void value.reload(); } }); }}>
                      <Field label="Kind"><select className={inputClass} value={v.kind} onChange={e => setV({ ...v, kind: e.target.value as ValueKind })}>{Object.entries(VALUE_KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                      <Field label="Amount"><input type="number" step="0.01" className={inputClass} value={v.amount} onChange={e => setV({ ...v, amount: e.target.value })} required /></Field>
                      {v.kind === 'hard_saving' && <Field label="Baseline"><input type="number" step="0.01" className={inputClass} value={v.baseline} onChange={e => setV({ ...v, baseline: e.target.value })} required /></Field>}
                      <div className="md:col-span-4"><Field label="What and where the evidence is"><input className={inputClass} value={v.description} onChange={e => setV({ ...v, description: e.target.value })} required /></Field></div>
                      <div className="flex justify-end md:col-span-4"><Btn type="submit" variant="primary">Record</Btn></div>
                    </form>
                  </Panel>
                )}
                <Panel pad={false}>
                  {entries.length === 0 && <p className="p-3.5 text-gv-fg3">No value recorded yet. Rejected invoice lines, credit claims and settlements are recorded from their own screens.</p>}
                  {entries.map(e => (
                    <div key={e.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                      <span className="min-w-0 flex-1"><b>{VALUE_KIND[e.kind]} · {money(e.amount, e.currency)}</b>
                        <span className="block text-[13px] text-gv-fg3">{e.description} · {VALUE_SOURCE[e.source_entity]} · {fmtDate(e.entry_date)} · recorded by {name(e.created_by)}</span>
                        {e.validation_note && <span className="block text-[13px] text-gv-fg2">Finance: {e.validation_note}</span>}
                      </span>
                      <Chip tone={e.status === 'validated' ? 'good' : e.status === 'rejected' ? 'bad' : 'warn'}>{e.status === 'pending_validation' ? 'Awaiting finance' : cap(e.status)}</Chip>
                      {finance && e.status === 'pending_validation' && e.created_by !== ws.userId && (<>
                        <Btn size="sm" variant="primary" onClick={() => void act.run(() => validateValueEntry(e.id, true), 'Validated').then(ok => { if (ok) void value.reload(); })}>Validate</Btn>
                        <Btn size="sm" variant="danger" onClick={() => { const r = window.prompt('Why is this not valid?'); if (r) void act.run(() => validateValueEntry(e.id, false, r), 'Rejected').then(ok => { if (ok) void value.reload(); }); }}>Reject</Btn>
                      </>)}
                    </div>
                  ))}
                </Panel>
              </div>
            );
          })()}
        </Loaded>
      )}
      <ErrorLine error={act.error} />
    </>
  );
}

/* --------------------------------- Disputes -------------------------------- */

export function DisputesPage() {
  const ws = useWorkspace()!;
  const tenant = ws.workspace.id;
  const navigate = useNavigate();
  const { toast } = useShell();
  const act = useAction(toast);
  const data = useLoad(() => listDisputes(tenant), [tenant]);
  const engs = useLoad(() => listEngagements(tenant), [tenant]);
  const [f, setF] = useState<{ engagement: string; title: string; statement: string } | null>(null);
  return (
    <>
      <PageHeader title="Disputes" sub="A disagreement recorded with its evidence and contract basis. Every formal step is a person's decision; Collabov never sends a notice itself."
                  aside={<Btn variant="primary" icon={<Scale />} onClick={() => setF(x => x ? null : { engagement: '', title: '', statement: '' })}>Record an issue</Btn>} />
      {f && (
        <Panel className="mb-3.5">
          <form className="flex flex-col gap-3" onSubmit={e => { e.preventDefault(); let id = ''; void act.run(async () => { id = await openDispute(tenant, f.engagement, f.title, f.statement); }, 'Issue recorded').then(ok => { if (ok) navigate(`/app/disputes/${id}`); }); }}>
            <Field label="Engagement">
              <select className={inputClass} value={f.engagement} onChange={e => setF({ ...f, engagement: e.target.value })} required>
                <option value="">Choose…</option>
                {(engs.data ?? []).map(x => <option key={x.id} value={x.id}>{x.ref} · {x.title} ({x.supplier?.name})</option>)}
              </select>
            </Field>
            <Field label="What is the disagreement"><input className={inputClass} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} required minLength={3} /></Field>
            <Field label="Neutral statement of the issue"><textarea className={cx(textareaClass, 'min-h-[96px]')} value={f.statement} onChange={e => setF({ ...f, statement: e.target.value })} /></Field>
            <ErrorLine error={act.error} />
            <div className="flex justify-end"><Btn type="submit" variant="primary">Record</Btn></div>
          </form>
        </Panel>
      )}
      <Loaded {...data} empty={d => d.length === 0 && 'No disputes.'}>
        {list => (
          <Panel pad={false}>
            <table className="w-full text-[14px]">
              <thead><tr>{['Dispute', 'Engagement', 'Stage', 'In question', 'Status'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
              <tbody>{list.map(d => (
                <tr key={d.id} className={trClick} onClick={() => navigate(`/app/disputes/${d.id}`)}>
                  <td className={td}><b>{d.ref} · {d.title}</b></td>
                  <td className={td}>{d.engagement?.ref} {d.engagement?.title}</td>
                  <td className={td}>{STAGE_LABEL[d.stage]}{d.pending_stage_request_id ? ' (moving to dispute)' : ''}</td>
                  <td className={td}>{money(d.amount_in_question, d.engagement?.currency)}</td>
                  <td className={td}><Chip tone={DISPUTE_TONE[d.status]}>{DISPUTE_LABEL[d.status]}</Chip></td>
                </tr>
              ))}</tbody>
            </table>
          </Panel>
        )}
      </Loaded>
    </>
  );
}

export function DisputeDetailPage() {
  const { id = '' } = useParams();
  const ws = useWorkspace()!;
  const { toast } = useShell();
  const act = useAction(toast);
  const { name } = useMembers(ws.workspace.id);
  const data = useLoad(async () => {
    const d = await getDispute(id);
    const [steps, chron, notices, bundles, held, invoices] = await Promise.all([
      listDisputeSteps(id), listChronology(id), listDisputeNotices(id), listBundles(id), heldLines(id), listInvoices(d.tenant_id, d.engagement_id),
    ]);
    return { d, steps, chron, notices, bundles, held, invoices };
  }, [id]);
  const [ask, setAsk] = useState<null | 'advance' | 'status' | 'notice' | 'settle' | 'hold' | 'sent'>(null);
  const reload = (ok: boolean) => { if (ok) { setAsk(null); void data.reload(); } };
  const finance = ws.hasRole('finance');
  return (
    <>
      <Link to="/app/disputes" className="mb-2 inline-block text-[14px] text-gv-accent hover:underline">← All disputes</Link>
      <Loaded {...data}>
        {({ d, steps, chron, notices, bundles, held, invoices }) => {
          const closed = ['resolved', 'settled', 'withdrawn'].includes(d.status);
          const next = STAGES[STAGES.indexOf(d.stage) + 1] as DisputeStage | undefined;
          return (
            <div className="flex flex-col gap-3.5">
              <PageHeader eyebrow={<Link className="hover:underline" to={`/app/engagements/${d.engagement_id}`}>{d.engagement?.ref} · {d.engagement?.title}</Link>}
                          title={`${d.ref} · ${d.title}`} aside={<Chip tone={DISPUTE_TONE[d.status]}>{DISPUTE_LABEL[d.status]}</Chip>} />
              <Note icon="shield">Collabov records and organises. It never decides who is right, never threatens and never sends anything for you.</Note>
              <Panel>
                <ol className="mb-3 flex flex-wrap gap-1.5" aria-label="Issue ladder">
                  {STAGES.map(s => <li key={s}><Chip tone={s === d.stage ? 'accent' : STAGES.indexOf(s) < STAGES.indexOf(d.stage) ? 'good' : 'neutral'} dot={false}>{STAGE_LABEL[s]}</Chip></li>)}
                </ol>
                <KV rows={[['Statement', d.statement || '—'], ['Contract basis', d.clause_ref ?? 'Not stated yet'], ['Evidence linked', String(d.evidence_ids.length)],
                           ['Money in question', money(d.amount_in_question, d.engagement?.currency)],
                           ...(d.settlement_terms ? [['Settlement', `${d.settlement_terms}${d.settlement_credit ? ` (credit ${money(d.settlement_credit)})` : ''}`] as [string, string]] : [])]} />
                {!closed && (
                  <div className="mt-3 flex flex-wrap justify-end gap-2">
                    {next && !d.pending_stage_request_id && <Btn variant="primary" onClick={() => setAsk('advance')}>Move to {STAGE_LABEL[next].toLowerCase()}</Btn>}
                    {d.pending_stage_request_id && <Link to={`/app/approvals/${d.pending_stage_request_id}`}><Btn>Dispute step awaiting approval</Btn></Link>}
                    <Btn onClick={() => setAsk('hold')}>Hold invoice lines</Btn>
                    <Btn onClick={() => setAsk('status')}>Change status</Btn>
                    <Btn onClick={() => setAsk('notice')}>Prepare a formal notice</Btn>
                    <Btn onClick={() => setAsk('settle')}>Record settlement</Btn>
                  </div>
                )}
                {ask === 'advance' && next && <AdvanceForm dispute={d} next={next} onCancel={() => setAsk(null)} run={act.run} done={reload} />}
                {ask === 'status' && <StatusForm dispute={d} onCancel={() => setAsk(null)} run={act.run} done={reload} />}
                {ask === 'notice' && <div className="mt-2"><ReasonForm label="Notice text. It goes to the contract's notice address by the contract's notice method, after approval." cta="Ask for approval"
                  onCancel={() => setAsk(null)} onSubmit={r => act.run(() => requestDisputeNotice(d.id, r), 'Notice awaiting approval').then(reload)} /></div>}
                {ask === 'settle' && <SettleForm dispute={d} onCancel={() => setAsk(null)} run={act.run} done={reload} />}
                {ask === 'hold' && <HoldForm dispute={d} invoices={invoices} onCancel={() => setAsk(null)} run={act.run} done={reload} />}
                <ErrorLine error={act.error} />
              </Panel>
              {held.length > 0 && (
                <Panel pad={false}>
                  <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Held invoice lines</h2>
                  {held.map(l => (
                    <div key={l.id} className="flex flex-wrap items-center gap-2 border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                      <span className="min-w-0 flex-1"><Link className="text-gv-accent hover:underline" to={`/app/invoices/${l.invoice_id}`}>{l.invoice?.invoice_number}</Link> line {l.line_no}: {l.description}</span>
                      <b>{money(l.amount)}</b>
                      {closed && finance && (<>
                        <Btn size="sm" onClick={() => void act.run(() => releaseHold(l.id, false, `Released after ${d.ref} ${d.status}`), 'Hold released').then(reload)}>Release</Btn>
                        <Btn size="sm" variant="danger" onClick={() => void act.run(() => releaseHold(l.id, true, `Rejected after ${d.ref} ${d.status}`), 'Line rejected').then(reload)}>Convert to rejection</Btn>
                      </>)}
                    </div>
                  ))}
                  {!closed && <p className="px-3.5 pb-3 text-[13px] text-gv-fg3">Held lines stay out of every export until the dispute is settled or withdrawn.</p>}
                </Panel>
              )}
              <Panel pad={false}>
                <div className="flex flex-wrap items-center gap-2 px-3.5 pt-3">
                  <h2 className="flex-1 text-[15.5px] font-semibold">Chronology</h2>
                  <Btn size="sm" onClick={() => void act.run(() => draftChronology(d.id), 'Chronology drafted from the records').then(reload)}>Draft from records</Btn>
                  {chron.some(c => !c.confirmed_by) && <Btn size="sm" variant="primary" onClick={() => void act.run(() => confirmChronology(d.id), 'Chronology confirmed').then(reload)}>Confirm</Btn>}
                  <Btn size="sm" icon={<Download />} onClick={() => void act.run(async () => {
                    const b = await buildEvidenceBundle(d.id);
                    const blob = new Blob([JSON.stringify({ ...b.content, sha256: b.sha256 }, null, 2)], { type: 'application/json' });
                    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `${d.ref}-evidence-bundle.json`; a.click(); URL.revokeObjectURL(a.href);
                  }, 'Evidence bundle produced').then(reload)}>Evidence bundle</Btn>
                </div>
                {chron.length === 0 && <p className="px-3.5 pb-3 pt-1 text-gv-fg3">No chronology yet.</p>}
                {chron.map(c => (
                  <div key={c.id} className="flex gap-3 border-b-[0.5px] border-gv-line px-3.5 py-2 text-[14px] last:border-b-0">
                    <span className="w-24 shrink-0 text-gv-fg3">{fmtDate(c.event_date)}</span>
                    <span className="min-w-0 flex-1">{c.summary}{c.clause_ref && <span className="text-gv-fg3"> · {c.clause_ref}</span>}</span>
                    {!c.confirmed_by && <Chip tone="ai">Draft</Chip>}
                  </div>
                ))}
                {bundles.length > 0 && <p className="px-3.5 py-2 text-[13px] text-gv-fg3">Latest bundle {fmtDateTime(bundles[0].created_at)} · SHA-256 <code className="break-all">{bundles[0].sha256}</code></p>}
              </Panel>
              {notices.length > 0 && (
                <Panel pad={false}>
                  <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Formal notices</h2>
                  {notices.map(n => (
                    <div key={n.id} className="border-b-[0.5px] border-gv-line px-3.5 py-2.5 last:border-b-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="min-w-0 flex-1 text-[14px]">To {n.notice_address} by {n.notice_method}</span>
                        <Chip tone={n.status === 'sent' ? 'good' : n.status === 'refused' ? 'bad' : n.status === 'approved' ? 'accent' : 'warn'}>{n.status === 'pending_approval' ? 'Awaiting approval' : cap(n.status)}</Chip>
                        {n.status === 'approved' && <Btn size="sm" variant="primary" onClick={() => setAsk('sent')}>Record as sent</Btn>}
                      </div>
                      <p className="mt-1 whitespace-pre-wrap text-[13.5px] text-gv-fg2">{n.body}</p>
                      {n.proof_note && <p className="text-[13px] text-gv-fg3">Proof: {n.proof_note} · {fmtDateTime(n.sent_at)}</p>}
                      {ask === 'sent' && n.status === 'approved' && <div className="mt-2"><ReasonForm label="Proof of delivery (for example the recorded delivery reference)" cta="Record"
                        onCancel={() => setAsk(null)} onSubmit={r => act.run(() => recordNoticeSent(n.id, r), 'Notice recorded as sent').then(reload)} /></div>}
                    </div>
                  ))}
                </Panel>
              )}
              <Panel pad={false}>
                <h2 className="px-3.5 pt-3 text-[15.5px] font-semibold">Steps</h2>
                {steps.map(s => (
                  <div key={s.id} className="border-b-[0.5px] border-gv-line px-3.5 py-2 text-[14px] last:border-b-0">
                    <b>{cap(s.kind)}</b>{s.to_value ? `: ${s.from_value ? `${cap(s.from_value)} → ` : ''}${cap(s.to_value)}` : ''} <span className="text-gv-fg3">· {name(s.actor)} · {fmtDateTime(s.occurred_at)}</span>
                    <span className="block text-gv-fg2">{s.reason}</span>
                  </div>
                ))}
                {steps.length === 0 && <p className="px-3.5 pb-3 pt-1 text-gv-fg3">No steps yet.</p>}
              </Panel>
            </div>
          );
        }}
      </Loaded>
    </>
  );
}

type Run = ReturnType<typeof useAction>['run'];

function AdvanceForm({ dispute, next, onCancel, run, done }: { dispute: Dispute; next: DisputeStage; onCancel: () => void; run: Run; done: (ok: boolean) => void }) {
  const [reason, setReason] = useState('');
  const [clause, setClause] = useState(dispute.clause_ref ?? '');
  const ev = useLoad(() => listEvidence(dispute.engagement_id), [dispute.engagement_id]);
  const [picked, setPicked] = useState<string[]>(dispute.evidence_ids);
  return (
    <form className="mt-2 flex flex-col gap-2 rounded-xl bg-gv-sunk p-3" onSubmit={e => { e.preventDefault(); void run(() => advanceDispute(dispute.id, next, reason, clause, picked),
      next === 'dispute' ? 'Sent for vendor lead and legal approval' : `Moved to ${STAGE_LABEL[next].toLowerCase()}`).then(done); }}>
      <Field label="Why"><textarea className={cx(textareaClass, 'min-h-[64px]')} value={reason} onChange={e => setReason(e.target.value)} required /></Field>
      {(next === 'potential_breach' || dispute.clause_ref) && <Field label="Clause breached"><input className={inputClass} value={clause} onChange={e => setClause(e.target.value)} placeholder="Schedule 2, clause 4.1" /></Field>}
      {next === 'evidenced_breach' && (
        <fieldset className="flex flex-col gap-1"><legend className="text-[13.5px] font-medium text-gv-fg2">Evidence</legend>
          {(ev.data ?? []).map(x => <Checkbox key={x.id} showLabel label={x.title} checked={picked.includes(x.id)} onChange={v => setPicked(p => v ? [...p, x.id] : p.filter(i => i !== x.id))} />)}
          {ev.data?.length === 0 && <p className="text-[13.5px] text-gv-fg3">No evidence on this engagement yet.</p>}
        </fieldset>
      )}
      {next === 'dispute' && <Note icon="shield">Moving to a formal dispute needs a vendor lead and legal to approve.</Note>}
      <div className="flex justify-end gap-2"><Btn onClick={onCancel}>Cancel</Btn><Btn type="submit" variant="primary">Move to {STAGE_LABEL[next].toLowerCase()}</Btn></div>
    </form>
  );
}

function StatusForm({ dispute, onCancel, run, done }: { dispute: Dispute; onCancel: () => void; run: Run; done: (ok: boolean) => void }) {
  const [status, setStatus] = useState<DisputeStatus>(dispute.status === 'open' ? 'negotiation' : 'resolved');
  const [reason, setReason] = useState('');
  return (
    <form className="mt-2 flex flex-col gap-2 rounded-xl bg-gv-sunk p-3" onSubmit={e => { e.preventDefault(); void run(() => setDisputeStatus(dispute.id, status, reason), 'Status changed').then(done); }}>
      <Field label="New status">
        <select className={inputClass} value={status} onChange={e => setStatus(e.target.value as DisputeStatus)}>
          {(['open', 'negotiation', 'adr', 'resolved', 'withdrawn'] as DisputeStatus[]).filter(s => s !== dispute.status).map(s => <option key={s} value={s}>{DISPUTE_LABEL[s]}</option>)}
        </select>
      </Field>
      <Field label="Why"><input className={inputClass} value={reason} onChange={e => setReason(e.target.value)} required /></Field>
      {status === 'withdrawn' && <Note icon="info">Withdrawing releases every held line back for a decision.</Note>}
      {status === 'resolved' && <Note icon="info">Without a settlement, finance must release held lines or convert them to rejections.</Note>}
      <div className="flex justify-end gap-2"><Btn onClick={onCancel}>Cancel</Btn><Btn type="submit" variant="primary">Save</Btn></div>
    </form>
  );
}

function SettleForm({ dispute, onCancel, run, done }: { dispute: Dispute; onCancel: () => void; run: Run; done: (ok: boolean) => void }) {
  const [terms, setTerms] = useState('');
  const [credit, setCredit] = useState('');
  return (
    <form className="mt-2 flex flex-col gap-2 rounded-xl bg-gv-sunk p-3" onSubmit={e => { e.preventDefault(); void run(() => settleDispute(dispute.id, terms, credit ? Number(credit) : null), credit ? 'Settled; the recovery awaits finance validation' : 'Settled').then(done); }}>
      <Field label="Settlement terms"><textarea className={cx(textareaClass, 'min-h-[72px]')} value={terms} onChange={e => setTerms(e.target.value)} required /></Field>
      <Field label="Credit or payment adjustment recovered"><input type="number" step="0.01" className={inputClass} value={credit} onChange={e => setCredit(e.target.value)} /></Field>
      <div className="flex justify-end gap-2"><Btn onClick={onCancel}>Cancel</Btn><Btn type="submit" variant="primary">Record settlement</Btn></div>
    </form>
  );
}

function HoldForm({ dispute, invoices, onCancel, run, done }: { dispute: Dispute; invoices: Invoice[]; onCancel: () => void; run: Run; done: (ok: boolean) => void }) {
  const [inv, setInv] = useState(invoices[0]?.id ?? '');
  const lines = useLoad(() => inv ? listInvoiceLines(inv) : Promise.resolve([]), [inv]);
  const [picked, setPicked] = useState<string[]>([]);
  const [reason, setReason] = useState('');
  const exported = (lines.data ?? []).filter(l => picked.includes(l.id) && l.exported_at);
  return (
    <form className="mt-2 flex flex-col gap-2 rounded-xl bg-gv-sunk p-3" onSubmit={e => { e.preventDefault(); void run(() => holdInvoiceLines(dispute.id, picked, reason), 'Lines held').then(done); }}>
      <Field label="Invoice">
        <select className={inputClass} value={inv} onChange={e => { setInv(e.target.value); setPicked([]); }}>
          {invoices.length === 0 && <option value="">No invoices on this engagement</option>}
          {invoices.map(i => <option key={i.id} value={i.id}>{i.invoice_number} · {fmtDate(i.invoice_date)}</option>)}
        </select>
      </Field>
      {(lines.data ?? []).map(l => (
        <div key={l.id} className="flex items-center gap-2">
          <Checkbox showLabel label={`Line ${l.line_no}: ${l.description} (${money(l.amount)})${l.exported_at ? ' — already exported' : ''}`} checked={picked.includes(l.id)}
                    onChange={v => setPicked(p => v ? [...p, l.id] : p.filter(i => i !== l.id))} />
          {l.exported_at && <Btn size="sm" onClick={() => void run(() => requestCreditNote(dispute.id, l.id, reason || 'Disputed after export'), 'Credit note requested from the supplier').then(done)}>Request a credit note</Btn>}
        </div>
      ))}
      {exported.length > 0 && <Note tone="warn" icon="warn">Exported lines cannot be held retroactively. Request a credit note instead.</Note>}
      <Field label="Why"><input className={inputClass} value={reason} onChange={e => setReason(e.target.value)} required /></Field>
      <div className="flex justify-end gap-2"><Btn onClick={onCancel}>Cancel</Btn><Btn type="submit" variant="primary" disabled={!picked.length || exported.length > 0}>Hold {picked.length} line{picked.length === 1 ? '' : 's'}</Btn></div>
    </form>
  );
}
