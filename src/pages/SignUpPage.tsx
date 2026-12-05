import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Building2, Eye, EyeOff, Lock, Mail, MailCheck, User } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import AuthFrame, { authButton, authInput } from '../components/auth/AuthFrame';
import SignupConsent from '../components/legal/SignupConsent';
import Seo from '../components/seo/Seo';
import { friendlyAuthError } from './SignInPage';

const signUpSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter your name'),
  email: z.string().email('Enter a valid work email'),
  organisation: z.string().trim().min(2, 'Enter your organisation name').max(120),
  password: z.string()
    .min(10, 'Use at least 10 characters')
    .regex(/[A-Za-z]/, 'Include at least one letter')
    .regex(/[0-9]/, 'Include at least one number'),
});
type SignUpFormData = z.infer<typeof signUpSchema>;

/**
 * One sign-up for everyone. The organisation is created on first entry to the
 * workspace, with this person as its admin. Suppliers invited by a customer
 * join that customer's engagement from the invitation instead.
 */
export default function SignUpPage() {
  const navigate = useNavigate();
  const { signUp, user, loading } = useAuth();
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  // An invitation link pre-fills the invited email and organisation.
  const [params] = useSearchParams();
  const { register, handleSubmit, formState: { errors } } = useForm<SignUpFormData>({
    resolver: zodResolver(signUpSchema),
    defaultValues: { email: params.get('email') ?? '', organisation: params.get('org') ?? '' },
  });

  useEffect(() => {
    if (!loading && user) navigate('/app', { replace: true });
  }, [user, loading, navigate]);

  const onSubmit = async (data: SignUpFormData) => {
    setBusy(true);
    setError('');
    try {
      const { hasSession } = await signUp(data);
      if (hasSession) navigate('/app', { replace: true });
      else setSentTo(data.email);
    } catch (err) {
      setError(friendlyAuthError(err instanceof Error ? err.message : ''));
    } finally {
      setBusy(false);
    }
  };

  if (sentTo) {
    return (
      <AuthFrame title="Check your email" footer={<Link to="/signin" className="font-medium text-[#0070F3] hover:text-blue-700">Back to sign in</Link>}>
        <div className="text-center">
          <MailCheck className="mx-auto mb-4 h-10 w-10 text-[#0070F3]" aria-hidden />
          <p className="text-gray-700">We sent a confirmation link to <b className="break-all">{sentTo}</b>. Open it to finish setting up your workspace.</p>
          <p className="mt-3 text-sm text-gray-500">Nothing there after a few minutes? Check your spam folder.</p>
        </div>
      </AuthFrame>
    );
  }

  const field = (id: keyof SignUpFormData, label: string, icon: JSX.Element, input: JSX.Element) => (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm font-medium text-gray-700">{label}</label>
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 [&>svg]:h-5 [&>svg]:w-5" aria-hidden>{icon}</span>
        {input}
      </div>
      {errors[id] && <p className="mt-1 text-sm text-red-600">{errors[id]?.message}</p>}
    </div>
  );

  return (
    <AuthFrame
      title="Get your suppliers under control"
      sub="Create your workspace. Import a contract and see its key dates and obligations in minutes."
      footer={<>Already have an account? <Link to="/signin" className="font-medium text-[#0070F3] hover:text-blue-700">Sign in</Link></>}
    >
      <Seo title="Sign up" description="Create your Collabov workspace." path="/signup" index={false} />
      {error && <div role="alert" className="mb-6 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      <form className="space-y-5" onSubmit={handleSubmit(onSubmit)} noValidate>
        {field('fullName', 'Your name', <User />, <input id="fullName" {...register('fullName')} autoComplete="name" className={authInput} placeholder="Priya Shah" />)}
        {field('email', 'Work email', <Mail />, <input id="email" {...register('email')} type="email" autoComplete="email" className={authInput} placeholder="priya@company.co.uk" />)}
        {field('organisation', 'Organisation', <Building2 />, <input id="organisation" {...register('organisation')} autoComplete="organization" className={authInput} placeholder="Halden Group" />)}
        {field('password', 'Password', <Lock />, (
          <>
            <input id="password" {...register('password')} type={showPassword ? 'text' : 'password'} autoComplete="new-password" className={`${authInput} pr-10`} placeholder="At least 10 characters" />
            <button type="button" className="absolute inset-y-0 right-0 flex items-center pr-3 text-gray-400 hover:text-gray-600" onClick={() => setShowPassword(s => !s)} aria-label={showPassword ? 'Hide password' : 'Show password'}>
              {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
            </button>
          </>
        ))}
        <SignupConsent />
        <button type="submit" disabled={busy} className={authButton}>{busy ? 'Creating your account…' : 'Create account'}</button>
      </form>
    </AuthFrame>
  );
}
