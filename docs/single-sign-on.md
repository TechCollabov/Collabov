# Single sign-on and SCIM provisioning

Customers sign in with Microsoft Entra ID (OIDC or SAML) or Okta (SAML). Their directory provisions people over SCIM 2.0.

Password plus MFA always keeps working, so people can still get in if the identity provider is down (spec P1.20, test 3).

## How it fits together

| Piece | Where |
|---|---|
| Settings page for org admins | `/app/settings/sign-in` |
| Database rules and tests | `supabase/migrations/20261214090000_gov_stage10e_sso_scim.sql`, `supabase/tests/gov_stage9zzz_identity.test.sql` |
| DNS check, SAML registration, SCIM endpoint | `supabase/functions/gov-identity` |
| Sign-in | "Sign in with single sign-on" on `/signin`, then `/sso/callback` |
| Staff list of SAML set-ups to register | `/app/platform/sso` |

Rules:
- An organisation verifies each email domain with a DNS TXT record (`_collabov.<domain>`). Once verified, a domain belongs to that organisation only.
- For Entra OIDC, an account is accepted only if it comes from the organisation's own directory (tenant ID). The email domain alone is not enough.
- For SAML, an account is accepted only if it comes from the provider registered for that organisation.
- Just-in-time access gives the role the org admin chose for first sign-in, never org admin.
- SCIM groups give roles through the org admin's group-to-role mapping. Roles given by hand are never removed by SCIM.
- When the directory deactivates or deletes someone, they lose all access to that organisation at once.
- SCIM tokens are shown once and stored as SHA-256 hashes. They can be revoked at any time.

## One-off platform set-up (final stage)

Collabov staff do these steps in the Supabase dashboard. Nobody pastes secrets into chat or into the repository.

1. **Entra ID (OIDC):**
   - Register a multi-tenant app in Collabov's own Entra tenant. Set the redirect URI to `https://wxaqktctykpmeeavocil.supabase.co/auth/v1/callback`.
   - In Supabase: **Authentication → Sign In / Providers → Azure**. Enable it with the app's client ID and secret. Set the Azure tenant URL to `https://login.microsoftonline.com/organizations`.
2. **SAML (Okta, or Entra via SAML):**
   - SAML single sign-on needs the Supabase Pro plan, with SAML enabled under **Authentication → Sign In / Providers → SAML 2.0**.
   - Register each customer's provider in one of two ways:
     - By hand from `/app/platform/sso`, which shows the exact `supabase sso add …` command. Paste the returned provider ID back into that page.
     - Automatically, by adding an Edge Function secret `SUPABASE_MANAGEMENT_TOKEN`. This is a personal access token, so keep its owner to a dedicated account.
3. Deploy the `gov-identity` function. The deploy workflow does this with every function.

## Setting up a customer (their org admin)

1. In **Settings → Single sign-on**, add the email domain and publish the TXT record. Then press **Check DNS**.
2. Choose the provider:
   - Entra OIDC: enter the directory (tenant) ID.
   - SAML: enter the metadata URL. Copy the reply URL and entity ID shown into the identity provider. Then press **Register with Collabov**.
3. Choose the role for first sign-in, and whether access is given automatically. Then press **Switch on**.
4. For provisioning, create a SCIM token and enter it with the tenant URL in the directory:
   - Entra: **Enterprise applications → Provisioning**.
   - Okta: **Provisioning → Integration**.
5. Map directory groups to Collabov roles.
