import { supabase } from '../../lib/supabase';
import { gov } from '../workspace';
import { fail } from './api';

/* Live connectors: Jira Cloud and DocuSign (gov-connectors function). */

const rpc = async <T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await gov.rpc(fn, args);
  if (error) fail(error);
  return data as T;
};

async function call<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(`gov-connectors/${path}`, { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const detail = ctx ? await ctx.json().catch(() => null) as { error?: string } | null : null;
    throw new Error(detail?.error ?? 'The connector service did not answer. Try again in a minute.');
  }
  return data as T;
}

/** Sends the org admin to Jira's or DocuSign's consent screen. */
export async function connectWithProvider(tenant: string, kind: 'jira' | 'docusign') {
  const { url } = await call<{ url: string }>('oauth/start', { tenant_id: tenant, kind });
  window.location.assign(url);
}

/** Asks the worker to process this organisation's due connector work now. Best effort. */
export function nudgeConnectors(tenant: string) {
  void call('run', { tenant_id: tenant }).catch(() => {});
}

export interface SignatureStatus {
  connector: string | null;
  envelope: {
    id: string; status: string; detail: string | null; signers: { name: string; email: string }[];
    signed_by: { name: string; signed_at: string | null }[] | null; sent_at: string | null; completed_at: string | null; signed_document_id: string | null;
  } | null;
  label?: string;
  needs_person?: boolean;
}
export const changeSignatureStatus = (change: string) => rpc<SignatureStatus>('change_signature_status', { p_change: change });
export const sendChangeWithDocusign = (change: string, signers: { name: string; email: string }[], document?: string | null) =>
  rpc<string>('send_change_with_docusign', { p_change: change, p_signers: signers, p_document: document ?? null });
