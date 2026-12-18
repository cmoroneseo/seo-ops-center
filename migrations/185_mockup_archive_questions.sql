-- Migration 185: Client questions on design mockups, including placeholders
-- found in the page copy.
--
-- Archiving already lives on approval_requests (archived_at, archived_by).
-- archive_approval_request revokes any live client link. This migration does
-- not replace that. It stores the questions staff show on the review link,
-- and the client's answer or request to leave a detail out.
--
-- New functions are service-role only. Client routes must pass a review-token
-- hash; dismissed questions are never returned.

begin;

alter table public.approval_public_hits drop constraint approval_public_hits_action_check;
alter table public.approval_public_hits add constraint approval_public_hits_action_check
  check (action in ('read', 'submit', 'upload', 'comment', 'question'));

create table public.mockup_client_questions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  request_id uuid not null references public.approval_requests(id) on delete cascade,
  mockup_page_id text,
  placeholder text,
  context text,
  prompt text not null,
  visibility text not null default 'client',
  source text not null,
  addressed_at timestamptz,
  addressed_by uuid references public.users(id),
  position integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mockup_client_questions_visibility_check check (visibility in ('client', 'dismissed')),
  constraint mockup_client_questions_source_check check (source in ('detected', 'custom')),
  constraint mockup_client_questions_prompt_check check (char_length(btrim(prompt)) between 1 and 500),
  constraint mockup_client_questions_placeholder_check check (
    placeholder is null or placeholder ~ '^\[[^\[\]]{1,160}\]$'
  ),
  constraint mockup_client_questions_context_check check (context is null or char_length(context) <= 240),
  constraint mockup_client_questions_page_check check (
    mockup_page_id is null or mockup_page_id ~ '^[a-z0-9][a-z0-9-]{0,39}$'
  ),
  constraint mockup_client_questions_shape_check check (
    (source = 'detected' and placeholder is not null and mockup_page_id is not null)
    or (source = 'custom' and placeholder is null)
  ),
  constraint mockup_client_questions_position_check check (position between 1 and 80),
  constraint mockup_client_questions_position_unique unique (request_id, position),
  constraint mockup_client_questions_addressed_check check ((addressed_at is null) = (addressed_by is null))
);

create unique index mockup_client_questions_detected_key
  on public.mockup_client_questions (request_id, mockup_page_id, placeholder)
  where source = 'detected';

create index mockup_client_questions_request_idx
  on public.mockup_client_questions (request_id, position);

create table public.mockup_client_question_answers (
  question_id uuid primary key references public.mockup_client_questions(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  request_id uuid not null references public.approval_requests(id) on delete cascade,
  kind text not null,
  body text,
  updated_at timestamptz not null default now(),
  constraint mockup_client_question_answers_kind_check check (kind in ('answer', 'remove')),
  constraint mockup_client_question_answers_body_check check (
    (kind = 'remove' and body is null)
    or (kind = 'answer' and char_length(btrim(body)) between 1 and 2000)
  )
);

create index mockup_client_question_answers_request_idx
  on public.mockup_client_question_answers (request_id);

drop trigger if exists mockup_client_questions_org on public.mockup_client_questions;
create trigger mockup_client_questions_org
  before insert or update on public.mockup_client_questions
  for each row execute function public.approval_child_org();

drop trigger if exists mockup_client_question_answers_org on public.mockup_client_question_answers;
create trigger mockup_client_question_answers_org
  before insert or update on public.mockup_client_question_answers
  for each row execute function public.approval_child_org();

create or replace function public.mockup_question_answer_scope()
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
    raise exception 'question answer is out of scope' using errcode = '23514';
  end if;
  return new;
end;
$fn$;

drop trigger if exists mockup_client_question_answers_scope on public.mockup_client_question_answers;
create trigger mockup_client_question_answers_scope
  before insert or update on public.mockup_client_question_answers
  for each row execute function public.mockup_question_answer_scope();

create or replace function public.mockup_question_page_ok(p_payload jsonb, p_page_id text)
returns boolean
language sql
immutable
security invoker
set search_path = pg_catalog, public
as $fn$
  select case
    when p_page_id is null then true
    when p_page_id !~ '^[a-z0-9][a-z0-9-]{0,39}$' then false
    when jsonb_typeof(p_payload->'pages') = 'array' then exists (
      select 1 from jsonb_array_elements(p_payload->'pages') as page where page->>'id' = p_page_id
    )
    else p_page_id = 'page'
  end;
$fn$;

create or replace function public.sync_mockup_placeholders(
  p_actor uuid,
  p_request_id uuid,
  p_findings jsonb,
  p_now timestamptz
) returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  r public.approval_requests%rowtype;
  v_payload jsonb;
  finding jsonb;
  v_page text;
  v_placeholder text;
  v_context text;
  v_prompt text;
  v_pos integer;
  v_count integer;
  v_inserted integer := 0;
begin
  if p_now is null or jsonb_typeof(p_findings) is distinct from 'array' or jsonb_array_length(p_findings) > 40 then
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

  for finding in select value from jsonb_array_elements(p_findings) loop
    v_page := nullif(finding->>'mockupPageId', '');
    v_placeholder := finding->>'placeholder';
    v_context := nullif(finding->>'context', '');
    v_prompt := finding->>'prompt';
    if v_page is null or not public.mockup_question_page_ok(v_payload, v_page)
      or v_placeholder is null or v_placeholder !~ '^\[[^\[\]]{1,160}\]$'
      or v_prompt is null or char_length(btrim(v_prompt)) < 1 or char_length(v_prompt) > 500
      or (v_context is not null and char_length(v_context) > 240) then
      return public.gbp_approval_fail('invalid_request');
    end if;
  end loop;

  select count(*) into v_count from public.mockup_client_questions where request_id = r.id;
  select coalesce(max(position), 0) into v_pos from public.mockup_client_questions where request_id = r.id;
  for finding in select value from jsonb_array_elements(p_findings) loop
    exit when v_count >= 80;
    v_page := finding->>'mockupPageId';
    v_placeholder := finding->>'placeholder';
    v_context := nullif(finding->>'context', '');
    v_prompt := btrim(finding->>'prompt');
    if exists (
      select 1 from public.mockup_client_questions
      where request_id = r.id and source = 'detected'
        and mockup_page_id = v_page and placeholder = v_placeholder
    ) then
      continue;
    end if;
    v_pos := v_pos + 1;
    v_count := v_count + 1;
    begin
      insert into public.mockup_client_questions (
        organization_id, request_id, mockup_page_id, placeholder, context, prompt, visibility, source, position, updated_at
      ) values (
        r.organization_id, r.id, v_page, v_placeholder, v_context, v_prompt, 'client', 'detected', v_pos, p_now
      );
      v_inserted := v_inserted + 1;
    exception when unique_violation then
      null;
    end;
  end loop;
  return jsonb_build_object('ok', true, 'inserted', v_inserted);
exception
  when unique_violation or check_violation then return public.gbp_approval_fail('invalid_request');
end;
$fn$;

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
    if not exists (select 1 from public.mockup_client_question_answers where question_id = q.id) then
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
    'answerBody', a.body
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
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or p_now is null or p_kind not in ('answer', 'remove') then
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
  if p_kind = 'answer' then
    v_body := btrim(coalesce(p_body, ''));
    if char_length(v_body) < 1 or char_length(v_body) > 2000 then
      return public.gbp_approval_fail('invalid_request');
    end if;
  else
    v_body := null;
  end if;
  insert into public.approval_public_hits (token_hash, action, created_at) values (p_token_hash, 'question', p_now);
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

alter table public.mockup_client_questions enable row level security;
alter table public.mockup_client_question_answers enable row level security;

drop policy if exists mockup_client_questions_select on public.mockup_client_questions;
create policy mockup_client_questions_select on public.mockup_client_questions
  for select to authenticated
  using (organization_id in (select public.get_user_org_ids()));

drop policy if exists mockup_client_question_answers_select on public.mockup_client_question_answers;
create policy mockup_client_question_answers_select on public.mockup_client_question_answers
  for select to authenticated
  using (organization_id in (select public.get_user_org_ids()));

revoke all on table public.mockup_client_questions from public, anon, authenticated;
revoke all on table public.mockup_client_question_answers from public, anon, authenticated;
grant select on table public.mockup_client_questions to authenticated;
grant select on table public.mockup_client_question_answers to authenticated;
grant all on table public.mockup_client_questions to service_role;
grant all on table public.mockup_client_question_answers to service_role;

revoke all on function
  public.mockup_question_answer_scope(),
  public.mockup_question_page_ok(jsonb, text),
  public.sync_mockup_placeholders(uuid, uuid, jsonb, timestamptz),
  public.curate_mockup_question(uuid, uuid, text, uuid, text, text, timestamptz),
  public.list_mockup_client_questions(text, timestamptz),
  public.answer_mockup_client_question(text, uuid, text, text, timestamptz)
  from public, anon, authenticated;
grant execute on function
  public.mockup_question_page_ok(jsonb, text),
  public.sync_mockup_placeholders(uuid, uuid, jsonb, timestamptz),
  public.curate_mockup_question(uuid, uuid, text, uuid, text, text, timestamptz),
  public.list_mockup_client_questions(text, timestamptz),
  public.answer_mockup_client_question(text, uuid, text, text, timestamptz)
  to service_role;

commit;
