import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowRight, Sparkles } from 'lucide-react';
import Seo from '../components/seo/Seo';
import '../styles/public.css';

const PROMPTS = [
  "Our managed IT contract renews soon and I don't know the notice date",
  'Check whether our MSP is meeting its service levels',
  "An invoice doesn't match the rate card",
];

const STEPS = [
  ['Upload what you already signed', 'MSA, schedules, SOWs, order forms and amendments, as PDF or Word.'],
  ['Confirm what Collabov finds', 'Obligations, notice terms, rates and service levels, each linked to its clause. Nothing is tracked until a person confirms it.'],
  ['Stay ahead of every date and promise', 'Owners and action-by dates, exceptions when something slips, and approvals routed by value to the right person.'],
];

const OUTCOMES = [
  ['Never miss a notice date', "A 31 March renewal with 90 days' notice becomes an action on 1 December, with an owner."],
  ['Hold suppliers to the contract', 'Missed service levels and obligations become exceptions someone owns, with the service credit worked out.'],
  ['Approvals with authority limits', 'Change a request after approval and the approval no longer counts. Every step is in a tamper-evident audit trail.'],
];

const AI_POINTS = [
  'Every extracted item shows the clause and page it came from.',
  'Payment, notice and liability terms are always checked by a person.',
  'Nothing goes to a supplier without your approval.',
  'If AI is unavailable, you enter items by hand on the same screen.',
];

const btn = 'inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-[15px] font-semibold transition';
const primary = `${btn} bg-gv-accent text-gv-accent-ink hover:brightness-110`;
const secondary = `${btn} bg-gv-card text-gv-fg ring-1 ring-[color:var(--gv-line2)] hover:bg-gv-sunk`;
const wrap = 'mx-auto max-w-[1180px] px-4 sm:px-8';
const h2 = '!mb-0 text-[clamp(26px,3.4vw,38px)] font-bold leading-[1.1] tracking-tight text-gv-fg';

/** The example engagement record shown under the hero: what Collabov builds from one contract. */
function ExampleRecord() {
  return (
    <div className="mt-10 overflow-hidden rounded-[18px] bg-gv-card text-left shadow-[var(--gv-shadow)]" aria-label="Example engagement record">
      <div className="flex items-center gap-2 border-b border-[color:var(--gv-line)] px-4 py-2.5 text-[13px] text-gv-fg3">
        <span className="h-2.5 w-2.5 rounded-full bg-[color:var(--gv-line2)]" /><span className="h-2.5 w-2.5 rounded-full bg-[color:var(--gv-line2)]" /><span className="h-2.5 w-2.5 rounded-full bg-[color:var(--gv-line2)]" />
        <span className="ml-2 truncate">Engagements › Northbridge IT · Managed service desk</span>
        <span className="ml-auto shrink-0 rounded-full bg-gv-sunk px-2 py-0.5 text-[11px]">Example</span>
      </div>
      <div className="grid md:grid-cols-[1.35fr_1fr]">
        <div className="p-5 sm:p-6">
          <div className="mb-3 flex flex-wrap items-baseline gap-x-3 gap-y-2">
            <h3 className="!mb-0 text-xl font-semibold text-gv-fg">Northbridge IT · Managed service desk</h3>
            <span className="rounded-full bg-gv-good-soft px-2.5 py-0.5 text-xs font-semibold text-gv-good">Active</span>
            <span className="rounded-full bg-gv-warn-soft px-2.5 py-0.5 text-xs font-semibold text-gv-warn">1 exception</span>
          </div>
          <p className="mb-2 mt-4 text-[13px] font-semibold text-gv-fg3">Key dates, from the MSA you uploaded</p>
          {[
            ['1 Dec', 'Decide: renew or give notice', "Renews 31 Mar 2027 · 90 days' notice · clause 14.2, page 11", 'Owner: Priya', 'warn'],
            ['15 Jan', 'Quarterly service review', 'Schedule 3, page 4', 'Scheduled', 'accent'],
          ].map(([d, t, s, tag, tone]) => (
            <div key={d} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 border-t border-[color:var(--gv-line)] py-2.5">
              <b className="whitespace-nowrap text-[22px] font-bold tracking-tight text-gv-fg">{d}</b>
              <span className="text-[15px] text-gv-fg">{t}</span>
              <span className={`whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${tone === 'warn' ? 'bg-gv-warn-soft text-gv-warn' : 'bg-gv-accent-soft text-gv-accent'}`}>{tag}</span>
              <span className="col-start-2 text-[13px] text-gv-fg3">{s}</span>
            </div>
          ))}
          <p className="mb-2 mt-4 text-[13px] font-semibold text-gv-fg3">Obligations</p>
          {[
            ['Monthly service report by the 5th working day', 'Sched. 2 · p.3', false],
            ['Service credit of 5% when P1 resolution falls below 95%', 'Sched. 4 · p.6', false],
            ['Annual rate increase capped at CPI. Waiting for your confirmation', 'Cl. 9.3 · p.8', true],
          ].map(([t, c, ai]) => (
            <div key={t as string} className="flex items-start gap-2.5 border-t border-[color:var(--gv-line)] py-2 text-sm text-gv-fg">
              <span className={`mt-0.5 grid h-[18px] w-[18px] shrink-0 place-items-center rounded-md text-[11px] text-white ${ai ? 'bg-gv-ai' : 'bg-gv-good'}`} aria-hidden>{ai ? '✦' : '✓'}</span>
              <span className="min-w-0">{t}</span>
              <span className="ml-auto hidden whitespace-nowrap text-xs text-gv-fg3 sm:inline">{c}</span>
            </div>
          ))}
        </div>
        <div className="border-t border-[color:var(--gv-line)] bg-gv-sunk p-5 sm:p-6 md:border-l md:border-t-0">
          <p className="mb-2 text-[13px] font-semibold text-gv-fg3">Service levels this month</p>
          {[['P1 resolved within 4 hours', 91, true], ['First-time fix', 78, false]].map(([l, v, w]) => (
            <div key={l as string} className="mb-3 grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-1.5 text-sm text-gv-fg">
              <span>{l}</span><b>{v}%</b>
              <div className="col-span-2 h-2 rounded-full bg-[color:var(--gv-line)]"><div className={`h-full rounded-full ${w ? 'bg-gv-warn' : 'bg-gv-accent'}`} style={{ width: `${v}%` }} /></div>
            </div>
          ))}
          <p className="mb-2 mt-4 text-[13px] font-semibold text-gv-fg3">Needs your decision</p>
          <div className="rounded-xl border border-l-[3px] border-[color:var(--gv-line2)] border-l-[color:var(--gv-warn)] bg-gv-card p-3 text-sm text-gv-fg">
            <b>P1 target missed (target 95%)</b><br />A 5% service credit of £2,140 is due under Schedule 4. Owner: Priya Shah.
          </div>
          <p className="mt-4 text-[13px] text-gv-fg3">Every item links to the clause and page it came from.</p>
        </div>
      </div>
    </div>
  );
}

export default function HomePage() {
  const navigate = useNavigate();
  const [need, setNeed] = useState('');

  const start = (e: React.FormEvent) => {
    e.preventDefault();
    navigate('/signup', { state: { need: need.trim() } });
  };

  return (
    <div className="pub">
      <Seo
        title="Govern the IT suppliers you already have"
        description="See every IT supplier's commitments, delivery and service levels in one place, from the contracts you already have. Free 90-day pilot."
        path="/"
      />

      {/* Hero: the ask box from the workspace, then what Collabov builds */}
      <section className="pub-wash pb-16 pt-12 sm:pt-16">
        <div className={`${wrap} grid justify-items-center gap-5 text-center`}>
          <span className="rounded-full bg-gv-accent-soft px-3 py-1 text-[13px] font-semibold text-gv-accent">For UK IT and procurement teams with 3 or more IT suppliers</span>
          <h1 className="!mb-0 max-w-3xl text-[clamp(34px,5.2vw,56px)] font-bold leading-[1.06] tracking-tight text-gv-fg">What do you want to get under control?</h1>
          <p className="max-w-2xl text-[clamp(17px,1.6vw,19px)] text-gv-fg2">
            See every IT supplier's commitments, delivery and service levels in one place, from the contracts you already have. Your supplier doesn't need to sign up.
          </p>
          <form onSubmit={start} className="w-full max-w-[720px] rounded-[18px] bg-gv-card p-4 text-left shadow-[var(--gv-shadow)]">
            <label htmlFor="need" className="flex items-center gap-1.5 text-[13px] font-semibold text-gv-ai"><Sparkles className="h-4 w-4" aria-hidden />Tell Collabov in plain words</label>
            <textarea id="need" rows={2} value={need} onChange={e => setNeed(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) start(e); }}
                      placeholder="For example: our MSP contract renews soon and I don't know the notice period"
                      className="mt-1 w-full resize-none border-0 bg-transparent p-0 py-2 text-base text-gv-fg placeholder:text-gv-fg3 focus:ring-0" />
            <div className="flex items-center justify-between gap-3 text-[13px] text-gv-fg3">
              <span>We'll set up your workspace around it</span>
              <button type="submit" className={`${primary} py-2.5`}>Start<ArrowRight className="h-4 w-4" aria-hidden /></button>
            </div>
          </form>
          <div className="flex max-w-3xl flex-wrap justify-center gap-2">
            {PROMPTS.map(p => (
              <button key={p} type="button" onClick={() => setNeed(p)}
                      className="rounded-full bg-gv-card px-3.5 py-1.5 text-sm text-gv-fg2 ring-1 ring-[color:var(--gv-line2)] hover:text-gv-fg">{p}</button>
            ))}
          </div>
          <p className="text-[13px] text-gv-fg3">Free 90-day pilot · no integration to set up · data hosted in the EU</p>
          <ExampleRecord />
        </div>
      </section>

      {/* The problem */}
      <section className="py-16">
        <div className={`${wrap} grid items-center gap-6 sm:grid-cols-[auto_minmax(0,1fr)] sm:gap-10`}>
          <div className="text-[clamp(64px,9vw,104px)] font-bold leading-none tracking-tighter text-gv-accent">11%</div>
          <div>
            <h2 className={h2}>The problem isn't finding suppliers. It's what happens after you sign.</h2>
            <p className="mt-3 max-w-2xl text-lg text-gv-fg2">
              Notice dates pass unnoticed, service credits go unclaimed, rates drift from the rate card and promised reports never arrive. On average 11% of contract value is lost after signature (World Commerce &amp; Contracting).
            </p>
          </div>
        </div>
      </section>

      {/* How it works */}
      <section className="pb-16">
        <div className={wrap}>
          <h2 className={h2}>From signed contract to a governed supplier in a week</h2>
          <div className="mt-7 grid gap-4 md:grid-cols-3">
            {STEPS.map(([t, b], i) => (
              <div key={t} className="rounded-2xl bg-gv-card p-6 ring-1 ring-[color:var(--gv-line)]">
                <div className="mb-3 grid h-9 w-9 place-items-center rounded-[10px] bg-gv-accent-soft font-bold text-gv-accent">{i + 1}</div>
                <h3 className="!mb-1 text-lg font-semibold text-gv-fg">{t}</h3>
                <p className="text-[15px] text-gv-fg2">{b}</p>
              </div>
            ))}
          </div>
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            {OUTCOMES.map(([t, b]) => (
              <div key={t} className="rounded-2xl bg-gv-card p-6 ring-1 ring-[color:var(--gv-line)]">
                <h3 className="!mb-1 text-lg font-semibold text-gv-fg">{t}</h3>
                <p className="text-[15px] text-gv-fg2">{b}</p>
              </div>
            ))}
          </div>
          <Link to="/how-it-works" className={`${secondary} mt-6`}>See how it works</Link>
        </div>
      </section>

      {/* AI */}
      <section className="bg-gradient-to-br from-[#e9e4f2] to-[#cfe3ee] py-16">
        <div className={`${wrap} grid gap-8 md:grid-cols-2 md:gap-14`}>
          <div>
            <h2 className={h2}>AI does the reading. You make the decisions.</h2>
            <p className="mt-3 text-lg text-gv-fg2">Collabov drafts; a person approves anything that matters. Your contracts are never used to train AI models.</p>
            <Link to="/ai-use" className={`${secondary} mt-5`}>How we use AI</Link>
          </div>
          <ul className="grid content-start gap-3">
            {AI_POINTS.map(p => (
              <li key={p} className="flex gap-3 text-base text-gv-fg"><span className="mt-2.5 h-2 w-2 shrink-0 rounded-full bg-gv-ai" aria-hidden />{p}</li>
            ))}
          </ul>
        </div>
      </section>

      {/* Suppliers */}
      <section className="bg-gv-fg py-16 text-[#f3efe6]">
        <div className={`${wrap} grid gap-8 md:grid-cols-2 md:gap-14`}>
          <div>
            <span className="rounded-full bg-[rgba(79,176,222,0.2)] px-3 py-1 text-[13px] font-semibold text-[#9fd6f0]">For IT suppliers and MSPs</span>
            <h2 className="!mb-0 mt-4 text-[clamp(26px,3.4vw,38px)] font-bold leading-[1.1] tracking-tight text-[#f3efe6]">Show your customers proof of delivery and service levels, without extra reporting work.</h2>
          </div>
          <div>
            <p className="text-lg text-[#d9d6cf]">Invite the customers you already serve. Share obligations, evidence and acceptance in one place, and settle what was agreed before it becomes a dispute. Supplier accounts are always free.</p>
            <Link to="/signup" className={`${btn} mt-5 bg-[#f3efe6] text-gv-fg hover:brightness-95`}>Create a free supplier account</Link>
          </div>
        </div>
      </section>

      {/* Closing call to action */}
      <section className="py-20 text-center">
        <div className={`${wrap} grid justify-items-center gap-4`}>
          <h2 className={h2}>Start with one contract</h2>
          <p className="max-w-xl text-lg text-gv-fg2">A free 90-day pilot. Import your first contract and see its key dates, owners and obligations in minutes. Add other suppliers when you're ready.</p>
          <Link to="/signup" className={primary}>Start free pilot<ArrowRight className="h-4 w-4" aria-hidden /></Link>
        </div>
      </section>
    </div>
  );
}
