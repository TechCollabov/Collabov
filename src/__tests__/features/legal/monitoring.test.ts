import { describe, it, expect, vi, beforeEach } from 'vitest';
import { _pending, apiName, recordSample, reportError, setMonitoringSender, timedFetch } from '@/lib/monitoring';

const sent: { fn: string; args: Record<string, unknown> }[] = [];
beforeEach(() => { sent.length = 0; setMonitoringSender((fn, args) => { sent.push({ fn, args }); return Promise.resolve(); }); });

describe('Monitoring', () => {
  it('names API calls by resource, never by query values', () => {
    expect(apiName('https://x.supabase.co/rest/v1/engagements?select=*&id=eq.123')).toBe('engagements');
    expect(apiName('https://x.supabase.co/rest/v1/rpc/command_centre')).toBe('rpc/command_centre');
    expect(apiName('https://x.supabase.co/auth/v1/token')).toBeNull();
  });

  it('times a sampled API call and keeps its own reports out of the sample', async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response('[]', { status: 200 })));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const before = _pending();
    await timedFetch('https://x.supabase.co/rest/v1/engagements?select=id');
    expect(_pending()).toBe(before + 1);
    await timedFetch('https://x.supabase.co/rest/v1/rpc/record_perf', { method: 'POST' });
    expect(_pending()).toBe(before + 1);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('flushes a full buffer in one batch', () => {
    for (let i = 0; i < 40; i++) recordSample({ kind: 'api_read', name: 'engagements', ms: 100, ok: true });
    expect(sent.some(s => s.fn === 'record_perf' && Array.isArray(s.args.p_samples))).toBe(true);
  });

  it('reports an error once a minute and ignores browser noise', () => {
    reportError('Boom at step 2');
    reportError('Boom at step 2');
    reportError('ResizeObserver loop limit exceeded');
    expect(sent.filter(s => s.fn === 'log_client_error')).toHaveLength(1);
  });
});
