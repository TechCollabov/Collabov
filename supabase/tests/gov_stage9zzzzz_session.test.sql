-- Session assurance: MFA for every user and the 12-hour session limit.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;

create function test.claims(p jsonb) returns void language sql as $$
  select set_config('request.jwt.claims', p::text, false);
$$;

-- These checks are for when the authenticator is switched on (stage 10k).
update gov.auth_settings set mfa_required = true;

-- Alice (org admin of the first tenant) signed in now with a password only.
select test.claims(jsonb_build_object('sub', '00000000-0000-0000-0000-00000000000a', 'role', 'authenticated', 'aal', 'aal1',
  'amr', jsonb_build_array(jsonb_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint))));
set role authenticated;
select test.ok(not gov.is_member((select v::uuid from test.ids where k = 'tenant')),
  'a password-only session is not treated as a member of any workspace');
select test.ok(not gov.has_role((select v::uuid from test.ids where k = 'tenant'), array['org_admin']::gov.member_role[]),
  'a password-only session holds no role');
select test.ok((select count(*) = 0 from gov.tenants), 'a password-only session sees no workspace rows');
reset role;

do $$
begin
  perform gov.check_request();
  raise exception 'FAILED: the API check let a password-only session through';
exception when sqlstate 'PT403' then
  raise notice 'ok - the API refuses every call from a password-only session (403, mfa_required)';
end;
$$;

-- With the second factor, everything is back.
select test.claims(jsonb_build_object('sub', '00000000-0000-0000-0000-00000000000a', 'role', 'authenticated', 'aal', 'aal2',
  'amr', jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now())::bigint),
                           jsonb_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint))));
set role authenticated;
select test.ok(gov.is_member((select v::uuid from test.ids where k = 'tenant')), 'after the authenticator code the person is a member again');
select test.ok((select count(*) >= 1 from gov.tenants), 'and sees their workspace');
reset role;
select gov.check_request();
select test.ok(true, 'the API lets an MFA session through');

-- Sign-in through the customer's identity provider counts: it asks for MFA.
select test.claims(jsonb_build_object('sub', '00000000-0000-0000-0000-00000000000a', 'role', 'authenticated', 'aal', 'aal1',
  'amr', jsonb_build_array(jsonb_build_object('method', 'sso/saml', 'timestamp', extract(epoch from now())::bigint))));
select test.ok(gov.session_assured(), 'a SAML sign-in is assured by the identity provider');
select test.claims(jsonb_build_object('sub', '00000000-0000-0000-0000-00000000000a', 'role', 'authenticated', 'aal', 'aal1',
  'app_metadata', jsonb_build_object('providers', jsonb_build_array('azure')),
  'amr', jsonb_build_array(jsonb_build_object('method', 'oauth', 'timestamp', extract(epoch from now())::bigint))));
select test.ok(gov.session_assured(), 'an Entra ID sign-in is assured by the identity provider');
select test.claims(jsonb_build_object('sub', '00000000-0000-0000-0000-00000000000a', 'role', 'authenticated', 'aal', 'aal1',
  'app_metadata', jsonb_build_object('providers', jsonb_build_array('github')),
  'amr', jsonb_build_array(jsonb_build_object('method', 'oauth', 'timestamp', extract(epoch from now())::bigint))));
select test.ok(not gov.session_assured(), 'another social sign-in still needs MFA');

-- Sessions end 12 hours after sign-in, even with MFA.
select test.claims(jsonb_build_object('sub', '00000000-0000-0000-0000-00000000000a', 'role', 'authenticated', 'aal', 'aal2',
  'amr', jsonb_build_array(jsonb_build_object('method', 'totp', 'timestamp', extract(epoch from now() - interval '13 hours')::bigint))));
select test.ok(gov.session_problem() = 'session_expired' and not gov.session_assured(), 'a session signed in 13 hours ago has ended');
do $$
begin
  perform gov.check_request();
  raise exception 'FAILED: the API accepted a session older than 12 hours';
exception when sqlstate 'PT401' then
  raise notice 'ok - the API refuses a session older than 12 hours (401, session_expired)';
end;
$$;

-- Anonymous calls, the service key and database jobs are unaffected.
select test.claims('{"role":"anon"}');
select gov.check_request();
select test.claims('{"role":"service_role"}');
select test.ok(gov.session_assured(), 'the service key is unaffected');
select test.login(null);
select test.ok(gov.session_assured(), 'database jobs (no JWT) are unaffected');

-- Stage 10k: with the authenticator switched off, an email-code sign-in is enough.
update gov.auth_settings set mfa_required = false;
select test.claims(jsonb_build_object('sub', '00000000-0000-0000-0000-00000000000a', 'role', 'authenticated', 'aal', 'aal1',
  'amr', jsonb_build_array(jsonb_build_object('method', 'otp', 'timestamp', extract(epoch from now())::bigint))));
set role authenticated;
select test.ok(gov.is_member((select v::uuid from test.ids where k = 'tenant')), 'with the authenticator switched off, an email-code session is a member');
select test.ok((gov.auth_policy() ->> 'mfa_required')::boolean = false and gov.auth_policy() ->> 'sign_in' = 'email_code',
  'the sign-in screens can read the policy');
reset role;
select gov.check_request();
select test.ok(true, 'the API lets an email-code session through');
select test.claims(jsonb_build_object('sub', '00000000-0000-0000-0000-00000000000a', 'role', 'authenticated', 'aal', 'aal1',
  'amr', jsonb_build_array(jsonb_build_object('method', 'otp', 'timestamp', extract(epoch from now() - interval '13 hours')::bigint))));
select test.ok(gov.session_problem() = 'session_expired', 'the 12-hour limit still applies with the authenticator switched off');
delete from gov.auth_settings;
select test.claims(jsonb_build_object('sub', '00000000-0000-0000-0000-00000000000a', 'role', 'authenticated', 'aal', 'aal1',
  'amr', jsonb_build_array(jsonb_build_object('method', 'otp', 'timestamp', extract(epoch from now())::bigint))));
select test.ok(gov.session_problem() = 'mfa_required', 'if the setting is ever missing, the authenticator is required (fail safe)');
insert into gov.auth_settings (id, mfa_required) values (true, false);
select test.login(null);
