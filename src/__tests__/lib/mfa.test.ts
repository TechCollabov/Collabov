import { describe, it, expect, vi, beforeEach } from 'vitest';

const challenge = vi.fn();
const verify = vi.fn();
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { mfa: { challenge: (...a: unknown[]) => challenge(...a), verify: (...a: unknown[]) => verify(...a) } } } }));

import { challengeAndVerify } from '@/lib/mfa';

const mismatch = { message: 'Challenge and verify IP addresses mismatch.' };

describe('challengeAndVerify', () => {
  beforeEach(() => {
    challenge.mockReset().mockResolvedValue({ data: { id: 'ch' }, error: null });
    verify.mockReset();
  });

  it('retries with a fresh challenge when the IP address changed', async () => {
    verify.mockResolvedValueOnce({ error: mismatch }).mockResolvedValueOnce({ error: null });
    await challengeAndVerify('f1', '123456');
    expect(challenge).toHaveBeenCalledTimes(2);
    expect(verify).toHaveBeenCalledTimes(2);
  });

  it('gives up after three attempts', async () => {
    verify.mockResolvedValue({ error: mismatch });
    await expect(challengeAndVerify('f1', '123456')).rejects.toEqual(mismatch);
    expect(verify).toHaveBeenCalledTimes(3);
  });

  it('does not retry a wrong code', async () => {
    verify.mockResolvedValue({ error: { message: 'Invalid TOTP code entered' } });
    await expect(challengeAndVerify('f1', '000000')).rejects.toMatchObject({ message: 'Invalid TOTP code entered' });
    expect(verify).toHaveBeenCalledTimes(1);
  });
});
