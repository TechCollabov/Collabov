import type { ReactNode } from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import Seo from '../components/seo/Seo';
import { openCookieSettings } from '../lib/cookieConsent';

/*
 * Launch legal and compliance documents (spec: legal and compliance documents
 * for launch). Every page is a working draft for review by a UK solicitor; the
 * banner says so until the reviewed text replaces it.
 */

const H = ({ children }: { children: ReactNode }) => <h2 className="mt-8 text-xl font-semibold text-[#0B2D59]">{children}</h2>;
const P = ({ children }: { children: ReactNode }) => <p className="mt-3">{children}</p>;
const UL = ({ items }: { items: ReactNode[] }) => <ul className="mt-3 list-disc space-y-1.5 pl-6">{items.map((x, i) => <li key={i}>{x}</li>)}</ul>;

interface LegalDoc { slug: string; title: string; summary: string; audience: string; body: ReactNode }

const SUBPROCESSORS: [string, string, string, string][] = [
  ['Supabase Inc.', 'Database, sign-in, file storage and background jobs', 'EU (Frankfurt, Germany)', 'All workspace data'],
  ['Render Services Inc.', 'Hosting of the Collabov web application', 'To confirm', 'Web traffic; no stored workspace data'],
  ['Anthropic PBC', 'AI drafting: contract extraction, summaries, assistant answers', 'United States', 'The text sent for each AI task; not used for training'],
  ['Resend Inc.', 'Sending notification emails', 'United States', 'Recipient email address and email content'],
  ['Stripe Payments UK Ltd', 'Subscription billing and card payments', 'UK and EU', 'Billing contact and payment details'],
  ['GitHub Inc. (Microsoft)', 'Uptime monitoring of the public site', 'United States', 'No workspace data'],
];
const CUSTOMER_DIRECTED: [string, string][] = [
  ['Atlassian (Jira Cloud)', 'Only if your organisation connects Jira: work item status is read from your Jira site.'],
  ['DocuSign', 'Only if your organisation connects DocuSign: change documents are sent for signature.'],
  ['Microsoft Entra ID or Okta', 'Only if your organisation sets up single sign-on or SCIM provisioning.'],
];

const DOCS: LegalDoc[] = [
  {
    slug: 'terms', title: 'Customer terms', audience: 'Customers', summary: 'The service, fees, liability, termination and getting your data back.',
    body: <>
      <P>These terms cover your organisation's use of Collabov, a service for running supplier engagements after the contract is signed: contracts, statements of work, delivery, evidence and acceptance, service levels, governance, risk, renewals and, on paid plans, invoices, changes and disputes. They are supplied by Rapman Services Private Limited ("Collabov"). The order form names your plan, fees and term.</P>
      <H>The service</H>
      <UL items={[
        'We provide the service with reasonable skill and care and to the service levels on our service level commitment page.',
        'Collabov organises information and drafts with AI; people in your organisation make every decision. Collabov never approves, signs, pays, accepts or terminates anything on your behalf.',
        'Collabov does not give legal, tax or financial advice. Where the service flags VAT, IR35 or legal points, it refers you to a qualified adviser.',
      ]} />
      <H>Your data</H>
      <UL items={[
        'Your organisation owns the data in its workspace. We process it only on your instructions, under the data processing agreement.',
        'We do not use your data to train AI models, ours or anyone else\'s.',
        'At the end of the contract you can export your data for 30 days; after that it is deleted, except what the law requires us to keep.',
      ]} />
      <H>Fees</H>
      <P>Fees are as in the order form, billed monthly or yearly in advance. We give 60 days' notice of a price change, which applies from your next renewal.</P>
      <H>Liability</H>
      <P>Each party's total liability in a year is capped at the fees paid in the previous 12 months, except for liability that cannot be limited by law, breach of confidentiality, and data protection breaches, which have their own cap in the data processing agreement.</P>
      <H>Ending the contract</H>
      <P>Either party may end the contract at the end of a term with 30 days' notice, or straight away if the other materially breaches it and does not put it right within 30 days of notice.</P>
      <H>Using the website</H>
      <P>The public website and the Decision Compass are free to use for information. The Compass gives a structured view of your options, not professional advice. Do not attempt to break or overload the site, or copy its content at scale.</P>
      <P>These terms are governed by the law of England and Wales.</P>
    </>,
  },
  {
    slug: 'dpa', title: 'Data processing agreement', audience: 'Customers', summary: 'UK GDPR Article 28 terms for the data in your workspace.',
    body: <>
      <P>For the data in your workspace, your organisation is the controller and Collabov is the processor. Collabov is the controller for platform accounts, marketing, the supplier directory, and published grades and reviews (see the privacy notice).</P>
      <H>What we commit to</H>
      <UL items={[
        'Process personal data only on your documented instructions, which are your use of the service and these terms.',
        'Make sure everyone who processes it is bound by confidentiality.',
        'Keep it secure: encryption in transit (TLS 1.2 or higher) and at rest, MFA for every user, tenant isolation tested every release, and audited, time-limited support access that your org admin grants.',
        'Use only the sub-processors on our list, giving 30 days\' notice of a new one so you can object.',
        'Help you answer requests from people exercising their rights, and with impact assessments.',
        'Tell you without undue delay, and within 48 hours, after becoming aware of a personal data breach affecting your data.',
        'Delete or return your data at the end of the contract.',
        'Allow audits, normally met by our security documentation and certifications.',
      ]} />
      <H>International transfers</H>
      <P>Where a sub-processor is outside the UK, transfers rely on UK adequacy regulations or the UK International Data Transfer Addendum.</P>
    </>,
  },
  {
    slug: 'subprocessors', title: 'Sub-processors', audience: 'Customers and suppliers', summary: 'Who helps us run Collabov, where, and what data they see.',
    body: <>
      <P>We give 30 days' notice of a new sub-processor to the org admins of every customer, by email and here.</P>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[560px] text-left text-sm">
          <thead><tr className="border-b border-gray-300"><th className="py-2 pr-3">Company</th><th className="py-2 pr-3">Purpose</th><th className="py-2 pr-3">Location</th><th className="py-2">Data</th></tr></thead>
          <tbody>{SUBPROCESSORS.map(r => <tr key={r[0]} className="border-b border-gray-200 align-top">{r.map((c, i) => <td key={i} className="py-2 pr-3">{c}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <H>Services your organisation chooses to connect</H>
      <P>These process data only if your organisation connects them, under your own agreement with that provider.</P>
      <UL items={CUSTOMER_DIRECTED.map(([n, d]) => <><b>{n}.</b> {d}</>)} />
    </>,
  },
  {
    slug: 'security', title: 'Security at Collabov', audience: 'Everyone', summary: 'How we protect your data and who can see it.',
    body: <>
      <UL items={[
        'Every person signs in with a second factor (an authenticator app), or through their company\'s identity provider with Entra ID or Okta single sign-on.',
        'Sessions end 12 hours after sign-in; admin roles are signed out after 30 minutes without activity.',
        'Encryption in transit (TLS 1.2 or higher) and at rest. Each organisation\'s data is isolated by the database itself, and every release is tested for cross-organisation access.',
        'An audit log, chained so entries cannot be changed or removed unnoticed, records who did what. Exports are logged.',
        'Collabov staff cannot see your records unless your org admin grants a time-limited support session, and every access in it is logged.',
        'Dependencies are scanned on every build; critical issues are patched within 7 days and high within 30.',
        'Backups are taken daily, encrypted and kept for 35 days; restores are drilled every quarter.',
      ]} />
      <H>Coming before launch</H>
      <UL items={['Independent penetration test by a CREST-accredited tester before each phase gate, then yearly.', 'Cyber Essentials Plus before the first paid customer.', 'ISO 27001 gap assessment in Phase 2.']} />
      <H>Reporting a vulnerability</H>
      <P>Email security@collabov.com. See the acceptable use policy for the rules on security testing.</P>
    </>,
  },
  {
    slug: 'acceptable-use', title: 'Acceptable use policy', audience: 'Everyone', summary: 'What you may not do on Collabov, including with reviews and security testing.',
    body: <>
      <UL items={[
        'Do not access, or try to access, another organisation\'s data, or share your sign-in.',
        'Do not upload anything unlawful, or anything you do not have the right to share.',
        'Do not post false, misleading or retaliatory reviews, or offer anything in return for a review or rating.',
        'Do not use Collabov to send spam, or contact suppliers\' staff for recruitment through it.',
        'Do not scrape the service or overload it.',
        'Security testing needs our written permission first; email security@collabov.com. Report vulnerabilities to the same address; we will not pursue good-faith research that follows this policy.',
      ]} />
      <P>We may suspend access that breaks this policy, telling you why unless the law prevents it.</P>
    </>,
  },
  {
    slug: 'supplier-terms', title: 'Supplier terms', audience: 'Suppliers', summary: 'Free supplier accounts, customer invitations (BYOC), conduct and data use.',
    body: <>
      <P>A supplier account is free. These terms apply when you use Collabov to work with your customers.</P>
      <H>What your customers see</H>
      <P>A customer sees only what relates to its own engagements with you, and only the sections it shares with you or you share with it. No customer sees your other customers.</P>
      <H>Inviting your customers (BYOC)</H>
      <UL items={[
        'You may invite a customer you already work with. Nothing about that customer is shared until the customer accepts, and the customer can accept section by section.',
        'Invitations are limited in number, and must not be sent to organisations you do not work with.',
      ]} />
      <H>Conduct</H>
      <P>Keep the information you record accurate and up to date, and follow the acceptable use policy.</P>
      <H>Data</H>
      <P>Your profile and published grade are processed by Collabov as controller. Joining the supplier coaching cohort, where your anonymised results are compared with similar suppliers, needs your consent, which you can withdraw at any time.</P>
    </>,
  },
  {
    slug: 'reviews-policy', title: 'Reviews and grade policy', audience: 'Everyone', summary: 'Who can review, how grades are calculated, and how to challenge one.',
    body: <>
      <UL items={[
        'A supplier\'s public grade appears only once at least 3 customers have reviewed it, and only with the supplier\'s consent.',
        'Reviews come from customers with a real engagement on Collabov. Reviewers are shown by first name and organisation type only.',
        'We moderate reviews before they are published, and remove ones that break the acceptable use policy.',
        'A supplier can challenge a review; we look at it within 10 business days and the review is hidden meanwhile if it may be unlawful.',
      ]} />
    </>,
  },
  {
    slug: 'service-levels', title: 'Service level commitment', audience: 'Customers', summary: 'Our own availability, support and incident targets.',
    body: <>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[480px] text-left text-sm">
          <thead><tr className="border-b border-gray-300"><th className="py-2 pr-3">Measure</th><th className="py-2 pr-3">Pilots (Phase 1)</th><th className="py-2">Paid (Phase 2)</th></tr></thead>
          <tbody>
            {[
              ['Monthly availability', '99.5%', '99.9%'],
              ['95% of pages load in', 'under 2 seconds', 'under 2 seconds'],
              ['A 50-page contract ready to review', 'within 10 minutes', 'within 5 minutes'],
              ['Notifications sent', 'within 2 minutes', 'within 2 minutes'],
              ['Data that could be lost (recovery point)', '15 minutes', '5 minutes'],
              ['Time to restore service', '8 hours', '4 hours'],
            ].map(r => <tr key={r[0]} className="border-b border-gray-200">{r.map((c, i) => <td key={i} className="py-2 pr-3">{c}</td>)}</tr>)}
          </tbody>
        </table>
      </div>
      <P>Planned maintenance is announced at least 5 business days ahead and done outside 07:00 to 19:00 UK time; it does not count against availability.</P>
      <H>Support</H>
      <P>Support hours are 09:00 to 17:30 UK time, Monday to Friday, excluding bank holidays. First replies: critical within 1 business hour, high within 4, normal within 1 business day, questions within 3 business days.</P>
      <H>Incidents</H>
      <P>We post incidents on the <Link to="/status" className="text-[#0070F3] underline">status page</Link>: critical within 30 minutes, major within 1 hour, minor within 4 hours. Org admins are emailed about critical and major incidents, and get a written report within 5 business days.</P>
    </>,
  },
  {
    slug: 'cookies', title: 'Cookie notice', audience: 'Everyone', summary: 'Which cookies we use and how to change your choice.',
    body: <>
      <UL items={[
        <><b>Essential</b> (always on): keep you signed in, remember your workspace and cookie choice, and protect against attacks.</>,
        <><b>Analytics</b> (only if you opt in): how the public site is used, to improve it.</>,
        <><b>Marketing</b> (only if you opt in): measuring campaigns.</>,
      ]} />
      <P>Inside the Collabov app, product measurement uses pseudonymous events about which features are used, never the content of your records.</P>
      <P><button type="button" onClick={openCookieSettings} className="text-[#0070F3] underline">Change your cookie choice</button></P>
    </>,
  },
];


function Pending() {
  return (
    <div className="mb-8 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      Draft for review by a UK solicitor. The reviewed version will replace this text before it applies to any customer or supplier.
    </div>
  );
}

export function LegalIndex() {
  return (
    <main className="min-h-screen bg-gray-50 py-12">
      <Seo title="Legal" description="Collabov's terms, data processing agreement, sub-processors, AI use statement and policies." path="/legal" />
      <div className="container mx-auto max-w-3xl px-4 sm:px-8">
        <h1 className="mb-2 text-3xl font-bold text-[#0B2D59]">Legal and policies</h1>
        <p className="mb-6 text-gray-600">Rapman Services Private Limited trading as Collabov.</p>
        <Pending />
        <ul className="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white">
          <li className="p-4"><Link to="/privacy" className="font-semibold text-[#0070F3] hover:underline">Privacy notice</Link><p className="text-sm text-gray-600">How we use personal data as controller. For everyone.</p></li>
          <li className="p-4"><Link to="/ai-use" className="font-semibold text-[#0070F3] hover:underline">AI use statement</Link><p className="text-sm text-gray-600">What AI does in Collabov, what it never does, and how to report a wrong output. For everyone.</p></li>
          {DOCS.map(d => (
            <li key={d.slug} className="p-4">
              <Link to={`/legal/${d.slug}`} className="font-semibold text-[#0070F3] hover:underline">{d.title}</Link>
              <p className="text-sm text-gray-600">{d.summary} For {d.audience.toLowerCase()}.</p>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}

export default function LegalPage({ slug: fixed }: { slug?: string }) {
  const params = useParams();
  const slug = fixed ?? params.slug;
  const doc = DOCS.find(d => d.slug === slug);
  if (!doc) return <Navigate to="/legal" replace />;
  return (
    <main className="min-h-screen bg-gray-50 py-12">
      <Seo title={doc.title} description={doc.summary} path={fixed ? `/${fixed}` : `/legal/${doc.slug}`} />
      <div className="container mx-auto max-w-3xl px-4 sm:px-8">
        <p className="mb-2 text-sm"><Link to="/legal" className="text-[#0070F3] hover:underline">Legal and policies</Link></p>
        <h1 className="mb-1 text-3xl font-bold text-[#0B2D59]">{doc.title}</h1>
        <p className="mb-6 text-sm text-gray-500">For {doc.audience.toLowerCase()} · Draft of December 2026</p>
        <Pending />
        <div className="text-gray-700">{doc.body}</div>
      </div>
    </main>
  );
}
