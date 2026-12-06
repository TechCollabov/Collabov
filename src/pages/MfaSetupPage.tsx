import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

/**
 * Every Collabov account needs a second factor before it can reach any screen
 * (spec: security and assurance). People who sign in through their company's
 * identity provider skip this; that provider asks for MFA instead.
 */
export default function MfaSetupPage() {
  const { user, loading, needsMfaEnrolment, startMfaEnrolment, confirmMfaEnrolment, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const dest = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname ?? '/app';
  const [factor, setFactor] = useState<{ factorId: string; qrCode: string; secret: string } | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showSecret, setShowSecret] = useState(false);

  useEffect(() => {
    if (!user || !needsMfaEnrolment || factor) return;
    startMfaEnrolment()
      .then(setFactor)
      .catch(e => setError(e instanceof Error ? e.message : 'Could not start set-up. Refresh the page to try again.'));
  }, [user, needsMfaEnrolment, factor, startMfaEnrolment]);

  if (loading) return null;
  if (!user) return <Navigate to="/signin" replace />;
  if (!needsMfaEnrolment) return <Navigate to={dest} replace />;

  const submit = async () => {
    if (!factor) return;
    setError(null);
    setBusy(true);
    try {
      await confirmMfaEnrolment(factor.factorId, code.trim());
      navigate(dest, { replace: true });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'That code did not match. Try the newest code.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen flex items-center justify-center bg-gray-50 px-4 py-8">
      <div className="bg-white rounded-2xl shadow-xl p-8 max-w-md w-full">
        <h1 className="text-xl font-bold text-[#0B2D59] mb-2">Set up two-step sign-in</h1>
        <p className="text-sm text-gray-600 mb-5">
          Collabov holds contracts, approvals and supplier records, so every account uses a code from an
          authenticator app (such as Microsoft Authenticator, Google Authenticator or 1Password) as well as a password.
        </p>
        <ol className="list-decimal pl-5 text-sm text-gray-700 space-y-2 mb-5">
          <li>Open your authenticator app and add an account.</li>
          <li>Scan this code, or type the set-up key by hand.</li>
          <li>Enter the 6-digit code the app shows.</li>
        </ol>
        <div className="flex flex-col items-center mb-5">
          {factor
            ? <img src={factor.qrCode} alt="QR code to add Collabov to your authenticator app" className="h-44 w-44" />
            : !error && <div className="h-44 w-44 animate-pulse rounded-lg bg-gray-100" role="status" aria-label="Preparing your code" />}
          {factor && (
            <button type="button" onClick={() => setShowSecret(v => !v)} className="mt-2 text-xs text-[#0070F3] underline">
              {showSecret ? 'Hide the set-up key' : "Can't scan? Show the set-up key"}
            </button>
          )}
          {factor && showSecret && <code className="mt-2 break-all rounded bg-gray-100 px-2 py-1 text-sm" aria-label="Set-up key">{factor.secret}</code>}
        </div>
        <label htmlFor="mfa-setup-code" className="block text-sm font-medium text-gray-700 mb-1">6-digit code</label>
        <input
          id="mfa-setup-code"
          value={code}
          inputMode="numeric"
          autoComplete="one-time-code"
          onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          onKeyDown={e => { if (e.key === 'Enter' && code.length === 6) submit(); }}
          placeholder="000000"
          className="w-full text-center text-2xl tracking-widest font-mono border border-gray-300 rounded-lg px-3 py-3 mb-3 focus:outline-none focus:ring-2 focus:ring-[#0070F3]"
        />
        {error && <p className="text-sm text-red-600 mb-3" role="alert">{error}</p>}
        <button
          type="button"
          onClick={submit}
          disabled={busy || !factor || code.length !== 6}
          className="w-full py-3 bg-[#0070F3] text-white font-semibold rounded-xl disabled:opacity-50"
        >
          {busy ? 'Checking…' : 'Turn on and continue'}
        </button>
        <button type="button" onClick={() => signOut()} className="w-full mt-3 text-sm text-gray-500 underline">
          Sign out
        </button>
      </div>
    </main>
  );
}
