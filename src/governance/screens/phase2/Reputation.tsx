import { useState } from 'react';
import { motion } from 'framer-motion';
import { Upload } from 'lucide-react';
import { COACHING, REVIEWS } from '../../data2';
import { useShell } from '../../context';
import { Btn, Chip, Field, KV, Note, PageHeader, Panel, SupplierMark, Toggle } from '../../ui';
import { cx, gbp, softSpring, td, textareaClass, th, useNarrow } from '../../lib';

/* ====================== P2.12 Customer: review a supplier ====================== */

export function ReviewSupplier() {
  const { toast } = useShell();
  const [rating, setRating] = useState(4);
  const [ref, narrow] = useNarrow<HTMLDivElement>(780);
  return (
    <>
      <PageHeader eyebrow="Phase 2 · reviews · eligible: engagement active more than 90 days" title="Review Pixel Forge" sub="Reviews are moderated within 5 business days and published only with the supplier's consent, once 3 or more customers contribute." />
      <div ref={ref} className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]')}>
        <Panel className="flex flex-col gap-3">
          <div>
            <div className="mb-1.5 text-[13.5px] font-medium text-gv-fg2">Overall</div>
            <div className="flex gap-1.5" role="radiogroup" aria-label="Overall rating">
              {[1, 2, 3, 4, 5].map(n => (
                <motion.button key={n} type="button" role="radio" aria-checked={rating === n} aria-label={`${n} of 5`} whileTap={{ scale: 0.85 }} onClick={() => setRating(n)} className={cx('grid h-9 w-9 place-items-center rounded-lg text-[14.5px] font-semibold transition-colors', n <= rating ? 'bg-gv-accent text-gv-accent-ink' : 'bg-gv-sunk text-gv-fg3')}>{n}</motion.button>
              ))}
            </div>
          </div>
          <Field label="Your review"><textarea className={textareaClass} rows={5} defaultValue="Delivery was solid. We had to chase deployment evidence twice for milestone 2, but acceptance tests were well written." /></Field>
          <KV rows={[['Shown as', 'Priya · Financial services · 1,000+ staff'], ['Not shown', 'Your surname, company name or contract value']]} />
          <Note tone="warn" icon="warn">A first name and your words may still identify you. Collabov doesn't promise anonymity. Moderators remove personal data and defamatory wording.</Note>
          <Btn variant="primary" className="self-end" onClick={() => toast('Review sent for moderation')}>Submit for moderation</Btn>
        </Panel>
        <Panel className="flex flex-col gap-3">
          <Eyebrowish>What prospects will see</Eyebrowish>
          <div className="flex items-center gap-3"><SupplierMark color="#d0705a" mark="PF" size={44} /><div><b className="text-[16.5px]">Pixel Forge</b><div className="text-[13.5px] text-gv-fg3">Web and app development · Manchester</div></div></div>
          <div className="flex items-center gap-3 rounded-xl bg-gv-sunk px-4 py-3">
            <span className="gv-display grid h-12 w-12 place-items-center rounded-xl bg-gv-card text-[14.5px] font-bold text-gv-fg3">—</span>
            <span><b>Not yet graded</b><div className="text-[13.5px] text-gv-fg3">2 of the 3 contributing customers needed</div></span>
          </div>
          <Note>Prospects see the A–E grade and published reviews only, never delivery or ticket metrics.</Note>
        </Panel>
      </div>
    </>
  );
}

function Eyebrowish({ children }: { children: string }) {
  return <div className="text-[13px] font-semibold uppercase tracking-[0.04em] text-gv-fg3">{children}</div>;
}

/* ====================== P2.2 / P2.12 Supplier: Improve area, grade and reviews ====================== */

export function SupplierImprove() {
  const { toast, supplierCustomer } = useShell();
  const [consent, setConsent] = useState(false);
  const [ref, narrow] = useNarrow<HTMLDivElement>(780);
  return (
    <>
      <PageHeader eyebrow="Phase 2 · supplier coaching · cohort of 9 suppliers from 5 customers" title="Improve" sub="Your own metrics against an anonymised cohort of growing suppliers. Guidance never names a customer or another supplier." />
      <Panel pad={false} className="mb-3.5">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-[14.5px]">
            <thead><tr>{['Metric', 'You', 'Cohort position', 'Trend'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {COACHING.map((m, i) => (
                <tr key={m.metric} className="[&:last-child>td]:border-b-0">
                  <td className={td}><b>{m.metric}</b></td>
                  <td className={cx(td, 'tabular-nums')}>{m.you}</td>
                  <td className={cx(td, 'w-[260px]')}>
                    {m.percentile === null ? <span className="text-[13.5px] text-gv-fg3">Not enough comparable suppliers yet</span> : (
                      <div className="flex items-center gap-2">
                        <div className="relative h-2 flex-1 rounded-full bg-gv-sunk">
                          <motion.span className="absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-gv-card bg-gv-accent shadow" initial={{ left: '0%' }} animate={{ left: `${m.percentile}%` }} transition={{ ...softSpring, delay: i * 0.08 }} />
                        </div>
                        <span className="w-[86px] text-[13.5px] tabular-nums text-gv-fg2">{m.percentile}th percentile</span>
                      </div>
                    )}
                  </td>
                  <td className={cx(td, 'text-[13.5px] text-gv-fg2')}>{m.trend}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <div ref={ref} className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]')}>
        <Panel className="flex flex-col gap-3">
          <h3 className="text-[15.5px] font-semibold">Your grade</h3>
          <div className="flex items-center gap-3 rounded-xl bg-gv-sunk px-4 py-3">
            <span className="gv-display grid h-12 w-12 place-items-center rounded-xl bg-gv-card text-[14.5px] font-bold text-gv-fg3">—</span>
            <span><b>Not yet graded</b><div className="text-[13.5px] text-gv-fg3">2 contributing customers · 3 needed</div></span>
          </div>
          <div className="flex items-center justify-between gap-3"><span><b>Publish my grade and reviews</b><div className="text-[13.5px] text-gv-fg3">Withdrawing consent hides them within 5 business days</div></span><Toggle checked={consent} onChange={setConsent} label="Consent to publish" /></div>
          <Note>Your performance with {supplierCustomer} is visible only to you and {supplierCustomer}.</Note>
        </Panel>
        <Panel className="flex flex-col gap-3">
          <h3 className="text-[15.5px] font-semibold">Reviews</h3>
          {REVIEWS.map(r => (
            <div key={r.author} className="flex flex-col gap-1.5 border-t-[0.5px] border-gv-line pt-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2"><span><b>{r.author}</b> <span className="text-[13.5px] text-gv-fg3">· {r.customerType}</span></span><Chip tone={r.status === 'Published' ? 'good' : r.status === 'In moderation' ? 'accent' : 'warn'}>{consent && r.status === 'Awaiting consent' ? 'Ready to publish at 3 customers' : r.status}</Chip></div>
              <p className="m-0 text-[14px] text-gv-fg2">{r.text}</p>
              <Btn size="sm" className="self-start" onClick={() => toast('You can respond once; responses are moderated')}>Respond</Btn>
            </div>
          ))}
        </Panel>
      </div>
    </>
  );
}

/* ====================== P2.4 Supplier: invoices and line outcomes ====================== */

const SUPPLIER_LINES: [string, number, 'Approved' | 'Held' | 'Rejected', string][] = [
  ['M1 Discovery and design (balance)', 6000, 'Approved', 'Matches the receipt for accepted milestone M1.'],
  ['M2 Payments and SSO', 30000, 'Held', 'Milestone 2 is not accepted yet. The line is checked again on acceptance.'],
];

export function SupplierInvoices() {
  const { toast, supplierCustomer } = useShell();
  return (
    <>
      <PageHeader eyebrow={`Invoices to ${supplierCustomer}`} title="Invoices" sub="Submit invoices here. You'll see each line's outcome and the reason, never the customer's internal notes." aside={<Btn variant="primary" icon={<Upload />} onClick={() => toast('Invoice upload opens here · duplicates are detected by file and number')}>Submit invoice</Btn>} />
      <Panel pad={false}>
        <div className="flex flex-wrap items-center justify-between gap-2 px-[18px] pb-1 pt-4"><h3 className="text-[15.5px] font-semibold"><span className="gv-mono">PF-0412</span> · £36,000.00 before VAT</h3><Chip tone="warn">Partially approved</Chip></div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[600px] border-collapse text-[14.5px]">
            <thead><tr>{['Line', 'Amount', 'Outcome', 'Reason'].map(h => <th key={h} className={th}>{h}</th>)}</tr></thead>
            <tbody>
              {SUPPLIER_LINES.map(([d, a, o, r]) => (
                <tr key={d} className="[&:last-child>td]:border-b-0">
                  <td className={td}><b>{d}</b></td>
                  <td className={cx(td, 'tabular-nums')}>{gbp(a)}</td>
                  <td className={td}><Chip tone={o === 'Approved' ? 'good' : o === 'Held' ? 'warn' : 'bad'}>{o}</Chip></td>
                  <td className={cx(td, 'text-gv-fg2')}>{r}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
      <Note className="mt-3">Collabov doesn't pay invoices. Approved lines go to {supplierCustomer}'s finance team, and payment status appears here once they import their payment run.</Note>
    </>
  );
}
