-- Stage 7a: demand intake (P1.4), Decision Compass (P1.5), command centre
-- (P1.18), AI orchestration controls (P1.19) and the connector framework
-- (P1.20).
--
-- Conventions as before: status changes go through SECURITY DEFINER
-- functions that set gov.deciding; every table is audited and guarded by RLS.

-- -----------------------------------------------------------------------------
-- Tenant settings used by this stage
-- -----------------------------------------------------------------------------

alter table gov.tenants
  add column ai_summary_enabled boolean not null default false,       -- M00-R07: off by default
  add column ai_budget_tokens bigint not null default 2000000;          -- per calendar month

-- Engagements carry the demand they came from and its category, so a new
-- demand can warn about an active engagement in the same area (M02-R03).
alter table gov.engagements
  add column category text,
  add column business_unit text;

-- -----------------------------------------------------------------------------
-- P1.4 Demand intake
-- -----------------------------------------------------------------------------

create sequence gov.demand_seq;

create function gov.demand_categories()
returns text[] language sql immutable set search_path = '' as $$
  select array['managed_it_services', 'cloud_infrastructure', 'application_development', 'it_support',
               'cybersecurity', 'data_analytics', 'software_licensing', 'it_consulting',
               'staff_augmentation', 'network_telecoms']::text[];
$$;

create table gov.demands (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  ref text,
  title text not null default '' check (length(title) <= 200),
  business_unit text,
  need_by date,
  category text check (category is null or category = any (gov.demand_categories())),
  description text not null default '',
  budget_mode text not null default 'unknown' check (budget_mode in ('fixed', 'range', 'unknown')),
  budget_min numeric(14, 2) check (budget_min is null or budget_min >= 0),
  budget_max numeric(14, 2) check (budget_max is null or budget_max >= 0),
  budget_cap numeric(14, 2) check (budget_cap is null or budget_cap >= 0),   -- M02-R06: needed only before award
  currency text not null default 'GBP',
  status text not null default 'draft' check (status in ('draft', 'submitted', 'open', 'rejected', 'closed')),
  budget_approved boolean not null default false,
  approval_request_id uuid references gov.approval_requests (id) on delete set null,
  route text check (route in ('compass', 'discovery', 'byov', 'rfx')),
  route_note text,
  decision_note text,
  conversation jsonb not null default '[]'::jsonb,
  draft_expires_on date not null default (current_date + 30),
  engagement_id uuid references gov.engagements (id) on delete set null,
  requested_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  submitted_at timestamptz,
  check (budget_mode <> 'range' or budget_min is null or budget_max is null or budget_max >= budget_min)
);
create index demands_tenant on gov.demands (tenant_id, status);
alter table gov.engagements add column demand_id uuid references gov.demands (id) on delete set null;

create table gov.demand_requirements (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  demand_id uuid not null references gov.demands (id) on delete cascade,
  kind text not null check (kind in ('functional', 'service_level', 'location', 'security', 'commercial')),
  text text not null check (length(btrim(text)) between 2 and 1000),
  hard boolean not null default false,
  source text not null default 'user_stated' check (source in ('user_stated', 'ai_inferred')),
  confirmed boolean not null default false,
  confirmed_by uuid references auth.users (id),
  created_at timestamptz not null default now()
);
create index demand_requirements_demand on gov.demand_requirements (demand_id);

-- The amount the DoA routes on (M02-R04): the cap once set, else the upper
-- bound of the budget; none while the budget is not known.
create function gov.demand_amount(d gov.demands)
returns numeric language sql immutable set search_path = '' as $$
  select coalesce(d.budget_cap, case d.budget_mode when 'fixed' then coalesce(d.budget_max, d.budget_min)
                                                  when 'range' then d.budget_max end);
$$;

create function gov.demand_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    new.ref := coalesce(new.ref, 'DM-' || lpad(nextval('gov.demand_seq')::text, 4, '0'));
    if new.status <> 'draft' and not deciding then
      raise exception 'A demand starts as a draft' using errcode = 'check_violation';
    end if;
  else
    if not deciding then
      if new.status is distinct from old.status or new.budget_approved is distinct from old.budget_approved
         or new.approval_request_id is distinct from old.approval_request_id or new.route is distinct from old.route then
        raise exception 'Use the demand actions to change its status or route' using errcode = 'insufficient_privilege';
      end if;
      if old.status in ('rejected', 'closed') then
        raise exception 'This demand is %', old.status using errcode = 'check_violation';
      end if;
      -- A budget change after submission voids the approval (M28-R02 applies).
      if old.status in ('submitted', 'open') and (gov.demand_amount(new) is distinct from gov.demand_amount(old)) and old.approval_request_id is not null then
        perform set_config('gov.deciding', 'on', true);
        update gov.approval_requests set amount = gov.demand_amount(new), payload = payload || jsonb_build_object('amount', gov.demand_amount(new))
         where id = old.approval_request_id and status in ('pending', 'approved');
        perform set_config('gov.deciding', 'off', true);
        new.budget_approved := false;
        new.approval_request_id := null;
        new.status := 'draft';           -- resubmit: the new amount routes again
      end if;
    end if;
    new.updated_at := now();
    if new.status = 'draft' then
      new.draft_expires_on := gov.today() + 30;    -- resuming a draft keeps it another 30 days
    end if;
  end if;
  if new.budget_mode = 'fixed' and new.budget_max is null then
    new.budget_max := new.budget_min;
  end if;
  if new.budget_mode = 'unknown' then
    new.budget_min := null;
    new.budget_max := null;
  end if;
  return new;
end;
$$;
create trigger demands_rules before insert or update on gov.demands for each row execute function gov.demand_rules();

create function gov.demand_requirement_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from gov.demands d where d.id = new.demand_id and d.tenant_id = new.tenant_id) then
    raise exception 'Demand belongs to another organisation' using errcode = 'foreign_key_violation';
  end if;
  if tg_op = 'INSERT' and new.source = 'user_stated' then
    new.confirmed := true;
  end if;
  if tg_op = 'UPDATE' and new.text is distinct from old.text and old.source = 'ai_inferred' then
    -- Editing an AI-drafted requirement makes it the user's own words.
    new.source := 'user_stated';
    new.confirmed := true;
    new.confirmed_by := auth.uid();
  end if;
  if tg_op = 'UPDATE' and new.confirmed and not old.confirmed then
    new.confirmed_by := auth.uid();
  end if;
  return new;
end;
$$;
create trigger demand_requirements_rules before insert or update on gov.demand_requirements
  for each row execute function gov.demand_requirement_rules();

-- What is still missing, and which next step each gap blocks.
create function gov.demand_gaps(p_demand uuid)
returns table (field text, blocks text)
language sql stable security definer set search_path = '' as $$
  select g.field, g.blocks from gov.demands d, lateral (values
    ('title', 'submit', length(btrim(d.title)) < 3),
    ('business_unit', 'submit', coalesce(btrim(d.business_unit), '') = ''),
    ('need_by', 'submit', d.need_by is null),
    ('category', 'submit', d.category is null),
    ('budget', 'budget approval', gov.demand_amount(d) is null),
    ('budget_cap', 'award or commitment', d.budget_cap is null),
    ('requirements', 'supplier discovery', not exists (select 1 from gov.demand_requirements r where r.demand_id = d.id)),
    ('ai_requirements_unconfirmed', 'sending a brief to suppliers',
       exists (select 1 from gov.demand_requirements r where r.demand_id = d.id and not r.confirmed))
  ) as g(field, blocks, missing)
  where d.id = p_demand and gov.is_member(d.tenant_id) and g.missing;
$$;

-- M02-R03: open demands or active engagements in the same category and unit.
create function gov.demand_duplicates(p_demand uuid)
returns table (kind text, id uuid, ref text, title text, owner uuid)
language sql stable security definer set search_path = '' as $$
  select 'demand', o.id, o.ref, o.title, o.requested_by
    from gov.demands d join gov.demands o on o.tenant_id = d.tenant_id and o.id <> d.id
     and o.category = d.category and lower(btrim(o.business_unit)) = lower(btrim(d.business_unit))
     and o.status in ('draft', 'submitted', 'open')
   where d.id = p_demand and gov.is_member(d.tenant_id) and d.category is not null
  union all
  select 'engagement', e.id, e.ref, e.title, e.owner_user
    from gov.demands d join gov.engagements e on e.tenant_id = d.tenant_id
     and e.category = d.category and lower(btrim(e.business_unit)) = lower(btrim(d.business_unit))
     and e.status in ('mobilising', 'active')
   where d.id = p_demand and gov.is_member(d.tenant_id) and d.category is not null;
$$;

-- Submit: required fields checked; a known budget goes to approval by DoA on
-- its upper bound (or cap); an unknown budget opens the demand so it can go
-- on to the compass, discovery or BYOV without approval (M02-R06).
create function gov.submit_demand(p_demand uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare
  d gov.demands;
  amt numeric;
  req uuid;
  missing text;
begin
  select * into d from gov.demands where id = p_demand for update;
  if not found or not gov.is_member(d.tenant_id) then
    raise exception 'Demand not found' using errcode = 'no_data_found';
  end if;
  if d.requested_by <> auth.uid() and not gov.has_role(d.tenant_id, array['org_admin', 'vendor_lead', 'procurement']::gov.member_role[]) then
    raise exception 'Only the requester can submit this demand' using errcode = 'insufficient_privilege';
  end if;
  if d.status <> 'draft' then
    raise exception 'This demand has already been submitted' using errcode = 'check_violation';
  end if;
  select string_agg(field, ', ') into missing from gov.demand_gaps(p_demand) where blocks = 'submit';
  if missing is not null then
    raise exception 'Complete these before submitting: %', missing using errcode = 'check_violation';
  end if;
  amt := gov.demand_amount(d);
  perform set_config('gov.deciding', 'on', true);
  if amt is null then
    update gov.demands set status = 'open', submitted_at = now() where id = p_demand;
    perform set_config('gov.deciding', 'off', true);
    return 'open';
  end if;
  insert into gov.approval_requests (tenant_id, action_type, title, payload, amount, requested_by, entity, entity_id)
  values (d.tenant_id, 'demand_budget', 'Budget for ' || d.ref || ': ' || d.title,
          jsonb_build_object('demand', d.ref || ' ' || d.title, 'business_unit', d.business_unit, 'category', d.category,
                             'need_by', d.need_by, 'budget', case d.budget_mode when 'range' then d.budget_min || '–' || d.budget_max else amt::text end,
                             'amount', amt, 'currency', d.currency),
          amt, auth.uid(), 'demand', d.id)
  returning id into req;
  update gov.demands set status = 'submitted', submitted_at = now(), approval_request_id = req where id = p_demand;
  perform set_config('gov.deciding', 'off', true);
  return 'submitted';
end;
$$;

-- M02-R05: the route is a person's choice. Compass, discovery and BYOV need no
-- budget approval; RFx is Phase 2.
create function gov.route_demand(p_demand uuid, p_route text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d gov.demands;
begin
  select * into d from gov.demands where id = p_demand for update;
  if not found or not gov.is_member(d.tenant_id) then
    raise exception 'Demand not found' using errcode = 'no_data_found';
  end if;
  if p_route not in ('compass', 'discovery', 'byov') then
    raise exception 'That route is not available yet' using errcode = 'invalid_parameter_value';
  end if;
  if d.status in ('rejected', 'closed') then
    raise exception 'This demand is %', d.status using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.demands set route = p_route, route_note = nullif(btrim(coalesce(p_note, '')), '') where id = p_demand;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

create function gov.close_demand(p_demand uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  d gov.demands;
begin
  select * into d from gov.demands where id = p_demand for update;
  if not found or not gov.is_member(d.tenant_id) then
    raise exception 'Demand not found' using errcode = 'no_data_found';
  end if;
  if d.requested_by <> auth.uid() and not gov.has_role(d.tenant_id, array['org_admin', 'vendor_lead']::gov.member_role[]) then
    raise exception 'Only the requester or a vendor lead can close this demand' using errcode = 'insufficient_privilege';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.demands set status = 'closed', decision_note = nullif(btrim(coalesce(p_note, '')), '') where id = p_demand;
  if d.approval_request_id is not null then
    update gov.approval_requests set status = 'withdrawn' where id = d.approval_request_id and status = 'pending';
  end if;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

-- -----------------------------------------------------------------------------
-- P1.5 Decision Compass
-- -----------------------------------------------------------------------------

-- Question set v1: twelve questions, each answer adds points to each option.
-- Score = 50 + half the points, rounded and clamped to 0..100. Pure function of the
-- answers (M03-R01).
create function gov.compass_questions()
returns jsonb language sql immutable set search_path = '' as $$
  select '{
    "outcome_clarity":      {"clear": {"project_outsourcing": 12, "managed_service": 6, "staff_augmentation": -4},
                             "partial": {"dedicated_team": 6, "staff_augmentation": 4},
                             "unclear": {"staff_augmentation": 8, "dedicated_team": 6, "in_house": 4, "project_outsourcing": -12}},
    "duration":             {"lt3m": {"staff_augmentation": 10, "project_outsourcing": 6, "dedicated_team": -8, "managed_service": -10, "in_house": -10},
                             "3to12m": {"project_outsourcing": 8, "dedicated_team": 6, "staff_augmentation": 4},
                             "gt12m": {"dedicated_team": 8, "managed_service": 6, "in_house": 4, "staff_augmentation": -4},
                             "ongoing": {"managed_service": 14, "in_house": 8, "dedicated_team": 4, "project_outsourcing": -12}},
    "internal_skills":      {"none": {"managed_service": 10, "project_outsourcing": 8, "in_house": -14, "staff_augmentation": -6},
                             "some": {"staff_augmentation": 6, "dedicated_team": 4},
                             "strong": {"in_house": 10, "staff_augmentation": 8, "managed_service": -4}},
    "management_capacity":  {"low": {"managed_service": 12, "project_outsourcing": 8, "staff_augmentation": -10, "in_house": -8},
                             "medium": {"dedicated_team": 6, "project_outsourcing": 2},
                             "high": {"staff_augmentation": 10, "in_house": 8, "dedicated_team": 4}},
    "control_need":         {"low": {"managed_service": 10, "project_outsourcing": 6, "in_house": -4},
                             "medium": {"dedicated_team": 6},
                             "high": {"in_house": 12, "staff_augmentation": 8, "managed_service": -8, "project_outsourcing": -6}},
    "scope_stability":      {"fixed": {"project_outsourcing": 12, "managed_service": 4},
                             "evolving": {"dedicated_team": 10, "staff_augmentation": 6, "project_outsourcing": -8},
                             "unknown": {"staff_augmentation": 6, "in_house": 4, "project_outsourcing": -10}},
    "volume":               {"small": {"staff_augmentation": 10, "in_house": 4, "dedicated_team": -8},
                             "medium": {"dedicated_team": 8, "project_outsourcing": 4},
                             "large": {"managed_service": 10, "dedicated_team": 8, "staff_augmentation": -6}},
    "strategic":            {"core": {"in_house": 14, "dedicated_team": 4, "managed_service": -8},
                             "supporting": {"dedicated_team": 4, "staff_augmentation": 2},
                             "commodity": {"managed_service": 12, "project_outsourcing": 4, "in_house": -10}},
    "budget_model":         {"fixed_price": {"project_outsourcing": 10, "managed_service": 6, "staff_augmentation": -6},
                             "time_materials": {"staff_augmentation": 8, "dedicated_team": 6, "project_outsourcing": -6},
                             "either": {}},
    "urgency":              {"asap": {"staff_augmentation": 10, "managed_service": 2, "in_house": -12},
                             "months": {"project_outsourcing": 4, "dedicated_team": 4},
                             "flexible": {"in_house": 6}},
    "knowledge_retention":  {"critical": {"in_house": 12, "dedicated_team": 4, "project_outsourcing": -6},
                             "useful": {"dedicated_team": 4, "staff_augmentation": 2},
                             "not_needed": {"managed_service": 6, "project_outsourcing": 6, "in_house": -6}},
    "hiring_ability":       {"hard": {"managed_service": 8, "staff_augmentation": 6, "in_house": -14},
                             "possible": {"dedicated_team": 2},
                             "easy": {"in_house": 12, "staff_augmentation": -2}}
  }'::jsonb;
$$;

create function gov.compass_options()
returns text[] language sql immutable set search_path = '' as $$
  select array['in_house', 'staff_augmentation', 'dedicated_team', 'managed_service', 'project_outsourcing']::text[];
$$;

-- Returns {"complete":bool,"missing":[...],"scores":{option:score},"ranking":[...],
--          "close_call":bool,"drivers":{option:[question,...]}}.
create function gov.compass_score(p_answers jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare
  qs jsonb := gov.compass_questions();
  q text;
  a text;
  opt text;
  pts integer;
  missing text[] := '{}';
  scores jsonb := '{}';
  drivers jsonb := '{}';
  ranking text[];
  s1 integer;
  s2 integer;
begin
  for q in select jsonb_object_keys(qs) order by 1 loop
    a := p_answers ->> q;
    if a is null or not (qs -> q) ? a then
      missing := missing || q;
    end if;
  end loop;
  if cardinality(missing) > 0 then
    return jsonb_build_object('complete', false, 'missing', to_jsonb(missing));
  end if;
  foreach opt in array gov.compass_options() loop
    pts := 0;
    for q in select jsonb_object_keys(qs) order by 1 loop
      pts := pts + coalesce((qs -> q -> (p_answers ->> q) ->> opt)::integer, 0);
    end loop;
    scores := scores || jsonb_build_object(opt, greatest(0, least(100, round(50 + pts / 2.0)::integer)));
    drivers := drivers || jsonb_build_object(opt, coalesce((
      select jsonb_agg(k order by abs((qs -> k -> (p_answers ->> k) ->> opt)::integer) desc, k)
        from (select k from jsonb_object_keys(qs) k
               where coalesce((qs -> k -> (p_answers ->> k) ->> opt)::integer, 0) <> 0
               order by abs((qs -> k -> (p_answers ->> k) ->> opt)::integer) desc, k limit 3) z), '[]'::jsonb));
  end loop;
  select array_agg(key order by value::integer desc, key) into ranking from jsonb_each_text(scores);
  s1 := (scores ->> ranking[1])::integer;
  s2 := (scores ->> ranking[2])::integer;
  return jsonb_build_object('complete', true, 'missing', '[]'::jsonb, 'scores', scores, 'ranking', to_jsonb(ranking),
                            'close_call', s1 - s2 <= 5, 'drivers', drivers);
end;
$$;

create table gov.compass_results (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid references gov.tenants (id) on delete cascade,     -- null while anonymous (public mode)
  demand_id uuid references gov.demands (id) on delete set null,
  anon_token text unique,                                           -- the claim key for public mode
  question_set text not null default 'v1',
  answers jsonb not null,
  result jsonb not null,
  previous_id uuid references gov.compass_results (id) on delete set null,
  explanation text,
  explanation_source text check (explanation_source in ('ai', 'template')),
  decision text check (decision is null or decision = any (gov.compass_options())),
  rationale text,
  decided_by uuid references auth.users (id),
  decided_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  check (tenant_id is not null or (anon_token is not null and expires_at is not null))
);
create index compass_results_tenant on gov.compass_results (tenant_id, created_at desc);
create index compass_results_demand on gov.compass_results (demand_id);

-- Score and keep a result. Anonymous callers get a token valid for 30 days
-- (M03-R03). Changing an answer creates a new version; both are kept.
create function gov.save_compass(p_answers jsonb, p_tenant uuid default null, p_demand uuid default null,
                                 p_previous uuid default null)
returns table (id uuid, token text, result jsonb)
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb := gov.compass_score(coalesce(p_answers, '{}'));
  tok text;
  new_id uuid;
  prev gov.compass_results;
begin
  if p_tenant is not null and not gov.is_member(p_tenant) then
    raise exception 'Not a member of this organisation' using errcode = 'insufficient_privilege';
  end if;
  if p_demand is not null and not exists (select 1 from gov.demands d where d.id = p_demand and d.tenant_id = p_tenant) then
    raise exception 'Demand not found' using errcode = 'no_data_found';
  end if;
  if p_previous is not null then
    select * into prev from gov.compass_results c where c.id = p_previous;
    if not found or (prev.tenant_id is not null and prev.tenant_id is distinct from p_tenant) then
      raise exception 'Result not found' using errcode = 'no_data_found';
    end if;
  end if;
  if p_tenant is null then
    tok := encode(extensions.gen_random_bytes(18), 'hex');
  end if;
  insert into gov.compass_results (tenant_id, demand_id, anon_token, answers, result, previous_id, created_by, expires_at)
  values (p_tenant, p_demand, tok, p_answers, r, p_previous, auth.uid(), case when p_tenant is null then now() + interval '30 days' end)
  returning compass_results.id into new_id;
  return query select new_id, tok, r;
end;
$$;

-- Read an anonymous result by its token (public mode).
create function gov.compass_by_token(p_token text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', c.id, 'answers', c.answers, 'result', c.result, 'explanation', c.explanation, 'created_at', c.created_at)
    from gov.compass_results c where c.anon_token = p_token and c.tenant_id is null and c.expires_at > now();
$$;

-- On sign-up the anonymous result moves into the organisation.
create function gov.claim_compass(p_token text, p_tenant uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  rid uuid;
begin
  if not gov.is_member(p_tenant) then
    raise exception 'Not a member of this organisation' using errcode = 'insufficient_privilege';
  end if;
  update gov.compass_results set tenant_id = p_tenant, anon_token = null, expires_at = null, created_by = coalesce(created_by, auth.uid())
   where anon_token = p_token and tenant_id is null and expires_at > now()
  returning id into rid;
  if rid is null then
    raise exception 'That result has expired or was already saved' using errcode = 'no_data_found';
  end if;
  return rid;
end;
$$;

-- The explanation is checked before it is kept: every number in it that
-- looks like a score must be one of the calculated scores (M03-R02).
create function gov.set_compass_explanation(p_result uuid, p_text text, p_source text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  c gov.compass_results;
  n text;
  allowed text[];
begin
  select * into c from gov.compass_results where id = p_result;
  if not found or (c.tenant_id is not null and not gov.is_member(c.tenant_id)) then
    raise exception 'Result not found' using errcode = 'no_data_found';
  end if;
  if not coalesce((c.result ->> 'complete')::boolean, false) then
    raise exception 'No scores to explain' using errcode = 'check_violation';
  end if;
  select array_agg(value) into allowed from jsonb_each_text(c.result -> 'scores');
  for n in select (regexp_matches(p_text, '(?<![\d.£$,])(\d{1,3})(?![\d.,%])', 'g'))[1] loop
    if n::integer > 12 and n::integer <= 100 and n::integer <> 30 and not n = any (allowed) then
      return false;   -- a figure that is not a calculated score: rejected
    end if;
  end loop;
  update gov.compass_results set explanation = p_text, explanation_source = p_source where id = p_result;
  return true;
end;
$$;

-- M03-R04: the decision record.
create function gov.decide_compass(p_result uuid, p_option text, p_rationale text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c gov.compass_results;
begin
  select * into c from gov.compass_results where id = p_result for update;
  if not found or c.tenant_id is null or not gov.is_member(c.tenant_id) then
    raise exception 'Save the result to your organisation first' using errcode = 'no_data_found';
  end if;
  if not (p_option = any (gov.compass_options())) then
    raise exception 'Unknown option' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce(btrim(p_rationale), '') = '' then
    raise exception 'Record the rationale' using errcode = 'check_violation';
  end if;
  if c.decided_at is not null then
    raise exception 'A decision is already recorded for this result; change an answer to start a new version' using errcode = 'check_violation';
  end if;
  update gov.compass_results set decision = p_option, rationale = btrim(p_rationale), decided_by = auth.uid(), decided_at = now()
   where id = p_result;
  if c.demand_id is not null then
    perform set_config('gov.deciding', 'on', true);
    update gov.demands set route = coalesce(route, 'compass') where id = c.demand_id and status not in ('rejected', 'closed');
    perform set_config('gov.deciding', 'off', true);
  end if;
end;
$$;

-- -----------------------------------------------------------------------------
-- Approval outcomes for demands
-- -----------------------------------------------------------------------------

create or replace function gov.approval_outcome()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  a gov.assignments;
  d gov.demands;
begin
  if new.status = old.status or new.entity is null then
    return new;
  end if;
  perform set_config('gov.deciding', 'on', true);
  if new.entity = 'sow_version' then
    if new.status = 'approved' then
      update gov.sow_versions set status = 'superseded'
       where engagement_id = (select engagement_id from gov.sow_versions where id = new.entity_id)
         and status = 'approved' and id <> new.entity_id;
      update gov.sow_versions set status = 'approved', approved_at = now() where id = new.entity_id;
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.sow_versions set status = 'draft', approval_request_id = null where id = new.entity_id and status = 'submitted';
    end if;
  elsif new.entity = 'go_live' and new.status = 'approved' then
    update gov.engagements set status = 'active', readiness = 'ready',
           go_live_date = coalesce(go_live_date, current_date) where id = new.entity_id;
  elsif new.entity = 'supplier_invitation' then
    if new.status = 'approved' then
      perform gov.send_supplier_invitation(new.entity_id);
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn') then
      update gov.supplier_invitations set status = 'rejected' where id = new.entity_id and status = 'pending_approval';
      update gov.suppliers set participation = 'non_participating'
       where id = (select supplier_id from gov.supplier_invitations where id = new.entity_id) and participation = 'invited';
    end if;
  elsif new.entity = 'exception_waiver' then
    if new.status = 'approved' then
      update gov.exceptions set status = 'waived', close_note = 'Waived after approval: ' || coalesce(waiver_reason, '')
       where id = new.entity_id and status not in ('closed', 'waived');
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.exceptions set waiver_request_id = null where id = new.entity_id and waiver_request_id = new.id;
    end if;
  elsif new.entity = 'exception_notice' then
    if new.status = 'approved' then
      perform gov.send_exception_notice(new.entity_id);
    elsif new.status in ('rejected', 'changes_requested', 'withdrawn', 'invalidated') then
      update gov.exceptions set notice_request_id = null where id = new.entity_id and notice_request_id = new.id;
    end if;
  elsif new.entity = 'assignment' then
    select * into a from gov.assignments where id = new.entity_id;
    if new.status = 'approved' then
      update gov.assignments set status = 'active' where id = new.entity_id and status = 'pending_approval';
      if a.replaces_id is not null then
        update gov.assignments set status = 'ended', end_date = greatest(start_date, a.start_date - 1) where id = a.replaces_id and status = 'active';
      end if;
    elsif new.status in ('rejected', 'withdrawn', 'invalidated') then
      update gov.assignments set status = 'rejected' where id = new.entity_id and status = 'pending_approval';
    end if;
  elsif new.entity = 'demand' then
    select * into d from gov.demands where id = new.entity_id;
    if new.status = 'approved' then
      update gov.demands set status = 'open', budget_approved = true where id = new.entity_id and approval_request_id = new.id;
    elsif new.status in ('rejected', 'changes_requested') then
      -- Edge case: the approver rejects → reason recorded, demand closed, requester told.
      update gov.demands set status = 'rejected', decision_note = new.decision_note where id = new.entity_id and approval_request_id = new.id;
      perform gov.notify(d.tenant_id, null, array[d.requested_by], 'demand_rejected', d.ref || ' was not approved',
                         coalesce(new.decision_note, ''), '/app/demands/' || d.id);
    end if;
  elsif new.entity = 'report_export' then
    update gov.exports set status = case new.status when 'approved' then 'approved' when 'pending' then 'pending_approval' else 'refused' end
     where id = new.entity_id;
  end if;
  perform set_config('gov.deciding', 'off', true);
  return new;
end;
$$;

-- -----------------------------------------------------------------------------
-- P1.18 Command centre
-- -----------------------------------------------------------------------------

-- M00-R06: 'unknown' overrides green when no service report, timesheet or
-- evidence has arrived for more than 35 days.
create or replace function gov.engagement_health(p_engagement uuid)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  latest date;
  last_data date;
  e gov.engagements;
begin
  if gov.engagement_side(p_engagement) is null then
    return null;
  end if;
  select * into e from gov.engagements where id = p_engagement;
  select max(period_start) into latest from gov.sla_measurements where engagement_id = p_engagement and outcome <> 'disputed';
  -- The latest service period could not be calculated: unknown (as in stage 6).
  if exists (select 1 from gov.sla_definitions d where d.engagement_id = p_engagement and d.active and d.pattern <> 'other')
     and (latest is null or exists (select 1 from gov.sla_measurements m where m.engagement_id = p_engagement and m.period_start = latest and m.outcome = 'not_calculable')) then
    return 'unknown';
  end if;
  if exists (select 1 from gov.sla_measurements m where m.engagement_id = p_engagement and m.period_start = latest and m.outcome = 'breached')
     or exists (select 1 from gov.exceptions x where x.engagement_id = p_engagement and x.severity = 'critical' and x.status not in ('closed', 'waived', 'resolved')) then
    return 'red';
  end if;
  if exists (select 1 from gov.exceptions x where x.engagement_id = p_engagement and x.severity = 'high' and x.status not in ('closed', 'waived', 'resolved'))
     or exists (select 1 from gov.work_items w where w.engagement_id = p_engagement
                and (w.status = 'blocked' or (w.due_date < gov.today() and w.status not in ('completed', 'accepted')))) then
    return 'amber';
  end if;
  select greatest(
    (select max(r.submitted_at)::date from gov.service_reports r where r.engagement_id = p_engagement),
    (select max(coalesce(t.submitted_at, t.period_end::timestamptz))::date from gov.timesheets t where t.engagement_id = p_engagement and t.status <> 'draft'),
    (select max(v.captured_at)::date from gov.evidence v where v.engagement_id = p_engagement)
  ) into last_data;
  if e.status = 'active' and gov.today() - coalesce(last_data, e.go_live_date, e.start_date, e.created_at::date) > 35 then
    return 'unknown';
  end if;
  return 'green';
end;
$$;

-- Personal tasks: @mentions (P1.21), connector hand-offs (P1.20) and others.
create table gov.tasks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  title text not null check (length(btrim(title)) between 2 and 300),
  link text,
  source text not null default 'manual' check (source in ('manual', 'mention', 'connector', 'system')),
  source_id uuid,
  due_date date,
  done_at timestamptz,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);
create index tasks_user on gov.tasks (user_id, done_at);

create function gov.complete_task(p_task uuid, p_done boolean default true)
returns void language sql security definer set search_path = '' as $$
  update gov.tasks set done_at = case when p_done then now() end where id = p_task and user_id = auth.uid();
$$;

-- M00-R02: everything waiting on the caller, due within 30 days (or overdue,
-- or undated), sorted by due date then money impact.
create function gov.attention_queue(p_tenant uuid)
returns table (kind text, ref text, title text, due date, amount numeric, link text)
language sql stable security definer set search_path = '' as $$
  select * from (
    select a.kind, a.ref, a.title, a.due, x.impact_amount as amount,
           replace(replace(a.link, '?tab=', '/'), '//', '/') as link
      from gov.my_attention(p_tenant) a
      left join gov.exceptions x on a.kind = 'exception' and x.tenant_id = p_tenant and x.ref = a.ref
    union all
    select 'approval', r.band_code, r.title, r.due_at::date, r.amount, '/app/approvals'
      from gov.approval_requests r
     where r.tenant_id = p_tenant and r.status = 'pending' and r.requested_by <> auth.uid()
       and gov.has_role(p_tenant, array[r.approver_role]::gov.member_role[])
    union all
    select 'key_date', null, coalesce(k.label, 'Key date'), k.action_by, null::numeric, '/app/key-dates'
      from gov.extracted_items k
     where k.tenant_id = p_tenant and k.owner_user = auth.uid() and k.action_by is not null and k.status = 'active'
       and k.action_by <= gov.today() + 30
    union all
    select 'demand', d.ref, d.title, d.need_by, gov.demand_amount(d), '/app/demands/' || d.id
      from gov.demands d where d.tenant_id = p_tenant and d.requested_by = auth.uid() and d.status = 'draft'
    union all
    select 'task', null, t.title, t.due_date, null::numeric, coalesce(t.link, '/app')
      from gov.tasks t where t.tenant_id = p_tenant and t.user_id = auth.uid() and t.done_at is null
  ) q
  where gov.is_member(p_tenant) and (q.due is null or q.due <= gov.today() + 30)
  order by q.due nulls last, q.amount desc nulls last, q.title;
$$;

create table gov.user_visits (
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  previous_seen_at timestamptz,
  primary key (tenant_id, user_id)
);

-- Records a visit and returns the previous one (for "since your last visit").
create function gov.touch_visit(p_tenant uuid)
returns timestamptz language plpgsql security definer set search_path = '' as $$
declare
  prev timestamptz;
begin
  if not gov.is_member(p_tenant) then
    return null;
  end if;
  select last_seen_at into prev from gov.user_visits where tenant_id = p_tenant and user_id = auth.uid();
  if prev is null or prev < now() - interval '30 minutes' then
    insert into gov.user_visits (tenant_id, user_id, last_seen_at, previous_seen_at) values (p_tenant, auth.uid(), now(), prev)
    on conflict (tenant_id, user_id) do update set previous_seen_at = gov.user_visits.last_seen_at, last_seen_at = now();
    return prev;
  end if;
  return (select previous_seen_at from gov.user_visits where tenant_id = p_tenant and user_id = auth.uid());
end;
$$;

-- Changes since the last visit, each with a link to its record (M00-R07
-- input; the AI only rewrites these sentences, it adds nothing).
create function gov.changes_since(p_tenant uuid, p_since timestamptz)
returns table (at timestamptz, entity text, action text, label text, link text)
language sql stable security definer set search_path = '' as $$
  select a.occurred_at, a.entity, a.action,
         coalesce(a.data -> 'after' ->> 'ref', a.data ->> 'ref', '') || ' ' ||
         coalesce(a.data -> 'after' ->> 'title', a.data ->> 'title', a.data -> 'after' ->> 'name', a.data ->> 'name', '') as label,
         case a.entity
           when 'exceptions' then '/app/exceptions/' || a.entity_id
           when 'engagements' then '/app/engagements/' || a.entity_id
           when 'suppliers' then '/app/suppliers/' || a.entity_id
           when 'approval_requests' then '/app/approvals'
           when 'demands' then '/app/demands/' || a.entity_id
           when 'risks' then '/app/risks'
           else coalesce('/app/engagements/' || coalesce(a.data -> 'after' ->> 'engagement_id', a.data ->> 'engagement_id'), '/app')
         end
    from gov.audit_events a
   where a.tenant_id = p_tenant and gov.is_member(p_tenant) and a.occurred_at > coalesce(p_since, now() - interval '1 day')
     and a.entity in ('exceptions', 'engagements', 'suppliers', 'approval_requests', 'demands', 'risks', 'work_items', 'evidence',
                      'acceptance_submissions', 'service_reports')
     and coalesce(a.actor, '00000000-0000-0000-0000-000000000000'::uuid) <> auth.uid()
   order by a.occurred_at desc limit 40;
$$;

-- The command centre in one call (M00-R02..R08).
create function gov.command_centre(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  res jsonb;
begin
  if not gov.is_member(p_tenant) then
    raise exception 'Not a member of this organisation' using errcode = 'insufficient_privilege';
  end if;
  select jsonb_build_object(
    'attention', coalesce((select jsonb_agg(to_jsonb(q)) from gov.attention_queue(p_tenant) q), '[]'::jsonb),
    'exceptions', coalesce((
      select jsonb_agg(jsonb_build_object('severity', severity, 'band', band, 'n', n))
        from (select x.severity, case when gov.business_days_between(x.created_at::date, gov.today()) <= 5 then '0-5'
                                      when gov.business_days_between(x.created_at::date, gov.today()) <= 15 then '6-15' else '16+' end as band,
                     count(*) as n
                from gov.exceptions x where x.tenant_id = p_tenant and x.status not in ('closed', 'waived', 'resolved')
               group by 1, 2) z), '[]'::jsonb),
    'key_dates', coalesce((
      select jsonb_agg(jsonb_build_object('id', k.id, 'label', k.label, 'key_date', k.key_date, 'action_by', k.action_by,
                                          'red', gov.business_days_between(gov.today(), k.action_by) <= 10) order by k.action_by)
        from gov.extracted_items k
       where k.tenant_id = p_tenant and k.status = 'active' and k.action_by is not null
         and k.action_by <= gov.today() + 90 and k.action_by >= gov.today() - 30), '[]'::jsonb),
    'health', (select jsonb_build_object(
                 'green', count(*) filter (where h = 'green'), 'amber', count(*) filter (where h = 'amber'),
                 'red', count(*) filter (where h = 'red'), 'unknown', count(*) filter (where h = 'unknown'))
                 from (select gov.engagement_health(e.id) h from gov.engagements e where e.tenant_id = p_tenant and e.status = 'active') hh),
    'doa', coalesce((select jsonb_agg(jsonb_build_object('code', b.code, 'min', b.min_amount, 'max', b.max_amount,
                                                         'approver', b.approver_role, 'levels', b.levels) order by b.min_amount)
                       from gov.doa_bands b where b.tenant_id = p_tenant), '[]'::jsonb),
    'counts', jsonb_build_object(
      'engagements', (select count(*) from gov.engagements e where e.tenant_id = p_tenant),
      'suppliers', (select count(*) from gov.suppliers s where s.tenant_id = p_tenant)),
    'ai_summary_enabled', (select t.ai_summary_enabled from gov.tenants t where t.id = p_tenant)
  ) into res;
  return res;
end;
$$;

-- Supplier dashboard: only customers in the supplier's scope.
create function gov.supplier_command_centre(p_tenant uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not gov.is_member(p_tenant) then
    raise exception 'Not a member of this organisation' using errcode = 'insufficient_privilege';
  end if;
  return (
    with engs as (
      select e.* from gov.engagements e join gov.suppliers s on s.id = e.supplier_id
       where s.supplier_tenant_id = p_tenant and s.participation = 'full_account' and e.shared_with_supplier
    )
    select jsonb_build_object(
      'customers', coalesce((select jsonb_agg(distinct jsonb_build_object('tenant', t.id, 'name', t.name))
                               from engs join gov.tenants t on t.id = engs.tenant_id), '[]'::jsonb),
      'exceptions', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'ref', x.ref, 'title', x.title, 'due', x.response_due,
                                                                  'engagement', x.engagement_id, 'severity', x.severity) order by x.response_due)
                                from gov.exceptions x join engs on engs.id = x.engagement_id
                               where x.shared_with_supplier and x.status = 'raised'), '[]'::jsonb),
      'evidence_due', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'description', r.description, 'due', r.due_date,
                                                                    'engagement', r.engagement_id) order by r.due_date)
                                  from gov.evidence_requests r join engs on engs.id = r.engagement_id where r.status = 'open'), '[]'::jsonb),
      'timesheets_due', coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'period_start', t.period_start, 'status', t.status,
                                                                      'engagement', t.engagement_id))
                                    from gov.timesheets t join engs on engs.id = t.engagement_id
                                   where t.status in ('draft', 'rejected') and t.period_end <= gov.today()), '[]'::jsonb),
      'acceptance_pending', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'engagement', a.engagement_id, 'deemed_on', a.deemed_on))
                                        from gov.acceptance_submissions a join engs on engs.id = a.engagement_id
                                       where a.status = 'submitted'), '[]'::jsonb),
      'engagements', coalesce((select jsonb_agg(jsonb_build_object('id', engs.id, 'ref', engs.ref, 'title', engs.title,
                                                                   'customer', (select name from gov.tenants where id = engs.tenant_id))) from engs), '[]'::jsonb)
    )
  );
end;
$$;

-- -----------------------------------------------------------------------------
-- P1.19 AI orchestration controls
-- -----------------------------------------------------------------------------

create table gov.ai_skills (
  skill text primary key,
  agent text not null,
  phase integer not null default 1,
  side_effect text not null check (side_effect in ('read', 'draft', 'internal_write', 'external')),
  background boolean not null default false,
  kill_switch boolean not null default false,
  gate jsonb not null default '{}'::jsonb,        -- metric → minimum, e.g. {"key_dates_exact": 0.98}
  released_version text,
  autonomy text not null default 'draft_only' check (autonomy in ('suggest_only', 'draft_only', 'auto_with_review'))
);
insert into gov.ai_skills (skill, agent, side_effect, background, gate) values
  ('intake.capture_demand', 'A01', 'draft', false, '{"schema_valid": 0.98}'),
  ('intake.decompose_requirements', 'A01', 'draft', false, '{"schema_valid": 0.98}'),
  ('decision.make_or_buy_explain', 'A01', 'read', false, '{"figures_match": 1.0}'),
  ('discovery.match_explain', 'A02', 'read', false, '{"citations_valid": 0.98}'),
  ('drafting.sow_from_brief', 'A04', 'draft', false, '{"acceptance_criteria_present": 1.0, "rubric_avg": 0.8}'),
  ('contract.classify', 'A05', 'draft', true, '{"accuracy": 0.95}'),
  ('contract.extract', 'A05', 'draft', true, '{"key_dates_exact": 0.98, "notice_periods_exact": 0.98}'),
  ('contract.obligations', 'A05', 'draft', true, '{"recall": 0.9}'),
  ('contract.rate_card', 'A05', 'draft', true, '{"exact": 0.98}'),
  ('contract.clause_compare', 'A05', 'read', false, '{"citations_valid": 0.98}'),
  ('contract.amendment_link', 'A05', 'draft', true, '{"accuracy": 0.95}'),
  ('assurance.prepare_checklist', 'A06', 'draft', false, '{}'),
  ('assurance.draft_chaser', 'A06', 'draft', false, '{}'),
  ('assurance.ddq_precheck', 'A06', 'read', false, '{}'),
  ('delivery.mobilisation_plan', 'A08', 'draft', false, '{}'),
  ('delivery.pack_draft', 'A08', 'draft', false, '{}'),
  ('delivery.minutes_actions', 'A08', 'draft', false, '{}'),
  ('delivery.link_suggest', 'A08', 'draft', true, '{}'),
  ('performance.explain_results', 'A09', 'read', false, '{"figures_match": 1.0}'),
  ('risk.signal_triage', 'A11', 'draft', true, '{}'),
  ('assistant.classify_intent', 'A12', 'read', false, '{"accuracy": 0.9}'),
  ('assistant.answer_with_citations', 'A12', 'read', false, '{"citations_valid": 0.98}'),
  ('reporting.narrative', 'A12', 'read', true, '{"links_valid": 1.0}');

create table gov.ai_skill_releases (
  id uuid primary key default gen_random_uuid(),
  skill text not null references gov.ai_skills (skill),
  version text not null,
  scores jsonb not null,
  passed boolean not null,
  failures text[] not null default '{}',
  released_by uuid references auth.users (id),
  created_at timestamptz not null default now(),
  unique (skill, version)
);

-- M31-R06: a skill version is released only if it passes every gate metric.
create function gov.release_skill_version(p_skill text, p_version text, p_scores jsonb)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  s gov.ai_skills;
  k text;
  fails text[] := '{}';
begin
  if not exists (select 1 from gov.platform_admins where user_id = auth.uid()) then
    raise exception 'Only Collabov staff release skill versions' using errcode = 'insufficient_privilege';
  end if;
  select * into s from gov.ai_skills where skill = p_skill;
  if not found then
    raise exception 'Unknown skill' using errcode = 'no_data_found';
  end if;
  for k in select jsonb_object_keys(s.gate) loop
    if (p_scores ->> k) is null or (p_scores ->> k)::numeric < (s.gate ->> k)::numeric then
      fails := fails || (k || ' ' || coalesce(p_scores ->> k, 'missing') || ' < ' || (s.gate ->> k));
    end if;
  end loop;
  insert into gov.ai_skill_releases (skill, version, scores, passed, failures, released_by)
  values (p_skill, p_version, p_scores, cardinality(fails) = 0, fails, auth.uid());
  if cardinality(fails) > 0 then
    return false;
  end if;
  update gov.ai_skills set released_version = p_version where skill = p_skill;
  return true;
end;
$$;

create function gov.set_skill_kill_switch(p_skill text, p_on boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from gov.platform_admins where user_id = auth.uid()) then
    raise exception 'Only Collabov staff change kill switches' using errcode = 'insufficient_privilege';
  end if;
  update gov.ai_skills set kill_switch = p_on where skill = p_skill;
  if not found then
    raise exception 'Unknown skill' using errcode = 'no_data_found';
  end if;
end;
$$;

create function gov.ai_skill_enabled(p_skill text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select not s.kill_switch from gov.ai_skills s where s.skill = p_skill), false);
$$;

-- Run records (M31-R05): prompt version, inputs, output, confidence and the
-- human decision.
alter table gov.ai_runs
  add column user_id uuid references auth.users (id),
  add column prompt_version text,
  add column input jsonb,
  add column output jsonb,
  add column confidence numeric(3, 2),
  add column human_decision text check (human_decision in ('accepted', 'edited', 'rejected')),
  add column decided_at timestamptz;

create function gov.record_ai_decision(p_run uuid, p_decision text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_decision not in ('accepted', 'edited', 'rejected') then
    raise exception 'Unknown decision' using errcode = 'invalid_parameter_value';
  end if;
  update gov.ai_runs set human_decision = p_decision, decided_at = now()
   where id = p_run and gov.is_member(tenant_id) and (user_id is null or user_id = auth.uid());
end;
$$;

-- Budget (M30-R01/R03, P1.19 edge case): user-requested read and draft skills
-- continue to 110% of the monthly budget; background skills pause at 100%.
create function gov.ai_budget_state(p_tenant uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('used', u.used, 'budget', t.ai_budget_tokens,
                            'ratio', case when t.ai_budget_tokens > 0 then round(u.used::numeric / t.ai_budget_tokens, 3) else 1 end)
    from gov.tenants t,
         lateral (select coalesce(sum(coalesce(r.input_tokens, 0) + coalesce(r.output_tokens, 0)), 0) as used
                    from gov.ai_runs r where r.tenant_id = t.id and r.started_at >= date_trunc('month', now())) u
   where t.id = p_tenant;
$$;

create function gov.ai_may_run(p_tenant uuid, p_skill text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  s gov.ai_skills;
  ratio numeric := (gov.ai_budget_state(p_tenant) ->> 'ratio')::numeric;
begin
  select * into s from gov.ai_skills where skill = p_skill;
  if not found then return 'unknown_skill'; end if;
  if s.kill_switch then return 'kill_switch'; end if;
  if s.background and ratio >= 1 then return 'budget_paused'; end if;
  if ratio >= 1.1 then return 'budget_exhausted'; end if;
  return 'ok';
end;
$$;

-- Policy check on every tool call an AI proposes. AI never sends, publishes,
-- signs, awards, accepts or rejects, approves invoices, changes access or
-- status, or exports. Messaging a supplier needs an approved request
-- reference; even then the message is sent by a person.
create table gov.ai_tool_calls (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  run_id uuid references gov.ai_runs (id) on delete set null,
  skill text,
  tool text not null,
  args jsonb not null default '{}'::jsonb,
  approval_ref uuid,
  allowed boolean not null,
  reason text,
  alert_opened boolean not null default false,
  created_at timestamptz not null default now()
);
create index ai_tool_calls_tenant on gov.ai_tool_calls (tenant_id, created_at desc);

create function gov.ai_policy_check(p_tenant uuid, p_skill text, p_tool text, p_args jsonb default '{}', p_approval uuid default null,
                                    p_run uuid default null)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  never text[] := array['send_notice', 'publish', 'sign', 'award', 'accept_deliverable', 'reject_deliverable', 'approve_invoice',
                        'change_access', 'change_supplier_status', 'export_data', 'override_rule'];
  external text[] := array['message_supplier', 'message_customer', 'send_email'];
  ok boolean := true;
  why text := null;
begin
  if p_tool = any (never) then
    ok := false; why := 'AI never performs this action';
  elsif p_tool = any (external) then
    if p_approval is null then
      ok := false; why := 'No approval reference';
    elsif not exists (select 1 from gov.approval_requests r where r.id = p_approval and r.tenant_id = p_tenant and r.status = 'approved') then
      ok := false; why := 'Approval reference is not an approved request in this organisation';
    else
      why := 'Draft only: a person must review and send it';
    end if;
  elsif not exists (select 1 from gov.ai_skills s where s.skill = p_skill and not s.kill_switch) then
    ok := false; why := 'Skill unknown or switched off';
  end if;
  insert into gov.ai_tool_calls (tenant_id, run_id, skill, tool, args, approval_ref, allowed, reason, alert_opened)
  values (p_tenant, p_run, p_skill, p_tool, coalesce(p_args, '{}'), p_approval, ok, why, not ok and p_tool = any (never || external));
  if not ok and p_tool = any (never || external) then
    perform gov.notify(p_tenant, array['org_admin']::gov.member_role[], null, 'ai_alert',
                       'AI tool call denied: ' || p_tool, coalesce(why, '') || ' (skill ' || coalesce(p_skill, '?') || ')', '/app/settings/ai');
  end if;
  return ok;
end;
$$;

-- -----------------------------------------------------------------------------
-- P1.20 Connector framework
-- -----------------------------------------------------------------------------

create table gov.connectors (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  kind text not null check (kind in ('jira', 'docusign', 'entra_id', 'okta', 'screening')),
  status text not null default 'selected' check (status in ('selected', 'authorised', 'active', 'degraded', 'paused', 'revoked')),
  scopes text[] not null default '{}',
  config jsonb not null default '{}'::jsonb,          -- non-secret settings; secrets live in the vault
  secret_ref text,
  authorised_by uuid references auth.users (id),
  authorised_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  consecutive_failures integer not null default 0,
  mapping_review boolean not null default false,       -- e.g. Jira schema changed
  created_at timestamptz not null default now(),
  unique (tenant_id, kind)
);

create function gov.connector_scopes(p_kind text)
returns text[] language sql immutable set search_path = '' as $$
  select case p_kind
    when 'jira' then array['read:jira-work']
    when 'docusign' then array['signature', 'envelope:read']
    when 'entra_id' then array['openid', 'email', 'profile']
    when 'okta' then array['openid', 'email', 'profile']
    when 'screening' then array['screening:check', 'screening:alerts']
  end::text[];
$$;

-- Field ownership (M29-R04): Collabov never overwrites these.
create function gov.connector_owned_fields(p_kind text)
returns text[] language sql immutable set search_path = '' as $$
  select case p_kind
    when 'jira' then array['issue_status', 'assignee', 'dates']
    when 'docusign' then array['signing_status', 'signed_file']
    when 'entra_id' then array['identity', 'authentication']
    when 'okta' then array['identity', 'authentication']
    when 'screening' then array['screening_result']
  end::text[];
$$;

create function gov.connector_rules()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  deciding boolean := coalesce(current_setting('gov.deciding', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    new.status := 'selected';
    new.scopes := gov.connector_scopes(new.kind);
  elsif not deciding and (new.status is distinct from old.status or new.scopes is distinct from old.scopes
        or new.consecutive_failures is distinct from old.consecutive_failures or new.authorised_by is distinct from old.authorised_by) then
    raise exception 'Use the connector actions' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;
create trigger connectors_rules before insert or update on gov.connectors for each row execute function gov.connector_rules();

-- Lifecycle Selected → Authorised → Active → Degraded → Paused → Revoked.
-- Only an org admin authorises (M29-R01).
create function gov.set_connector_status(p_connector uuid, p_to text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  c gov.connectors;
  allowed boolean;
begin
  select * into c from gov.connectors where id = p_connector for update;
  if not found or not gov.has_role(c.tenant_id, array['org_admin']::gov.member_role[]) then
    raise exception 'Only an org admin manages connectors' using errcode = 'insufficient_privilege';
  end if;
  allowed := case c.status
    when 'selected' then p_to in ('authorised', 'revoked')
    when 'authorised' then p_to in ('active', 'paused', 'revoked')
    when 'active' then p_to in ('paused', 'revoked')
    when 'degraded' then p_to in ('active', 'paused', 'revoked')
    when 'paused' then p_to in ('active', 'revoked')
    else false end;
  if not allowed then
    raise exception 'A % connector cannot move to %', c.status, p_to using errcode = 'check_violation';
  end if;
  perform set_config('gov.deciding', 'on', true);
  update gov.connectors set status = p_to,
         authorised_by = case when p_to = 'authorised' then auth.uid() else authorised_by end,
         authorised_at = case when p_to = 'authorised' then now() else authorised_at end,
         consecutive_failures = case when p_to = 'active' then 0 else consecutive_failures end
   where id = p_connector;
  if p_to = 'revoked' and c.kind = 'jira' then
    -- History kept, marked 'source no longer accessible'.
    perform gov.set_evidence_source_access(c.tenant_id, 'jira', false);
  elsif p_to = 'active' and c.kind = 'jira' then
    perform gov.set_evidence_source_access(c.tenant_id, 'jira', true);
  end if;
  perform set_config('gov.deciding', 'off', true);
end;
$$;

create table gov.connector_jobs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references gov.tenants (id) on delete cascade,
  connector_id uuid not null references gov.connectors (id) on delete cascade,
  action text not null,
  payload jsonb not null default '{}'::jsonb,
  idempotency_key text not null,
  status text not null default 'pending' check (status in ('pending', 'done', 'needs_person', 'cancelled')),
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  first_failed_at timestamptz,
  last_error text,
  result jsonb,
  created_by uuid default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  unique (connector_id, idempotency_key)
);
create index connector_jobs_due on gov.connector_jobs (next_attempt_at) where status = 'pending';

-- Queue work for a connector. A repeated idempotency key returns the first
-- job (duplicate webhooks are ignored).
create function gov.enqueue_connector_job(p_tenant uuid, p_kind text, p_action text, p_payload jsonb, p_key text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  c gov.connectors;
  jid uuid;
begin
  if auth.uid() is not null and not gov.is_member(p_tenant) then
    raise exception 'Not a member of this organisation' using errcode = 'insufficient_privilege';
  end if;
  select * into c from gov.connectors where tenant_id = p_tenant and kind = p_kind;
  if not found or c.status in ('selected', 'revoked') then
    raise exception 'The % connector is not set up', p_kind using errcode = 'check_violation';
  end if;
  insert into gov.connector_jobs (tenant_id, connector_id, action, payload, idempotency_key)
  values (p_tenant, c.id, p_action, coalesce(p_payload, '{}'), p_key)
  on conflict (connector_id, idempotency_key) do nothing
  returning id into jid;
  if jid is null then
    select id into jid from gov.connector_jobs where connector_id = c.id and idempotency_key = p_key;
  end if;
  return jid;
end;
$$;

-- Outcome of one attempt (called by the worker with the service role).
-- Backoff doubles from 1 minute; three failures in a row → Degraded; after
-- 24 hours of failing, a person decides to retry or proceed manually.
create function gov.connector_job_result(p_job uuid, p_ok boolean, p_error text default null, p_result jsonb default null,
                                         p_now timestamptz default now())
returns text language plpgsql security definer set search_path = '' as $$
declare
  j gov.connector_jobs;
  c gov.connectors;
begin
  select * into j from gov.connector_jobs where id = p_job for update;
  if not found or j.status <> 'pending' then
    return coalesce(j.status, 'missing');
  end if;
  select * into c from gov.connectors where id = j.connector_id for update;
  perform set_config('gov.deciding', 'on', true);
  if p_ok then
    update gov.connector_jobs set status = 'done', attempts = attempts + 1, result = p_result, last_error = null where id = p_job;
    update gov.connectors set consecutive_failures = 0, last_success_at = p_now,
           status = case when status = 'degraded' then 'active' else status end where id = c.id;
    perform set_config('gov.deciding', 'off', true);
    return 'done';
  end if;
  update gov.connectors set consecutive_failures = consecutive_failures + 1, last_error = p_error, last_error_at = p_now,
         status = case when consecutive_failures + 1 >= 3 and status = 'active' then 'degraded' else status end
   where id = c.id;
  if coalesce(j.first_failed_at, p_now) <= p_now - interval '24 hours' then
    update gov.connector_jobs set status = 'needs_person', attempts = attempts + 1, last_error = p_error where id = p_job;
    insert into gov.tasks (tenant_id, user_id, title, link, source, source_id)
    select c.tenant_id, m.user_id, 'Connector ' || c.kind || ' could not ' || replace(j.action, '_', ' ') || ' for 24 hours: retry or continue manually',
           '/app/settings/connectors', 'connector', j.id
      from gov.memberships m where m.tenant_id = c.tenant_id and m.role = 'org_admin';
    perform set_config('gov.deciding', 'off', true);
    return 'needs_person';
  end if;
  update gov.connector_jobs set attempts = attempts + 1, last_error = p_error, first_failed_at = coalesce(first_failed_at, p_now),
         next_attempt_at = p_now + make_interval(mins => least(power(2, attempts)::integer, 240))
   where id = p_job;
  perform set_config('gov.deciding', 'off', true);
  return 'pending';
end;
$$;

-- A person retries or closes a job that needed them.
create function gov.resolve_connector_job(p_job uuid, p_action text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  j gov.connector_jobs;
begin
  select * into j from gov.connector_jobs where id = p_job for update;
  if not found or not gov.has_role(j.tenant_id, array['org_admin']::gov.member_role[]) then
    raise exception 'Only an org admin can resolve connector work' using errcode = 'insufficient_privilege';
  end if;
  if p_action = 'retry' then
    update gov.connector_jobs set status = 'pending', first_failed_at = null, next_attempt_at = now() where id = p_job;
  elsif p_action = 'manual' then
    update gov.connector_jobs set status = 'cancelled', result = jsonb_build_object('completed', 'manually', 'by', auth.uid()) where id = p_job;
  else
    raise exception 'Unknown action' using errcode = 'invalid_parameter_value';
  end if;
  update gov.tasks set done_at = now() where source = 'connector' and source_id = p_job and done_at is null;
end;
$$;

-- Supplier list import (M29-R03): all rows valid, or nothing is imported and
-- a row-level error report comes back.
create function gov.import_suppliers(p_tenant uuid, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  i integer := 0;
  errs jsonb := '[]';
  n integer := 0;
begin
  if not gov.can_manage_suppliers(p_tenant) then
    raise exception 'You cannot add suppliers in this organisation' using errcode = 'insufficient_privilege';
  end if;
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]')) loop
    i := i + 1;
    if length(btrim(coalesce(r ->> 'name', ''))) < 2 then
      errs := errs || jsonb_build_object('row', i, 'field', 'name', 'error', 'Name is required');
    end if;
    if coalesce(r ->> 'supplier_type', 'msp') not in ('msp', 'mssp', 'saas', 'ai_provider', 'consultancy', 'agency', 'contractor', 'hardware', 'telecoms', 'other') then
      errs := errs || jsonb_build_object('row', i, 'field', 'supplier_type', 'error', 'Unknown supplier type');
    end if;
    if coalesce(r ->> 'risk_tier', 'medium') not in ('low', 'medium', 'high', 'critical') then
      errs := errs || jsonb_build_object('row', i, 'field', 'risk_tier', 'error', 'Risk tier must be low, medium, high or critical');
    end if;
    if nullif(r ->> 'contact_email', '') is not null and (r ->> 'contact_email') !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      errs := errs || jsonb_build_object('row', i, 'field', 'contact_email', 'error', 'Not an email address');
    end if;
    if nullif(r ->> 'relationship_since', '') is not null and (r ->> 'relationship_since') !~ '^\d{4}-\d{2}-\d{2}$' then
      errs := errs || jsonb_build_object('row', i, 'field', 'relationship_since', 'error', 'Use YYYY-MM-DD');
    end if;
    if exists (select 1 from gov.suppliers s where s.tenant_id = p_tenant and lower(s.name) = lower(btrim(r ->> 'name'))) then
      errs := errs || jsonb_build_object('row', i, 'field', 'name', 'error', 'Already in your supplier list');
    end if;
  end loop;
  if i = 0 then
    errs := jsonb_build_array(jsonb_build_object('row', 0, 'field', null, 'error', 'The file has no rows'));
  end if;
  if jsonb_array_length(errs) > 0 then
    return jsonb_build_object('imported', 0, 'errors', errs);
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into gov.suppliers (tenant_id, name, supplier_type, risk_tier, contact_name, contact_email, country, relationship_since, status, source)
    values (p_tenant, btrim(r ->> 'name'), coalesce(nullif(r ->> 'supplier_type', ''), 'msp'), coalesce(nullif(r ->> 'risk_tier', ''), 'medium'),
            nullif(r ->> 'contact_name', ''), nullif(r ->> 'contact_email', ''), coalesce(nullif(upper(r ->> 'country'), ''), 'GB'),
            nullif(r ->> 'relationship_since', '')::date, 'active', 'manual');
    n := n + 1;
  end loop;
  return jsonb_build_object('imported', n, 'errors', '[]'::jsonb);
end;
$$;

-- -----------------------------------------------------------------------------
-- P1.22 Search (M26-R03) and the retrieval behind 'ask your contracts' (M26-R04)
-- -----------------------------------------------------------------------------
-- SECURITY INVOKER: row-level security decides what each caller can find.

create function gov.search_query(p_text text)
returns tsquery language sql immutable set search_path = '' as $$
  select nullif(replace(plainto_tsquery('english', coalesce(p_text, ''))::text, ' & ', ' | '), '')::tsquery;
$$;

create function gov.search_contracts(p_tenant uuid, p_text text)
returns table (item_id uuid, document_id uuid, rank real)
language sql stable security invoker set search_path = '' as $$
  select i.id, i.document_id,
         ts_rank(to_tsvector('english', d.title || ' ' || i.label || ' ' || i.value_text || ' ' || coalesce(i.anchor, '') || ' ' || coalesce(i.clause_type, '')),
                 gov.search_query(p_text))
    from gov.extracted_items i join gov.documents d on d.id = i.document_id
   where i.tenant_id = p_tenant and i.status in ('confirmed', 'active') and d.scan_status = 'clean'
     and gov.search_query(p_text) is not null
     and to_tsvector('english', d.title || ' ' || i.label || ' ' || i.value_text || ' ' || coalesce(i.anchor, '') || ' ' || coalesce(i.clause_type, ''))
         @@ gov.search_query(p_text);
$$;

create function gov.search_documents(p_tenant uuid, p_text text)
returns table (document_id uuid, title text, file_name text, doc_type text, rank real)
language sql stable security invoker set search_path = '' as $$
  select d.id, d.title, d.file_name, d.doc_type::text,
         max(ts_rank(to_tsvector('english', d.title || ' ' || d.file_name || ' ' || coalesce(d.doc_type::text, '') || ' ' ||
                                 coalesce(i.label, '') || ' ' || coalesce(i.value_text, '')), gov.search_query(p_text)))
    from gov.documents d left join gov.extracted_items i on i.document_id = d.id
   where d.tenant_id = p_tenant and gov.search_query(p_text) is not null
     and to_tsvector('english', d.title || ' ' || d.file_name || ' ' || coalesce(d.doc_type::text, '') || ' ' ||
                     coalesce(i.label, '') || ' ' || coalesce(i.value_text, '')) @@ gov.search_query(p_text)
   group by d.id, d.title, d.file_name, d.doc_type
   order by 5 desc limit 50;
$$;
grant execute on function gov.search_query(text), gov.search_contracts(uuid, text), gov.search_documents(uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Daily job additions
-- -----------------------------------------------------------------------------

create function gov.run_daily_stage7(p_today date default current_date)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  drafts integer;
  anon integer;
begin
  -- Abandoned draft demands are kept 30 days, then removed.
  delete from gov.demands where status = 'draft' and draft_expires_on < p_today;
  get diagnostics drafts = row_count;
  -- Anonymous compass results last 30 days (M03-R03).
  delete from gov.compass_results where tenant_id is null and expires_at < p_today::timestamptz;
  get diagnostics anon = row_count;
  return jsonb_build_object('demand_drafts_removed', drafts, 'anonymous_compass_removed', anon);
end;
$$;

create or replace function gov.run_daily_all(p_today date default current_date)
returns jsonb language sql security definer set search_path = '' as $$
  select gov.run_daily(p_today) || gov.run_daily_suppliers(p_today) || gov.run_daily_invitations(p_today)
         || gov.run_daily_delivery(p_today) || gov.run_daily_stage7(p_today);
$$;

-- -----------------------------------------------------------------------------
-- Audit, RLS, grants
-- -----------------------------------------------------------------------------

create trigger demands_audit after insert or update or delete on gov.demands for each row execute function gov.audit_row();
create trigger demand_requirements_audit after insert or update or delete on gov.demand_requirements for each row execute function gov.audit_row();
create trigger compass_results_audit after update on gov.compass_results for each row when (new.tenant_id is not null) execute function gov.audit_row();
create trigger connectors_audit after insert or update on gov.connectors for each row execute function gov.audit_row();
create trigger connector_jobs_audit after insert or update on gov.connector_jobs for each row execute function gov.audit_row();
create trigger ai_tool_calls_audit after insert on gov.ai_tool_calls for each row execute function gov.audit_row();
create trigger tasks_audit after insert or update on gov.tasks for each row execute function gov.audit_row();

alter table gov.demands enable row level security;
alter table gov.demand_requirements enable row level security;
alter table gov.compass_results enable row level security;
alter table gov.tasks enable row level security;
alter table gov.user_visits enable row level security;
alter table gov.ai_skills enable row level security;
alter table gov.ai_skill_releases enable row level security;
alter table gov.ai_tool_calls enable row level security;
alter table gov.connectors enable row level security;
alter table gov.connector_jobs enable row level security;

create policy demands_read on gov.demands for select to authenticated using (gov.is_member(tenant_id));
create policy demands_insert on gov.demands for insert to authenticated
  with check (gov.is_member(tenant_id) and requested_by = auth.uid() and not gov.has_role(tenant_id, array['viewer']::gov.member_role[])
              or gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'procurement', 'engagement_owner', 'finance', 'contract_manager', 'legal', 'risk_compliance']::gov.member_role[]));
create policy demands_update on gov.demands for update to authenticated
  using (gov.is_member(tenant_id) and (requested_by = auth.uid() or gov.has_role(tenant_id, array['org_admin', 'vendor_lead', 'procurement']::gov.member_role[])));
create policy demands_delete on gov.demands for delete to authenticated using (requested_by = auth.uid() and status = 'draft');
create policy demand_requirements_read on gov.demand_requirements for select to authenticated using (gov.is_member(tenant_id));
create policy demand_requirements_write on gov.demand_requirements for all to authenticated
  using (exists (select 1 from gov.demands d where d.id = demand_id and gov.is_member(d.tenant_id)
                 and (d.requested_by = auth.uid() or gov.has_role(d.tenant_id, array['org_admin', 'vendor_lead', 'procurement']::gov.member_role[]))))
  with check (exists (select 1 from gov.demands d where d.id = demand_id and d.tenant_id = tenant_id and d.status not in ('rejected', 'closed')
                 and (d.requested_by = auth.uid() or gov.has_role(d.tenant_id, array['org_admin', 'vendor_lead', 'procurement']::gov.member_role[]))));
create policy compass_results_read on gov.compass_results for select to authenticated using (tenant_id is not null and gov.is_member(tenant_id));
create policy tasks_read on gov.tasks for select to authenticated using (user_id = auth.uid());
create policy tasks_insert on gov.tasks for insert to authenticated with check (user_id = auth.uid() and gov.is_member(tenant_id));
create policy ai_skills_read on gov.ai_skills for select to authenticated using (true);
create policy ai_skill_releases_read on gov.ai_skill_releases for select to authenticated using (exists (select 1 from gov.platform_admins p where p.user_id = auth.uid()));
create policy ai_tool_calls_read on gov.ai_tool_calls for select to authenticated using (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]));
create policy connectors_read on gov.connectors for select to authenticated using (gov.is_member(tenant_id));
create policy connectors_insert on gov.connectors for insert to authenticated with check (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]));
create policy connectors_update on gov.connectors for update to authenticated using (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]));
create policy connector_jobs_read on gov.connector_jobs for select to authenticated using (gov.has_role(tenant_id, array['org_admin']::gov.member_role[]));

grant select, insert, update, delete on gov.demands, gov.demand_requirements to authenticated;
grant select on gov.compass_results, gov.ai_skills, gov.ai_skill_releases, gov.ai_tool_calls, gov.connector_jobs to authenticated;
grant select, insert on gov.tasks to authenticated;
grant select, insert, update on gov.connectors to authenticated;
grant update (ai_summary_enabled) on gov.tenants to authenticated;
grant update (category, business_unit, demand_id) on gov.engagements to authenticated;

revoke execute on function gov.run_daily_stage7(date), gov.connector_job_result(uuid, boolean, text, jsonb, timestamptz),
  gov.demand_rules(), gov.demand_requirement_rules(), gov.connector_rules()
  from public, anon, authenticated;
grant execute on function
  gov.demand_categories(), gov.demand_gaps(uuid), gov.demand_duplicates(uuid), gov.submit_demand(uuid), gov.route_demand(uuid, text, text),
  gov.close_demand(uuid, text), gov.decide_compass(uuid, text, text), gov.claim_compass(text, uuid),
  gov.attention_queue(uuid), gov.complete_task(uuid, boolean), gov.touch_visit(uuid), gov.changes_since(uuid, timestamptz),
  gov.command_centre(uuid), gov.supplier_command_centre(uuid), gov.release_skill_version(text, text, jsonb),
  gov.set_skill_kill_switch(text, boolean), gov.ai_skill_enabled(text), gov.record_ai_decision(uuid, text), gov.ai_budget_state(uuid),
  gov.ai_may_run(uuid, text), gov.set_connector_status(uuid, text), gov.enqueue_connector_job(uuid, text, text, jsonb, text),
  gov.resolve_connector_job(uuid, text), gov.import_suppliers(uuid, jsonb), gov.connector_scopes(text), gov.connector_owned_fields(text)
  to authenticated;
-- Public mode (before sign-up): score, save and read back an anonymous result.
grant execute on function gov.compass_questions(), gov.compass_options(), gov.compass_score(jsonb),
  gov.save_compass(jsonb, uuid, uuid, uuid), gov.compass_by_token(text)
  to anon, authenticated;
-- Explanations are written by the gov-assist function (service role) after validation.
revoke execute on function gov.set_compass_explanation(uuid, text, text) from public, anon, authenticated;
-- The AI policy check is for the orchestrator (service role) only.
revoke execute on function gov.ai_policy_check(uuid, text, text, jsonb, uuid, uuid) from public, anon, authenticated;
