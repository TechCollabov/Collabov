import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { SESSION_MAX_MS, sessionStartedAt, signedInWithSso } from '../lib/session';

export interface SignUpInput {
  email: string;
  password: string;
  fullName: string;
  /** Organisation to create on first sign-in (kept in the account's metadata until then). */
  organisation: string;
}

interface AuthContextType {
  user: User | null;
  session: Session | null;
  loading: boolean;
  needsMfaChallenge: boolean;
  /** Signed in with a password only and no authenticator yet: must set one up. */
  needsMfaEnrolment: boolean;
  /** Returns whether the account is signed in straight away (false = confirm email first). */
  signUp: (input: SignUpInput) => Promise<{ hasSession: boolean }>;
  signIn: (email: string, password: string) => Promise<void>;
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

  // Every person needs a second factor (spec: MFA for every user). A
  // password-only session (aal1) waits on protected routes until the code is
  // verified, or until an authenticator is set up if the account has none.
  const checkMfa = useCallback(async (s: Session | null) => {
    if (signedInWithSso(s)) {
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
  }, []);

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

  const signUp = async ({ email, password, fullName, organisation }: SignUpInput) => {
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: fullName.trim(), organisation_name: organisation.trim() },
        emailRedirectTo: appUrl('/app'),
      },
    });
    if (error) throw error;
    // Supabase returns a user with no identities when the email is already registered.
    if (data.user && data.user.identities && data.user.identities.length === 0) {
      throw new Error('An account already exists for this email. Sign in instead.');
    }
    return { hasSession: !!data.session };
  };

  const signIn = async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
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
    const { data: challenge, error: chErr } = await supabase.auth.mfa.challenge({ factorId: mfaFactorId });
    if (chErr) throw chErr;
    const { error: vErr } = await supabase.auth.mfa.verify({ factorId: mfaFactorId, challengeId: challenge.id, code });
    if (vErr) throw vErr;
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
    const { data: challenge, error: chErr } = await supabase.auth.mfa.challenge({ factorId });
    if (chErr) throw chErr;
    const { error: vErr } = await supabase.auth.mfa.verify({ factorId, challengeId: challenge.id, code });
    if (vErr) throw vErr;
    setNeedsMfaEnrolment(false);
    setNeedsMfaChallenge(false);
  };

  return (
    <AuthContext.Provider value={{ user, session, loading, needsMfaChallenge, needsMfaEnrolment, signUp, signIn, signOut, verifyMfaCode, startMfaEnrolment, confirmMfaEnrolment }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) throw new Error('useAuth must be used within an AuthProvider');
  return context;
}
