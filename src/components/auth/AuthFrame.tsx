import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import BrandMark from '../layout/BrandMark';
import '../../styles/public.css';

/** Shared layout for sign-in, sign-up and the authenticator pages. */
export default function AuthFrame({ title, sub, children, footer }: { title: string; sub?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <div className="pub pub-wash flex min-h-screen flex-col justify-center px-4 py-12">
      <div className="mx-auto w-full max-w-md">
        <Link to="/" className="mb-8 flex justify-center"><BrandMark /></Link>
        <h1 className="!mb-2 text-center !text-[30px] font-bold leading-tight tracking-tight text-gv-fg">{title}</h1>
        {sub && <p className="mb-8 text-center text-gv-fg2">{sub}</p>}
        <div className="rounded-2xl bg-gv-card px-6 py-8 shadow-[var(--gv-shadow)] sm:px-8">
          {children}
        </div>
        {footer && <div className="mt-6 text-center text-sm text-gv-fg2">{footer}</div>}
      </div>
    </div>
  );
}

export const authInput =
  'block w-full rounded-xl border border-[color:var(--gv-line2)] bg-gv-card py-3 pl-10 text-base text-gv-fg shadow-sm focus:border-[color:var(--gv-accent)] focus:ring-[color:var(--gv-accent)]';
export const authButton =
  'flex w-full items-center justify-center rounded-xl bg-gv-accent px-4 py-3 text-[15px] font-semibold text-gv-accent-ink shadow-sm transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-50';
export const authSecondary =
  'flex w-full items-center justify-center rounded-xl bg-gv-card px-4 py-3 text-[15px] font-semibold text-gv-fg ring-1 ring-[color:var(--gv-line2)] transition hover:bg-gv-sunk';
export const authLink = 'font-medium text-gv-accent hover:underline';
