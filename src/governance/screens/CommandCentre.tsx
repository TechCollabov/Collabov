import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Calendar, FileText, LineChart, Plus, X } from 'lucide-react';
import { ENGAGEMENTS, type Tone } from '../data';
import { P } from '../paths';
import { AiCard, Btn, Chip, CountUp, Panel, PageHeader, RagStatus, Sev, SourceChip, SupplierMark, TableWrap } from '../ui';
import { cx, rise, td, th, trClick, useNarrow } from '../lib';
import { useShell } from '../context';

const TILES: { label: string; value: number; sub: string; to: string; tone?: 'bad' | 'warn' }[] = [
  { label: 'Key dates in 90 days', value: 4, sub: '1 without an owner', to: P.keyDates, tone: 'warn' },
  { label: 'Open exceptions', value: 5, sub: '1 high · 3 medium · 1 low', to: P.exception, tone: 'bad' },
  { label: 'Approvals waiting', value: 3, sub: 'Oldest: 3 days', to: P.approvals },
  { label: 'SLA breaches this period', value: 1, sub: 'Northbridge · availability', to: P.engagement('service-levels'), tone: 'bad' },
  { label: 'Evidence overdue', value: 2, sub: 'Arden Security · Pixel Forge', to: P.evidence, tone: 'warn' },
];

const ACTIONS: [Tone, string, string, string][] = [
  ['bad', 'Decide on Northbridge renewal', 'Action-by 31 Dec · 29 days', P.keyDates],
  ['bad', 'Respond to EX-0142 SLA breach', 'Response due in 2 days', P.exception],
  ['warn', 'Confirm 4 contract items', 'Payment, notice and liability', P.reviewContract],
  ['warn', 'Review Pixel Forge M2 evidence', 'Deemed acceptance on 16 Dec', P.evidence],
  ['neutral', 'Approve Azure demand at £180k', 'Requested by Tom Ellery', P.approvals],
];

export default function CommandCentre() {
  const navigate = useNavigate();
  const { toast } = useShell();
  const [showSummary, setShowSummary] = useState(true);
  const [showPilot, setShowPilot] = useState(true);
  const [gridRef, narrow] = useNarrow<HTMLDivElement>(900);

  return (
    <>
      <AnimatePresence initial={false}>
        {showPilot && (
          <motion.div exit={{ opacity: 0, height: 0, marginBottom: 0 }} transition={{ duration: 0.25 }} className="mb-5 overflow-hidden">
            <div className="flex flex-wrap items-center gap-4 rounded-2xl border-[0.5px] border-gv-line bg-gv-card px-4 py-3 shadow-gv-sm">
              <span className="flex items-center gap-3">
                <span className="gv-display grid h-11 w-11 place-items-center rounded-xl bg-gv-accent-soft text-[22px] font-bold tabular-nums text-gv-accent">31</span>
                <span className="text-[14.5px] font-semibold uppercase leading-tight tracking-[0.04em] text-gv-fg2">Pilot<br />days left</span>
              </span>
              <span className="min-w-[220px] flex-1">
                <b className="block">Your pilot is free until 2 January</b>
                <span className="text-gv-fg2">4 of 10 suppliers governed. We agree pricing with you before it ends.</span>
              </span>
              <Btn onClick={() => navigate(P.plan)}>Plan and usage</Btn>
              <button type="button" aria-label="Hide pilot banner" onClick={() => setShowPilot(false)} className="grid h-9 w-9 place-items-center rounded-lg text-gv-fg3 hover:bg-gv-sunk"><X className="h-4 w-4" /></button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <PageHeader
        size="xl"
        eyebrow="Wednesday 2 December"
        title="Good morning, Priya"
        sub="4 engagements · £1,263,300 under governance · 3 things need your decision today"
        aside={<Btn variant="primary" icon={<ArrowRight />} onClick={() => navigate(P.exception)}>Open the top action</Btn>}
      />

      <AnimatePresence initial={false}>
        {showSummary && (
          <motion.div exit={{ opacity: 0, scale: 0.98, height: 0, marginBottom: 0 }} transition={{ duration: 0.3 }} className="mb-4">
            <AiCard label="Collabov summary · AI-drafted" meta="From 14 records · updated 07:02">
              <p className="mb-2.5 mt-2 max-w-[80ch] text-[15.5px] leading-relaxed">
                Northbridge missed availability in November (<b>99.2%</b> against <b>99.5%</b>), the second miss in six months. Their renewal action-by date is <b>31 December</b>, 29 days away, and nobody has recorded a decision. You might raise both at the 10 December service review.
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <SourceChip icon={<LineChart />} onClick={() => navigate(P.engagement('service-levels'))}>SLA result · Nov</SourceChip>
                <SourceChip icon={<Calendar />} onClick={() => navigate(P.keyDates)}>Key date · Renewal</SourceChip>
                <SourceChip icon={<FileText />} onClick={() => navigate(P.reviewContract)}>MSA clause 3.2</SourceChip>
                <span className="flex-1" />
                <Btn size="sm" onClick={() => navigate(P.serviceReview)}>Add to review pack</Btn>
                <Btn size="sm" variant="ghost" onClick={() => { setShowSummary(false); toast('Summary dismissed'); }}>Dismiss</Btn>
              </div>
            </AiCard>
          </motion.div>
        )}
      </AnimatePresence>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        {TILES.map((t, i) => (
          <motion.button
            key={t.label}
            type="button"
            custom={i}
            variants={rise}
            initial="hidden"
            animate="show"
            onClick={() => navigate(t.to)}
            className="gv-lift flex min-w-0 flex-col gap-1.5 rounded-[14px] border-[0.5px] border-gv-line bg-gv-card px-4 py-3.5 text-left shadow-gv-sm"
          >
            <span className="text-[13.5px] font-medium text-gv-fg2">{t.label}</span>
            <span className={cx('gv-display text-[30px] font-bold leading-none tabular-nums', t.tone === 'bad' && 'text-gv-bad', t.tone === 'warn' && 'text-gv-warn')}><CountUp to={t.value} /></span>
            <span className="text-[13px] text-gv-fg3">{t.sub}</span>
          </motion.button>
        ))}
      </div>

      <button
        type="button"
        onClick={() => navigate(P.invoices)}
        className="gv-lift mt-3 flex w-full flex-wrap items-center gap-x-5 gap-y-1 rounded-[14px] border-[0.5px] border-gv-line bg-gv-card px-4 py-3 text-left shadow-gv-sm"
      >
        <span className="flex items-center gap-2"><Chip dot={false}>Phase 2</Chip><b>Money at risk</b></span>
        <span className="gv-display text-[22px] font-bold tabular-nums text-gv-bad">£23,640</span>
        <span className="text-[13.5px] text-gv-fg3">Held invoice lines £17,200 · unclaimed credits £1,000 · open exception impact £5,440</span>
        <ArrowRight className="ml-auto h-4 w-4 text-gv-fg3" aria-hidden />
      </button>

      <div ref={gridRef} className={cx('mt-4 grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1fr)_320px]')}>
        <Panel pad={false}>
          <div className="flex items-center justify-between px-[18px] pb-1.5 pt-4">
            <h3 className="text-[15.5px] font-semibold">Engagements</h3>
            <Btn size="sm" variant="ghost" icon={<Plus />} onClick={() => navigate(P.addSupplier)}>Add supplier</Btn>
          </div>
          <TableWrap>
            <table className="w-full min-w-[640px] border-collapse text-[14.5px]">
              <thead>
                <tr><th className={th}>Supplier</th><th className={th}>Health</th><th className={th}>Next key date</th><th className={cx(th, 'text-right')}>Open exceptions</th></tr>
              </thead>
              <tbody>
                {ENGAGEMENTS.map(e => (
                  <tr key={e.id} className={trClick} onClick={() => navigate(P.engagement('summary'))} title={e.why}>
                    <td className={td}>
                      <div className="flex items-center gap-2.5">
                        <SupplierMark color={e.color} mark={e.mark} />
                        <div><b>{e.supplier}</b><div className="text-[13.5px] text-gv-fg3">{e.model} · {e.participation}</div></div>
                      </div>
                    </td>
                    <td className={td}><RagStatus rag={e.rag} /><div className="max-w-[240px] text-[13px] text-gv-fg3">{e.why}</div></td>
                    <td className={cx(td, 'tabular-nums')}>{e.nextKeyDate}</td>
                    <td className={cx(td, 'text-right')}>{e.openExceptions ? <Chip dot={false} tone={e.openExceptions > 2 ? 'bad' : 'warn'}>{e.openExceptions}</Chip> : <span className="text-gv-fg3">0</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        </Panel>

        <Panel>
          <h3 className="mb-1 text-[15.5px] font-semibold">My actions</h3>
          <div className="flex flex-col">
            {ACTIONS.map(([tone, t, d, to]) => (
              <button key={t} type="button" onClick={() => navigate(to)} className="group flex w-full items-start gap-2.5 border-b-[0.5px] border-gv-line px-1 py-2.5 text-left last:border-b-0">
                <Sev tone={tone} />
                <span>
                  <span className="block font-semibold group-hover:text-gv-accent">{t}</span>
                  <span className="text-[13.5px] text-gv-fg3">{d}</span>
                </span>
              </button>
            ))}
          </div>
        </Panel>
      </div>
    </>
  );
}
