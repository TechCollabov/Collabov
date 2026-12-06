import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import AuthFrame from '../components/auth/AuthFrame';
import Seo from '../components/seo/Seo';

const MESSAGES: Record<string, string> = {
  no_match: 'Your account did not come from your organisation’s identity provider, so Collabov cannot let you in this way. Sign in with your password, or ask your Collabov admin.',
  no_access: 'You signed in, but your organisation gives access only to people it invites or provisions. Ask your Collabov admin for access.',
  deactivated: 'Your access to this organisation has been removed in your company directory. Ask your IT team if this is a mistake.',
};

/** Where the identity provider sends people back after single sign-on. */
export default function SsoCallbackPage() {
  const { user, loading, signOut } = useAuth();
  const navigate = useNavigate();
  const [message, setMessage] = useState('');
  const done = useRef(false);
  const urlError = new URLSearchParams(window.location.hash.slice(1) || window.location.search).get('error_description');

  useEffect(() => {
    if (loading || done.current) return;
    if (!user) {
      if (urlError || !loading) {
        const t = setTimeout(() => { if (!done.current) setMessage(urlError ?? 'Single sign-on did not finish. Try again.'); }, urlError ? 0 : 4000);
        return () => clearTimeout(t);
      }
      return;
    }
    done.current = true;
    void (async () => {
      try {
        const { ssoCompleteSignIn } = await import('../governance/live/identityApi');
        const r = await ssoCompleteSignIn();
        if (r.status === 'ok' || r.status === 'not_sso') {
          navigate('/app', { replace: true });
          return;
        }
        setMessage(MESSAGES[r.status] ?? 'Single sign-on did not finish. Try again.');
        await signOut().catch(() => {});
      } catch {
        setMessage('Single sign-on did not finish. Try again.');
      }
    })();
  }, [user, loading, navigate, signOut, urlError]);

  return (
    <AuthFrame title="Signing you in" sub="Checking your organisation’s single sign-on"
               footer={<Link to="/signin" className="font-medium text-[#0070F3] hover:text-blue-700">Back to sign in</Link>}>
      <Seo title="Signing in" description="Single sign-on" path="/sso/callback" index={false} />
      {message
        ? <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{message}</div>
        : <p className="text-sm text-gray-600" aria-live="polite">One moment…</p>}
    </AuthFrame>
  );
}
