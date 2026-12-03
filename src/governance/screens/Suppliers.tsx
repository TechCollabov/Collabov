import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Plus, Search } from 'lucide-react';
import { DIRECTORY } from '../data';
import { P } from '../paths';
import { Btn, Chip, Note, PageHeader, SupplierMark } from '../ui';
import { cx, inputClass, spring } from '../lib';

const FILTERS = ['Azure', 'UK based', 'ISO 27001', 'Verified only'];

/** P1.6 Private supplier directory: your own suppliers plus verified partners. */
export default function Suppliers() {
  const navigate = useNavigate();
  const [q, setQ] = useState('Azure migration');
  const [filters, setFilters] = useState<string[]>(['Azure']);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const verifiedOnly = filters.includes('Verified only');
  const shown = DIRECTORY.filter(d => {
    const hay = `${d.name} ${d.services}`.toLowerCase();
    return (!words.length || words.some(w => hay.includes(w))) && (!verifiedOnly || d.badge !== 'Claimed');
  });

  return (
    <>
      <PageHeader
        title="Suppliers"
        sub="Your own suppliers and verified partners. Verified badges are checked by Collabov; claimed ones are not."
        aside={<Btn variant="primary" icon={<Plus />} onClick={() => navigate(P.addSupplier)}>Add a supplier you already use</Btn>}
      />
      <div className="mb-3.5 flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-[360px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gv-fg3" aria-hidden />
          <input value={q} onChange={e => setQ(e.target.value)} aria-label="Search suppliers" className={cx(inputClass, 'pl-9')} />
        </div>
        {FILTERS.map(f => {
          const on = filters.includes(f);
          return (
            <button key={f} type="button" aria-pressed={on} onClick={() => setFilters(fs => (on ? fs.filter(x => x !== f) : [...fs, f]))}>
              <Chip tone={on ? 'accent' : 'neutral'} dot={false}>{on && <Check className="h-3 w-3" aria-hidden />}{f}</Chip>
            </button>
          );
        })}
      </div>

      <motion.div layout className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-3.5">
        <AnimatePresence>
          {shown.map(d => (
            <motion.div
              key={d.name}
              layout
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={spring}
              className="gv-lift flex min-w-0 flex-col gap-2.5 rounded-[14px] border-[0.5px] border-gv-line bg-gv-card p-4 shadow-gv-sm"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <SupplierMark color={d.color} mark={d.mark} />
                  <div><b>{d.name}</b><div className="text-[13.5px] text-gv-fg3">{d.location}</div></div>
                </div>
                <Chip tone={d.badge === 'Verified' ? 'good' : d.badge === 'Your supplier' ? 'accent' : 'neutral'} dot={d.badge !== 'Claimed'}>{d.badge}</Chip>
              </div>
              <div className="text-[14px] text-gv-fg2">{d.services}</div>
              <ul className="flex flex-col gap-1">
                {d.reasons.map(r => (
                  <li key={r} className="flex items-start gap-1.5 text-[13.5px] text-gv-fg2"><Check className="mt-0.5 h-3.5 w-3.5 flex-none text-gv-good" aria-hidden />{r}</li>
                ))}
              </ul>
              <div className="mt-auto flex gap-2"><Btn size="sm">Message</Btn><Btn size="sm" variant="ghost">View profile</Btn></div>
            </motion.div>
          ))}
        </AnimatePresence>
      </motion.div>
      {shown.length === 0 && (
        <Note className="mt-3">No suppliers match. Try fewer filters, or <button type="button" className="font-semibold text-gv-accent" onClick={() => navigate(P.addSupplier)}>add a supplier you already use</button>.</Note>
      )}
    </>
  );
}
