import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Building2, Mail, User } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import AuthFrame, { authButton, authInput, authLink } from '../components/auth/AuthFrame';
import CodeStep from '../components/auth/CodeStep';
import SignupConsent from '../components/legal/SignupConsent';
import Seo from '../components/seo/Seo';
import { friendlyAuthError } from '../lib/authErrors';

const signUpSchema = z.object({
  fullName: z.string().trim().min(2, 'Enter your name'),
  email: z.string().email('Enter a valid work email'),
  organisation: z.string().trim().min(2, 'Enter your organisation name').max(120),
});
type SignUpFormData = z.infer<typeof signUpSchema>;

/**
 * One sign-up for everyone: name, work email and organisation, then the code
 * from the email. The organisation is created on first entry to the
 * workspace, with this person as its admin. Suppliers invited by a customer
 * arrive here from the invitation with the email and organisation filled in.
 */
export default function SignUpPage() {
  const navigate = useNavigate();
  const { sendCode, verifyCode, user, loading } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState<SignUpFormData | null>(null);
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
      await sendCode(data.email, { fullName: data.fullName, organisation: data.organisation });
      setSent(data);
    } catch (err) {
      setError(friendlyAuthError(err instanceof Error ? err.message : ''));
    } finally {
      setBusy(false);
    }
  };

  const footer = <>Already have an account? <Link to="/signin" className={authLink}>Sign in</Link></>;

  if (sent) {
    return (
      <AuthFrame title="Check your email" footer={footer}>
        <Seo title="Start a free pilot" description="Create your Collabov workspace." path="/signup" index={false} />
        <CodeStep email={sent.email}
                  onVerify={code => verifyCode(sent.email, code)}
                  onResend={() => sendCode(sent.email, { fullName: sent.fullName, organisation: sent.organisation })}
                  onChangeEmail={() => setSent(null)} />
      </AuthFrame>
    );
  }

  const field = (id: keyof SignUpFormData, label: string, icon: JSX.Element, input: JSX.Element) => (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm font-semibold text-gv-fg">{label}</label>
      <div className="relative">
        <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-gv-fg3 [&>svg]:h-5 [&>svg]:w-5" aria-hidden>{icon}</span>
        {input}
      </div>
      {errors[id] && <p className="mt-1 text-sm text-gv-bad">{errors[id]?.message}</p>}
    </div>
  );

  return (
    <AuthFrame
      title="Start a free pilot"
      sub="Create your workspace. Import a contract and see its key dates and obligations in minutes."
      footer={footer}
    >
      <Seo title="Start a free pilot" description="Create your Collabov workspace." path="/signup" index={false} />
      {error && <div role="alert" className="mb-6 rounded-xl bg-gv-bad-soft p-3 text-sm text-gv-bad">{error}</div>}
      <form className="space-y-5" onSubmit={handleSubmit(onSubmit)} noValidate>
        {field('fullName', 'Your name', <User />, <input id="fullName" {...register('fullName')} autoComplete="name" className={authInput} placeholder="Priya Shah" />)}
        {field('email', 'Work email', <Mail />, <input id="email" {...register('email')} type="email" autoComplete="email" className={authInput} placeholder="priya@company.co.uk" />)}
        {field('organisation', 'Organisation', <Building2 />, <input id="organisation" {...register('organisation')} autoComplete="organization" className={authInput} placeholder="Halden Group" />)}
        <SignupConsent />
        <button type="submit" disabled={busy} className={authButton}>{busy ? 'Sending…' : 'Email me a code'}</button>
      </form>
    </AuthFrame>
  );
}
