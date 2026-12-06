import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Eye, EyeOff, Lock, Mail } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import AuthFrame, { authButton, authInput } from '../components/auth/AuthFrame';
import Seo from '../components/seo/Seo';

const signInSchema = z.object({
  email: z.string().email('Valid email is required'),
  password: z.string().min(1, 'Password is required'),
});
type SignInFormData = z.infer<typeof signInSchema>;

/** Where to go after signing in: back to the page that asked, else the workspace. */
function destination(state: unknown): string {
  const from = (state as { from?: { pathname?: string; search?: string } } | null)?.from;
  return from?.pathname?.startsWith('/app') ? `${from.pathname}${from.search ?? ''}` : '/app';
}

export function friendlyAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('not confirmed')) return 'Confirm your email address first. Check your inbox for the link we sent.';
  if (m.includes('invalid login') || m.includes('invalid credentials')) return 'Incorrect email or password.';
  if (m.includes('rate limit') || m.includes('too many')) return 'Too many attempts. Wait a minute and try again.';
  return message || 'Sign-in failed. Try again.';
}

export default function SignInPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { signIn, user, loading } = useAuth();
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sso, setSso] = useState(false);
  const [ssoEmail, setSsoEmail] = useState('');
  const { register, handleSubmit, formState: { errors } } = useForm<SignInFormData>({ resolver: zodResolver(signInSchema) });

  useEffect(() => {
    if (!loading && user) navigate(destination(location.state), { replace: true });
  }, [user, loading, navigate, location.state]);

  const onSubmit = async (data: SignInFormData) => {
    setBusy(true);
    setError('');
    try {
      await signIn(data.email, data.password);
    } catch (err) {
      setError(friendlyAuthError(err instanceof Error ? err.message : ''));
      setBusy(false);
    }
  };

  const onSso = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { startSso } = await import('../governance/live/identityApi');
      if (!(await startSso(ssoEmail.trim()))) {
        setError('Your organisation does not use single sign-on with Collabov. Sign in with your password.');
        setBusy(false);
      }
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Single sign-on is not available right now. Sign in with your password.');
      setBusy(false);
    }
  };

  return (
    <AuthFrame
      title="Welcome back"
      sub="Sign in to your Collabov workspace"
      footer={<>New to Collabov? <Link to="/signup" className="font-medium text-[#0070F3] hover:text-blue-700">Sign up</Link></>}
    >
      <Seo title="Sign in" description="Sign in to your Collabov workspace." path="/signin" index={false} />
      {new URLSearchParams(location.search).get('reason') === 'idle' && !error && (
        <div role="status" className="mb-6 rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">
          You were signed out after 30 minutes without activity. Sign in again to carry on.
        </div>
      )}
      {error && <div role="alert" className="mb-6 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {sso ? (
        <form className="space-y-5" onSubmit={onSso} noValidate>
          <div>
            <label htmlFor="sso-email" className="mb-2 block text-sm font-medium text-gray-700">Work email</label>
            <div className="relative">
              <Mail className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" aria-hidden />
              <input id="sso-email" type="email" autoComplete="email" className={authInput} placeholder="you@company.com"
                     value={ssoEmail} onChange={e => setSsoEmail(e.target.value)} />
            </div>
          </div>
          <button type="submit" disabled={busy || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ssoEmail.trim())} className={authButton}>
            {busy ? 'Opening your sign-in…' : 'Continue with single sign-on'}
          </button>
          <button type="button" className="w-full text-sm font-medium text-[#0070F3] hover:text-blue-700" onClick={() => { setSso(false); setError(''); }}>
            Sign in with a password instead
          </button>
        </form>
      ) : (
      <form className="space-y-5" onSubmit={handleSubmit(onSubmit)} noValidate>
        <div>
          <label htmlFor="email" className="mb-2 block text-sm font-medium text-gray-700">Email address</label>
          <div className="relative">
            <Mail className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" aria-hidden />
            <input id="email" {...register('email')} type="email" autoComplete="email" className={authInput} placeholder="Enter your email" />
          </div>
          {errors.email && <p className="mt-1 text-sm text-red-600">{errors.email.message}</p>}
        </div>
        <div>
          <label htmlFor="password" className="mb-2 block text-sm font-medium text-gray-700">Password</label>
          <div className="relative">
            <Lock className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-gray-400" aria-hidden />
            <input id="password" {...register('password')} type={showPassword ? 'text' : 'password'} autoComplete="current-password" className={`${authInput} pr-10`} placeholder="Enter your password" />
            <button type="button" className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-gray-600" onClick={() => setShowPassword(s => !s)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
              {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
          </div>
          {errors.password && <p className="mt-1 text-sm text-red-600">{errors.password.message}</p>}
        </div>
        <div className="flex justify-end text-sm">
          <Link to="/forgot-password" className="font-medium text-[#0070F3] hover:text-blue-700">Forgot password?</Link>
        </div>
        <button type="submit" disabled={busy} className={authButton}>{busy ? 'Signing in…' : 'Sign In'}</button>
        <button type="button" className="w-full rounded-lg border border-gray-300 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50"
                onClick={() => { setSso(true); setError(''); }}>
          Sign in with single sign-on (Microsoft Entra ID or Okta)
        </button>
      </form>
      )}
    </AuthFrame>
  );
}
