import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowUp, Compass, Send, Sparkles, Upload, Users } from 'lucide-react';
import { P } from '../paths';
import { Note } from '../ui';
import { rise } from '../lib';

const EXAMPLES = [
  'Our managed IT contract renews soon and I don’t know the notice date',
  'Check whether our MSP is meeting its service levels',
  'We need help moving our finance system to Azure by June',
];

const START_FROM = [
  { to: P.addSupplier, icon: Users, title: 'A supplier you already use', body: 'Bring an existing relationship under control', tint: 'from-[#1E3A5F] to-[#2E86AB]' },
  { to: P.importContracts, icon: Upload, title: 'A contract you signed', body: 'Upload it; confirm what AI finds', tint: 'from-[#2d6a8a] to-[#4fa3c7]' },
  { to: P.intake, icon: Sparkles, title: 'A new IT need', body: 'Describe it; get a brief and options', tint: 'from-[#4a4ab0] to-[#6f6fe0]' },
  { to: P.compass, icon: Compass, title: 'A sourcing decision', body: 'Compare in-house, outsourcing and more', tint: 'from-[#3f7f5f] to-[#5fae84]' },
  { to: P.inviteCustomer, icon: Send, title: 'A client you serve', body: 'For suppliers: invite them to govern with you', tint: 'from-[#a2445a] to-[#d0705a]' },
];

/** First visit to a new workspace: say what you need in plain words, or pick where to start. */
export default function Start() {
  const navigate = useNavigate();
  const [need, setNeed] = useState('');

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    navigate(P.intake, { state: { need: need.trim() || undefined } });
  };

  return (
    <>
      <section className="relative -mx-4 -mt-5 mb-8 overflow-hidden px-4 pb-10 pt-12 md:-mx-8 md:-mt-7 md:px-8 md:pt-16">
        {/* Soft dotted backdrop, the only decoration on the page. */}
        <div aria-hidden className="pointer-events-none absolute inset-0 opacity-60 [background-image:radial-gradient(var(--gv-line2)_1px,transparent_1px)] [background-size:18px_18px] [mask-image:radial-gradient(ellipse_at_center,black_30%,transparent_75%)]" />
        <div className="relative mx-auto max-w-[720px] text-center">
          <h2 className="gv-display mb-2 text-[30px] font-bold leading-tight md:text-[38px]">What do you want to get under control?</h2>
          <p className="mx-auto mb-6 max-w-[56ch] text-[16px] text-gv-fg2">Say it in plain words. Collabov works out where to start, and nothing needs your supplier to sign up first.</p>
          <form onSubmit={submit} className="rounded-2xl border border-gv-line2 bg-gv-card p-3 text-left shadow-[0_20px_50px_-24px_var(--gv-accent)] transition-shadow focus-within:border-gv-accent focus-within:shadow-[0_0_0_4px_var(--gv-accent-soft)]">
            <label htmlFor="start-need" className="flex items-center gap-1.5 px-1 pb-1 text-[13.5px] font-semibold text-gv-ai"><Sparkles className="h-4 w-4" aria-hidden />Collabov assistant</label>
            <textarea
              id="start-need"
              rows={3}
              value={need}
              onChange={e => setNeed(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }}
              placeholder="For example: our MSP contract renews soon and I don’t know the notice period"
              className="w-full resize-none border-0 bg-transparent px-1 text-[16px] leading-relaxed text-gv-fg outline-none placeholder:text-gv-fg3"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="px-1 text-[13px] text-gv-fg3">Enter to start · Shift+Enter for a new line</span>
              <button type="submit" aria-label="Start" className="gv-press grid h-10 w-10 place-items-center rounded-xl bg-gv-accent text-gv-accent-ink"><ArrowUp className="h-5 w-5" /></button>
            </div>
          </form>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {EXAMPLES.map(ex => (
              <button key={ex} type="button" onClick={() => setNeed(ex)} className="rounded-full border-[0.5px] border-gv-line2 bg-gv-card px-3.5 py-1.5 text-[13.5px] text-gv-fg2 transition-colors hover:border-gv-accent hover:text-gv-fg">{ex}</button>
            ))}
          </div>
        </div>
      </section>

      <h3 className="gv-display mb-3 text-[20px] font-semibold">Or start from</h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {START_FROM.map((c, i) => (
          <motion.button
            key={c.to}
            type="button"
            custom={i}
            variants={rise}
            initial="hidden"
            animate="show"
            onClick={() => navigate(c.to)}
            className="gv-lift flex items-start gap-3 rounded-2xl border-[0.5px] border-gv-line bg-gv-card p-4 text-left shadow-gv-sm xl:flex-col"
          >
            <span className={`grid h-11 w-11 flex-none place-items-center rounded-xl bg-gradient-to-br text-white ${c.tint}`}><c.icon className="h-5 w-5" aria-hidden /></span>
            <span>
              <b className="block text-[15.5px]">{c.title}</b>
              <span className="text-[14px] text-gv-fg2">{c.body}</span>
            </span>
          </motion.button>
        ))}
      </div>

      <Note icon="shield" className="mt-6">Sign up with your work email and a one-time code. Your workspace is private to your organisation; suppliers only ever see what you share with them.</Note>
      <p className="mt-3 text-[13.5px] text-gv-fg3">By signing up, you agree to the <a href="/terms" target="_blank" rel="noopener noreferrer" className="font-medium text-gv-accent hover:underline">Terms of Service</a> and confirm you have read the <a href="/privacy" target="_blank" rel="noopener noreferrer" className="font-medium text-gv-accent hover:underline">Privacy Policy</a>.</p>
    </>
  );
}
