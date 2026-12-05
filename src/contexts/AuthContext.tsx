import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';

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
  /** Returns whether the account is signed in straight away (false = confirm email first). */
  signUp: (input: SignUpInput) => Promise<{ hasSession: boolean }>;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  verifyMfaCode: (code: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** Where links in confirmation and password emails send people back to. */
export const appUrl = (path: string) => `${window.location.origin}${path}`;

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [needsMfaChallenge, setNeedsMfaChallenge] = useState(false);
  const [mfaFactorId, setMfaFactorId] = useState<string | null>(null);

  // A password-only session (aal1) can exist while the account has an
  // authenticator enrolled; protected routes wait until the code is verified.
  const checkMfa = useCallback(async () => {
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (data && data.nextLevel === 'aal2' && data.currentLevel !== data.nextLevel) {
      const { data: factors } = await supabase.auth.mfa.listFactors();
      const totp = factors?.totp?.[0];
      setMfaFactorId(totp?.id ?? null);
      setNeedsMfaChallenge(!!totp);
    } else {
      setMfaFactorId(null);
      setNeedsMfaChallenge(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const apply = async (s: Session | null) => {
      if (!active) return;
      setSession(s);
      setUser(s?.user ?? null);
      if (s?.user) await checkMfa();
      else setNeedsMfaChallenge(false);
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

  return (
    <AuthContext.Provider value={{ user, session, loading, needsMfaChallenge, signUp, signIn, signOut, verifyMfaCode }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) throw new Error('useAuth must be used within an AuthProvider');
  return context;
}
