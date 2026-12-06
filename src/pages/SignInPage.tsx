import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Building2, Mail } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import AuthFrame, { authButton, authInput, authLink, authSecondary } from '../components/auth/AuthFrame';
import CodeStep from '../components/auth/CodeStep';
import Seo from '../components/seo/Seo';
import { friendlyAuthError } from '../lib/authErrors';

const validEmail = (v: string) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v.trim());

/** Where to go after signing in: back to the page that asked, else the workspace. */
function destination(state: unknown): string {
  const from = (state as { from?: { pathname?: string; search?: string } } | null)?.from;
  return from?.pathname?.startsWith('/app') ? `${from.pathname}${from.search ?? ''}` : '/app';
}

/** Sign in with a work email and a one-time code, or the company's single sign-on. */
export default function SignInPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { sendCode, verifyCode, user, loading } = useAuth();
  const [email, setEmail] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sso, setSso] = useState(false);

  useEffect(() => {
    if (!loading && user) navigate(destination(location.state), { replace: true });
  }, [user, loading, navigate, location.state]);

  const onEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!validEmail(email)) { setError('Enter your work email.'); return; }
    setBusy(true);
    setError('');
    try {
      await sendCode(email.trim());
      setSentTo(email.trim());
    } catch (err) {
      setError(friendlyAuthError(err instanceof Error ? err.message : ''));
    } finally {
      setBusy(false);
    }
  };

  const onSso = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { startSso } = await import('../governance/live/identityApi');
      if (!(await startSso(email.trim()))) {
        setError('Your organisation does not use single sign-on with Collabov. Sign in with an emailed code.');
        setBusy(false);
      }
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Single sign-on is not available right now. Sign in with an emailed code.');
      setBusy(false);
    }
  };

  const footer = <>New to Collabov? <Link to="/signup" className={authLink}>Start a free pilot</Link></>;

  if (sentTo) {
    return (
      <AuthFrame title="Check your email" footer={footer}>
        <Seo title="Sign in" description="Sign in to your Collabov workspace." path="/signin" index={false} />
        <CodeStep email={sentTo} onVerify={code => verifyCode(sentTo, code)} onResend={() => sendCode(sentTo)}
                  onChangeEmail={() => { setSentTo(null); setError(''); }} />
      </AuthFrame>
    );
  }

  return (
    <AuthFrame title="Sign in" sub="We'll email you a code. No password needed." footer={footer}>
      <Seo title="Sign in" description="Sign in to your Collabov workspace." path="/signin" index={false} />
      {new URLSearchParams(location.search).get('reason') === 'idle' && !error && (
        <div role="status" className="mb-6 rounded-xl bg-gv-accent-soft p-3 text-sm text-gv-fg">
          You were signed out after 30 minutes without activity. Sign in again to carry on.
        </div>
      )}
      {error && <div role="alert" className="mb-6 rounded-xl bg-gv-bad-soft p-3 text-sm text-gv-bad">{error}</div>}
      <form className="space-y-5" onSubmit={sso ? onSso : onEmail} noValidate>
        <div>
          <label htmlFor="email" className="mb-2 block text-sm font-semibold text-gv-fg">Work email</label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gv-fg3" aria-hidden />
            <input id="email" type="email" autoComplete="email" className={authInput} placeholder="you@company.co.uk"
                   value={email} onChange={e => setEmail(e.target.value)} />
          </div>
        </div>
        {sso ? (
          <>
            <button type="submit" disabled={busy || !validEmail(email)} className={authButton}>
              {busy ? 'Opening your sign-in…' : 'Continue with single sign-on'}
            </button>
            <button type="button" className={`${authLink} w-full text-sm`} onClick={() => { setSso(false); setError(''); }}>
              Email me a code instead
            </button>
          </>
        ) : (
          <>
            <button type="submit" disabled={busy} className={authButton}>{busy ? 'Sending…' : 'Email me a code'}</button>
            <div className="flex items-center gap-3 text-xs text-gv-fg3"><span className="h-px flex-1 bg-[color:var(--gv-line2)]" />or<span className="h-px flex-1 bg-[color:var(--gv-line2)]" /></div>
            <button type="button" className={authSecondary} onClick={() => { setSso(true); setError(''); }}>
              <Building2 className="mr-2 h-4 w-4" aria-hidden />Single sign-on (Microsoft Entra ID or Okta)
            </button>
          </>
        )}
      </form>
    </AuthFrame>
  );
}
