import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import {
  AlertTriangle, ArrowRight, BellRing, CalendarClock, CheckCircle, ClipboardCheck, FileSearch, FileText,
  Handshake, ScrollText, ShieldCheck, Upload, Users,
} from 'lucide-react';
import Seo from '../components/seo/Seo';

const rise = {
  initial: { opacity: 0, y: 18 },
  whileInView: { opacity: 1, y: 0 },
  viewport: { once: true, margin: '-60px' },
  transition: { type: 'spring', stiffness: 220, damping: 26 },
} as const;

const STEPS = [
  { icon: Upload, title: 'Upload what you already signed', body: 'MSA, schedules, SOWs, order forms and amendments, as PDF or Word.' },
  { icon: FileSearch, title: 'Confirm what Collabov finds', body: 'Obligations, key dates, notice terms, rates and service levels, each linked to the clause it came from. Nothing is tracked until a person confirms it.' },
  { icon: BellRing, title: 'Stay ahead of every date and promise', body: 'Owners and action-by dates for renewals and notices, exceptions when something slips, and approvals routed to the right person.' },
];

const FEATURES = [
  { icon: CalendarClock, title: 'Key dates you won\'t miss', body: 'A 31 March renewal with 90 days\' notice becomes an action on 1 December, with an owner.' },
  { icon: ScrollText, title: 'Conflicts caught early', body: 'When the SOW and the rate card disagree, Collabov flags it and your legal reviewer decides which applies.' },
  { icon: ClipboardCheck, title: 'Approvals with authority limits', body: 'Requests route by value to the right approver. Change a request after approval and the approval no longer counts.' },
  { icon: AlertTriangle, title: 'Exceptions with a clear owner', body: 'Missed obligations and service levels become exceptions someone is responsible for closing.' },
  { icon: ShieldCheck, title: 'An audit trail that shows edits', body: 'Every change and decision is recorded in a chain where any later edit is detectable.' },
  { icon: Users, title: 'Works without your supplier', body: 'Govern the relationship from your side alone. Invite the supplier when you\'re ready; it\'s free for them.' },
];

export default function HomePage() {
  return (
    <div>
      <Seo
        title="Govern the IT suppliers you already have"
        description="Collabov turns the IT contracts you already signed into tracked obligations, key dates, approvals and exceptions, without your supplier having to join."
        path="/"
      />

      {/* Hero */}
      <section className="bg-gradient-to-br from-[#0B2D59] via-[#123b70] to-[#0070F3] py-20 text-white md:py-28">
        <div className="container mx-auto px-4 sm:px-8">
          <motion.div className="mx-auto max-w-3xl text-center" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ type: 'spring', stiffness: 200, damping: 24 }}>
            <p className="mb-4 text-sm font-semibold uppercase tracking-wider text-blue-200">For UK mid-market IT and procurement teams</p>
            <h1 className="!mb-6 !text-4xl font-bold leading-tight !text-white md:!text-6xl">
              Know what your IT suppliers agreed to, and hold them to it
            </h1>
            <p className="mb-10 text-lg text-blue-100 md:text-xl">
              Upload the contracts you already signed. Collabov finds the obligations, key dates, rates and service levels,
              and keeps every one of them owned, on time and on record.
            </p>
            <div className="flex flex-col justify-center gap-3 sm:flex-row">
              <Link to="/signup" className="inline-flex items-center justify-center rounded-lg bg-white px-8 py-4 text-lg font-semibold text-[#0B2D59] transition-colors hover:bg-blue-50">
                Import your first contract <ArrowRight className="ml-2 h-5 w-5" aria-hidden />
              </Link>
              <Link to="/how-it-works" className="inline-flex items-center justify-center rounded-lg border-2 border-white/70 px-8 py-4 text-lg font-semibold text-white transition-colors hover:bg-white/10">
                See how it works
              </Link>
            </div>
            <p className="mt-5 text-sm text-blue-200">No integration to set up. Your supplier doesn't need to sign up.</p>
          </motion.div>
        </div>
      </section>

      {/* Problem */}
      <section className="bg-white py-16">
        <div className="container mx-auto px-4 sm:px-8">
          <motion.div {...rise} className="mx-auto grid max-w-5xl items-center gap-10 md:grid-cols-[1fr_1.2fr]">
            <div className="rounded-2xl bg-blue-50 p-8 text-center">
              <div className="text-6xl font-bold text-[#0070F3]">11%</div>
              <p className="mt-2 text-gray-700">of contract value is lost on average after signature</p>
              <a href="https://info.worldcc.com/closing-the-procurement-value-gap" target="_blank" rel="noopener noreferrer" className="mt-3 inline-block text-xs text-gray-500 underline-offset-2 hover:underline">
                Source: World Commerce &amp; Contracting with Ironclad
              </a>
            </div>
            <div>
              <h2 className="!mb-4 !text-3xl font-bold text-[#0B2D59]">The problem isn't finding suppliers. It's what happens after you sign.</h2>
              <p className="mb-4 text-gray-600">
                Notice periods pass unnoticed. Service credits go unclaimed. Rates drift from the rate card. Promised reports never arrive.
                The contract said all of it, but nobody was tracking it.
              </p>
              <p className="text-gray-600">Collabov puts each supplier relationship under control in its first week, from your side alone.</p>
            </div>
          </motion.div>
        </div>
      </section>

      {/* How it works */}
      <section className="bg-gray-50 py-16">
        <div className="container mx-auto px-4 sm:px-8">
          <motion.h2 {...rise} className="!mb-12 text-center !text-3xl font-bold text-[#0B2D59]">From signed contract to governed relationship</motion.h2>
          <div className="mx-auto grid max-w-5xl gap-6 md:grid-cols-3">
            {STEPS.map((s, i) => (
              <motion.div key={s.title} {...rise} transition={{ ...rise.transition, delay: i * 0.08 }} className="rounded-2xl border border-gray-100 bg-white p-6 shadow-sm">
                <div className="mb-4 flex items-center gap-3">
                  <span className="grid h-10 w-10 place-items-center rounded-xl bg-[#0070F3] text-white"><s.icon className="h-5 w-5" aria-hidden /></span>
                  <span className="text-sm font-semibold text-gray-400">Step {i + 1}</span>
                </div>
                <h3 className="!mb-2 !text-lg font-semibold text-[#0B2D59]">{s.title}</h3>
                <p className="text-gray-600">{s.body}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Features */}
      <section className="bg-white py-16">
        <div className="container mx-auto px-4 sm:px-8">
          <motion.h2 {...rise} className="!mb-3 text-center !text-3xl font-bold text-[#0B2D59]">What you get</motion.h2>
          <motion.p {...rise} className="mx-auto mb-12 max-w-2xl text-center text-gray-600">One record per supplier engagement: what was agreed, what's happening, what proves it, and what needs your decision.</motion.p>
          <div className="mx-auto grid max-w-6xl gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map(f => (
              <motion.div key={f.title} {...rise} className="rounded-2xl border border-gray-100 p-6 transition-shadow hover:shadow-md">
                <f.icon className="mb-4 h-7 w-7 text-[#0070F3]" aria-hidden />
                <h3 className="!mb-2 !text-lg font-semibold text-[#0B2D59]">{f.title}</h3>
                <p className="text-gray-600">{f.body}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* AI with a person in charge */}
      <section className="bg-gray-50 py-16">
        <div className="container mx-auto px-4 sm:px-8">
          <motion.div {...rise} className="mx-auto flex max-w-4xl flex-col gap-8 rounded-2xl border border-blue-100 bg-gradient-to-br from-blue-50 to-indigo-50 p-8 md:flex-row md:items-center md:p-10">
            <FileText className="h-14 w-14 flex-shrink-0 text-[#0070F3]" aria-hidden />
            <div>
              <h2 className="!mb-3 !text-2xl font-bold text-[#0B2D59]">AI does the reading. You make the decisions.</h2>
              <ul className="space-y-2 text-gray-700">
                {[
                  'Every extracted item shows the clause and page it came from.',
                  'Payment, notice and liability terms are always checked by a person.',
                  'If AI is unavailable, you enter items by hand on the same screen. Nothing waits on it.',
                ].map(t => (
                  <li key={t} className="flex items-start gap-2"><CheckCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-[#0070F3]" aria-hidden />{t}</li>
                ))}
              </ul>
              <Link to="/ai-use" className="mt-4 inline-flex items-center font-medium text-[#0070F3] hover:underline">How we use AI <ArrowRight className="ml-1 h-4 w-4" aria-hidden /></Link>
            </div>
          </motion.div>
        </div>
      </section>

      {/* Suppliers */}
      <section className="bg-white py-16">
        <div className="container mx-auto px-4 sm:px-8">
          <motion.div {...rise} className="mx-auto max-w-3xl text-center">
            <Handshake className="mx-auto mb-4 h-10 w-10 text-[#0070F3]" aria-hidden />
            <h2 className="!mb-4 !text-3xl font-bold text-[#0B2D59]">Are you an IT supplier?</h2>
            <p className="mb-8 text-gray-600">
              Invite the customers you already serve to govern your engagement together: shared obligations, evidence and acceptance,
              with no arguments about what was agreed. Free for suppliers.
            </p>
            <Link to="/signup" className="inline-flex items-center rounded-lg border-2 border-[#0070F3] px-8 py-3 font-semibold text-[#0070F3] transition-colors hover:bg-blue-50">
              Create a free account <ArrowRight className="ml-2 h-5 w-5" aria-hidden />
            </Link>
          </motion.div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="bg-[#0B2D59] py-16 text-white">
        <div className="container mx-auto px-4 text-center sm:px-8">
          <h2 className="!mb-4 !text-3xl font-bold !text-white">Start with one contract</h2>
          <p className="mx-auto mb-8 max-w-xl text-blue-100">See its key dates, owners and obligations in minutes. Add your other suppliers when you're ready.</p>
          <Link to="/signup" className="inline-flex items-center rounded-lg bg-white px-8 py-4 text-lg font-semibold text-[#0B2D59] transition-colors hover:bg-blue-50">
            Get started <ArrowRight className="ml-2 h-5 w-5" aria-hidden />
          </Link>
        </div>
      </section>
    </div>
  );
}
