-- =============================================================================
-- Stage 10h: support desk and status page (spec: customer support and
-- onboarding; incident communication)
--
--   * In-app contact form: every request is tagged with module (M00-M31),
--     type (bug, question, request) and severity (S1-S4), with a first
--     response target in UK business hours (09:00-17:30, Monday to Friday).
--   * Collabov staff (support and admin) answer requests; the person is
--     emailed. A weekly tag summary feeds the backlog.
--   * Status page: anyone can read the current status and incidents.
--     Staff post incidents and updates; critical and major incidents email
--     every organisation admin. A written report is due within 5 business
--     days of a critical or major incident.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- UK business time
-- -----------------------------------------------------------------------------

-- Adds business minutes (09:00-17:30 Europe/London, Monday to Friday).
create function gov.add_business_minutes(p_from timestamptz, p_minutes integer)
returns timestamptz language plpgsql immutable set search_path = '' as $$
declare
  t timestamp := p_from at time zone 'Europe/London';
  left_min numeric := p_minutes;
  day_start timestamp;
  day_end timestamp;
  avail numeric;
begin
  loop
    if extract(isodow from t) >= 6 then
      t := date_trunc('day', t) + interval '1 day' + interval '9 hours';
      continue;
    end if;
    day_start := date_trunc('day', t) + interval '9 hours';
    day_end := date_trunc('day', t) + interval '17 hours 30 minutes';
    if t < day_start then t := day_start; end if;
    if t >= day_end then
      t := date_trunc('day', t) + interval '1 day' + interval '9 hours';
      continue;
    end if;
    avail := extract(epoch from day_end - t) / 60;
    if left_min <= avail then
      return (t + make_interval(secs => left_min * 60)) at time zone 'Europe/London';
    end if;
    left_min := left_min - avail;
    t := date_trunc('day', t) + interval '1 day' + interval '9 hours';
  end loop;
end;
$$;

-- First response targets: S1 1 business hour, S2 4 business hours,
-- S3 1 business day, S4 3 business days (a business day is 8.5 hours).
create function gov.support_response_due(p_severity text, p_from timestamptz)
returns timestamptz language sql immutable set search_path = '' as $$
  select gov.add_business_minutes(p_from, case p_severity
    when 'S1' then 60 when 'S2' then 240 when 'S3' then 510 else 1530 end);
$$;

-- -----------------------------------------------------------------------------
-- Support requests
-- -----------------------------------------------------------------------------

create table gov.support_modules (
  code text primary key check (code ~ '^M[0-9]{2}$'),
  name text not null
);
insert into gov.support_modules (code, name) values
  ('M00', 'Command centre'), ('M01', 'Sign-up and onboarding'), ('M02', 'Demand'),
  ('M03', 'Decision Compass'), ('M04', 'Discovery and directory'), ('M05', 'Evaluation'),
  ('M06', 'RFx'), ('M07', 'Proposals'), ('M08', 'Award'), ('M09', 'Contracts'),
  ('M10', 'Supplier onboarding'), ('M11', 'Mobilisation'), ('M12', 'SOW, work orders and work'),
  ('M13', 'Governance'), ('M14', 'Evidence and acceptance'), ('M15', 'Change'),
  ('M16', 'Service levels'), ('M17', 'Invoices'), ('M18', 'Spend and value'),
  ('M19', 'Risk and incidents'), ('M20', 'Compliance'), ('M21', 'Disputes'),
  ('M22', 'Renewals'), ('M23', 'Exit and transition'), ('M24', 'Re-sourcing'),
  ('M25', 'Communications'), ('M26', 'Documents'), ('M27', 'Reporting'),
  ('M28', 'Approvals'), ('M29', 'Integrations'), ('M30', 'Billing'),
  ('M31', 'Security, privacy and admin');
alter table gov.support_modules enable row level security;
create policy support_modules_read on gov.support_modules for select to anon, authenticated using (true);
grant select on gov.support_modules to anon, authenticated;

create table gov.support_tickets (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique default ('SR-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6))),
  tenant_id uuid references gov.tenants (id) on delete set null,
  user_id uuid references auth.users (id) on delete set null,
  email text not null,
  module text not null references gov.support_modules (code),
  type text not null check (type in ('bug', 'question', 'request')),
  severity text not null check (severity in ('S1', 'S2', 'S3', 'S4')),
  subject text not null check (length(subject) between 3 and 200),
  body text not null check (length(body) between 1 and 8000),
  screen text,
  status text not null default 'open' check (status in ('open', 'answered', 'closed')),
  created_at timestamptz not null default now(),
  response_due timestamptz not null,
  first_response_at timestamptz,
  closed_at timestamptz
);
create index support_tickets_user on gov.support_tickets (user_id, created_at desc);
create index support_tickets_open on gov.support_tickets (status, response_due);
alter table gov.support_tickets enable row level security;
revoke all on gov.support_tickets from anon, authenticated;

create table gov.support_replies (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references gov.support_tickets (id) on delete cascade,
  author uuid references auth.users (id) on delete set null,
  from_staff boolean not null,
  body text not null check (length(body) between 1 and 8000),
  created_at timestamptz not null default now()
);
alter table gov.support_replies enable row level security;
revoke all on gov.support_replies from anon, authenticated;

create function gov.is_support_staff()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from gov.platform_admins where user_id = auth.uid() and role in ('admin', 'support'));
$$;

-- Where requests go. Overridable for a different inbox.
create function gov.support_inbox()
returns text language sql stable set search_path = '' as $$
  select coalesce(nullif(current_setting('gov.support_inbox', true), ''), 'support@collabov.com');
$$;

create function gov.submit_support_request(
  p_tenant uuid, p_module text, p_type text, p_severity text, p_subject text, p_body text, p_screen text default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
  t gov.support_tickets;
begin
  if auth.uid() is null then raise exception 'Sign in to contact support' using errcode = '42501'; end if;
  if p_tenant is not null and not gov.is_member(p_tenant) then
    raise exception 'You are not a member of that workspace' using errcode = '42501';
  end if;
  if (select count(*) from gov.support_tickets where user_id = auth.uid() and created_at > now() - interval '1 hour') >= 10 then
    raise exception 'You have sent 10 requests in the last hour. Add to an open request instead, or email support.' using errcode = 'P0001';
  end if;
  select email into v_email from auth.users where id = auth.uid();
  insert into gov.support_tickets (tenant_id, user_id, email, module, type, severity, subject, body, screen, response_due)
  values (p_tenant, auth.uid(), v_email, p_module, p_type, p_severity, btrim(p_subject), btrim(p_body),
          left(regexp_replace(coalesce(p_screen, ''), '[0-9a-f]{8}-[0-9a-f-]{27}', ':id', 'g'), 200),
          gov.support_response_due(p_severity, now()))
  returning * into t;

  insert into gov.email_outbox (tenant_id, to_email, subject, body, link)
  values (p_tenant, gov.support_inbox(),
          format('[%s] %s %s %s: %s', t.ref, t.severity, t.module, t.type, t.subject),
          format(E'From: %s\nWorkspace: %s\nScreen: %s\nRespond by: %s\n\n%s',
                 t.email, coalesce((select name from gov.tenants where id = p_tenant), 'none'), coalesce(t.screen, '-'),
                 to_char(t.response_due at time zone 'Europe/London', 'Dy DD Mon HH24:MI'), t.body),
          '/app/platform/support-desk'),
         (p_tenant, t.email, format('We have your request %s', t.ref),
          format(E'Thanks. We will reply by %s (UK time). Support hours are 09:00 to 17:30, Monday to Friday.\n\nYour request: %s',
                 to_char(t.response_due at time zone 'Europe/London', 'Dy DD Mon HH24:MI'), t.subject),
          '/app/help');
  return jsonb_build_object('id', t.id, 'ref', t.ref, 'response_due', t.response_due);
end;
$$;

create function gov.my_support_requests()
returns table (id uuid, ref text, module text, type text, severity text, subject text, status text,
               created_at timestamptz, response_due timestamptz, first_response_at timestamptz, replies jsonb)
language sql stable security definer set search_path = '' as $$
  select t.id, t.ref, t.module, t.type, t.severity, t.subject, t.status, t.created_at, t.response_due, t.first_response_at,
         coalesce((select jsonb_agg(jsonb_build_object('from_staff', r.from_staff, 'body', r.body, 'at', r.created_at) order by r.created_at)
                   from gov.support_replies r where r.ticket_id = t.id), '[]')
    from gov.support_tickets t
   where t.user_id = auth.uid()
   order by t.created_at desc
   limit 50;
$$;

create function gov.add_to_support_request(p_ticket uuid, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
declare t gov.support_tickets;
begin
  select * into t from gov.support_tickets where id = p_ticket and user_id = auth.uid();
  if t.id is null then raise exception 'Request not found' using errcode = 'P0002'; end if;
  insert into gov.support_replies (ticket_id, author, from_staff, body) values (t.id, auth.uid(), false, btrim(p_body));
  update gov.support_tickets set status = 'open', closed_at = null where id = t.id;
  insert into gov.email_outbox (tenant_id, to_email, subject, body, link)
  values (t.tenant_id, gov.support_inbox(), format('[%s] Customer added: %s', t.ref, t.subject), btrim(p_body), '/app/platform/support-desk');
end;
$$;

-- Staff: the queue, oldest response target first.
create function gov.support_queue(p_status text default 'open')
returns table (id uuid, ref text, organisation text, email text, module text, module_name text, type text, severity text,
               subject text, body text, screen text, status text, created_at timestamptz, response_due timestamptz,
               first_response_at timestamptz, overdue boolean, replies jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not gov.is_support_staff() then raise exception 'Collabov support staff only' using errcode = '42501'; end if;
  return query
  select t.id, t.ref, tn.name, t.email, t.module, m.name, t.type, t.severity, t.subject, t.body, t.screen, t.status,
         t.created_at, t.response_due, t.first_response_at,
         (t.first_response_at is null and now() > t.response_due),
         coalesce((select jsonb_agg(jsonb_build_object('from_staff', r.from_staff, 'body', r.body, 'at', r.created_at) order by r.created_at)
                   from gov.support_replies r where r.ticket_id = t.id), '[]')
    from gov.support_tickets t
    join gov.support_modules m on m.code = t.module
    left join gov.tenants tn on tn.id = t.tenant_id
   where p_status is null or t.status = p_status
   order by t.severity, t.response_due
   limit 200;
end;
$$;

create function gov.answer_support_request(p_ticket uuid, p_body text, p_close boolean default false,
                                           p_module text default null, p_type text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare t gov.support_tickets;
begin
  if not gov.is_support_staff() then raise exception 'Collabov support staff only' using errcode = '42501'; end if;
  select * into t from gov.support_tickets where id = p_ticket;
  if t.id is null then raise exception 'Request not found' using errcode = 'P0002'; end if;
  insert into gov.support_replies (ticket_id, author, from_staff, body) values (t.id, auth.uid(), true, btrim(p_body));
  -- Staff may correct the tags so the weekly review counts the right module.
  update gov.support_tickets
     set status = case when p_close then 'closed' else 'answered' end,
         first_response_at = coalesce(first_response_at, now()),
         closed_at = case when p_close then now() end,
         module = coalesce(p_module, module),
         type = coalesce(p_type, type)
   where id = t.id;
  insert into gov.email_outbox (tenant_id, to_email, subject, body, link)
  values (t.tenant_id, t.email, format('Re: %s [%s]', t.subject, t.ref), btrim(p_body), '/app/help');
end;
$$;

-- The weekly review: requests by module and type, and how many met the target.
create function gov.support_tag_summary(p_days integer default 7)
returns table (module text, module_name text, type text, requests bigint, open bigint, met_target bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not gov.is_support_staff() then raise exception 'Collabov support staff only' using errcode = '42501'; end if;
  return query
  select t.module, m.name, t.type, count(*),
         count(*) filter (where t.status = 'open'),
         count(*) filter (where t.first_response_at is not null and t.first_response_at <= t.response_due)
    from gov.support_tickets t join gov.support_modules m on m.code = t.module
   where t.created_at > now() - make_interval(days => p_days)
   group by t.module, m.name, t.type
   order by count(*) desc, t.module;
end;
$$;

-- -----------------------------------------------------------------------------
-- Status page and incident communication
-- -----------------------------------------------------------------------------

create table gov.status_incidents (
  id uuid primary key default gen_random_uuid(),
  severity text not null check (severity in ('critical', 'major', 'minor', 'maintenance')),
  title text not null check (length(title) between 3 and 200),
  components text[] not null default '{}',
  status text not null default 'investigating' check (status in ('scheduled', 'investigating', 'identified', 'monitoring', 'resolved')),
  started_at timestamptz not null default now(),
  scheduled_for timestamptz,
  resolved_at timestamptz,
  customers_emailed_at timestamptz,
  report_url text,
  report_due timestamptz,
  created_by uuid references auth.users (id) on delete set null
);
create table gov.status_updates (
  id uuid primary key default gen_random_uuid(),
  incident_id uuid not null references gov.status_incidents (id) on delete cascade,
  status text not null,
  message text not null check (length(message) between 1 and 4000),
  created_at timestamptz not null default now()
);
alter table gov.status_incidents enable row level security;
alter table gov.status_updates enable row level security;
revoke all on gov.status_incidents, gov.status_updates from anon, authenticated;

-- Emails every organisation admin, once per incident and update.
create function gov.email_all_admins(p_subject text, p_body text, p_link text)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  insert into gov.email_outbox (tenant_id, to_email, subject, body, link)
  select distinct on (u.email) m.tenant_id, u.email, p_subject, p_body, p_link
    from gov.memberships m join auth.users u on u.id = m.user_id
   where m.role = 'org_admin' and u.email is not null
   order by u.email, m.tenant_id;
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function gov.email_all_admins(text, text, text) from public, anon, authenticated;

create function gov.post_status_incident(p_severity text, p_title text, p_message text,
                                         p_components text[] default '{}', p_scheduled_for timestamptz default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_status text := case when p_severity = 'maintenance' then 'scheduled' else 'investigating' end;
begin
  if not gov.is_support_staff() then raise exception 'Collabov support staff only' using errcode = '42501'; end if;
  if p_severity = 'maintenance' and (p_scheduled_for is null or p_scheduled_for < gov.add_business_minutes(now(), 5 * 510)) then
    raise exception 'Planned maintenance is announced at least 5 business days ahead' using errcode = 'P0001';
  end if;
  insert into gov.status_incidents (severity, title, components, status, scheduled_for, created_by)
  values (p_severity, btrim(p_title), coalesce(p_components, '{}'), v_status, p_scheduled_for, auth.uid())
  returning id into v_id;
  insert into gov.status_updates (incident_id, status, message) values (v_id, v_status, btrim(p_message));
  if p_severity in ('critical', 'major', 'maintenance') then
    perform gov.email_all_admins(
      format('[Collabov %s] %s', case p_severity when 'maintenance' then 'planned maintenance' else p_severity end, btrim(p_title)),
      btrim(p_message) || E'\n\nLive updates: the Collabov status page.', '/status');
    update gov.status_incidents set customers_emailed_at = now() where id = v_id;
  end if;
  return v_id;
end;
$$;

create function gov.update_status_incident(p_incident uuid, p_status text, p_message text)
returns void language plpgsql security definer set search_path = '' as $$
declare i gov.status_incidents;
begin
  if not gov.is_support_staff() then raise exception 'Collabov support staff only' using errcode = '42501'; end if;
  select * into i from gov.status_incidents where id = p_incident;
  if i.id is null then raise exception 'Incident not found' using errcode = 'P0002'; end if;
  if p_status not in ('identified', 'monitoring', 'resolved', 'investigating') then
    raise exception 'Unknown status %', p_status using errcode = '22023';
  end if;
  insert into gov.status_updates (incident_id, status, message) values (i.id, p_status, btrim(p_message));
  update gov.status_incidents
     set status = p_status,
         resolved_at = case when p_status = 'resolved' then now() end,
         -- A written report goes to affected customers within 5 business days.
         report_due = case when p_status = 'resolved' and i.severity in ('critical', 'major')
                           then gov.add_business_minutes(now(), 5 * 510) else report_due end
   where id = i.id;
  if i.severity in ('critical', 'major') then
    perform gov.email_all_admins(
      format('[Collabov %s] %s: %s', i.severity, initcap(p_status), i.title),
      btrim(p_message), '/status');
  end if;
end;
$$;

create function gov.publish_incident_report(p_incident uuid, p_url text)
returns void language plpgsql security definer set search_path = '' as $$
declare i gov.status_incidents;
begin
  if not gov.is_support_staff() then raise exception 'Collabov support staff only' using errcode = '42501'; end if;
  if p_url !~ '^https://' then raise exception 'The report link must start with https://' using errcode = '22023'; end if;
  update gov.status_incidents set report_url = p_url where id = p_incident returning * into i;
  if i.id is null then raise exception 'Incident not found' using errcode = 'P0002'; end if;
  perform gov.email_all_admins(format('[Collabov] Incident report: %s', i.title),
    'The written report on this incident is ready: ' || p_url, '/status');
end;
$$;

-- Public: what the status page shows (no customer data).
create function gov.status_overview()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'checked_at', now(),
    'service', gov.health() ->> 'status',
    'active', coalesce((
      select jsonb_agg(x order by x ->> 'started_at' desc) from (
        select jsonb_build_object('id', i.id, 'severity', i.severity, 'title', i.title, 'components', i.components,
               'status', i.status, 'started_at', i.started_at, 'scheduled_for', i.scheduled_for,
               'updates', (select jsonb_agg(jsonb_build_object('status', u.status, 'message', u.message, 'at', u.created_at) order by u.created_at desc)
                             from gov.status_updates u where u.incident_id = i.id)) x
          from gov.status_incidents i where i.status <> 'resolved') s), '[]'),
    'recent', coalesce((
      select jsonb_agg(x order by x ->> 'started_at' desc) from (
        select jsonb_build_object('id', i.id, 'severity', i.severity, 'title', i.title, 'started_at', i.started_at,
               'resolved_at', i.resolved_at, 'report_url', i.report_url,
               'updates', (select jsonb_agg(jsonb_build_object('status', u.status, 'message', u.message, 'at', u.created_at) order by u.created_at desc)
                             from gov.status_updates u where u.incident_id = i.id)) x
          from gov.status_incidents i where i.status = 'resolved' and i.resolved_at > now() - interval '30 days') s), '[]')
  );
$$;

-- Staff: incidents whose report is due or overdue.
create function gov.incident_reports_due()
returns table (id uuid, severity text, title text, resolved_at timestamptz, report_due timestamptz, overdue boolean)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not gov.is_support_staff() then raise exception 'Collabov support staff only' using errcode = '42501'; end if;
  return query select i.id, i.severity, i.title, i.resolved_at, i.report_due, now() > i.report_due
    from gov.status_incidents i where i.report_due is not null and i.report_url is null order by i.report_due;
end;
$$;

revoke all on function
  gov.add_business_minutes(timestamptz, integer), gov.support_response_due(text, timestamptz), gov.is_support_staff(), gov.support_inbox(),
  gov.submit_support_request(uuid, text, text, text, text, text, text), gov.my_support_requests(), gov.add_to_support_request(uuid, text),
  gov.support_queue(text), gov.answer_support_request(uuid, text, boolean, text, text), gov.support_tag_summary(integer),
  gov.post_status_incident(text, text, text, text[], timestamptz), gov.update_status_incident(uuid, text, text),
  gov.publish_incident_report(uuid, text), gov.status_overview(), gov.incident_reports_due()
from public;
grant execute on function
  gov.add_business_minutes(timestamptz, integer), gov.support_response_due(text, timestamptz), gov.is_support_staff(),
  gov.submit_support_request(uuid, text, text, text, text, text, text), gov.my_support_requests(), gov.add_to_support_request(uuid, text),
  gov.support_queue(text), gov.answer_support_request(uuid, text, boolean, text, text), gov.support_tag_summary(integer),
  gov.post_status_incident(text, text, text, text[], timestamptz), gov.update_status_incident(uuid, text, text),
  gov.publish_incident_report(uuid, text), gov.incident_reports_due()
to authenticated;
grant execute on function gov.status_overview() to anon, authenticated;
