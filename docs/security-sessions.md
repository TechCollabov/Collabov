# Sign-in security: MFA and session limits

What the spec asks for (security and assurance, authentication) and where it lives.

| Rule | Where it is enforced |
| --- | --- |
| MFA for every user | The app sends anyone without an authenticator to `/mfa-setup`, and anyone with one to `/mfa-challenge`, before any `/app` screen. The database refuses every API call from a password-only (aal1) session: `gov.check_request` runs before each PostgREST request, and `gov.is_member` / `gov.has_role` (used by row-level and storage policies) need an assured session. |
| SSO users | A SAML sign-in, or an Entra ID sign-in over OIDC, counts as assured: the customer's identity provider asks for MFA. Other social sign-ins still need a Collabov authenticator. |
| Sessions end after 12 hours | The app signs out a session whose first sign-in step is older than 12 hours. The database refuses such tokens (401, `session_expired`) even if the browser keeps refreshing them. |
| Admin roles idle for 30 minutes | The app signs out anyone who is an org admin in any workspace, or platform or support staff, after 30 minutes with no keyboard, pointer or scroll activity in any open tab. A warning shows 2 minutes before. |

Not affected: anonymous calls (sign-in page lookups, the health check), the
service key, and database jobs.

## Supabase settings to check

- Authentication → Multi-Factor: TOTP enrolment and verification must stay on
  (they are on by default; turning them off would lock everyone out).
- Optional on Pro: Authentication → Sessions → "Time-box user sessions" at
  12 hours, as a second layer behind the checks above.

## Tests

- `supabase/tests/gov_stage9zzzzz_session.test.sql`: aal1 sees no workspace
  and is refused by the API; aal2, SAML and Entra ID are let through; a
  13-hour-old session is refused; anon, service key and jobs are unaffected.
- `src/__tests__/features/auth/`: no screen renders without a second factor;
  set-up page; idle sign-out.
