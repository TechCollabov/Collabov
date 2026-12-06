-- Single sign-on (Entra ID OIDC, Okta SAML), verified domains and SCIM provisioning.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;
select test.login(null);

insert into auth.users (id, email, raw_app_meta_data) values
  ('00000000-0000-0000-0000-0000000005a1', 'sso.ed@halden.example', '{"provider": "azure"}'),
  ('00000000-0000-0000-0000-0000000005a2', 'sso.eve@halden.example', '{"provider": "azure"}'),
  ('00000000-0000-0000-0000-0000000005a3', 'sso.pat@halden.example', '{"provider": "email"}'),
  ('00000000-0000-0000-0000-0000000005a4', 'sso.sue@halden.example', '{"provider": "sso:0000aaaa-0000-0000-0000-00000000beef"}'),
  ('00000000-0000-0000-0000-0000000005a5', 'sso.nina@halden.example', '{"provider": "email"}');
insert into auth.identities (user_id, provider, identity_data, last_sign_in_at) values
  ('00000000-0000-0000-0000-0000000005a1', 'azure', '{"iss": "https://login.microsoftonline.com/11111111-2222-3333-4444-555555555555/v2.0"}', now()),
  ('00000000-0000-0000-0000-0000000005a2', 'azure', '{"iss": "https://login.microsoftonline.com/99999999-2222-3333-4444-555555555555/v2.0"}', now());

-- ---------------------------------------------------------------------------
-- Settings: only an org admin, only sensible combinations
-- ---------------------------------------------------------------------------
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000b');   -- finance
select test.expect_error(format($q$select gov.save_sso_settings(%L, 'entra_id', 'oidc', null, '11111111-2222-3333-4444-555555555555')$q$,
  (select v from ids where k = 'tenant')), 'Only an org admin');
select test.login('00000000-0000-0000-0000-00000000000a');   -- org admin
select test.expect_error(format($q$select gov.save_sso_settings(%L, 'entra_id', 'oidc', null, 'not-a-guid')$q$,
  (select v from ids where k = 'tenant')), 'directory \(tenant\) ID');
select test.expect_error(format($q$select gov.save_sso_settings(%L, 'okta', 'oidc')$q$,
  (select v from ids where k = 'tenant')), 'Okta signs in with SAML');
select test.expect_error(format($q$select gov.save_sso_settings(%L, 'entra_id', 'oidc', null, '11111111-2222-3333-4444-555555555555', 'org_admin')$q$,
  (select v from ids where k = 'tenant')), 'cannot become org admins');
select test.ok(gov.save_sso_settings((select v::uuid from ids where k = 'tenant'), 'entra_id', 'oidc', null,
                                     '11111111-2222-3333-4444-555555555555', 'viewer', true) is not null,
  'an org admin sets up Entra ID sign-in with their directory ID');

-- Domains
select test.expect_error(format($q$select gov.add_sso_domain(%L, 'gmail.com')$q$, (select v from ids where k = 'tenant')),
  'public email service');
select test.ok((select r ->> 'record' = '_collabov.halden.example' and r ->> 'value' like 'collabov-verification=%' and not (r ->> 'verified')::boolean
                from (select gov.add_sso_domain((select v::uuid from ids where k = 'tenant'), 'Alice@Halden.Example') r) x),
  'adding a domain gives the DNS TXT record to publish');
select test.expect_error(format($q$select gov.activate_sso(%L, 'entra_id')$q$, (select v from ids where k = 'tenant')),
  'Verify at least one email domain');

-- Verified by the gov-identity function (service role) once the TXT record is found.
reset role;
select test.login(null);
select test.ok(gov.mark_sso_domain_verified((select v::uuid from ids where k = 'tenant'), 'halden.example'), 'the domain is verified');
set role authenticated;
select test.expect_error($q$select gov.mark_sso_domain_verified('00000000-0000-0000-0000-000000000000', 'x.example')$q$, 'permission denied');

select test.login('00000000-0000-0000-0000-00000000000a');
select gov.activate_sso((select v::uuid from ids where k = 'tenant'), 'entra_id');
select test.ok((select status = 'active' from gov.connectors where tenant_id = (select v::uuid from ids where k = 'tenant') and kind = 'entra_id'),
  'with a verified domain, Entra ID sign-in is switched on');

-- Another organisation cannot claim the verified domain.
select test.login('00000000-0000-0000-0000-00000000000d');
insert into ids values ('mallory_tenant', gov.create_tenant('Mallory Ltd'));
select test.expect_error(format($q$select gov.add_sso_domain(%L, 'halden.example')$q$, (select v from ids where k = 'mallory_tenant')),
  'Another organisation has verified');
reset role;
select test.login(null);
select test.ok(not gov.mark_sso_domain_verified((select v::uuid from ids where k = 'mallory_tenant'), 'halden.example'),
  'a domain verified by one organisation cannot be verified by another');

-- ---------------------------------------------------------------------------
-- Sign-in
-- ---------------------------------------------------------------------------
set role anon;
select test.ok((select r = '{"sso": true, "domain": "halden.example", "method": "azure"}'::jsonb
                from (select gov.sso_lookup('someone@HALDEN.example') r) x),
  'the sign-in page learns only that halden.example signs in with Microsoft');
select test.ok(gov.sso_lookup('someone@elsewhere.example') = '{"sso": false}', 'other domains sign in with a password');

set role authenticated;
select test.login('00000000-0000-0000-0000-0000000005a1');
select test.ok(gov.sso_complete_sign_in() ->> 'status' = 'ok', 'a person from the organisation''s own Entra directory gets in');
select test.ok((select role = 'viewer' and source = 'sso' from gov.memberships
                where user_id = '00000000-0000-0000-0000-0000000005a1' and tenant_id = (select v::uuid from ids where k = 'tenant')),
  'just-in-time access with the default role');
select test.login('00000000-0000-0000-0000-0000000005a2');
select test.ok(gov.sso_complete_sign_in() ->> 'status' = 'no_match'
               and not exists (select 1 from gov.memberships where user_id = '00000000-0000-0000-0000-0000000005a2'),
  'the same email domain from another Entra directory gets no access');
select test.login('00000000-0000-0000-0000-0000000005a3');
select test.ok(gov.sso_complete_sign_in() ->> 'status' = 'not_sso', 'a password sign-in is left alone (password + MFA still works if Entra is down)');

-- Okta with SAML: waits for Collabov to register the provider.
select test.login('00000000-0000-0000-0000-00000000000a');
select test.expect_error(format($q$select gov.save_sso_settings(%L, 'okta', 'saml', 'http://insecure.example/metadata')$q$,
  (select v from ids where k = 'tenant')), 'metadata URL');
insert into ids values ('okta_connector', gov.save_sso_settings((select v::uuid from ids where k = 'tenant'), 'okta', 'saml',
                                                                'https://halden.okta.com/app/abc/sso/saml/metadata', null, 'viewer', true));
select test.expect_error(format($q$select gov.activate_sso(%L, 'okta')$q$, (select v from ids where k = 'tenant')), 'not registered');
select test.expect_error(format($q$select gov.set_sso_provider_ref(%L, '0000aaaa-0000-0000-0000-00000000beef')$q$,
  (select v from ids where k = 'okta_connector')), 'Collabov staff only');
select test.login('00000000-0000-0000-0000-0000000000c2');   -- Collabov moderator (platform admin)
select test.ok((select jsonb_array_length(gov.sso_registrations_pending()) = 1), 'staff see the SAML set-up waiting for registration');
select gov.set_sso_provider_ref((select v::uuid from ids where k = 'okta_connector'), '0000AAAA-0000-0000-0000-00000000BEEF');
select test.login('00000000-0000-0000-0000-00000000000a');
select gov.activate_sso((select v::uuid from ids where k = 'tenant'), 'okta');
select test.login('00000000-0000-0000-0000-0000000005a4');
select test.ok(gov.sso_complete_sign_in() ->> 'status' = 'ok', 'a person signed in through the registered Okta SAML provider gets in');

-- ---------------------------------------------------------------------------
-- SCIM provisioning
-- ---------------------------------------------------------------------------
select test.login('00000000-0000-0000-0000-00000000000b');
select test.expect_error(format($q$select gov.create_scim_token(%L, 'entra_id')$q$, (select v from ids where k = 'tenant')), 'Only an org admin');
select test.login('00000000-0000-0000-0000-00000000000a');
insert into ids values ('scim_token', gov.create_scim_token((select v::uuid from ids where k = 'tenant'), 'entra_id'));
select test.ok((select v like 'scim\_%' and length(v) > 40 from ids where k = 'scim_token'), 'an org admin gets a SCIM token, shown once');
select test.expect_error($q$select count(*) from gov.scim_tokens$q$, 'permission denied');
select test.expect_error($q$select gov.scim_put_user('00000000-0000-0000-0000-000000000000', null, null, 'x', null, null, null, null, true)$q$, 'permission denied');

reset role;
select test.login(null);
select test.ok(gov.scim_auth(encode(extensions.digest((select v from ids where k = 'scim_token'), 'sha256'), 'hex'))
               = (select v::uuid from ids where k = 'tenant'), 'the SCIM endpoint maps the token to the organisation');
select test.ok(gov.scim_auth(encode(extensions.digest('scim_wrong', 'sha256'), 'hex')) is null, 'a wrong token maps to nothing');

-- Entra pushes Nina; she gets the default role.
insert into ids values ('scim_nina', (gov.scim_put_user((select v::uuid from ids where k = 'tenant'), null, '00000000-0000-0000-0000-0000000005a5',
  'sso.nina@halden.example', 'entra-obj-1', 'Nina', 'Shah', 'sso.nina@halden.example', true)) ->> 'id');
select test.ok((select array_agg(role::text) = array['viewer'] from gov.memberships
                where user_id = '00000000-0000-0000-0000-0000000005a5' and source = 'scim'),
  'a provisioned person gets the default role');
select test.expect_error(format($q$select gov.scim_put_user(%L, null, '00000000-0000-0000-0000-0000000005a5', 'NINA@halden.example', null, null, null, null, true)$q$,
  (select v from ids where k = 'tenant')), 'already exists');

-- The org admin maps the "Finance team" group; Entra adds Nina to it.
set role authenticated;
select test.login('00000000-0000-0000-0000-00000000000a');
select gov.set_scim_role_map((select v::uuid from ids where k = 'tenant'), 'Finance team', array['finance']::gov.member_role[]);
reset role;
select test.login(null);
insert into ids values ('scim_group', (gov.scim_put_group((select v::uuid from ids where k = 'tenant'), null, 'Finance team', 'entra-grp-1',
  array[(select v::uuid from ids where k = 'scim_nina')])) ->> 'id');
select test.ok((select array_agg(role::text) = array['finance'] from gov.memberships where user_id = '00000000-0000-0000-0000-0000000005a5'),
  'group membership gives the mapped role, replacing the default');
select test.ok((select g -> 'members' -> 0 ->> 'display' = 'sso.nina@halden.example' from (select gov.scim_group_json((select v::uuid from ids where k = 'scim_group')) g) x),
  'the group resource lists its members');

-- A role an admin gives by hand is never removed by SCIM.
insert into gov.memberships (tenant_id, user_id, role) values ((select v::uuid from ids where k = 'tenant'), '00000000-0000-0000-0000-0000000005a5', 'legal');
select gov.scim_put_group((select v::uuid from ids where k = 'tenant'), (select v::uuid from ids where k = 'scim_group'), null, null,
                          null, null, array[(select v::uuid from ids where k = 'scim_nina')]);
select test.ok((select array_agg(role::text) = array['legal'] from gov.memberships where user_id = '00000000-0000-0000-0000-0000000005a5'),
  'leaving the group removes the mapped role but keeps the role given by hand');

-- Deactivation removes all access; SSO then refuses.
select gov.scim_put_user((select v::uuid from ids where k = 'tenant'), (select v::uuid from ids where k = 'scim_nina'), null,
  'sso.nina@halden.example', 'entra-obj-1', 'Nina', 'Shah', 'sso.nina@halden.example', false);
select test.ok(not exists (select 1 from gov.memberships where user_id = '00000000-0000-0000-0000-0000000005a5'),
  'a deactivated person loses access straight away');
update auth.users set raw_app_meta_data = '{"provider": "azure"}' where id = '00000000-0000-0000-0000-0000000005a5';
insert into auth.identities (user_id, provider, identity_data) values
  ('00000000-0000-0000-0000-0000000005a5', 'azure', '{"custom_claims": {"tid": "11111111-2222-3333-4444-555555555555"}}');
set role authenticated;
select test.login('00000000-0000-0000-0000-0000000005a5');
select test.ok(gov.sso_complete_sign_in() ->> 'status' = 'deactivated'
               and not exists (select 1 from gov.memberships where user_id = '00000000-0000-0000-0000-0000000005a5'),
  'a deactivated person cannot get back in through SSO');

-- Overview and token revocation.
select test.login('00000000-0000-0000-0000-00000000000a');
select test.ok((select jsonb_array_length(o -> 'providers') = 2 and o -> 'domains' -> 0 ->> 'domain' = 'halden.example'
                       and jsonb_array_length(o -> 'tokens') = 1 and not (o::text ~ 'token_hash')
                       and o -> 'role_map' -> 0 ->> 'group' = 'Finance team' and o -> 'people' -> 0 ->> 'active' = 'false'
                from (select gov.identity_overview((select v::uuid from ids where k = 'tenant')) o) x),
  'the org admin sees providers, domains, tokens (never the token itself), mappings and provisioned people');
select gov.revoke_scim_token((select (gov.identity_overview((select v::uuid from ids where k = 'tenant')) -> 'tokens' -> 0 ->> 'id')::uuid));
reset role;
select test.login(null);
select test.ok(gov.scim_auth(encode(extensions.digest((select v from ids where k = 'scim_token'), 'sha256'), 'hex')) is null,
  'a revoked token stops working');
select test.ok(gov.scim_delete_user((select v::uuid from ids where k = 'tenant'), (select v::uuid from ids where k = 'scim_nina')), 'a SCIM user can be deleted');
select test.ok(not exists (select 1 from gov.scim_users where id = (select v::uuid from ids where k = 'scim_nina')),
  'deleting a SCIM user removes the provisioning record');

\echo 'All identity tests passed'
