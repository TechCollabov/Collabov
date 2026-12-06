import { supabase } from './supabase';

// Supabase rejects a verify that comes from a different IP address than its
// challenge. Mobile networks and dual-stack connections can switch address
// between two requests, so start a fresh challenge and try again.
export async function challengeAndVerify(factorId: string, code: string) {
  for (let attempt = 1; ; attempt++) {
    const { data: challenge, error: chErr } = await supabase.auth.mfa.challenge({ factorId });
    if (chErr) throw chErr;
    const { error: vErr } = await supabase.auth.mfa.verify({ factorId, challengeId: challenge.id, code });
    if (!vErr) return;
    if (attempt >= 3 || !/ip address/i.test(vErr.message)) throw vErr;
  }
}
