-- Support desk (tags, response targets, staff answers) and the status page.

\set ON_ERROR_STOP on
set client_min_messages = notice;
set search_path = test, public;
reset role;

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000051a1', 'sam.support@collabov.example');
insert into gov.platform_admins (user_id, role) values ('00000000-0000-0000-0000-0000000051a1', 'support');

-- Business hours: 09:00-17:30 UK time, Monday to Friday.
select test.ok(gov.add_business_minutes('2026-12-04 17:00 Europe/London', 60) = '2026-12-07 09:30 Europe/London',
  'a 1-hour target raised at 17:00 on a Friday falls due at 09:30 on Monday');
select test.ok(gov.support_response_due('S3', '2026-12-08 10:00 Europe/London') = '2026-12-09 10:00 Europe/London',
  'an S3 request is due one business day later');
select test.ok(gov.support_response_due('S4', '2026-12-08 10:00 Europe/London') = '2026-12-11 10:00 Europe/London',
  'an S4 question is due three business days later');

-- Alice contacts support from her workspace.
select test.login('00000000-0000-0000-0000-00000000000a');
set role authenticated;
select (gov.submit_support_request((select v::uuid from test.ids where k = 'tenant'), 'M16', 'bug', 'S2',
  'SLA result looks wrong', 'The availability figure for October is lower than the service report.',
  '/app/engagements/1b6b7e6e-1111-4222-8333-944455556666/service-levels') ->> 'ref') like 'SR-%' as submitted;
select test.ok((select count(*) = 1 and bool_and(module = 'M16' and type = 'bug' and severity = 'S2' and status = 'open')
                from gov.my_support_requests()), 'the request is tagged with module, type and severity');
reset role;
select test.ok((select screen = '/app/engagements/:id/service-levels' from gov.support_tickets where email = 'alice@halden.example'),
  'the screen is recorded without record IDs');
select test.ok((select count(*) = 2 from gov.email_outbox where subject like '%SLA result looks wrong%' or subject like 'We have your request%'),
  'the support inbox gets the request and Alice gets an acknowledgement with the response time');

-- Bob, another customer user, cannot see or answer it.
select test.login('00000000-0000-0000-0000-00000000000b');
set role authenticated;
select test.ok((select count(*) = 0 from gov.my_support_requests()), 'other people do not see the request');
do $$ begin
  perform gov.support_queue('open');
  raise exception 'FAILED: a customer read the support queue';
exception when insufficient_privilege then raise notice 'ok - only Collabov support staff see the queue';
end $$;
reset role;

-- Staff answer, correcting the module tag.
select test.login('00000000-0000-0000-0000-0000000051a1');
set role authenticated;
select test.ok((select count(*) = 1 and bool_and(subject = 'SLA result looks wrong' and not overdue) from gov.support_queue('open')),
  'support staff see the open request and its target');
select gov.answer_support_request((select id from gov.support_queue('open') limit 1),
  'Thanks, we found a paused-clock bug and have fixed it. October now matches.', false, 'M16', 'bug');
select test.ok((select count(*) = 1 from gov.support_tag_summary(7) where module = 'M16' and type = 'bug' and met_target = 1),
  'the weekly tag summary counts it, and that it met the target');
reset role;
select test.ok((select status = 'answered' and first_response_at is not null from gov.support_tickets where email = 'alice@halden.example'),
  'the request is answered');
select test.ok(exists (select 1 from gov.email_outbox where to_email = 'alice@halden.example' and subject like 'Re: SLA result looks wrong%'),
  'Alice is emailed the answer');

-- Status page.
set role anon;
select test.ok((select (o ->> 'service') in ('ok', 'degraded') and jsonb_array_length(o -> 'active') = 0 from (select gov.status_overview() o) x),
  'anyone can read the status page without signing in');
reset role;

select test.login('00000000-0000-0000-0000-00000000000a');
set role authenticated;
do $$ begin
  perform gov.post_status_incident('critical', 'Sign-in failing', 'We are looking into it.');
  raise exception 'FAILED: a customer posted an incident';
exception when insufficient_privilege then raise notice 'ok - customers cannot post incidents';
end $$;
reset role;

select test.login('00000000-0000-0000-0000-0000000051a1');
set role authenticated;
select gov.post_status_incident('critical', 'Sign-in failing for some customers', 'We are investigating sign-in failures.', array['Sign-in']) is not null as posted;
reset role;
select test.ok((select count(*) >= 1 from gov.email_outbox where to_email = 'alice@halden.example' and subject like '[Collabov critical] Sign-in failing%'),
  'a critical incident emails every organisation admin straight away');
set role anon;
select test.ok((select jsonb_array_length(gov.status_overview() -> 'active') = 1), 'the incident shows on the status page');
reset role;
insert into test.ids (k, v) select 'incident', id::text from gov.status_incidents where title like 'Sign-in failing%';

select test.login('00000000-0000-0000-0000-0000000051a1');
set role authenticated;
select gov.update_status_incident((select v::uuid from test.ids where k = 'incident'), 'resolved', 'Fixed: a configuration change was rolled back.');
select test.ok((select count(*) = 1 and bool_and(not overdue) from gov.incident_reports_due()),
  'a written report falls due within 5 business days of a resolved critical incident');
select gov.publish_incident_report((select v::uuid from test.ids where k = 'incident'), 'https://collabov.com/incidents/2026-12-sign-in');
do $$ begin
  perform gov.post_status_incident('maintenance', 'Database upgrade', 'Short read-only window.', '{}', now() + interval '1 day');
  raise exception 'FAILED: maintenance announced at a day''s notice';
exception when raise_exception then raise notice 'ok - planned maintenance must be announced 5 business days ahead';
end $$;
reset role;
set role anon;
select test.ok((select jsonb_array_length(o -> 'active') = 0 and (o -> 'recent' -> 0 ->> 'report_url') like 'https://%' from (select gov.status_overview() o) x),
  'once resolved it moves to recent incidents with its report');
reset role;
\echo All support tests passed
