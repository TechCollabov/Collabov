import { motion } from 'framer-motion';
import { CalendarClock } from 'lucide-react';
import { useShell } from '../context';
import { Btn, Chip, KV, Note, PageHeader, Panel } from '../ui';
import { cx, softSpring } from '../lib';

/*
 * P1.25 Billing: plan and usage. Prices are still provisional in the spec
 * (OQ-001, OQ-107), so the example workspace is on a free pilot. Allowances
 * follow the spec's volume assumptions (60 documents in the onboarding month,
 * 300 AI drafts a month, 3 screening checks a month).
 */

const USAGE: [string, number, number, string][] = [
  ['Suppliers governed', 4, 10, 'Each supplier you track counts once, whatever its number of engagements'],
  ['Contract documents imported', 23, 60, 'Onboarding month allowance; 10 a month after that'],
  ['AI drafts and suggestions', 212, 300, 'Briefs, packs, messages, summaries. Resets 1 January'],
  ['Screening checks', 2, 3, 'New supplier checks this month'],
];

export default function PlanUsage() {
  const { toast } = useShell();
  return (
    <>
      <PageHeader eyebrow="Settings" title="Plan and usage" sub="What your workspace is on, what it has used, and what happens when the pilot ends." />

      <div className="mb-4 flex flex-wrap items-center gap-4 rounded-2xl border-[0.5px] border-gv-line bg-gv-card p-5 shadow-gv-sm">
        <div className="grid h-16 w-16 flex-none place-items-center rounded-xl bg-gv-accent-soft text-gv-accent">
          <span className="gv-display text-[28px] font-bold leading-none tabular-nums">31</span>
        </div>
        <div className="min-w-[220px] flex-1">
          <div className="flex flex-wrap items-center gap-2"><b className="text-[18px]">Pilot</b><Chip tone="good">Free</Chip></div>
          <p className="m-0 text-gv-fg2">31 days left. Your pilot ends on 2 January 2027. We agree pricing with you before then; nothing is charged automatically.</p>
        </div>
        <Btn variant="primary" icon={<CalendarClock />} onClick={() => toast('Request sent · we will book a pricing call')}>Book a pricing call</Btn>
      </div>

      <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Panel className="flex flex-col gap-4">
          <h3 className="text-[16px] font-semibold">Usage this month</h3>
          {USAGE.map(([label, used, of, note], i) => {
            const pct = Math.round((used / of) * 100);
            const near = pct >= 80;
            return (
              <div key={label} className="flex flex-col gap-1.5">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium">{label}</span>
                  <span className="tabular-nums"><b>{used}</b> <span className="text-gv-fg3">of {of}</span></span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-gv-sunk" role="progressbar" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={of}>
                  <motion.div className={cx('h-full rounded-full', near ? 'bg-gv-warn' : 'bg-gv-accent')} initial={{ width: 0 }} animate={{ width: `${pct}%` }} transition={{ ...softSpring, delay: i * 0.06 }} />
                </div>
                <span className="text-[13.5px] text-gv-fg3">{note}{near && <span className="text-gv-warn"> · {pct}% used</span>}</span>
              </div>
            );
          })}
        </Panel>

        <div className="flex flex-col gap-3.5">
          <Panel className="flex flex-col gap-3">
            <h3 className="text-[16px] font-semibold">If you go over during the pilot</h3>
            <p className="m-0 text-gv-fg2">Nothing stops. AI drafts you ask for keep working up to 110% of the allowance; background drafts pause until the next month. We'll tell you before either happens.</p>
          </Panel>
          <Panel className="flex flex-col gap-3">
            <h3 className="text-[16px] font-semibold">Invoices from Collabov</h3>
            <p className="m-0 text-gv-fg3">No invoices during the pilot.</p>
            <KV rows={[['Billing contact', 'Ade Bello, Finance'], ['Payment method', 'Added when you choose a plan']]} />
          </Panel>
        </div>
      </div>

      <Note className="mt-4">Supplier accounts are always free. Your suppliers never pay to respond, upload evidence or bring you their customers.</Note>
    </>
  );
}
