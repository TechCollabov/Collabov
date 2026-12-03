import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Send } from 'lucide-react';
import { BYOC_MILESTONES } from '../data';
import { P } from '../paths';
import { useShell } from '../context';
import { Btn, Chip, Field, Note, PageHeader, Panel, ProgressBar, Sev, Stepper, TableWrap } from '../ui';
import { cx, inputClass, rise, softSpring, td, th, trClick, useNarrow } from '../lib';
import { PdfIcon } from './parts';

/* ====================== Supplier home (wireframe: "Supplier home") ====================== */

export function SupplierHome() {
  const navigate = useNavigate();
  const { supplierCustomer } = useShell();
  const [ref, narrow] = useNarrow<HTMLDivElement>(720);
  const tiles: [string, number, string, boolean][] = [
    ['Requests to respond to', 2, '1 due tomorrow', true],
    ['Evidence due', 2, 'Milestone 2 · by 10 Dec', false],
    ['Service report due', 0, 'Project engagement', false],
    ['Open exceptions', 1, 'Raised 2 Dec', false],
  ];
  return (
    <>
      <PageHeader size="xl" eyebrow={`Supplier view · only what ${supplierCustomer} shares with you`} title="Good morning, Mia" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map(([k, v, s, warn], i) => (
          <motion.div key={k} custom={i} variants={rise} initial="hidden" animate="show" className="flex min-w-0 flex-col gap-1.5 rounded-[14px] border-[0.5px] border-gv-line bg-gv-card px-4 py-3.5 shadow-gv-sm">
            <span className="text-[13.5px] font-medium text-gv-fg2">{k}</span>
            <span className={cx('gv-display text-[30px] font-bold leading-none tabular-nums', warn && 'text-gv-warn')}>{v}</span>
            <span className="text-[13px] text-gv-fg3">{s}</span>
          </motion.div>
        ))}
      </div>
      <div ref={ref} className={cx('mt-4 grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1fr)_340px]')}>
        <Panel pad={false}>
          <h3 className="px-[18px] pb-1 pt-4 text-[15.5px] font-semibold">Engagements with {supplierCustomer}</h3>
          <TableWrap>
            <table className="w-full border-collapse text-[14.5px]">
              <thead><tr><th className={th}>Engagement</th><th className={th}>Status</th><th className={th}>Next</th></tr></thead>
              <tbody>
                <tr className={trClick} onClick={() => navigate(P.supplierEvidence)}>
                  <td className={td}><b>Customer portal rebuild</b><div className="text-[13.5px] text-gv-fg3">Project · fixed price · 5 milestones</div></td>
                  <td className={td}><Chip tone="accent">Delivery</Chip></td>
                  <td className={td}>M2 evidence · 10 Dec</td>
                </tr>
                <tr className={trClick}>
                  <td className={td}><b>Design retainer</b><div className="text-[13.5px] text-gv-fg3">Dedicated team · 2 people</div></td>
                  <td className={td}><Chip tone="good">Active</Chip></td>
                  <td className={td}>Timesheets · Fri</td>
                </tr>
              </tbody>
            </table>
          </TableWrap>
        </Panel>
        <Panel>
          <h3 className="mb-1 text-[15.5px] font-semibold">Respond to</h3>
          {([
            ['bad', 'Evidence marked insufficient', 'PF-1182 needs a production deploy timestamp', P.supplierEvidence],
            ['warn', 'Evidence request · deployment record', 'Due 10 Dec', P.supplierEvidence],
            ['accent', 'Bring another customer', '3 of 10 invitations pending', P.inviteCustomer],
          ] as const).map(([tone, t, d, to]) => (
            <button key={t} type="button" onClick={() => navigate(to)} className="group flex w-full items-start gap-2.5 border-b-[0.5px] border-gv-line px-1 py-2.5 text-left last:border-b-0">
              <Sev tone={tone} />
              <span><span className="block font-semibold group-hover:text-gv-accent">{t}</span><span className="text-[13.5px] text-gv-fg3">{d}</span></span>
            </button>
          ))}
        </Panel>
      </div>
      <Note icon="shield" className="mt-3.5">You never see other suppliers, {supplierCustomer}'s internal notes or risk ratings.</Note>
    </>
  );
}

/* ====================== BYOC invite (P1.3, wireframe: "BYOC invite (supplier)") ====================== */

export function InviteCustomer() {
  const navigate = useNavigate();
  const { toast } = useShell();
  const [step, setStep] = useState(1);
  const [ref, narrow] = useNarrow<HTMLDivElement>(640);

  const next = () => {
    if (step < 3) return setStep(s => s + 1);
    toast('Invitation sent to Elena Marsh · expires 16 Dec');
    navigate(P.supplierHome);
  };

  return (
    <>
      <PageHeader eyebrow="Bring your own customer · free for suppliers" title="Invite a customer you already serve" />
      <Stepper steps={['Customer', 'Draft engagement', 'Preview']} current={step} />
      <AnimatePresence mode="wait">
        <motion.div key={step} ref={ref} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={softSpring}>
          {step === 1 && (
            <div className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-2')}>
              <div className="flex flex-col gap-3">
                <Field label="Customer company"><input className={inputClass} defaultValue="Marlow & Finch Ltd" /></Field>
                <Field label="Contact name"><input className={inputClass} defaultValue="Elena Marsh, CTO" /></Field>
                <Field label="Work email"><input type="email" className={inputClass} defaultValue="elena.marsh@marlowfinch.example" /></Field>
              </div>
              <div className="flex flex-col gap-3">
                <Field label="Contract reference (required)"><input className={inputClass} defaultValue="MF-PF-2026-07" required /></Field>
                <Field label="Start date (required)"><input type="date" className={inputClass} defaultValue="2026-09-01" required /></Field>
                <Note tone="accent">Marlow & Finch must verify their work email. Nothing goes into their workspace until they accept.</Note>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center gap-2"><Chip tone="ai" dot={false}>Your draft · private to Pixel Forge</Chip><span className="text-[13.5px] text-gv-fg3">Labelled "supplier-provided" when the customer sees it</span></div>
              <Panel pad={false}>
                <TableWrap>
                  <table className="w-full border-collapse text-[14.5px]">
                    <thead><tr><th className={th}>Milestone</th><th className={th}>Acceptance criteria</th><th className={th}>Due</th></tr></thead>
                    <tbody>
                      {BYOC_MILESTONES.map(([m, c, d]) => (
                        <tr key={m} className="[&:last-child>td]:border-b-0"><td className={td}><b>{m}</b></td><td className={td}>{c}</td><td className={cx(td, 'tabular-nums')}>{d}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </TableWrap>
              </Panel>
              <div className="flex items-center gap-2.5"><PdfIcon /><span><b>SOW_MarlowFinch_v2.pdf</b><div className="text-[13.5px] text-gv-fg3">Shared with the customer</div></span></div>
            </div>
          )}

          {step === 3 && (
            <div className={cx('grid gap-3.5', narrow ? 'grid-cols-1' : 'grid-cols-[minmax(0,1fr)_300px]')}>
              <Panel pad={false} className="overflow-hidden">
                <div className="border-b-[0.5px] border-gv-line bg-gv-sunk px-[18px] py-3 text-[13px] font-semibold uppercase tracking-[0.04em] text-gv-fg3">What Elena will see</div>
                <div className="flex flex-col gap-3 px-[18px] py-4">
                  <h3 className="gv-display text-[22px] font-[650]">Pixel Forge invited you to govern your engagement</h3>
                  <p className="m-0 text-gv-fg2">Review each section. You can edit or reject anything. Once you accept, the engagement belongs to Marlow & Finch and Pixel Forge's draft is marked as supplier-provided.</p>
                  {['Engagement · Customer portal rebuild', '5 milestones with acceptance criteria', 'SOW document (1 file)'].map(x => (
                    <div key={x} className="flex flex-wrap items-center justify-between gap-2 border-t-[0.5px] border-gv-line pt-2.5">
                      <span>{x}</span>
                      <span className="flex gap-1.5"><Btn size="sm" tabIndex={-1}>Edit</Btn><Btn size="sm" variant="primary" tabIndex={-1}>Accept</Btn></span>
                    </div>
                  ))}
                  <div className="flex gap-2"><Btn size="sm" variant="ghost-danger" tabIndex={-1}>Decline</Btn><Btn size="sm" variant="ghost-danger" tabIndex={-1}>Block Pixel Forge</Btn></div>
                  <p className="m-0 text-[13.5px] text-gv-fg3">By accepting, you agree to the <a href="/terms" target="_blank" rel="noopener noreferrer" className="font-medium text-gv-accent hover:underline">Terms of Service</a> and confirm you have read the <a href="/privacy" target="_blank" rel="noopener noreferrer" className="font-medium text-gv-accent hover:underline">Privacy Policy</a>.</p>
                </div>
              </Panel>
              <div className="flex flex-col gap-3">
                <Panel>
                  <div className="text-[13.5px] text-gv-fg3">Pending invitations</div>
                  <div className="gv-display mb-2 text-[22px] font-[650] tabular-nums">3 of 10</div>
                  <ProgressBar value={30} />
                </Panel>
                <Panel>
                  <div className="text-[13.5px] text-gv-fg3">Expires if not accepted</div>
                  <div className="text-[15.5px] font-semibold tabular-nums">16 December 2026</div>
                  <div className="text-[13.5px] text-gv-fg3">14 days from today</div>
                </Panel>
              </div>
            </div>
          )}
        </motion.div>
      </AnimatePresence>
      <div className="mt-[18px] flex justify-end gap-2">
        {step > 1 && <Btn onClick={() => setStep(s => s - 1)}>Back</Btn>}
        <Btn variant="primary" icon={step === 3 ? <Send /> : undefined} onClick={next}>{step < 3 ? 'Continue' : 'Send invitation'}</Btn>
      </div>
    </>
  );
}
