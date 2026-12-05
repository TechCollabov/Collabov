import { Link } from 'react-router-dom';

/**
 * Agreement text shown directly above a "create account" button.
 * Links open in a new tab so the half-filled form isn't lost.
 */
export default function SignupConsent({ action = 'creating an account', className = '' }: { action?: string; className?: string }) {
  const link = 'font-medium text-[#0070F3] underline-offset-2 hover:underline';
  return (
    <p className={`text-xs leading-relaxed text-gray-500 ${className}`}>
      By {action}, you agree to our{' '}
      <Link to="/terms" target="_blank" rel="noopener noreferrer" className={link}>Terms of Service</Link>{' '}
      and confirm you have read our{' '}
      <Link to="/privacy" target="_blank" rel="noopener noreferrer" className={link}>Privacy Policy</Link>, which explains how we use your data and{' '}
      <Link to="/data-rights" target="_blank" rel="noopener noreferrer" className={link}>your rights</Link>.
    </p>
  );
}
