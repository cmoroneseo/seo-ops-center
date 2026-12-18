-- Migration 186: Threads and on-page anchors for mockup questions.
--
-- Existing mockup_client_questions and mockup_client_question_answers rows stay
-- as they are. A saved answer is still the client's first message. Later notes
-- from the client or the team are replies. Optional pin and highlight columns
-- let someone place a question on the page. A blank with no page highlights
-- wherever that text appears. Nothing here deletes or rewrites an old answer.

begin;

alter table public.mockup_client_questions
  add column if not exists anchor_kind text,
  add column if not exists anchor_quote text,
  add column if not exists anchor_start integer,
  add column if not exists anchor_end integer,
  add column if not exists anchor_prefix text,
  add column if not exists anchor_suffix text,
  add column if not exists pin_viewport text,
  add column if not exists pin_x_pct numeric,
  add column if not exists pin_y_pct numeric,
  add column if not exists pin_selector text;

alter table public.mockup_client_questions drop constraint if exists mockup_client_questions_shape_check;
alter table public.mockup_client_questions add constraint mockup_client_questions_shape_check check (
  (source = 'detected' and placeholder is not null)
  or (source = 'custom' and placeholder is null)
);

alter table public.mockup_client_questions drop constraint if exists mockup_client_questions_anchor_kind_check;
alter table public.mockup_client_questions add constraint mockup_client_questions_anchor_kind_check
  check (anchor_kind is null or anchor_kind in ('highlight', 'pin'));

alter table public.mockup_client_questions drop constraint if exists mockup_client_questions_pin_viewport_check;
alter table public.mockup_client_questions add constraint mockup_client_questions_pin_viewport_check
  check (pin_viewport is null or pin_viewport in ('desktop', 'mobile'));

alter table public.mockup_client_questions drop constraint if exists mockup_client_questions_anchor_shape_check;
alter table public.mockup_client_questions add constraint mockup_client_questions_anchor_shape_check check (
  (anchor_kind is null
    and anchor_quote is null and anchor_start is null and anchor_end is null
    and anchor_prefix is null and anchor_suffix is null
    and pin_viewport is null and pin_x_pct is null and pin_y_pct is null and pin_selector is null)
  or (anchor_kind = 'highlight'
    and anchor_quote is not null and char_length(anchor_quote) between 1 and 1000
    and anchor_start is not null and anchor_end is not null and anchor_end > anchor_start
    and anchor_end - anchor_start <= 1000
    and pin_viewport is null and pin_x_pct is null and pin_y_pct is null and pin_selector is null
    and (anchor_prefix is null or char_length(anchor_prefix) <= 80)
    and (anchor_suffix is null or char_length(anchor_suffix) <= 80))
  or (anchor_kind = 'pin'
    and anchor_quote is null and anchor_start is null and anchor_end is null
    and anchor_prefix is null and anchor_suffix is null
    and pin_viewport is not null
    and pin_x_pct between 0 and 100 and pin_y_pct between 0 and 100
    and (pin_selector is null or char_length(pin_selector) <= 240))
);

create unique index if not exists mockup_client_questions_detected_packet_key
  on public.mockup_client_questions (request_id, placeholder)
  where source = 'detected' and mockup_page_id is null;

create table if not exists public.mockup_client_question_replies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  request_id uuid not null references public.approval_requests(id) on delete cascade,
  question_id uuid not null references public.mockup_client_questions(id) on delete cascade,
  author_role text not null,
  author_id uuid references public.users(id),
  body text not null,
  created_at timestamptz not null default now(),
  constraint mockup_client_question_replies_role_check check (author_role in ('client', 'staff')),
  constraint mockup_client_question_replies_author_check check (
    (author_role = 'staff' and author_id is not null)
    or (author_role = 'client' and author_id is null)
  ),
  constraint mockup_client_question_replies_body_check check (char_length(btrim(body)) between 1 and 2000)
);

create index if not exists mockup_client_question_replies_question_idx
  on public.mockup_client_question_replies (question_id, created_at);

drop trigger if exists mockup_client_question_replies_org on public.mockup_client_question_replies;
create trigger mockup_client_question_replies_org
  before insert or update on public.mockup_client_question_replies
  for each row execute function public.approval_child_org();

create or replace function public.mockup_question_reply_scope()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  parent public.mockup_client_questions%rowtype;
begin
  select * into parent from public.mockup_client_questions where id = new.question_id;
  if parent.id is null
    or parent.request_id is distinct from new.request_id
    or parent.organization_id is distinct from new.organization_id then
    raise exception 'question reply is out of scope' using errcode = '23514';
  end if;
  return new;
end;
$fn$;

drop trigger if exists mockup_client_question_replies_scope on public.mockup_client_question_replies;
create trigger mockup_client_question_replies_scope
  before insert or update on public.mockup_client_question_replies
  for each row execute function public.mockup_question_reply_scope();

create or replace function public.curate_mockup_question(
  p_actor uuid,
  p_request_id uuid,
  p_action text,
  p_question_id uuid,
  p_prompt text,
  p_page_id text,
  p_now timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  r public.approval_requests%rowtype;
  q public.mockup_client_questions%rowtype;
  v_payload jsonb;
  v_page text;
  v_pos integer;
  v_id uuid;
begin
  if p_now is null or p_action not in ('include', 'dismiss', 'edit', 'address', 'reopen', 'add') then
    return public.gbp_approval_fail('invalid_request');
  end if;
  select * into r from public.approval_requests where id = p_request_id for update;
  if not found or r.item_type <> 'mockup' then return public.gbp_approval_fail('not_found'); end if;
  if not public.gbp_approval_writer(p_actor, r.organization_id) then return public.gbp_approval_fail('forbidden'); end if;
  if r.archived_at is not null then return public.gbp_approval_fail('archived'); end if;
  select v.payload into v_payload
  from public.approval_items i
  join public.approval_item_versions v on v.id = i.current_version_id
  where i.request_id = r.id and i.item_type = 'mockup';
  if v_payload is null then return public.gbp_approval_fail('invalid_request'); end if;

  if p_action = 'add' then
    v_page := nullif(p_page_id, '');
    if p_prompt is null or char_length(btrim(p_prompt)) < 1 or char_length(p_prompt) > 500
      or not public.mockup_question_page_ok(v_payload, v_page) then
      return public.gbp_approval_fail('invalid_request');
    end if;
    select count(*) into v_pos from public.mockup_client_questions where request_id = r.id;
    if v_pos >= 80 then return public.gbp_approval_fail('limit'); end if;
    select coalesce(max(position), 0) + 1 into v_pos from public.mockup_client_questions where request_id = r.id;
    insert into public.mockup_client_questions (
      organization_id, request_id, mockup_page_id, prompt, visibility, source, position, updated_at
    ) values (
      r.organization_id, r.id, v_page, btrim(p_prompt), 'client', 'custom', v_pos, p_now
    ) returning id into v_id;
    return jsonb_build_object('ok', true, 'questionId', v_id);
  end if;

  select * into q from public.mockup_client_questions where id = p_question_id and request_id = r.id for update;
  if not found then return public.gbp_approval_fail('not_found'); end if;
  if p_action = 'include' then
    update public.mockup_client_questions set visibility = 'client', updated_at = p_now where id = q.id;
  elsif p_action = 'dismiss' then
    update public.mockup_client_questions set visibility = 'dismissed', updated_at = p_now where id = q.id;
  elsif p_action = 'edit' then
    if p_prompt is null or char_length(btrim(p_prompt)) < 1 or char_length(p_prompt) > 500 then
      return public.gbp_approval_fail('invalid_request');
    end if;
    update public.mockup_client_questions set prompt = btrim(p_prompt), updated_at = p_now where id = q.id;
  elsif p_action = 'address' then
    if not exists (select 1 from public.mockup_client_question_answers where question_id = q.id)
      and not exists (select 1 from public.mockup_client_question_replies where question_id = q.id) then
      return public.gbp_approval_fail('no_answer');
    end if;
    update public.mockup_client_questions
      set addressed_at = p_now, addressed_by = p_actor, updated_at = p_now
      where id = q.id;
  elsif p_action = 'reopen' then
    update public.mockup_client_questions
      set addressed_at = null, addressed_by = null, updated_at = p_now
      where id = q.id;
  end if;
  return jsonb_build_object('ok', true, 'questionId', q.id);
exception
  when check_violation then return public.gbp_approval_fail('invalid_request');
end;
$fn$;

create or replace function public.list_mockup_client_questions(p_token_hash text, p_now timestamptz)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  v_link public.approval_links%rowtype;
  v_request public.approval_requests%rowtype;
  v_questions jsonb;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or p_now is null then
    return public.gbp_approval_fail('not_found');
  end if;
  select * into v_link from public.approval_links where token_hash = p_token_hash;
  if not found then return public.gbp_approval_fail('not_found'); end if;
  select * into v_request from public.approval_requests where id = v_link.request_id;
  if not found or v_request.item_type <> 'mockup' or v_request.stage <> 'sent' or v_request.archived_at is not null then
    return public.gbp_approval_fail('not_found');
  end if;
  if v_link.revoked_at is not null then return public.gbp_approval_fail('revoked'); end if;
  if v_link.expires_at <= p_now then return public.gbp_approval_fail('expired'); end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id,
    'prompt', q.prompt,
    'mockupPageId', q.mockup_page_id,
    'answerKind', a.kind,
    'answerBody', a.body,
    'blank', q.placeholder,
    'anchorKind', q.anchor_kind,
    'quote', q.anchor_quote,
    'rangeStart', q.anchor_start,
    'rangeEnd', q.anchor_end,
    'quotePrefix', q.anchor_prefix,
    'quoteSuffix', q.anchor_suffix,
    'pinViewport', q.pin_viewport,
    'pinX', q.pin_x_pct,
    'pinY', q.pin_y_pct,
    'pinSelector', q.pin_selector,
    'addressed', q.addressed_at is not null,
    'replies', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', reply.id,
        'role', reply.author_role,
        'body', reply.body,
        'at', reply.created_at
      ) order by reply.created_at, reply.id)
      from public.mockup_client_question_replies reply
      where reply.question_id = q.id
    ), '[]'::jsonb)
  ) order by q.position), '[]'::jsonb) into v_questions
  from public.mockup_client_questions q
  left join public.mockup_client_question_answers a on a.question_id = q.id
  where q.request_id = v_request.id and q.visibility = 'client';
  return jsonb_build_object('ok', true, 'questions', v_questions);
end;
$fn$;

create or replace function public.answer_mockup_client_question(
  p_token_hash text,
  p_question_id uuid,
  p_kind text,
  p_body text,
  p_now timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  v_link public.approval_links%rowtype;
  v_request public.approval_requests%rowtype;
  v_item public.approval_items%rowtype;
  q public.mockup_client_questions%rowtype;
  v_body text;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or p_now is null or p_kind not in ('answer', 'remove', 'clear') then
    return public.gbp_approval_fail('invalid_request');
  end if;
  select * into v_link from public.approval_links where token_hash = p_token_hash;
  if not found then return public.gbp_approval_fail('not_found'); end if;
  select * into v_request from public.approval_requests where id = v_link.request_id for update;
  if not found or v_request.item_type <> 'mockup' or v_request.stage <> 'sent' or v_request.archived_at is not null then
    return public.gbp_approval_fail('not_found');
  end if;
  select * into v_link from public.approval_links where id = v_link.id for update;
  if v_link.revoked_at is not null then return public.gbp_approval_fail('revoked'); end if;
  if v_link.expires_at <= p_now then return public.gbp_approval_fail('expired'); end if;
  if public.gbp_approval_hit_count(p_token_hash, 'question', p_now) >= 60 then
    return public.gbp_approval_fail('rate_limited');
  end if;
  select * into q from public.mockup_client_questions
    where id = p_question_id and request_id = v_request.id and visibility = 'client'
    for update;
  if not found then return public.gbp_approval_fail('not_found'); end if;
  select * into v_item from public.approval_items where request_id = v_request.id and item_type = 'mockup';
  if not found then return public.gbp_approval_fail('not_found'); end if;
  if v_item.status = 'approved' then return public.gbp_approval_fail('finalized'); end if;
  insert into public.approval_public_hits (token_hash, action, created_at) values (p_token_hash, 'question', p_now);
  if p_kind = 'clear' then
    delete from public.mockup_client_question_answers where question_id = q.id;
    update public.mockup_client_questions
      set addressed_at = null, addressed_by = null, updated_at = p_now
      where id = q.id;
    return jsonb_build_object('ok', true, 'questionId', q.id, 'kind', 'clear', 'body', null);
  end if;
  if p_kind = 'answer' then
    v_body := btrim(coalesce(p_body, ''));
    if char_length(v_body) < 1 or char_length(v_body) > 2000 then
      return public.gbp_approval_fail('invalid_request');
    end if;
  else
    v_body := null;
  end if;
  insert into public.mockup_client_question_answers (question_id, organization_id, request_id, kind, body, updated_at)
  values (q.id, v_request.organization_id, v_request.id, p_kind, v_body, p_now)
  on conflict (question_id) do update
    set kind = excluded.kind, body = excluded.body, updated_at = excluded.updated_at;
  update public.mockup_client_questions
    set addressed_at = null, addressed_by = null, updated_at = p_now
    where id = q.id;
  return jsonb_build_object('ok', true, 'questionId', q.id, 'kind', p_kind, 'body', v_body);
exception
  when check_violation then return public.gbp_approval_fail('invalid_request');
end;
$fn$;

create or replace function public.reply_mockup_client_question(
  p_token_hash text,
  p_actor uuid,
  p_question_id uuid,
  p_body text,
  p_now timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  v_link public.approval_links%rowtype;
  v_request public.approval_requests%rowtype;
  v_item public.approval_items%rowtype;
  q public.mockup_client_questions%rowtype;
  v_body text;
  v_id uuid;
  v_role text;
begin
  v_body := btrim(coalesce(p_body, ''));
  if p_now is null or p_question_id is null or char_length(v_body) < 1 or char_length(v_body) > 2000
    or (p_token_hash is null) = (p_actor is null) then
    return public.gbp_approval_fail('invalid_request');
  end if;
  if p_token_hash is not null then
    if p_token_hash !~ '^[0-9a-f]{64}$' then return public.gbp_approval_fail('invalid_request'); end if;
    select * into v_link from public.approval_links where token_hash = p_token_hash;
    if not found then return public.gbp_approval_fail('not_found'); end if;
    select * into v_request from public.approval_requests where id = v_link.request_id for update;
    if not found or v_request.item_type <> 'mockup' or v_request.stage <> 'sent' or v_request.archived_at is not null then
      return public.gbp_approval_fail('not_found');
    end if;
    select * into v_link from public.approval_links where id = v_link.id for update;
    if v_link.revoked_at is not null then return public.gbp_approval_fail('revoked'); end if;
    if v_link.expires_at <= p_now then return public.gbp_approval_fail('expired'); end if;
    if public.gbp_approval_hit_count(p_token_hash, 'question', p_now) >= 60 then
      return public.gbp_approval_fail('rate_limited');
    end if;
    select * into q from public.mockup_client_questions
      where id = p_question_id and request_id = v_request.id and visibility = 'client'
      for update;
    if not found then return public.gbp_approval_fail('not_found'); end if;
    select * into v_item from public.approval_items where request_id = v_request.id and item_type = 'mockup';
    if not found then return public.gbp_approval_fail('not_found'); end if;
    if v_item.status = 'approved' then return public.gbp_approval_fail('finalized'); end if;
    insert into public.approval_public_hits (token_hash, action, created_at) values (p_token_hash, 'question', p_now);
    v_role := 'client';
  else
    select * into v_request from public.approval_requests where id = (
      select request_id from public.mockup_client_questions where id = p_question_id
    ) for update;
    if not found or v_request.item_type <> 'mockup' then return public.gbp_approval_fail('not_found'); end if;
    if not public.gbp_approval_writer(p_actor, v_request.organization_id) then return public.gbp_approval_fail('forbidden'); end if;
    if v_request.archived_at is not null then return public.gbp_approval_fail('archived'); end if;
    select * into q from public.mockup_client_questions
      where id = p_question_id and request_id = v_request.id
      for update;
    if not found then return public.gbp_approval_fail('not_found'); end if;
    v_role := 'staff';
  end if;
  insert into public.mockup_client_question_replies (
    organization_id, request_id, question_id, author_role, author_id, body, created_at
  ) values (
    v_request.organization_id, v_request.id, q.id, v_role,
    case when v_role = 'staff' then p_actor else null end,
    v_body, p_now
  ) returning id into v_id;
  if v_role = 'client' then
    update public.mockup_client_questions
      set addressed_at = null, addressed_by = null, updated_at = p_now
      where id = q.id;
  else
    update public.mockup_client_questions set updated_at = p_now where id = q.id;
  end if;
  return jsonb_build_object('ok', true, 'questionId', q.id, 'replyId', v_id, 'role', v_role);
exception
  when check_violation then return public.gbp_approval_fail('invalid_request');
end;
$fn$;

create or replace function public.place_mockup_client_question(
  p_actor uuid,
  p_request_id uuid,
  p_prompt text,
  p_page_id text,
  p_anchor jsonb,
  p_now timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  r public.approval_requests%rowtype;
  v_payload jsonb;
  v_page text;
  v_pos integer;
  v_id uuid;
  v_kind text;
  v_quote text;
  v_start integer;
  v_end integer;
  v_prefix text;
  v_suffix text;
  v_viewport text;
  v_x numeric;
  v_y numeric;
  v_selector text;
begin
  if p_now is null or p_prompt is null or char_length(btrim(p_prompt)) < 1 or char_length(p_prompt) > 500 then
    return public.gbp_approval_fail('invalid_request');
  end if;
  if p_anchor is not null and jsonb_typeof(p_anchor) is distinct from 'object' then
    return public.gbp_approval_fail('invalid_request');
  end if;
  select * into r from public.approval_requests where id = p_request_id for update;
  if not found or r.item_type <> 'mockup' then return public.gbp_approval_fail('not_found'); end if;
  if not public.gbp_approval_writer(p_actor, r.organization_id) then return public.gbp_approval_fail('forbidden'); end if;
  if r.archived_at is not null then return public.gbp_approval_fail('archived'); end if;
  select v.payload into v_payload
  from public.approval_items i
  join public.approval_item_versions v on v.id = i.current_version_id
  where i.request_id = r.id and i.item_type = 'mockup';
  if v_payload is null then return public.gbp_approval_fail('invalid_request'); end if;
  v_page := nullif(p_page_id, '');
  if not public.mockup_question_page_ok(v_payload, v_page) then
    return public.gbp_approval_fail('invalid_request');
  end if;
  v_kind := case when p_anchor is null then null else nullif(p_anchor->>'kind', '') end;
  if v_kind is null then
    v_kind := null;
  elsif v_kind = 'highlight' then
    if v_page is null then return public.gbp_approval_fail('invalid_request'); end if;
    v_quote := p_anchor->>'quote';
    v_start := (p_anchor->>'start')::integer;
    v_end := (p_anchor->>'end')::integer;
    v_prefix := nullif(p_anchor->>'prefix', '');
    v_suffix := nullif(p_anchor->>'suffix', '');
    if v_quote is null or char_length(v_quote) < 1 or char_length(v_quote) > 1000
      or v_start is null or v_end is null or v_start < 0 then
      return public.gbp_approval_fail('invalid_request');
    end if;
    if v_end <= v_start or v_end - v_start > 1000
      or (v_prefix is not null and char_length(v_prefix) > 80)
      or (v_suffix is not null and char_length(v_suffix) > 80) then
      return public.gbp_approval_fail('invalid_request');
    end if;
  elsif v_kind = 'pin' then
    if v_page is null then return public.gbp_approval_fail('invalid_request'); end if;
    v_viewport := p_anchor->>'viewport';
    v_x := round((p_anchor->>'xPct')::numeric, 6);
    v_y := round((p_anchor->>'yPct')::numeric, 6);
    v_selector := nullif(p_anchor->>'selector', '');
    if v_viewport not in ('desktop', 'mobile') or v_x is null or v_y is null
      or v_x < 0 or v_x > 100 or v_y < 0 or v_y > 100
      or (v_selector is not null and char_length(v_selector) > 240) then
      return public.gbp_approval_fail('invalid_request');
    end if;
  else
    return public.gbp_approval_fail('invalid_request');
  end if;
  select count(*) into v_pos from public.mockup_client_questions where request_id = r.id;
  if v_pos >= 80 then return public.gbp_approval_fail('limit'); end if;
  select coalesce(max(position), 0) + 1 into v_pos from public.mockup_client_questions where request_id = r.id;
  insert into public.mockup_client_questions (
    organization_id, request_id, mockup_page_id, prompt, visibility, source, position, updated_at,
    anchor_kind, anchor_quote, anchor_start, anchor_end, anchor_prefix, anchor_suffix,
    pin_viewport, pin_x_pct, pin_y_pct, pin_selector
  ) values (
    r.organization_id, r.id, v_page, btrim(p_prompt), 'client', 'custom', v_pos, p_now,
    v_kind, v_quote, v_start, v_end, v_prefix, v_suffix, v_viewport, v_x, v_y, v_selector
  ) returning id into v_id;
  return jsonb_build_object('ok', true, 'questionId', v_id);
exception
  when check_violation or invalid_text_representation or numeric_value_out_of_range then
    return public.gbp_approval_fail('invalid_request');
end;
$fn$;

alter table public.mockup_client_question_replies enable row level security;

drop policy if exists mockup_client_question_replies_select on public.mockup_client_question_replies;
create policy mockup_client_question_replies_select on public.mockup_client_question_replies
  for select to authenticated
  using (organization_id in (select public.get_user_org_ids()));

revoke all on table public.mockup_client_question_replies from public, anon, authenticated;
grant select on table public.mockup_client_question_replies to authenticated;
grant all on table public.mockup_client_question_replies to service_role;

revoke all on function
  public.mockup_question_reply_scope(),
  public.reply_mockup_client_question(text, uuid, uuid, text, timestamptz),
  public.place_mockup_client_question(uuid, uuid, text, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function
  public.reply_mockup_client_question(text, uuid, uuid, text, timestamptz),
  public.place_mockup_client_question(uuid, uuid, text, text, jsonb, timestamptz)
  to service_role;

commit;
