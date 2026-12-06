/**
 * Product analytics (spec: Product analytics and launch metrics).
 *
 * Almost every event is recorded by the database when the action itself
 * happens, so the app sends only the few that have no row behind them: a help
 * article opened, the support contact opened, the supplier Improve area opened.
 * The server pseudonymises the person, keeps only allow-listed properties and
 * drops anything that looks like free text, so never pass names, values or
 * contract text here.
 *
 * Public pages send `page_viewed` only after the visitor opts in to analytics
 * cookies. A visitor who refuses or withdraws consent sends nothing, and the
 * random visitor ID is deleted.
 */
import { supabase } from './supabase';
import { CONSENT_EVENT, hasConsent } from './cookieConsent';

export type AppEvent = 'help_article_opened' | 'support_contact_opened' | 'improve_area_opened';
export type EventProps = Partial<Record<'article' | 'kind' | 'source' | 'step', string | number | boolean>>;

const VISITOR_KEY = 'collabov.visitor';

function screenPath(): string {
  return typeof window === 'undefined' ? '' : window.location.pathname;
}

async function send(args: Record<string, unknown>) {
  try {
    await supabase.schema('gov').rpc('track_event', args);
  } catch {
    /* Analytics never gets in the way of the product. */
  }
}

/** Records an in-app event for a signed-in member of the workspace. */
export function track(event: AppEvent, tenant: string | null | undefined, props: EventProps = {}) {
  if (!tenant) return;
  void send({ p_event: event, p_tenant: tenant, p_screen: screenPath(), p_props: props });
}

function readVisitor(): string | null {
  try {
    return localStorage.getItem(VISITOR_KEY);
  } catch {
    return null;
  }
}

function visitorId(): string | null {
  const existing = readVisitor();
  if (existing) return existing;
  const id = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2);
  try {
    localStorage.setItem(VISITOR_KEY, id);
  } catch {
    return null; // Storage blocked: no stable ID, so nothing is recorded.
  }
  return id;
}

/** Forgets the visitor ID, e.g. when consent is withdrawn. */
export function forgetVisitor() {
  try {
    localStorage.removeItem(VISITOR_KEY);
  } catch {
    /* nothing stored */
  }
}

/**
 * Records a public page view, only with analytics consent and only for
 * signed-out visitors (the server ignores page views from signed-in people).
 * Returns whether anything was sent.
 */
export function trackPageView(path: string, signedIn: boolean): boolean {
  if (signedIn || !hasConsent('analytics')) return false;
  const id = visitorId();
  if (!id) return false;
  void send({ p_event: 'page_viewed', p_screen: path, p_props: {}, p_visitor: id });
  return true;
}

/** Deletes the visitor ID as soon as analytics consent is withdrawn. Returns an unsubscribe function. */
export function watchConsent(): () => void {
  const onChange = () => {
    if (!hasConsent('analytics')) forgetVisitor();
  };
  window.addEventListener(CONSENT_EVENT, onChange);
  return () => window.removeEventListener(CONSENT_EVENT, onChange);
}
