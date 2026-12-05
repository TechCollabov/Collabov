import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Globe } from 'lucide-react';

/** Shared layout for sign-in, sign-up and password pages. */
export default function AuthFrame({ title, sub, children, footer }: { title: string; sub?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col justify-center bg-gradient-to-br from-gray-50 via-white to-blue-50 px-4 py-12">
      <div className="mx-auto w-full max-w-md">
        <Link to="/" className="mb-8 flex items-center justify-center gap-2">
          <Globe className="h-9 w-9 text-[#0070F3]" aria-hidden />
          <span className="text-2xl font-bold text-[#0B2D59]">Collabov</span>
        </Link>
        <h1 className="!mb-2 text-center !text-3xl font-bold text-[#0B2D59]">{title}</h1>
        {sub && <p className="mb-8 text-center text-gray-600">{sub}</p>}
        <motion.div
          className="rounded-2xl border border-gray-100 bg-white px-6 py-8 shadow-xl sm:px-8"
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ type: 'spring', stiffness: 260, damping: 26 }}
        >
          {children}
        </motion.div>
        {footer && <div className="mt-6 text-center text-sm text-gray-600">{footer}</div>}
      </div>
    </div>
  );
}

export const authInput =
  'block w-full rounded-lg border-gray-300 py-3 pl-10 shadow-sm focus:border-[#0070F3] focus:ring-[#0070F3] sm:text-sm';
export const authButton =
  'flex w-full items-center justify-center rounded-lg bg-[#0070F3] px-4 py-3 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-400';
