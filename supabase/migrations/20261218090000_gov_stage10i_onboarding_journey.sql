-- =============================================================================
-- Stage 10i: customer and supplier onboarding journey (spec: customer
-- support and onboarding)
--
--   * In-app set-up checklists, worked out from what the organisation has
--     actually done (nothing to tick by hand). Customers: invite colleagues,
--     add the first supplier, import the first contract, confirm the first
--     engagement. Suppliers: complete the profile, answer the customer's
--     onboarding requests (DDQ), and record first work or a service report.
--   * Onboarding emails to organisation admins: day 0 welcome with the
--     checklist, day 1 reminder if no contract is uploaded, day 3 guide to
--     reviewing extracted items, day 7 check on the first engagement (offering
--     an import session), day 14 guide to inviting suppliers and requesting
--     evidence, day 30 review. Suppliers get a welcome with "what your
--     customer will see".
--   * Each person can switch these emails off. Security and transactional
--     emails (approvals, sign-in, invitations) are not affected.
--
-- gov.queue_onboarding_emails() is idempotent; the gov-notify job calls it
-- before each send run.
-- =============================================================================

create table gov.email_preferences (
  user_id uuid primary key references auth.users (id) on delete cascade,
  onboarding_emails boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table gov.email_preferences enable row level security;
revoke all on gov.email_preferences from anon, authenticated;

create function gov.my_email_preferences()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('onboarding_emails', coalesce((select onboarding_emails from gov.email_preferences where user_id = auth.uid()), true));
$$;

create function gov.set_email_preferences(p_onboarding_emails boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Sign in first' using errcode = '42501'; end if;
  insert into gov.email_preferences (user_id, onboarding_emails, updated_at) values (auth.uid(), p_onboarding_emails, now())
  on conflict (user_id) do update set onboarding_emails = excluded.onboarding_emails, updated_at = now();
end;
$$;

-- Organisations can hide the checklist once they no longer need it.
alter table gov.tenants add column if not exists checklist_dismissed_at timestamptz;

create function gov.setup_checklist(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  t gov.tenants;
  steps jsonb;
begin
  if not gov.is_member(p_tenant) then raise exception 'Not a member of this organisation' using errcode = '42501'; end if;
  select * into t from gov.tenants where id = p_tenant;
  if t.kind = 'supplier' then
    steps := jsonb_build_array(
      jsonb_build_object('key', 'profile', 'title', 'Complete your company profile', 'link', '/app/profile',
        'hint', 'Your services, location and certifications. Customers see this when they add you.',
        'done', exists (select 1 from gov.supplier_profiles p where p.tenant_id = p_tenant and btrim(p.summary) <> '' and cardinality(p.services) > 0)),
      jsonb_build_object('key', 'ddq', 'title', 'Answer your customers'' onboarding requests', 'link', '/app/customers',
        'hint', 'Due-diligence questions and documents your customers asked for.',
        'done', exists (select 1 from gov.suppliers s where s.supplier_tenant_id = p_tenant)
                and not exists (select 1 from gov.onboarding_items o join gov.suppliers s on s.id = o.supplier_id
                                 where s.supplier_tenant_id = p_tenant and o.mandatory and o.status = 'open')),
      jsonb_build_object('key', 'first_delivery', 'title', 'Record your first work or service report', 'link', '/app/customers',
        'hint', 'Update a work item or upload a service report so your customer sees progress.',
        'done', exists (select 1 from gov.service_reports r join gov.engagements e on e.id = r.engagement_id join gov.suppliers s on s.id = e.supplier_id
                          where s.supplier_tenant_id = p_tenant and r.uploaded_side = 'supplier')
             or exists (select 1 from gov.work_items w join gov.engagements e on e.id = w.engagement_id join gov.suppliers s on s.id = e.supplier_id
                          where s.supplier_tenant_id = p_tenant and w.status <> 'planned'))
    );
  else
    steps := jsonb_build_array(
      jsonb_build_object('key', 'invite', 'title', 'Invite your colleagues', 'link', '/app/settings/people',
        'hint', 'Approvers, finance and contract managers each see what needs them.',
        'done', (select count(*) > 1 from gov.memberships m where m.tenant_id = p_tenant)
             or exists (select 1 from gov.invitations i where i.tenant_id = p_tenant)),
      jsonb_build_object('key', 'supplier', 'title', 'Add your first supplier', 'link', '/app/suppliers',
        'hint', 'Bring an existing supplier: name, contact and what they do for you.',
        'done', exists (select 1 from gov.suppliers s where s.tenant_id = p_tenant)),
      jsonb_build_object('key', 'contract', 'title', 'Import your first contract', 'link', '/app/contracts/import',
        'hint', 'Upload the signed contract; Collabov drafts the obligations, dates and service levels for you to confirm.',
        'done', exists (select 1 from gov.documents d where d.tenant_id = p_tenant)),
      jsonb_build_object('key', 'engagement', 'title', 'Confirm your first engagement', 'link', '/app/engagements',
        'hint', 'Check the scope, SOW lines and service levels, then start mobilisation.',
        'done', exists (select 1 from gov.engagements e where e.tenant_id = p_tenant and e.status in ('mobilising', 'active', 'closed')))
    );
  end if;
  return jsonb_build_object(
    'kind', coalesce(t.kind, 'customer'),
    'dismissed', t.checklist_dismissed_at is not null,
    'steps', steps,
    'done', (select count(*) from jsonb_array_elements(steps) s where (s ->> 'done')::boolean),
    'total', jsonb_array_length(steps));
end;
$$;

create function gov.dismiss_setup_checklist(p_tenant uuid, p_dismiss boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not gov.has_role(p_tenant, array['org_admin']::gov.member_role[]) then
    raise exception 'Only an org admin can hide the set-up checklist' using errcode = '42501';
  end if;
  update gov.tenants set checklist_dismissed_at = case when p_dismiss then now() end where id = p_tenant;
end;
$$;

-- -----------------------------------------------------------------------------
-- Onboarding emails
-- -----------------------------------------------------------------------------

create table gov.onboarding_emails (
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  step text not null,
  queued_at timestamptz not null default now(),
  primary key (tenant_id, user_id, step)
);
alter table gov.onboarding_emails enable row level security;
revoke all on gov.onboarding_emails from anon, authenticated;

-- The journey. A step is only sent within 3 days of its day, so
-- organisations created before this existed are not sent a backlog.
create function gov.onboarding_steps()
returns table (kind text, step text, day integer, subject text, body text, link text)
language sql immutable set search_path = '' as $$
  values
  ('customer', 'welcome', 0, 'Welcome to Collabov: your first week',
   E'Welcome to Collabov. Three things get you to your first engagement under control:\n\n1. Invite colleagues: approvers, finance and contract managers.\n2. Add your first supplier.\n3. Import its signed contract. Collabov drafts the obligations, key dates and service levels for you to confirm.\n\nYour set-up checklist is on your Collabov home page.', '/app'),
  ('customer', 'no_contract', 1, 'Upload your first contract',
   E'You have not uploaded a contract yet. Upload the signed contract for one supplier (PDF or Word). Collabov reads it and drafts the obligations, notice dates and service levels; nothing is final until you confirm it.', '/app/contracts/import'),
  ('customer', 'review_guide', 3, 'Guide: reviewing extracted items and confirming key dates',
   E'Each item Collabov finds in a contract shows the page and wording it came from. Accept, edit or reject it. Confirming key dates (renewal and notice) is what sets up your reminders, so start with those.', '/app/contracts/review'),
  ('customer', 'first_engagement', 7, 'Is your first engagement set up?',
   E'A week in, the teams that get most from Collabov have their first engagement confirmed: scope, SOW lines and service levels. If you have not got there yet, reply to support and we will run a 30-minute import session with you.\n\nFounder, Collabov', '/app/engagements'),
  ('customer', 'invite_suppliers', 14, 'Guide: inviting suppliers and requesting evidence',
   E'Invite your supplier to Collabov (free for them) so they can update work, upload service reports and send evidence for acceptance. You decide what they see, section by section.', '/app/suppliers'),
  ('customer', 'thirty_day', 30, 'Your 30-day review',
   E'You have been on Collabov for 30 days. We would like to book a short review: what is working, the metrics so far and the next engagements to add. Reply to support with a time that suits you.', '/app/help'),
  ('supplier', 'supplier_welcome', 0, 'Welcome to Collabov: what your customer will see',
   E'Your customer uses Collabov to run your engagement. They see: the scope and SOW you agreed, work items and their status, service reports and SLA results, and evidence you send for acceptance. They do not see your other customers or anything you keep private.\n\nTo get started: complete your profile, answer any onboarding requests, then update your first work item or upload a service report.', '/app')
$$;

create function gov.queue_onboarding_emails()
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  with due as (
    select t.id as tenant_id, m.user_id, u.email, s.step, s.subject, s.body, s.link
      from gov.tenants t
      join gov.onboarding_steps() s on s.kind = case when t.kind = 'supplier' then 'supplier' else 'customer' end
      join gov.memberships m on m.tenant_id = t.id and m.role = 'org_admin'
      join auth.users u on u.id = m.user_id
     where now() >= t.created_at + make_interval(days => s.day)
       and now() < t.created_at + make_interval(days => s.day + 3)
       and u.email is not null
       and coalesce((select p.onboarding_emails from gov.email_preferences p where p.user_id = m.user_id), true)
       and not exists (select 1 from gov.onboarding_emails o where o.tenant_id = t.id and o.user_id = m.user_id and o.step = s.step)
       -- Conditional steps: only if the thing has not been done.
       and (s.step <> 'no_contract' or not exists (select 1 from gov.documents d where d.tenant_id = t.id))
       and (s.step <> 'first_engagement' or not exists (select 1 from gov.engagements e where e.tenant_id = t.id and e.status in ('mobilising', 'active', 'closed')))
  ), marked as (
    insert into gov.onboarding_emails (tenant_id, user_id, step)
    select tenant_id, user_id, step from due
    on conflict do nothing
    returning tenant_id, user_id, step
  )
  insert into gov.email_outbox (tenant_id, to_email, subject, body, link)
  select d.tenant_id, d.email, d.subject,
         d.body || E'\n\nTo stop these set-up emails, switch them off under Email settings in Collabov. Security and approval emails still come.', d.link
    from due d join marked k using (tenant_id, user_id, step);
  get diagnostics n = row_count;
  return n;
end;
$$;

revoke all on function gov.my_email_preferences(), gov.set_email_preferences(boolean), gov.setup_checklist(uuid),
  gov.dismiss_setup_checklist(uuid, boolean), gov.onboarding_steps(), gov.queue_onboarding_emails() from public;
grant execute on function gov.my_email_preferences(), gov.set_email_preferences(boolean), gov.setup_checklist(uuid),
  gov.dismiss_setup_checklist(uuid, boolean) to authenticated;
grant execute on function gov.queue_onboarding_emails() to service_role;
