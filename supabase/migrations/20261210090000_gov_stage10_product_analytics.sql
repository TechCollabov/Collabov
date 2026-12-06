-- =============================================================================
-- Stage 10: product analytics (spec: "Product analytics and instrumentation").
--
-- Usage events measure the launch metrics and show where people get stuck.
-- Every event carries a pseudonymous user ID, tenant ID, role, side, timestamp
-- and screen. Never names, emails, document text, field values or comments:
-- event properties are limited to a fixed set of short, enumerated keys.
--
-- Most events are recorded by the database itself when the underlying record
-- changes, so they cannot be missed or forged by a browser. A few UI-only
-- events (help article opened, support contact opened, Improve area opened,
-- public page viewed) come from the app through gov.track_event().
-- Events are kept 24 months.
-- =============================================================================

-- Pseudonymous IDs: an HMAC of the user ID with a secret that never leaves the
-- database, so an event cannot be traced back without access to this table.
create table gov.analytics_secret (
  id boolean primary key default true check (id),
  secret bytea not null default extensions.gen_random_bytes(32)
);
insert into gov.analytics_secret default values;
alter table gov.analytics_secret enable row level security;
revoke all on gov.analytics_secret from public, anon, authenticated;

create function gov.pseudonym(p_id text)
returns text language sql stable security definer set search_path = '' as $$
  select case when p_id is null then null else
    left(encode(extensions.hmac(convert_to(p_id, 'UTF8'), (select secret from gov.analytics_secret), 'sha256'), 'hex'), 24) end;
$$;
revoke all on function gov.pseudonym(text) from public, anon, authenticated;

create table gov.product_events (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  event text not null,
  actor text,                        -- pseudonymous user (or visitor) ID
  tenant_id uuid,                    -- no foreign key: events outlive deleted tenants only until purge
  role text,
  side text not null check (side in ('customer', 'supplier', 'visitor', 'system')),
  screen text,
  props jsonb not null default '{}'
);
create index product_events_time on gov.product_events (occurred_at);
create index product_events_tenant on gov.product_events (tenant_id, event);
alter table gov.product_events enable row level security;
revoke all on gov.product_events from public, anon, authenticated;

-- The event list from the spec, plus evidence_accepted (the last funnel step)
-- and page_viewed (the public website, only with analytics consent).
create function gov.analytics_events()
returns text[] language sql immutable as $$
  select array[
    'tenant_created', 'user_invited', 'user_activated', 'sso_configured',
    'supplier_added_byov', 'invitation_sent', 'invitation_accepted', 'invitation_expired',
    'byoc_invite_sent', 'byoc_invite_accepted', 'byoc_invite_declined',
    'contract_uploaded', 'extraction_completed', 'extracted_field_edited', 'extracted_field_confirmed',
    'obligation_confirmed', 'key_date_confirmed',
    'sow_line_created', 'work_item_created', 'evidence_requested', 'evidence_submitted', 'evidence_accepted',
    'acceptance_decided', 'timesheet_submitted',
    'service_report_uploaded', 'sla_calculated', 'sla_breach_detected',
    'exception_raised', 'exception_resolved', 'approval_requested', 'approval_decided', 'governance_pack_generated',
    'ai_draft_generated', 'ai_draft_accepted', 'ai_draft_edited', 'ai_draft_rejected',
    'invoice_received', 'invoice_line_checked', 'invoice_exception_raised', 'credit_calculated',
    'change_request_decided', 'renewal_decided', 'review_published', 'improve_area_opened',
    'report_exported', 'help_article_opened', 'support_contact_opened',
    'page_viewed']::text[];
$$;

-- Only short enumerated values survive: no free text, ever.
create function gov.clean_event_props(p jsonb)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_object_agg(key, value), '{}') from jsonb_each(coalesce(p, '{}')) e
  where key in ('kind', 'source', 'status', 'result', 'outcome', 'format', 'skill', 'skill_version', 'decision',
                'action_type', 'date_type', 'role', 'article', 'step', 'count', 'plan')
    and (jsonb_typeof(value) in ('number', 'boolean')
         or (jsonb_typeof(value) = 'string' and length(value #>> '{}') <= 64 and (value #>> '{}') ~ '^[A-Za-z0-9_.:/-]*$'));
$$;

-- Screens are routes with IDs removed, e.g. /app/suppliers/:id.
create function gov.clean_screen(p text)
returns text language sql immutable as $$
  select nullif(left(regexp_replace(regexp_replace(split_part(split_part(coalesce(p, ''), '?', 1), '#', 1),
    '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}', ':id', 'g'),
    '[^A-Za-z0-9_/:-]', '', 'g'), 120), '');
$$;

-- Records one event. Never raises: analytics must not break the action it measures.
create function gov.emit_event(p_event text, p_tenant uuid, p_props jsonb default '{}', p_screen text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  k text;
begin
  if not (p_event = any (gov.analytics_events())) then
    return;
  end if;
  select kind::text into k from gov.tenants where id = p_tenant;
  insert into gov.product_events (event, actor, tenant_id, role, side, screen, props)
  values (p_event, gov.pseudonym(uid::text), p_tenant,
          (select m.role::text from gov.memberships m where m.tenant_id = p_tenant and m.user_id = uid order by m.role limit 1),
          case when uid is null and k is null then 'system' else coalesce(k, 'customer') end,
          gov.clean_screen(p_screen), gov.clean_event_props(p_props));
exception when others then
  null;
end;
$$;
revoke all on function gov.emit_event(text, uuid, jsonb, text) from public, anon, authenticated;

-- Generic row trigger: TG_ARGV[0] is the event, TG_ARGV[1] the column holding the
-- tenant (default tenant_id), the rest are columns copied into props.
create function gov.track_row()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  rec jsonb := to_jsonb(new);
  tcol text := coalesce(nullif(tg_argv[1], ''), 'tenant_id');
  props jsonb := '{}';
  i integer;
begin
  if tg_nargs > 2 then
    for i in 2 .. tg_nargs - 1 loop
      props := props || jsonb_build_object(tg_argv[i], rec -> tg_argv[i]);
    end loop;
  end if;
  perform gov.emit_event(tg_argv[0], (rec ->> tcol)::uuid, props);
  return new;
exception when others then
  return new;
end;
$$;

-- Workspace
create trigger ev_tenant_created after insert on gov.tenants for each row execute function gov.track_row('tenant_created', 'id', 'kind');
create trigger ev_user_invited after insert on gov.invitations for each row execute function gov.track_row('user_invited', '', 'role');
create trigger ev_user_activated after update of accepted_at on gov.invitations for each row
  when (old.accepted_at is null and new.accepted_at is not null) execute function gov.track_row('user_activated', '', 'role');
create trigger ev_sso_configured after update of status on gov.connectors for each row
  when (new.kind in ('entra_id', 'okta') and new.status = 'active' and old.status is distinct from 'active')
  execute function gov.track_row('sso_configured', '', 'kind');

-- Suppliers
create trigger ev_supplier_added_byov after insert on gov.suppliers for each row
  when (new.relationship_since is not null) execute function gov.track_row('supplier_added_byov', '', 'source');
create trigger ev_invitation_sent after insert or update of status on gov.supplier_invitations for each row
  when (new.status = 'sent') execute function gov.track_row('invitation_sent');
create trigger ev_invitation_accepted after update of status on gov.supplier_invitations for each row
  when (new.status = 'accepted' and old.status <> 'accepted') execute function gov.track_row('invitation_accepted');
create trigger ev_invitation_expired after update of status on gov.supplier_invitations for each row
  when (new.status = 'expired' and old.status <> 'expired') execute function gov.track_row('invitation_expired');
create trigger ev_byoc_sent after insert or update of status on gov.byoc_invitations for each row
  when (new.status = 'sent') execute function gov.track_row('byoc_invite_sent', 'supplier_tenant_id');
create trigger ev_byoc_accepted after update of status on gov.byoc_invitations for each row
  when (new.status = 'accepted' and old.status <> 'accepted') execute function gov.track_row('byoc_invite_accepted', 'supplier_tenant_id');
create trigger ev_byoc_declined after update of status on gov.byoc_invitations for each row
  when (new.status = 'declined' and old.status <> 'declined') execute function gov.track_row('byoc_invite_declined', 'supplier_tenant_id');

-- Contracts
create trigger ev_contract_uploaded after insert on gov.documents for each row execute function gov.track_row('contract_uploaded', '', 'source');
create trigger ev_extraction_completed after update of extraction_status on gov.documents for each row
  when (new.extraction_status in ('ready_for_review', 'manual') and old.extraction_status not in ('ready_for_review', 'manual'))
  execute function gov.track_row('extraction_completed', '', 'extraction_status');
create trigger ev_field_edited after update on gov.extracted_items for each row
  when ((old.value_text, old.key_date, old.notice_days, old.notice_months, old.label)
        is distinct from (new.value_text, new.key_date, new.notice_days, new.notice_months, new.label))
  execute function gov.track_row('extracted_field_edited', '', 'kind', 'source');
create trigger ev_field_confirmed after update of status on gov.extracted_items for each row
  when (new.status = 'confirmed' and old.status <> 'confirmed') execute function gov.track_row('extracted_field_confirmed', '', 'kind', 'source', 'date_type');
create trigger ev_obligation_confirmed after update of status on gov.extracted_items for each row
  when (new.status = 'confirmed' and old.status <> 'confirmed' and new.kind = 'obligation') execute function gov.track_row('obligation_confirmed', '', 'source');
create trigger ev_key_date_confirmed after update of status on gov.extracted_items for each row
  when (new.status = 'confirmed' and old.status <> 'confirmed' and new.kind = 'key_date') execute function gov.track_row('key_date_confirmed', '', 'source', 'date_type');

-- Delivery
create trigger ev_sow_line_created after insert on gov.sow_lines for each row execute function gov.track_row('sow_line_created', '', 'source');
create trigger ev_work_item_created after insert on gov.work_items for each row execute function gov.track_row('work_item_created');
create trigger ev_evidence_requested after insert on gov.evidence_requests for each row execute function gov.track_row('evidence_requested');
create trigger ev_evidence_submitted after insert on gov.evidence for each row execute function gov.track_row('evidence_submitted', '', 'source');
create trigger ev_evidence_accepted after update of review_status on gov.evidence for each row
  when (new.review_status = 'accepted' and old.review_status <> 'accepted') execute function gov.track_row('evidence_accepted', '', 'source');
create trigger ev_acceptance_decided after update of status on gov.acceptance_submissions for each row
  when (old.status = 'submitted' and new.status in ('accepted', 'conditionally_accepted', 'rejected', 'deemed'))
  execute function gov.track_row('acceptance_decided', '', 'status');
create trigger ev_timesheet_submitted after insert or update of status on gov.timesheets for each row
  when (new.status = 'submitted') execute function gov.track_row('timesheet_submitted');

-- Service levels
create trigger ev_service_report_uploaded after insert on gov.service_reports for each row execute function gov.track_row('service_report_uploaded');
create trigger ev_sla_calculated after insert or update of outcome on gov.sla_measurements for each row
  execute function gov.track_row('sla_calculated', '', 'outcome');
create trigger ev_sla_breach after insert or update of outcome on gov.sla_measurements for each row
  when (new.outcome = 'breached') execute function gov.track_row('sla_breach_detected');

-- Control
create trigger ev_exception_raised after insert on gov.exceptions for each row execute function gov.track_row('exception_raised', '', 'kind');
create trigger ev_exception_resolved after update of status on gov.exceptions for each row
  when (new.status in ('resolved', 'closed', 'waived') and old.status not in ('resolved', 'closed', 'waived'))
  execute function gov.track_row('exception_resolved', '', 'kind', 'status');
create trigger ev_approval_requested after insert on gov.approval_requests for each row execute function gov.track_row('approval_requested', '', 'action_type');
create trigger ev_approval_decided after update of status on gov.approval_requests for each row
  when (old.status = 'pending' and new.status <> 'pending') execute function gov.track_row('approval_decided', '', 'action_type', 'status');
create trigger ev_pack_generated after update of pack_status on gov.governance_meetings for each row
  when (old.pack_status = 'not_started' and new.pack_status <> 'not_started') execute function gov.track_row('governance_pack_generated', '', 'kind');

-- AI
create trigger ev_ai_generated after insert or update of status on gov.ai_runs for each row
  when (new.status = 'succeeded') execute function gov.track_row('ai_draft_generated', '', 'skill', 'skill_version');
create trigger ev_ai_accepted after update of human_decision on gov.ai_runs for each row
  when (new.human_decision = 'accepted' and old.human_decision is distinct from 'accepted') execute function gov.track_row('ai_draft_accepted', '', 'skill', 'skill_version');
create trigger ev_ai_edited after update of human_decision on gov.ai_runs for each row
  when (new.human_decision = 'edited' and old.human_decision is distinct from 'edited') execute function gov.track_row('ai_draft_edited', '', 'skill', 'skill_version');
create trigger ev_ai_rejected after update of human_decision on gov.ai_runs for each row
  when (new.human_decision = 'rejected' and old.human_decision is distinct from 'rejected') execute function gov.track_row('ai_draft_rejected', '', 'skill', 'skill_version');

-- Phase 2
create trigger ev_invoice_received after insert on gov.invoices for each row execute function gov.track_row('invoice_received', '', 'source');
create trigger ev_invoice_line_checked after insert or update of result on gov.invoice_lines for each row
  when (new.result is not null) execute function gov.track_row('invoice_line_checked', '', 'result');
create trigger ev_invoice_exception after insert or update of result on gov.invoice_lines for each row
  when (new.result = 'exception') execute function gov.track_row('invoice_exception_raised');
create trigger ev_credit_calculated after insert on gov.credit_claims for each row execute function gov.track_row('credit_calculated');
create trigger ev_change_decided after update of status on gov.change_requests for each row
  when (new.status in ('approved', 'rejected') and old.status not in ('approved', 'rejected')) execute function gov.track_row('change_request_decided', '', 'status');
create trigger ev_renewal_decided after update of status on gov.renewals for each row
  when (new.status = 'decided' and old.status <> 'decided') execute function gov.track_row('renewal_decided', '', 'decision');
create trigger ev_review_published after update of status on gov.supplier_reviews for each row
  when (new.status = 'published' and old.status <> 'published') execute function gov.track_row('review_published');

-- General
create trigger ev_report_exported after insert on gov.exports for each row execute function gov.track_row('report_exported', '', 'format');

-- -----------------------------------------------------------------------------
-- Events only the app can see. Signed-in users record them for a workspace they
-- belong to; anyone may record a public page view, which the website sends only
-- after the visitor has agreed to analytics cookies.
-- -----------------------------------------------------------------------------
create function gov.track_event(p_event text, p_tenant uuid default null, p_screen text default null,
                                p_props jsonb default '{}', p_visitor text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_event = 'page_viewed' then
    if auth.uid() is not null or p_visitor is null or length(p_visitor) > 64 then
      return;
    end if;
    insert into gov.product_events (event, actor, side, screen, props)
    values ('page_viewed', gov.pseudonym('visitor:' || p_visitor), 'visitor', gov.clean_screen(p_screen), '{}');
    return;
  end if;
  if auth.uid() is null or not (p_event = any (array['help_article_opened', 'support_contact_opened', 'improve_area_opened'])) then
    return;
  end if;
  if p_tenant is not null and not gov.is_member(p_tenant) then
    return;
  end if;
  perform gov.emit_event(p_event, p_tenant, p_props, p_screen);
end;
$$;
revoke all on function gov.track_event(text, uuid, text, jsonb, text) from public;
grant execute on function gov.track_event(text, uuid, text, jsonb, text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Launch-metric dashboard for Collabov staff: weekly counts per event and the
-- activation funnel (sign-up → first contract imported → first obligation
-- confirmed → first supplier invited → first evidence accepted).
-- -----------------------------------------------------------------------------
create function gov.product_metrics(p_weeks integer default 12)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  since timestamptz := date_trunc('week', now()) - make_interval(weeks => greatest(1, least(p_weeks, 104)) - 1);
begin
  if not gov.is_platform_admin() then
    raise exception 'Collabov staff only' using errcode = 'insufficient_privilege';
  end if;
  return jsonb_build_object(
    'since', since,
    'weekly', coalesce((select jsonb_agg(w order by w.week, w.event) from (
        select date_trunc('week', occurred_at)::date as week, event, count(*) as n, count(distinct tenant_id) as tenants
        from gov.product_events where occurred_at >= since group by 1, 2) w), '[]'),
    'totals', coalesce((select jsonb_object_agg(event, n) from (
        select event, count(*) n from gov.product_events where occurred_at >= since group by 1) t), '{}'),
    'funnel', (select jsonb_build_array(
        jsonb_build_object('step', 'Signed up', 'tenants', count(*) filter (where s1)),
        jsonb_build_object('step', 'First contract imported', 'tenants', count(*) filter (where s1 and s2)),
        jsonb_build_object('step', 'First obligation confirmed', 'tenants', count(*) filter (where s1 and s2 and s3)),
        jsonb_build_object('step', 'First supplier invited', 'tenants', count(*) filter (where s1 and s2 and s3 and s4)),
        jsonb_build_object('step', 'First evidence accepted', 'tenants', count(*) filter (where s1 and s2 and s3 and s4 and s5)))
      from (select tenant_id,
                   bool_or(event = 'tenant_created') s1, bool_or(event = 'contract_uploaded') s2,
                   bool_or(event = 'obligation_confirmed') s3, bool_or(event = 'invitation_sent') s4,
                   bool_or(event = 'evidence_accepted') s5
            from gov.product_events where side = 'customer' and tenant_id is not null and occurred_at >= since
            group by tenant_id) f),
    'active_tenants', (select count(distinct tenant_id) from gov.product_events where occurred_at >= now() - interval '28 days' and tenant_id is not null),
    'visitors', (select count(distinct actor) from gov.product_events where event = 'page_viewed' and occurred_at >= since));
end;
$$;
revoke all on function gov.product_metrics(integer) from public, anon;
grant execute on function gov.product_metrics(integer) to authenticated;

-- Events are kept 24 months.
create function gov.purge_product_events(p_today date default current_date)
returns jsonb language sql security definer set search_path = '' as $$
  with d as (delete from gov.product_events where occurred_at < (p_today - interval '24 months') returning 1)
  select jsonb_build_object('product_events_purged', (select count(*) from d));
$$;
revoke all on function gov.purge_product_events(date) from public, anon, authenticated;

create or replace function gov.run_daily_all(p_today date default current_date)
returns jsonb language sql security definer set search_path = '' as $$
  select gov.run_daily(p_today) || gov.run_daily_suppliers(p_today) || gov.run_daily_invitations(p_today)
         || gov.run_daily_delivery(p_today) || gov.run_daily_stage7(p_today) || gov.run_daily_reports(p_today)
         || gov.run_daily_billing(p_today) || gov.run_daily_privacy(p_today) || gov.run_daily_stage8(p_today)
         || gov.run_daily_stage9(p_today) || gov.purge_product_events(p_today);
$$;
