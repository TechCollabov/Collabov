import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { SESSION_MAX_MS, sessionStartedAt, signedInWithSso } from '../lib/session';
import { challengeAndVerify } from '../lib/mfa';

/** Details for a new account, sent with the first code. */
export interface SignUpDetails {
  fullName: string;
  /** Organisation to create on first sign-in (kept in the account's metadata until then). */
  organisation: string;
}

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  /** Whether an authenticator app is required (gov.auth_policy; switched off for now). */
  mfaRequired: boolean;
  needsMfaChallenge: boolean;
  /** Signed in without a second factor and no authenticator yet: must set one up. */
  needsMfaEnrolment: boolean;
  /**
   * Emails a one-time code. With `signUp`, creates the account if it is new;
   * without it, only existing accounts get a code.
   */
  sendCode: (email: string, signUp?: SignUpDetails) => Promise<void>;
  /** Checks the emailed code and signs the person in. */
  verifyCode: (email: string, code: string) => Promise<void>;
  signOut: () => Promise<void>;
  verifyMfaCode: (code: string) => Promise<void>;
  /** Starts authenticator set-up; returns the QR code (SVG data URI) and the secret to type in by hand. */
  startMfaEnrolment: () => Promise<{ factorId: string; qrCode: string; secret: string }>;
  confirmMfaEnrolment: (factorId: string, code: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** Where links in confirmation and password emails send people back to. */
export const appUrl = (path: string) => `${window.location.origin}${path}`;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsMfaChallenge, setNeedsMfaChallenge] = useState(false);
  const [needsMfaEnrolment, setNeedsMfaEnrolment] = useState(false);
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);
  const [mfaRequired, setMfaRequired] = useState(false);

  // When the authenticator is required (gov.auth_policy), a session without a
  // second factor (aal1) waits on protected routes until the code is verified,
  // or until an authenticator is set up if the account has none. It is
  // switched off for now: the emailed sign-in code is the only step.
  const loadMfaPolicy = useCallback(async () => {
    const { data, error } = await supabase.schema('gov').rpc('auth_policy');
    // Match the database: if the policy cannot be read, assume it is required.
    const required = error ? true : !!(data as { mfa_required?: boolean } | null)?.mfa_required;
    setMfaRequired(required);
    return required;
  }, []);

  const checkMfa = useCallback(async (s: Session | null) => {
    if (!(await loadMfaPolicy()) || signedInWithSso(s)) {
      setMfaFactorId(null);
      setNeedsMfaChallenge(false);
      setNeedsMfaEnrolment(false);
      return;
    }
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (data?.currentLevel === 'aal2') {
      setMfaFactorId(null);
      setNeedsMfaChallenge(false);
      setNeedsMfaEnrolment(false);
      return;
    }
    const { data: factors } = await supabase.auth.mfa.listFactors();
    const totp = factors?.totp?.find(f => f.status === 'verified');
    setMfaFactorId(totp?.id ?? null);
    setNeedsMfaChallenge(!!totp);
    setNeedsMfaEnrolment(!totp);
  }, [loadMfaPolicy]);

  useEffect(() => {
    let active = true;
    const apply = async (s: Session | null) => {
      if (!active) return;
      // A session older than the 12-hour limit is ended, not refreshed.
      const started = sessionStartedAt(s);
      if (s && started && Date.now() - started * 1000 > SESSION_MAX_MS) {
        await supabase.auth.signOut();
        return;
      }
      setSession(s);
      setUser(s?.user ?? null);
      if (s?.user) await checkMfa(s);
      else {
        setNeedsMfaChallenge(false);
        setNeedsMfaEnrolment(false);
      }
      if (active) setLoading(false);
    };
    supabase.auth.getSession().then(({ data }) => apply(data.session));
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, s) => {
      // Run outside the auth callback, as Supabase recommends, to avoid deadlocks.
      setTimeout(() => apply(s), 0);
    });
    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, [checkMfa]);

  const sendCode = async (email: string, signUp?: SignUpDetails) => {
    const { error } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        shouldCreateUser: !!signUp,
        data: signUp ? { full_name: signUp.fullName.trim(), organisation_name: signUp.organisation.trim() } : undefined,
        // The email also carries a link; opening it signs in the same way.
        emailRedirectTo: appUrl('/app'),
      },
    });
    if (error) throw error;
  };

  const verifyCode = async (email: string, code: string) => {
    const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token: code.replace(/\D/g, ''), type: 'email' });
    if (error) throw error;
  };

  const signOut = async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    setUser(null);
    setSession(null);
    setNeedsMfaChallenge(false);
    setNeedsMfaEnrolment(false);
    setMfaFactorId(null);
  };

  const verifyMfaCode = async (code: string) => {
    if (!mfaFactorId) throw new Error('No verification is pending');
    await challengeAndVerify(mfaFactorId, code);
    setNeedsMfaChallenge(false);
    setMfaFactorId(null);
  };

  const startMfaEnrolment = async () => {
    // Clear any half-finished set-up first: an unverified factor blocks a new one.
    const { data: existing } = await supabase.auth.mfa.listFactors();
    for (const f of existing?.all ?? []) {
      if (f.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Authenticator ${new Date().toISOString().slice(0, 10)}` });
    if (error) throw error;
    return { factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret };
  };

  const confirmMfaEnrolment = async (factorId: string, code: string) => {
    await challengeAndVerify(factorId, code);
    setNeedsMfaEnrolment(false);
    setNeedsMfaChallenge(false);
  };

  return (
    <AuthContext.Provider value={{ user, session, loading, mfaRequired, needsMfaChallenge, needsMfaEnrolment, sendCode, verifyCode, signOut, verifyMfaCode, startMfaEnrolment, confirmMfaEnrolment }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) throw new Error('useAuth must be used within an AuthProvider');
  return context;
}
