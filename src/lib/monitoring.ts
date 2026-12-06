/**
 * Error tracking and real-user timings (spec: Observability; page loads 95%
 * under 2 s, API reads 95% under 500 ms).
 *
 * Nothing is stored on the device and nothing identifies a person: the
 * server keeps the screen route, the API resource name, a duration and a
 * scrubbed error message. That is why no cookie consent is needed here,
 * unlike product analytics.
 */

type Sender = (fn: string, args: Record<string, unknown>) => PromiseLike<unknown>;
type Sample = { kind: 'page_load' | 'api_read' | 'api_write'; name: string; ms: number; ok: boolean };

const API_SAMPLE_RATE = 0.2;
const FLUSH_MS = 20_000;
const MAX_BUFFER = 40;
const SELF = /\/rpc\/(record_perf|log_client_error|track_event)\b/;

let sender: Sender | null = null;
const buffer: Sample[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let installed = false;
const recentErrors = new Map<string, number>();

/** Connects monitoring to the database client (set once in lib/supabase). */
export function setMonitoringSender(s: Sender) {
  sender = s;
}

function flush() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!sender || buffer.length === 0) return;
  const batch = buffer.splice(0, 50);
  try {
    void Promise.resolve(sender('record_perf', { p_samples: batch })).catch(() => {});
  } catch {
    /* monitoring never breaks the app */
  }
}

export function recordSample(s: Sample) {
  if (!Number.isFinite(s.ms) || s.ms < 0) return;
  buffer.push({ ...s, ms: Math.round(s.ms) });
  if (buffer.length >= MAX_BUFFER) flush();
  else if (!timer) timer = setTimeout(flush, FLUSH_MS);
}

/** The API resource a request is for: a table name or rpc/<function>. */
export function apiName(url: string): string | null {
  const m = /\/rest\/v1\/([^?#]+)/.exec(url);
  return m ? m[1].replace(/\/+$/, '') : null;
}

/**
 * A fetch that times a sample of database API calls. Passed to the Supabase
 * client as its fetch, so every query and RPC is covered without changes.
 */
export function timedFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const name = apiName(url);
  if (!name || SELF.test(url) || Math.random() >= API_SAMPLE_RATE || typeof performance === 'undefined') {
    return fetch(input, init);
  }
  const method = (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase();
  const kind: Sample['kind'] = method === 'GET' || method === 'HEAD' || name.startsWith('rpc/') ? 'api_read' : 'api_write';
  const start = performance.now();
  return fetch(input, init).then(
    res => { recordSample({ kind, name, ms: performance.now() - start, ok: res.status < 500 }); return res; },
    err => { recordSample({ kind, name, ms: performance.now() - start, ok: false }); throw err; },
  );
}

/** Reports an error once per message per minute. */
export function reportError(message: string, source?: string) {
  if (!sender || !message) return;
  if (/ResizeObserver loop|Script error\.?$|AbortError/.test(message)) return;
  const now = Date.now();
  const last = recentErrors.get(message) ?? 0;
  if (now - last < 60_000) return;
  recentErrors.set(message, now);
  try {
    void Promise.resolve(sender('log_client_error', {
      p_message: message.slice(0, 500), p_source: source ?? null, p_screen: window.location.pathname,
      p_release: (import.meta.env.VITE_RELEASE as string | undefined) ?? null,
    })).catch(() => {});
  } catch {
    /* ignore */
  }
}

/** Installs the global handlers and records this page load. */
export function installMonitoring() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.addEventListener('error', e => reportError(e.message || String(e.error ?? 'Error'), e.filename ? `${e.filename}:${e.lineno}` : undefined));
  window.addEventListener('unhandledrejection', e => {
    const r = e.reason as { message?: string } | string | undefined;
    reportError(typeof r === 'string' ? r : r?.message ?? 'Unhandled rejection', 'promise');
  });
  window.addEventListener('pagehide', flush);
  const record = () => {
    const nav = performance.getEntriesByType?.('navigation')[0] as PerformanceNavigationTiming | undefined;
    const ms = nav ? (nav.loadEventEnd || nav.domContentLoadedEventEnd) - nav.startTime : NaN;
    if (ms > 0) recordSample({ kind: 'page_load', name: window.location.pathname, ms, ok: true });
  };
  if (document.readyState === 'complete') setTimeout(record, 0);
  else window.addEventListener('load', () => setTimeout(record, 0), { once: true });
}

/** For tests. */
export function _pending() {
  return buffer.length;
}
