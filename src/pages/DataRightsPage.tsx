import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Copy, Mail, ShieldCheck } from 'lucide-react';
import Seo from '../components/seo/Seo';

/** Mailbox named in the privacy policy. Requests go here until an in-app request service exists. */
const PRIVACY_EMAIL = 'privacy@collabov.com';

const REQUEST_TYPES = [
  ['access', 'Get a copy of my data', 'Right of access (Article 15)'],
  ['rectification', 'Correct my data', 'Right to rectification (Article 16)'],
  ['erasure', 'Delete my data', 'Right to erasure (Article 17)'],
  ['restriction', 'Limit how my data is used', 'Right to restriction (Article 18)'],
  ['portability', 'Move my data to another service', 'Right to data portability (Article 20)'],
  ['objection', 'Object to how my data is used', 'Right to object (Article 21)'],
] as const;

const RELATIONSHIPS = [
  'I have a Collabov account',
  "I work for a supplier and I'm named in a customer's records",
  "I work for a customer that uses Collabov",
  'Other',
];

type RequestType = (typeof REQUEST_TYPES)[number][0];

const field = 'w-full rounded-lg border border-gray-300 px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-[#0070F3]';

/**
 * Public page for UK GDPR data subject requests, including people who have no
 * account (for example supplier staff named in a customer's contract records).
 * There is no request service yet, so the form prepares an email to the
 * privacy mailbox; the visitor sends it from their own email app.
 */
export default function DataRightsPage() {
  const [type, setType] = useState<RequestType>('access');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [relationship, setRelationship] = useState(RELATIONSHIPS[0]);
  const [details, setDetails] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [prepared, setPrepared] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const label = REQUEST_TYPES.find(([k]) => k === type)!;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = 'Enter your full name so we can find your data.';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) next.email = 'Enter an email address we can reply to, like name@company.com.';
    if (type !== 'access' && type !== 'portability' && details.trim().length < 10) next.details = 'Tell us which data and what you want us to do, in a sentence or two.';
    setErrors(next);
    if (Object.keys(next).length) return;
    setPrepared(
      `Request: ${label[1]} (${label[2]})\nName: ${name.trim()}\nReply to: ${email.trim()}\nRelationship to Collabov: ${relationship}\n\nDetails:\n${details.trim() || '—'}`,
    );
  };

  const mailto = prepared
    ? `mailto:${PRIVACY_EMAIL}?subject=${encodeURIComponent(`Data request: ${label[1]}`)}&body=${encodeURIComponent(prepared)}`
    : '';

  const copy = async () => {
    if (!prepared) return;
    try {
      await navigator.clipboard.writeText(`To: ${PRIVACY_EMAIL}\n\n${prepared}`);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 py-16">
      <Seo title="Your data rights" description="How to access, correct, delete or move the personal data Collabov holds about you." path="/data-rights" />
      <div className="container mx-auto max-w-3xl px-6">
        <div className="mb-3 flex items-center gap-2 text-[#0070F3]"><ShieldCheck className="h-5 w-5" aria-hidden /><span className="text-sm font-semibold uppercase tracking-wider">UK GDPR</span></div>
        <h1 className="!mb-3 !text-3xl font-bold text-[#0B2D59]">Your data rights</h1>
        <p className="mb-8 text-gray-600">
          You can ask what personal data we hold about you and ask us to correct it, delete it, limit its use or move it. You don't need a Collabov account. We reply within one month, and it's free.
          See the <Link to="/privacy" className="font-medium text-[#0070F3] hover:underline">Privacy Policy</Link> for how we use data.
        </p>

        <div className="mb-8 rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-700">
          <h2 className="!mb-2 !text-base font-semibold text-[#0B2D59]">If a company you work with uses Collabov</h2>
          <p className="m-0">
            Your employer's or client's contract records on Collabov are controlled by that company, and we process them on its behalf. We'll pass your request to them and help them answer it.
            Some records, such as signed contracts and invoices, may have to be kept by law even after a deletion request; if so, we'll tell you which and why.
          </p>
        </div>

        {!prepared ? (
          <form onSubmit={submit} noValidate className="space-y-5 rounded-2xl border border-gray-200 bg-white p-6">
            <fieldset>
              <legend className="mb-2 text-sm font-medium text-gray-700">What would you like to do?</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {REQUEST_TYPES.map(([k, t, law]) => (
                  <label key={k} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm ${type === k ? 'border-[#0070F3] bg-blue-50' : 'border-gray-200 hover:border-gray-300'}`}>
                    <input type="radio" name="request-type" value={k} checked={type === k} onChange={() => setType(k)} className="mt-0.5" />
                    <span><span className="block font-medium text-gray-900">{t}</span><span className="text-xs text-gray-500">{law}</span></span>
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <label htmlFor="dr-name" className="mb-1 block text-sm font-medium text-gray-700">Full name</label>
                <input id="dr-name" value={name} onChange={e => setName(e.target.value)} autoComplete="name" aria-invalid={!!errors.name} aria-describedby={errors.name ? 'dr-name-err' : undefined} className={field} />
                {errors.name && <p id="dr-name-err" className="mt-1 text-xs text-red-600">{errors.name}</p>}
              </div>
              <div>
                <label htmlFor="dr-email" className="mb-1 block text-sm font-medium text-gray-700">Email for our reply</label>
                <input id="dr-email" type="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" aria-invalid={!!errors.email} aria-describedby={errors.email ? 'dr-email-err' : undefined} className={field} />
                {errors.email && <p id="dr-email-err" className="mt-1 text-xs text-red-600">{errors.email}</p>}
              </div>
            </div>
            <div>
              <label htmlFor="dr-rel" className="mb-1 block text-sm font-medium text-gray-700">How are you connected to Collabov?</label>
              <select id="dr-rel" value={relationship} onChange={e => setRelationship(e.target.value)} className={field}>
                {RELATIONSHIPS.map(r => <option key={r}>{r}</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="dr-details" className="mb-1 block text-sm font-medium text-gray-700">Details {type === 'access' || type === 'portability' ? <span className="font-normal text-gray-400">(optional)</span> : null}</label>
              <textarea id="dr-details" rows={4} value={details} onChange={e => setDetails(e.target.value)} placeholder="For example: delete my contact details from supplier records at Halden Group." aria-invalid={!!errors.details} aria-describedby={errors.details ? 'dr-details-err' : undefined} className={field} />
              {errors.details && <p id="dr-details-err" className="mt-1 text-xs text-red-600">{errors.details}</p>}
            </div>
            <p className="text-xs text-gray-500">We may ask you to confirm your identity before we act, so we don't give your data to someone else.</p>
            <button type="submit" className="w-full rounded-lg bg-[#0070F3] py-3 font-semibold text-white hover:bg-blue-700">Prepare my request</button>
          </form>
        ) : (
          <div className="space-y-5 rounded-2xl border border-gray-200 bg-white p-6">
            <h2 className="!mb-1 !text-xl font-semibold text-[#0B2D59]">Send your request</h2>
            <p className="text-sm text-gray-600">Your request is ready but <b>not sent yet</b>. Send it from your email to <span className="select-all font-medium text-gray-900">{PRIVACY_EMAIL}</span>. The one-month deadline starts when we receive it.</p>
            <pre className="whitespace-pre-wrap rounded-lg bg-gray-50 p-4 text-sm text-gray-800">{prepared}</pre>
            <div className="flex flex-wrap gap-3">
              <a href={mailto} className="inline-flex items-center gap-2 rounded-lg bg-[#0070F3] px-5 py-3 font-semibold text-white hover:bg-blue-700"><Mail className="h-4 w-4" aria-hidden />Open in my email app</a>
              <button type="button" onClick={copy} className="inline-flex items-center gap-2 rounded-lg border border-gray-300 px-5 py-3 font-semibold text-gray-800 hover:bg-gray-50"><Copy className="h-4 w-4" aria-hidden />{copied ? 'Copied' : 'Copy request'}</button>
              <button type="button" onClick={() => setPrepared(null)} className="px-2 py-3 text-sm font-medium text-gray-600 hover:text-gray-900">Edit</button>
            </div>
          </div>
        )}

        <p className="mt-8 text-sm text-gray-500">
          If you're unhappy with how we handle your request, you can complain to the Information Commissioner's Office at ico.org.uk.
        </p>
      </div>
    </div>
  );
}
