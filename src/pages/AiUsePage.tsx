import { Link } from 'react-router-dom';
import { Ban, Check, Eye, FileSearch, Flag, Lock, Sparkles, UserCheck } from 'lucide-react';
import Seo from '../components/seo/Seo';

/**
 * AI use statement (launch document listed in the MVP spec: "AI drafts only, human
 * approval before any consequential action, no AI training on customer data, how to
 * report a wrong output"). Content follows spec P1.19 and M31-R05 to R07.
 * Pending solicitor review, like the other legal pages.
 */

const REPORT_EMAIL = 'support@collabov.com';

const USES: [string, string][] = [
  ['Reading contracts', 'Proposes parties, key dates, payment and notice terms, service levels and obligations from documents you upload, each linked to the clause it came from.'],
  ['Drafting', 'Drafts briefs from a conversation, SOW lines and acceptance criteria, messages to suppliers, service review packs, meeting minutes and actions.'],
  ['Explaining', 'Explains Decision Compass results and service-level calculations in plain words. It never changes a score or a calculated figure.'],
  ['Answering questions', 'Answers questions about your contracts and engagements from records you are allowed to see, with a citation for every answer.'],
  ['Later releases', 'Suggests invoice line matches, drafts credit claim letters, change notes, dispute chronologies and renewal briefs, and puts supplier proposals on the same pricing basis.'],
];

const NEVER = [
  'Send anything to a supplier or customer',
  'Publish, sign or award anything',
  'Accept or reject deliverables',
  'Approve invoices',
  'Change anyone’s access or a supplier’s status',
  'Export your data',
  'Override a permission, a workflow rule or a calculation',
];

const SIGNALS: [string, string][] = [
  ['Labelled panels', 'Everything AI produces sits in a panel marked “AI-drafted” or “AI”, never mixed into confirmed records.'],
  ['Sources', 'Each panel shows the records or clauses it used, so you can check them.'],
  ['What you said vs. what AI inferred', 'In briefs, facts you stated and facts AI inferred are labelled differently.'],
  ['Your decision', 'You confirm, edit or dismiss every suggestion. Until then it is only a draft.'],
];

export default function AiUsePage() {
  const mailto = `mailto:${REPORT_EMAIL}?subject=${encodeURIComponent('AI output problem')}&body=${encodeURIComponent('Screen or record:\nWhat the AI said:\nWhat was wrong:\n')}`;

  return (
    <div className="min-h-screen bg-gray-50 py-16">
      <Seo title="How Collabov uses AI" description="Where Collabov uses AI, what it never does, how your data is protected and how to report a wrong output." path="/ai-use" />
      <div className="container mx-auto max-w-3xl px-6">
        <div className="mb-3 flex items-center gap-2 text-[#0070F3]"><Sparkles className="h-5 w-5" aria-hidden /><span className="text-sm font-semibold uppercase tracking-wider">AI use statement</span></div>
        <h1 className="!mb-2 !text-3xl font-bold text-[#0B2D59]">How Collabov uses AI</h1>
        <p className="mb-6 text-sm text-gray-500">Last updated: December 2026 · Rapman Services Private Limited</p>
        <div className="mb-8 rounded-xl border border-amber-200 bg-amber-50 p-5">
          <p className="m-0 text-sm font-medium text-amber-800">⚠️ Draft pending solicitor review. It describes how the product is designed to work and will be confirmed before platform launch.</p>
        </div>

        <section className="mb-10 rounded-2xl bg-[#0B2D59] p-6 text-white">
          <p className="m-0 text-lg font-semibold">AI drafts. People decide.</p>
          <p className="mb-0 mt-2 text-blue-100">Collabov uses AI to read, draft and explain. A person in your organisation approves every action that matters, and nothing AI produces leaves Collabov without that approval.</p>
        </section>

        <section className="mb-10">
          <h2 className="!mb-4 flex items-center gap-2 !text-xl font-semibold text-[#0B2D59]"><FileSearch className="h-5 w-5 text-[#0070F3]" aria-hidden />Where we use AI</h2>
          <dl className="grid gap-3">
            {USES.map(([t, d]) => (
              <div key={t} className="rounded-xl border border-gray-200 bg-white p-4">
                <dt className="font-semibold text-gray-900">{t}</dt>
                <dd className="m-0 mt-1 text-sm text-gray-600">{d}</dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="mb-10">
          <h2 className="!mb-4 flex items-center gap-2 !text-xl font-semibold text-[#0B2D59]"><Ban className="h-5 w-5 text-red-600" aria-hidden />What AI never does</h2>
          <ul className="grid gap-2 rounded-xl border border-gray-200 bg-white p-5 sm:grid-cols-2" aria-label="Things AI never does">
            {NEVER.map(n => (
              <li key={n} className="flex items-start gap-2 text-sm text-gray-800"><Ban className="mt-0.5 h-4 w-4 flex-none text-red-500" aria-hidden />{n}</li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-gray-600">These are enforced by the system, not just by policy: an AI request to do any of them without a person’s approval is refused and logged.</p>
        </section>

        <section className="mb-10">
          <h2 className="!mb-4 flex items-center gap-2 !text-xl font-semibold text-[#0B2D59]"><Eye className="h-5 w-5 text-[#0070F3]" aria-hidden />How you can tell what AI wrote</h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {SIGNALS.map(([t, d]) => (
              <li key={t} className="rounded-xl border border-gray-200 bg-white p-4">
                <span className="flex items-center gap-2 font-semibold text-gray-900"><Check className="h-4 w-4 text-green-600" aria-hidden />{t}</span>
                <span className="mt-1 block text-sm text-gray-600">{d}</span>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-sm text-gray-600">When you chat with the Collabov assistant, you are talking to AI, and it says so.</p>
        </section>

        <section className="mb-10 space-y-3 text-gray-700">
          <h2 className="!mb-2 flex items-center gap-2 !text-xl font-semibold text-[#0B2D59]"><Lock className="h-5 w-5 text-[#0070F3]" aria-hidden />Your data</h2>
          <p className="m-0"><b>No training on your data.</b> Your data is never used to train any AI model, ours or our provider’s. Our AI provider’s contract forbids it, and we check this before we start using a provider and every year after.</p>
          <p className="m-0"><b>Only what you can see.</b> AI only works with records the person asking is allowed to see, inside your organisation’s workspace. It never draws on other customers’ data.</p>
          <p className="m-0"><b>Where it’s processed.</b> We use UK or EU processing where our provider offers it. Our AI provider is named in our list of sub-processors, available on request.</p>
          <p className="m-0"><b>A record of every use.</b> Each time AI runs we record the model, the instructions version, the inputs, the output, how confident it was and what the person decided. Your workspace admins can review this.</p>
        </section>

        <section className="mb-10 space-y-3 text-gray-700">
          <h2 className="!mb-2 flex items-center gap-2 !text-xl font-semibold text-[#0B2D59]"><UserCheck className="h-5 w-5 text-[#0070F3]" aria-hidden />Quality and limits</h2>
          <p className="m-0"><b>Tested before release.</b> Each AI feature must pass a test set before it is switched on. For example, key dates and notice periods read from contracts must be at least 98% exact.</p>
          <p className="m-0"><b>Watched after release.</b> We track how often people edit or reject AI drafts. If a feature gets worse, we reduce what it is allowed to do.</p>
          <p className="m-0"><b>It asks rather than guesses.</b> When AI isn’t sure what you mean, it asks one question instead of guessing.</p>
          <p className="m-0"><b>You can always work without it.</b> Every task has a manual path. If AI is slow, unavailable or switched off, you can carry on by hand.</p>
          <p className="m-0"><b>Not legal or tax advice.</b> Collabov never gives legal or tax advice. Features about VAT or IR35 flag possible issues and refer you to a qualified adviser.</p>
        </section>

        <section className="rounded-2xl border border-gray-200 bg-white p-6">
          <h2 className="!mb-2 flex items-center gap-2 !text-xl font-semibold text-[#0B2D59]"><Flag className="h-5 w-5 text-[#0070F3]" aria-hidden />Report a wrong output</h2>
          <ol className="mb-4 list-decimal space-y-1 pl-5 text-sm text-gray-700">
            <li>In Collabov, choose <b>Edit</b> or <b>Dismiss</b> on the AI panel. Your correction is recorded and helps us measure quality.</li>
            <li>If the output was harmful, misleading or exposed information it shouldn’t have, tell us. Include the screen or record and what was wrong.</li>
          </ol>
          <p className="text-sm text-gray-600">Email <span className="select-all font-medium text-gray-900">{REPORT_EMAIL}</span>. We reply within 1 business day, or within 1 business hour if information was exposed.</p>
          <div className="mt-4 flex flex-wrap gap-3">
            <a href={mailto} className="inline-flex items-center gap-2 rounded-lg bg-[#0070F3] px-5 py-3 font-semibold text-white hover:bg-blue-700">Email us about an AI output</a>
            <Link to="/contact" className="inline-flex items-center rounded-lg border border-gray-300 px-5 py-3 font-semibold text-gray-800 hover:bg-gray-50">Other ways to contact us</Link>
          </div>
        </section>

        <p className="mt-8 text-sm text-gray-500">See also the <Link to="/privacy" className="text-[#0070F3] hover:underline">Privacy Policy</Link> and <Link to="/data-rights" className="text-[#0070F3] hover:underline">your data rights</Link>.</p>
      </div>
    </div>
  );
}
