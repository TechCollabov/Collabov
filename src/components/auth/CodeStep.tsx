import { useEffect, useState } from 'react';
import { KeyRound } from 'lucide-react';
import { authButton, authInput, authLink } from './AuthFrame';
import { friendlyAuthError } from '../../lib/authErrors';

const RESEND_AFTER = 60;

/**
 * Second step of sign-in and sign-up: type the code from the email.
 * The same email also carries a link that signs in without typing.
 */
export default function CodeStep({ email, onVerify, onResend, onChangeEmail }: {
  email: string;
  onVerify: (code: string) => Promise<void>;
  onResend: () => Promise<void>;
  onChangeEmail: () => void;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [wait, setWait] = useState(RESEND_AFTER);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(w => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const digits = code.replace(/\D/g, '');
  const ready = digits.length >= 6;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await onVerify(digits);
    } catch (err) {
      setError(friendlyAuthError(err instanceof Error ? err.message : ''));
      setBusy(false);
    }
  };

  const resend = async () => {
    setError('');
    setNotice('');
    try {
      await onResend();
      setNotice('We sent a new code. Use the latest email.');
      setWait(RESEND_AFTER);
      setCode('');
    } catch (err) {
      setError(friendlyAuthError(err instanceof Error ? err.message : ''));
    }
  };

  return (
    <form className="space-y-5" onSubmit={submit} noValidate>
      <p className="text-[15px] text-gv-fg2">
        We emailed a code to <b className="break-all text-gv-fg">{email}</b>. It works once. You can also open the link in the same email.
      </p>
      {error && <div role="alert" className="rounded-xl bg-gv-bad-soft p-3 text-sm text-gv-bad">{error}</div>}
      {notice && <div role="status" className="rounded-xl bg-gv-good-soft p-3 text-sm text-gv-good">{notice}</div>}
      <div>
        <label htmlFor="code" className="mb-2 block text-sm font-semibold text-gv-fg">Code from the email</label>
        <div className="relative">
          <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gv-fg3" aria-hidden />
          <input id="code" value={code} onChange={e => setCode(e.target.value.replace(/[^\d ]/g, '').slice(0, 12))}
                 inputMode="numeric" autoComplete="one-time-code" autoFocus
                 className={`${authInput} text-xl font-semibold tracking-[0.3em]`} placeholder="123456" />
        </div>
      </div>
      <button type="submit" disabled={busy || !ready} className={authButton}>{busy ? 'Checking…' : 'Sign in'}</button>
      <div className="flex flex-wrap justify-between gap-2 text-sm">
        <button type="button" className={authLink} onClick={onChangeEmail}>Use a different email</button>
        {wait > 0
          ? <span className="text-gv-fg3">New code in {wait}s</span>
          : <button type="button" className={authLink} onClick={resend}>Send a new code</button>}
      </div>
      <p className="text-xs text-gv-fg3">Nothing arrived? Check your spam folder for an email from Collabov.</p>
    </form>
  );
}
