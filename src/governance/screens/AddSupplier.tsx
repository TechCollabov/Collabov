import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Upload } from 'lucide-react';
import { P } from '../paths';
import { Btn, Chip, DrawnCheck, Field, OptionCard, PageHeader, Panel, Stepper, SupplierMark, Toggle } from '../ui';
import { cx, inputClass, softSpring, useNarrow } from '../lib';

type Participation = 'non' | 'later' | 'now';
const PARTICIPATION: [Participation, string, string][] = [
  ['non', 'Not on Collabov', 'You govern the engagement on your own. Northbridge gets email notices only.'],
  ['later', 'Invite later', 'Start alone now; invite once your contract is confirmed.'],
  ['now', 'Invite now', 'Northbridge can respond to exceptions and upload evidence. Needs approval because it is an external invitation.'],
];
const CHECKS = ['Companies House status', 'Sanctions lists (UK, EU, OFAC)', 'Adverse media', 'Insolvency notices'];
const CONDITIONS = ['Insurance certificate (£5m PI)', 'Data processing agreement', 'Sub-processor list'];

/** P1.2 BYOV: add an existing supplier → screening → fast-track conditions (M10-R07). */
export default function AddSupplier() {
  const navigate = useNavigate();
  const [step, setStep] = useState(1);
  const [existing, setExisting] = useState(true);
  const [part, setPart] = useState<Participation>('non');
  const [cleared, setCleared] = useState(0);
  const [gridRef, narrow] = useNarrow<HTMLDivElement>(640);

  useEffect(() => {
    if (step !== 2) return;
    setCleared(0);
    const timers = CHECKS.map((_, i) => setTimeout(() => setCleared(i + 1), 450 + i * 520));
    return () => timers.forEach(clearTimeout);
  }, [step]);
  const screeningDone = cleared === CHECKS.length;

  return (
    <>
      <PageHeader eyebrow="Bring your own supplier" title="Put an existing supplier under control" />
      <Stepper steps={['Supplier', 'Screening', 'Fast-track']} current={step} />

      <AnimatePresence mode="wait">
        <motion.div key={step} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={softSpring}>
          {step === 1 && (
            <div ref={gridRef} className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-2')}>
              <div className="flex flex-col gap-3">
                <Field label="Supplier name or Companies House number"><input className={inputClass} defaultValue="Northbridge IT" /></Field>
                <OptionCard
                  selected
                  onSelect={() => undefined}
                  leading={<SupplierMark color="#2E86AB" mark="NB" />}
                  title={<span className="flex items-center justify-between gap-2">Northbridge IT Services Ltd <Chip tone="good">Match</Chip></span>}
                  description="Company 08812345 · Leeds · Active since 2011"
                />
                <Panel className="flex items-center justify-between gap-3">
                  <span>
                    <b>We already work with this supplier</b>
                    <div className="text-[13.5px] text-gv-fg3">Uses the BYOV fast-track: active now, checks due within 60 days</div>
                  </span>
                  <Toggle checked={existing} onChange={setExisting} label="Existing relationship" />
                </Panel>
                {existing && <Field label="Working together since"><input type="month" className={inputClass} defaultValue="2023-04" /></Field>}
              </div>
              <div className="flex flex-col gap-3">
                <h3 className="text-[15.5px] font-semibold">How involved should Northbridge be?</h3>
                {PARTICIPATION.map(([k, t, d]) => <OptionCard key={k} selected={part === k} onSelect={() => setPart(k)} title={t} description={d} />)}
              </div>
            </div>
          )}

          {step === 2 && (
            <Panel className="flex max-w-[640px] flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-[15.5px] font-semibold">Screening Northbridge IT Services Ltd</h3>
                <Chip tone={screeningDone ? 'good' : 'accent'}>{screeningDone ? 'No matches' : 'Running'}</Chip>
              </div>
              {!screeningDone && <div className="gv-scanline" />}
              <div>
                {CHECKS.slice(0, cleared).map(c => (
                  <motion.div key={c} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={softSpring} className="flex items-center justify-between border-b-[0.5px] border-gv-line py-2.5">
                    <span>{c}</span>
                    <span className="flex items-center gap-1.5 text-[14px] font-semibold text-gv-good"><DrawnCheck className="h-[18px] w-[18px]" />Clear</span>
                  </motion.div>
                ))}
              </div>
            </Panel>
          )}

          {step === 3 && (
            <div ref={gridRef} className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-2')}>
              <Panel className="flex flex-col gap-3">
                <div className="flex items-center justify-between"><h3 className="text-[15.5px] font-semibold">Fast-track conditions</h3><Chip tone="good">Supplier active</Chip></div>
                <p className="m-0 text-gv-fg2">Northbridge is active now so you can track its contract. These checks are due within 60 days; overdue items become exceptions.</p>
                {CONDITIONS.map(c => (
                  <div key={c} className="flex items-center justify-between border-t-[0.5px] border-gv-line pt-2.5">
                    <span><b>{c}</b><div className="text-[13.5px] text-gv-fg3">Due 31 Jan 2027 · owner Priya Shah</div></span>
                    <Chip tone="warn">Open</Chip>
                  </div>
                ))}
              </Panel>
              <Panel className="flex flex-col gap-3">
                <h3 className="text-[15.5px] font-semibold">Next: bring in what you signed</h3>
                <p className="m-0 text-gv-fg2">Upload the MSA, schedules and order forms. Collabov extracts obligations, key dates and service levels for you to confirm.</p>
                <button type="button" onClick={() => navigate(P.importContracts)} className="rounded-2xl border-[1.5px] border-dashed border-gv-line2 bg-gv-glass p-7 text-center transition-colors hover:border-gv-accent hover:bg-gv-accent-soft">
                  <Upload className="mx-auto h-7 w-7 text-gv-accent" aria-hidden />
                  <div className="mt-2 font-semibold">Upload contracts</div>
                  <div className="text-[13.5px] text-gv-fg3">PDF or Word · up to 50 MB each</div>
                </button>
                <Btn variant="ghost" className="self-center" onClick={() => navigate(P.engagement('summary'))}>Skip for now and open the engagement</Btn>
              </Panel>
            </div>
          )}
        </motion.div>
      </AnimatePresence>

      <div className="mt-[18px] flex justify-end gap-2">
        {step > 1 && <Btn onClick={() => setStep(s => s - 1)}>Back</Btn>}
        {step < 3 && (
          <Btn variant="primary" disabled={step === 2 && !screeningDone} onClick={() => setStep(s => s + 1)}>
            {step === 1 ? 'Add and screen' : 'Continue'}
          </Btn>
        )}
      </div>
    </>
  );
}
