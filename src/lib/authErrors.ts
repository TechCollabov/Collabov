/** Plain-language messages for Supabase sign-in errors. */
export function friendlyAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('signups not allowed') || m.includes('user not found')) {
    return "There's no Collabov account for this email yet. Start a free pilot to create one.";
  }
  if (m.includes('expired') || (m.includes('invalid') && (m.includes('token') || m.includes('otp') || m.includes('code')))) {
    return 'That code is wrong or has expired. Check the latest email from Collabov, or send a new code.';
  }
  if (m.includes('for security purposes') || m.includes('rate limit') || m.includes('too many')) {
    return 'Too many attempts. Wait a minute, then ask for a new code.';
  }
  if (m.includes('not confirmed')) return 'Check your inbox for the code we sent.';
  return message || 'Sign-in failed. Try again.';
}
