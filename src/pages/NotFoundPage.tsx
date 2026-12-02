import { Link, useLocation } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowLeft, Compass, Search } from 'lucide-react';
import Seo from '../components/seo/Seo';

const SUGGESTIONS = [
  { to: '/', label: 'Home', body: 'Start again from the home page.' },
  { to: '/how-it-works', label: 'How it works', body: 'See how Collabov works.' },
  { to: '/contact', label: 'Contact us', body: 'Tell us what you were looking for.' },
];

/** Shown for any URL that matches no route. Not indexed by search engines. */
export default function NotFoundPage() {
  const { pathname } = useLocation();
  return (
    <div className="flex min-h-[70vh] items-center justify-center bg-gray-50 px-4 py-20">
      <Seo title="Page not found" description="The page you were looking for doesn't exist." path={pathname} index={false} />
      <div className="w-full max-w-xl text-center">
        <motion.div
          initial={{ scale: 0.8, rotate: -20, opacity: 0 }}
          animate={{ scale: 1, rotate: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 18 }}
          className="mx-auto mb-6 grid h-16 w-16 place-items-center rounded-2xl bg-blue-50 text-[#0070F3]"
        >
          <Compass className="h-8 w-8" aria-hidden />
        </motion.div>
        <p className="mb-2 text-sm font-semibold uppercase tracking-wider text-[#0070F3]">Error 404</p>
        <h1 className="!mb-3 !text-3xl font-bold text-[#0B2D59] md:!text-4xl">We can't find that page</h1>
        <p className="mb-2 text-gray-600">
          Nothing lives at <code className="break-all rounded bg-gray-100 px-1.5 py-0.5 text-sm text-gray-800">{pathname}</code>. The link may be old, or the address may have a typo.
        </p>
        <div className="mb-8 mt-6 flex flex-wrap justify-center gap-3">
          <button type="button" onClick={() => window.history.back()} className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-5 py-3 font-semibold text-gray-800 hover:bg-gray-50">
            <ArrowLeft className="h-4 w-4" aria-hidden />Go back
          </button>
          <Link to="/" className="inline-flex items-center gap-2 rounded-lg bg-[#0070F3] px-5 py-3 font-semibold text-white hover:bg-blue-700">Back to home</Link>
        </div>
        <ul className="grid gap-3 text-left sm:grid-cols-3">
          {SUGGESTIONS.map(s => (
            <li key={s.to}>
              <Link to={s.to} className="block h-full rounded-xl border border-gray-200 bg-white p-4 transition hover:-translate-y-0.5 hover:shadow-md">
                <span className="flex items-center gap-1.5 font-semibold text-[#0B2D59]"><Search className="h-3.5 w-3.5 text-gray-400" aria-hidden />{s.label}</span>
                <span className="mt-1 block text-sm text-gray-500">{s.body}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
