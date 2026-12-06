import { supabase } from '../../lib/supabase';
import { gov, type MemberRole } from '../workspace';
import { fail } from './api';

/* Single sign-on (Entra ID, Okta) and SCIM provisioning. */

export type IdpKind = 'entra_id' | 'okta';
export type Protocol = 'oidc' | 'saml';

export interface IdentityOverview {
  providers: {
    connector_id: string; kind: IdpKind; status: string; last_success_at: string | null;
    protocol: Protocol | null; metadata_url: string | null; idp_tenant: string | null; registered: boolean;
    default_role: MemberRole | null; jit: boolean | null;
  }[];
  domains: { domain: string; record: string; value: string; verified_at: string | null }[];
  tokens: { id: string; kind: IdpKind; hint: string; created_at: string; last_used_at: string | null }[];
  role_map: { group: string; roles: MemberRole[] }[];
  groups: { name: string; members: number }[];
  people: { user_name: string; name: string | null; active: boolean; updated_at: string; roles: { role: MemberRole; source: string }[] }[];
}

const rpc = async <T = unknown>(fn: string, args: Record<string, unknown> = {}): Promise<T> => {
  const { data, error } = await gov.rpc(fn, args);
  if (error) fail(error);
  return data as T;
};

async function identity<T>(path: string, body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke(`gov-identity/${path}`, { body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    const detail = ctx ? await ctx.json().catch(() => null) as { error?: string } | null : null;
    throw new Error(detail?.error ?? 'The identity service did not answer. Try again in a minute.');
  }
  return data as T;
}

export const identityOverview = (tenant: string) => rpc<IdentityOverview>('identity_overview', { p_tenant: tenant });
export const saveSsoSettings = (tenant: string, kind: IdpKind, protocol: Protocol, metadataUrl: string, idpTenant: string, defaultRole: MemberRole, jit: boolean) =>
  rpc('save_sso_settings', { p_tenant: tenant, p_kind: kind, p_protocol: protocol, p_metadata_url: metadataUrl || null,
                             p_idp_tenant: idpTenant || null, p_default_role: defaultRole, p_jit: jit });
export const addSsoDomain = (tenant: string, domain: string) => rpc('add_sso_domain', { p_tenant: tenant, p_domain: domain });
export const removeSsoDomain = (tenant: string, domain: string) => rpc('remove_sso_domain', { p_tenant: tenant, p_domain: domain });
export const verifySsoDomain = (tenant: string, domain: string) =>
  identity<{ verified: boolean; error?: string }>('verify-domain', { tenant_id: tenant, domain });
export const registerSaml = (tenant: string, kind: IdpKind) =>
  identity<{ status: 'registered' | 'waiting_for_collabov' }>('register-saml', { tenant_id: tenant, kind });
export const activateSso = (tenant: string, kind: IdpKind) => rpc('activate_sso', { p_tenant: tenant, p_kind: kind });
export const createScimToken = (tenant: string, kind: IdpKind) => rpc<string>('create_scim_token', { p_tenant: tenant, p_kind: kind });
export const revokeScimToken = (id: string) => rpc('revoke_scim_token', { p_token: id });
export const setScimRoleMap = (tenant: string, group: string, roles: MemberRole[]) =>
  rpc('set_scim_role_map', { p_tenant: tenant, p_group: group, p_roles: roles });

export const scimBaseUrl = () => `${import.meta.env.VITE_SUPABASE_URL as string}/functions/v1/gov-identity/scim/v2`;

/* Sign-in page and callback */
export const ssoLookup = (email: string) =>
  rpc<{ sso: boolean; domain?: string; method?: 'azure' | 'saml' }>('sso_lookup', { p_email: email });
export const ssoCompleteSignIn = () =>
  rpc<{ status: 'ok' | 'not_sso' | 'no_match' | 'no_access' | 'deactivated'; tenant?: string }>('sso_complete_sign_in');

/** Sends the browser to the organisation's identity provider. */
export async function startSso(email: string): Promise<boolean> {
  const r = await ssoLookup(email);
  if (!r.sso || !r.domain) return false;
  const redirectTo = `${window.location.origin}/sso/callback`;
  if (r.method === 'azure') {
    const { error } = await supabase.auth.signInWithOAuth({ provider: 'azure', options: { redirectTo, scopes: 'openid email profile' } });
    if (error) throw error;
  } else {
    const { data, error } = await supabase.auth.signInWithSSO({ domain: r.domain, options: { redirectTo } });
    if (error) throw error;
    if (data?.url) window.location.assign(data.url);
  }
  return true;
}

/* Collabov staff */
export interface PendingRegistration { connector_id: string; organisation: string; kind: IdpKind; metadata_url: string; domains: string[]; updated_at: string }
export const pendingSsoRegistrations = () => rpc<PendingRegistration[]>('sso_registrations_pending');
export const setSsoProviderRef = (connector: string, ref: string) => rpc('set_sso_provider_ref', { p_connector: connector, p_ref: ref });
