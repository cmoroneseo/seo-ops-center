-- Migration 184: Design mockups can be shared on one client review link.
-- Several HTML pages live in one mockup payload. Clients approve or request
-- changes, and can pin or highlight the page they are looking at. Storage keys
-- stay off the public payload. Internal review links stay staff-only.
begin;

alter table public.approval_requests drop constraint approval_requests_mockup_draft_check;
alter table public.approval_requests add constraint approval_requests_mockup_actor_check check (
  item_type <> 'mockup' or (
    (created_via = 'app' and bot_key_id is null) or (created_via = 'bot' and bot_key_id is not null)
  )
);
alter table public.approval_items drop constraint approval_items_mockup_unreleased_check;

alter table public.approval_comments
  add column mockup_page_id text check (mockup_page_id is null or mockup_page_id ~ '^[a-z0-9][a-z0-9-]{0,39}$');

alter table public.approval_public_hits drop constraint approval_public_hits_action_check;
alter table public.approval_public_hits add constraint approval_public_hits_action_check
  check (action in ('read', 'submit', 'upload', 'comment'));

create or replace function public.approval_mockup_link_guard() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
begin
  if tg_table_name = 'approval_internal_links' and exists (
    select 1 from public.approval_requests where id = new.request_id and item_type = 'mockup'
  ) then
    raise exception 'mockup requests cannot have internal review links' using errcode = '23514';
  end if;
  return new;
end $$;

create or replace function public.approval_mockup_payload_valid(p_payload jsonb, p_org uuid default null) returns boolean
language sql immutable security invoker set search_path = pg_catalog, public as $$
  select coalesce(
    jsonb_typeof(p_payload) = 'object' and pg_column_size(p_payload) <= 8192
    and p_payload - array['htmlKey', 'desktopPngKey', 'mobilePngKey', 'docUrl', 'pages'] = '{}'::jsonb
    and jsonb_typeof(p_payload->'htmlKey') = 'string'
    and not exists (
      select 1 from (values ('htmlKey', 'html'), ('desktopPngKey', 'png'), ('mobilePngKey', 'png')) f(k, ext)
      where p_payload->>f.k is not null and (
        (p_payload->>f.k) !~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.' || f.ext || '$')
        or (p_org is not null and split_part(p_payload->>f.k, '/', 1) <> p_org::text)
        or split_part(p_payload->>f.k, '/', 2) <> split_part(p_payload->>'htmlKey', '/', 2)
      )
    )
    and (p_payload->'pages' is null or (
      jsonb_typeof(p_payload->'pages') = 'array'
      and jsonb_array_length(p_payload->'pages') between 1 and 8
      and (select count(distinct page->>'id') from jsonb_array_elements(p_payload->'pages') page) = jsonb_array_length(p_payload->'pages')
      and not exists (
        select 1 from jsonb_array_elements(p_payload->'pages') with ordinality as t(page, ord)
        where jsonb_typeof(page) <> 'object'
          or page - array['id','title','htmlKey'] <> '{}'::jsonb
          or coalesce(page->>'id','') !~ '^[a-z0-9][a-z0-9-]{0,39}$'
          or char_length(btrim(coalesce(page->>'title',''))) < 1
          or char_length(page->>'title') > 120
          or (page->>'htmlKey') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.html$'
          or (p_org is not null and split_part(page->>'htmlKey', '/', 1) <> p_org::text)
          or split_part(page->>'htmlKey', '/', 2) <> split_part(p_payload->>'htmlKey', '/', 2)
          or (ord = 1 and page->>'htmlKey' is distinct from p_payload->>'htmlKey')
      )
    ))
    and (p_payload->>'docUrl' is null or (jsonb_typeof(p_payload->'docUrl') = 'string'
      and char_length(p_payload->>'docUrl') <= 2048 and position(chr(92) in p_payload->>'docUrl') = 0 and p_payload->>'docUrl' ~ '^https://[^[:space:]/?#]+[^[:space:]]*$')),
    false
  );
$$;

create function public.approval_mockup_public_payload(p_payload jsonb) returns jsonb
language sql immutable security invoker set search_path = pg_catalog, public as $$
  select jsonb_build_object('pages', case
    when jsonb_typeof(p_payload->'pages') = 'array' then coalesce((
      select jsonb_agg(jsonb_build_object('id', page->>'id', 'title', page->>'title') order by ord)
      from jsonb_array_elements(p_payload->'pages') with ordinality as t(page, ord)
    ), '[]'::jsonb)
    else jsonb_build_array(jsonb_build_object('id', 'page', 'title', 'Design'))
  end);
$$;

create or replace function public.approval_visible_with_media(
  p_type text, p_payload jsonb, p_photo text, p_photos text[], p_video text, p_poster text
)
returns jsonb language sql security definer set search_path = pg_catalog, public as $$
  select case when p_type = 'mockup' then jsonb_build_object(
    'html', p_payload->>'htmlKey', 'desktop', p_payload->>'desktopPngKey', 'mobile', p_payload->>'mobilePngKey',
    'pages', coalesce(p_payload->'pages', '[]'::jsonb)) else public.approval_visible(p_type,p_payload,p_photo) || case when p_type = 'gbp_post'
    then jsonb_build_object('photos',p_photos,'video',p_video,'videoPoster',p_poster) else '{}'::jsonb end end;
$$;

create or replace function public.post_approval_version(
  p_actor uuid,
  p_request_id uuid,
  p_items jsonb,
  p_now timestamptz,
  p_bot_key_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  v_request public.approval_requests%rowtype;
  v_entry jsonb;
  v_item public.approval_items%rowtype;
  v_current public.approval_item_versions%rowtype;
  v_clean jsonb;
  v_paths text[];
  v_video text;
  v_poster text;
  v_note text;
  v_source text;
  v_source_response uuid;
  v_changed boolean;
  v_any_changed boolean := false;
  v_version_id uuid;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 then
    return public.gbp_approval_fail('invalid_request');
  end if;
  select * into v_request from public.approval_requests where id = p_request_id for update;
  if not found then
    return public.gbp_approval_fail('not_found');
  end if;
  if not public.gbp_approval_writer(p_actor, v_request.organization_id) then
    return public.gbp_approval_fail('forbidden');
  end if;

  if p_bot_key_id is not null and (v_request.item_type <> 'mockup' or not exists (
    select 1 from public.bot_api_keys where id = p_bot_key_id
      and organization_id = v_request.organization_id and revoked_at is null
  )) then return public.gbp_approval_fail('forbidden'); end if;

  if v_request.item_type = 'mockup' then
    if v_request.archived_at is not null then return public.gbp_approval_fail('archived'); end if;
    if p_bot_key_id is null and exists (select 1 from public.approval_bot_actors where user_id = p_actor) then
      return public.gbp_approval_fail('forbidden');
    end if;
    if jsonb_array_length(p_items) <> 1 then return public.gbp_approval_fail('invalid_request'); end if;
  end if;

  for v_entry in select value from jsonb_array_elements(p_items)
  loop
    select * into v_item
    from public.approval_items
    where id = (v_entry->>'itemId')::uuid and request_id = p_request_id
    for update;
    if not found then
      raise exception 'out_of_scope' using errcode = 'P0001';
    end if;
    if (v_entry ? 'itemType' and v_entry->>'itemType' is distinct from v_item.item_type) then raise exception 'invalid_request' using errcode='P0001'; end if;
    select * into v_current from public.approval_item_versions where id = v_item.current_version_id;
    -- A retried complete call for the same upload is idempotent under the request lock.
    if v_request.item_type = 'mockup' and exists (
      select 1 from public.approval_item_versions
      where item_id = v_item.id and created_by = p_actor and payload = v_entry->'payload'
    ) then return jsonb_build_object('ok', true, 'changed', false); end if;
    if v_entry ? 'expectedVersionId' and v_entry->>'expectedVersionId' is distinct from v_current.id::text then
      raise exception 'conflict' using errcode = 'P0001';
    end if;
    v_clean := public.approval_clean_item_with_media(v_request.item_type,v_entry);
    if v_clean is null then
      raise exception 'invalid_request' using errcode = 'P0001';
    end if;
    v_video := v_clean->>'video';
    v_poster := v_clean->>'videoPoster';
    if v_request.item_type='gbp_post' and not (v_entry ? 'videoPath')
      and v_entry->>'photoPath' is null and coalesce(jsonb_array_length(v_clean->'photos'),0)=0 then
      v_video := v_current.video_path;
      v_poster := v_current.video_poster_path;
    end if;
    v_paths := case when v_request.item_type <> 'gbp_post' then null
      when v_video is not null then '{}'::text[]
      when v_entry ? 'photoPaths' then public.approval_photo_paths(v_clean->'photos')
      when not (v_entry ? 'photoPath') and cardinality(v_current.photo_paths) > 1 then v_current.photo_paths
      else public.approval_replace_primary_photo(v_clean->>'photo', v_current.photo_paths)
    end;
    if v_clean->>'photo' like 'gbp-approvals/%' and v_clean->>'photo' not like 'gbp-approvals/' || p_request_id::text || '/%'
       or exists (select 1 from unnest(v_paths) path
          where path like 'gbp-approvals/%' and path not like 'gbp-approvals/' || p_request_id::text || '/%') then
      raise exception 'out_of_scope' using errcode = 'P0001';
    end if;
    v_note := nullif(btrim(coalesce(v_entry->>'changeNote', '')), '');
    v_source := coalesce(v_entry->>'source', 'manual');
    if v_source not in ('manual', 'accepted_suggestion', 'import') then
      raise exception 'invalid_request' using errcode = 'P0001';
    end if;
    v_source_response := nullif(v_entry->>'sourceResponseId', '')::uuid;
    if v_source = 'accepted_suggestion' and not exists (
      select 1 from public.approval_responses
      where id = v_source_response and item_id = v_item.id and request_id = p_request_id
    ) then
      raise exception 'out_of_scope' using errcode = 'P0001';
    end if;
    v_changed := public.approval_visible_with_media(v_request.item_type,v_current.payload,v_current.photo_path,
        v_current.photo_paths,v_current.video_path,v_current.video_poster_path)
      is distinct from public.approval_visible_with_media(v_request.item_type,v_clean->'payload',
        case when v_request.item_type='gbp_post' then v_paths[1] else v_clean->>'photo' end,v_paths,v_video,v_poster);
    if v_changed and v_note is null and v_request.stage='sent' and v_request.item_type <> 'mockup' then
      raise exception 'change_note_required' using errcode = 'P0001';
    end if;
    if char_length(coalesce(v_note, '')) > 500 then
      raise exception 'invalid_request' using errcode = 'P0001';
    end if;
    if v_request.item_type='page' then
      update public.approval_items set page_kind=v_clean#>>'{payload,pageKind}' where id=v_item.id;
    end if;
    insert into public.approval_item_versions (
      organization_id, request_id, item_id, version_no, schema_version,
      payload, photo_path, photo_paths, video_path, video_poster_path, change_note, source, source_response_id, created_by, outline, source_ref
    ) values (
      v_request.organization_id, p_request_id, v_item.id, v_current.version_no + 1, 1,
      v_clean->'payload', case when v_request.item_type='gbp_post' then v_paths[1] else nullif(v_clean->>'photo', '') end, v_paths, v_video, v_poster, v_note, v_source, v_source_response, p_actor, v_entry->'outline', v_entry->'sourceRef'
    ) returning id into v_version_id;
    if v_request.stage='draft' then
      update public.approval_items set current_version_id=v_version_id where id=v_item.id;
      v_any_changed := v_any_changed or v_changed;
      continue;
    end if;
    -- A8 / S1: compare against the version the client was last shown, not the
    -- current one, which may be a staged (accepted but unreleased) suggestion.
    update public.approval_items set current_version_id = v_version_id where id = v_item.id;
    v_changed := public.approval_release_current_versions(p_request_id, v_item.id, p_now);
    v_any_changed := v_any_changed or v_changed;
  end loop;

  update public.approval_requests
    set round = case when v_any_changed and stage='sent' then round + 1 else round end,
        updated_at = p_now
    where id = p_request_id;

  return jsonb_build_object('ok', true, 'changed', v_any_changed);
exception
  when sqlstate 'P0001' then
    return public.gbp_approval_fail(sqlerrm);
  when invalid_text_representation or check_violation then
    return public.gbp_approval_fail('invalid_request');
end;
$fn$;

create or replace function public.send_approval_request(p_actor uuid,p_request_id uuid,p_token_hash text,p_expires_at timestamptz,p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
 r public.approval_requests%rowtype;
 v_link public.approval_links%rowtype;
 link_id uuid;
 v_rotated boolean := false;
 v_changed boolean;
begin
 select * into r from public.approval_requests where id=p_request_id for update;
 if not found then return public.gbp_approval_fail('not_found'); end if;
 if not public.gbp_approval_writer(p_actor,r.organization_id)
 or exists(select 1 from public.approval_bot_actors where user_id=p_actor)
 or not (exists(select 1 from public.organization_members where organization_id=r.organization_id and user_id=p_actor and role in ('owner','admin'))
 or exists(select 1 from public.clients where id=r.client_id and account_manager_id=p_actor)) then return public.gbp_approval_fail('forbidden'); end if;
  if r.archived_at is not null then return public.gbp_approval_fail('archived'); end if;
 if r.stage<>'draft' then return public.gbp_approval_fail('already_sent'); end if;
 if p_now is null or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
 or p_expires_at is null or p_expires_at<=p_now or p_expires_at>p_now+interval '90 days' then return public.gbp_approval_fail('invalid_request'); end if;
 if not exists(select 1 from public.approval_items where request_id=r.id) or exists(
 select 1 from public.approval_items i left join public.approval_item_versions v on v.id=i.current_version_id
 where i.request_id=r.id and (v.id is null or public.approval_clean_item(i.item_type,v.payload,v.photo_path) is null)) then return public.gbp_approval_fail('invalid_request'); end if;
 select * into v_link from public.approval_links where request_id = r.id for update;
 if found then
   if v_link.revoked_at is null then return public.gbp_approval_fail('link_exists'); end if;
   update public.approval_links
     set token_hash = p_token_hash, expires_at = p_expires_at, revoked_at = null,
         extended_at = p_now, created_by = p_actor
     where id = v_link.id;
   link_id := v_link.id;
   v_rotated := true;
   insert into public.approval_events (organization_id, request_id, actor_id, kind, detail, created_at)
     values (r.organization_id, r.id, p_actor, 'link_rotated', '{}'::jsonb, p_now);
 else
   insert into public.approval_links(organization_id,request_id,token_hash,expires_at,created_by,created_at)
   values(r.organization_id,r.id,p_token_hash,p_expires_at,p_actor,p_now) returning id into link_id;
 end if;
 -- A8 / S1: the single release transition resets changed items to pending and unlocks them.
 v_changed := public.approval_release_current_versions(r.id, null, p_now);
 update public.approval_requests set stage='sent',sent_at=p_now,sent_by=p_actor,updated_at=p_now,
   round=case when v_changed then round+1 else round end
   where id=r.id;
 insert into public.approval_events(organization_id,request_id,actor_id,kind,created_at) values(r.organization_id,r.id,p_actor,'request_sent',p_now);
 return jsonb_build_object('ok',true,'linkId',link_id,'rotated',v_rotated);
exception when unique_violation or check_violation then return public.gbp_approval_fail('invalid_request');
end $$;

create or replace function public.release_approval_revision(p_actor uuid,p_request_id uuid,p_now timestamptz) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare r public.approval_requests%rowtype;
begin
 select * into r from public.approval_requests where id=p_request_id for update;
 if not found then return public.gbp_approval_fail('not_found'); end if;
 if not public.gbp_approval_writer(p_actor,r.organization_id) or exists(select 1 from public.approval_bot_actors where user_id=p_actor) then return public.gbp_approval_fail('forbidden'); end if;
  if r.stage<>'sent' or r.archived_at is not null then return public.gbp_approval_fail('invalid_request'); end if;
 if not exists(select 1 from public.approval_items where request_id=r.id and current_version_id<>released_version_id) then return public.gbp_approval_fail('nothing_to_release'); end if;
 perform public.approval_release_current_versions(r.id, null, p_now);
 update public.approval_requests set round=round+1,updated_at=p_now where id=r.id;
 insert into public.approval_events(organization_id,request_id,kind,actor_id,created_at) values(r.organization_id,r.id,'revision_released',p_actor,p_now);
 return jsonb_build_object('ok',true);
end $$;

create or replace function public.issue_gbp_approval_link(
  p_actor uuid,
  p_request_id uuid,
  p_token_hash text,
  p_expires_at timestamptz,
  p_now timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  v_request public.approval_requests%rowtype;
  v_link public.approval_links%rowtype;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return public.gbp_approval_fail('invalid_request');
  end if;
  if p_expires_at is null or p_expires_at <= p_now or p_expires_at > p_now + interval '90 days' then
    return public.gbp_approval_fail('invalid_request');
  end if;
  select * into v_request from public.approval_requests where id = p_request_id for update;
  if not found then
    return public.gbp_approval_fail('not_found');
  end if;
  if not public.gbp_approval_writer(p_actor, v_request.organization_id) then
    return public.gbp_approval_fail('forbidden');
  end if;
    if v_request.archived_at is not null then return public.gbp_approval_fail('archived'); end if;
  if v_request.stage='draft' then return public.send_approval_request(p_actor,p_request_id,p_token_hash,p_expires_at,p_now); end if;
  select * into v_link from public.approval_links where request_id = p_request_id for update;
  if found and v_link.revoked_at is null then
    return public.gbp_approval_fail('link_exists');
  end if;
  if found and v_link.revoked_at is not null then
    update public.approval_links
      set token_hash = p_token_hash,
          expires_at = p_expires_at,
          revoked_at = null,
          extended_at = p_now,
          created_by = p_actor
      where id = v_link.id;
    insert into public.approval_events (organization_id, request_id, actor_id, kind, detail)
    values (v_request.organization_id, p_request_id, p_actor, 'link_rotated', '{}'::jsonb);
    return jsonb_build_object('ok', true, 'linkId', v_link.id, 'rotated', true);
  end if;
  insert into public.approval_links (
    organization_id, request_id, token_hash, expires_at, created_by
  ) values (
    v_request.organization_id, p_request_id, p_token_hash, p_expires_at, p_actor
  ) returning * into v_link;
  insert into public.approval_events (organization_id, request_id, actor_id, kind, detail)
  values (v_request.organization_id, p_request_id, p_actor, 'link_issued', '{}'::jsonb);
  return jsonb_build_object('ok', true, 'linkId', v_link.id, 'rotated', false);
end;
$fn$;

create or replace function public.extend_gbp_approval_link(
  p_actor uuid,
  p_request_id uuid,
  p_expires_at timestamptz,
  p_now timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  v_request public.approval_requests%rowtype;
  v_link public.approval_links%rowtype;
begin
  select * into v_request from public.approval_requests where id = p_request_id for update;
  if not found then
    return public.gbp_approval_fail('not_found');
  end if;
  if not public.gbp_approval_writer(p_actor, v_request.organization_id) then
    return public.gbp_approval_fail('forbidden');
  end if;
    select * into v_link from public.approval_links where request_id = p_request_id for update;
  if not found then
    return public.gbp_approval_fail('not_found');
  end if;
  if v_link.revoked_at is not null or v_request.stage <> 'sent' then
    return public.gbp_approval_fail('revoked');
  end if;
  p_expires_at := coalesce(p_expires_at, greatest(v_link.expires_at, p_now) + interval '14 days');
  if p_expires_at is null or p_expires_at <= p_now or p_expires_at > p_now + interval '90 days' then
    return public.gbp_approval_fail('invalid_request');
  end if;
  update public.approval_links
    set expires_at = p_expires_at, extended_at = p_now
    where id = v_link.id;
  insert into public.approval_events (organization_id, request_id, actor_id, kind, detail)
  values (
    v_request.organization_id, p_request_id, p_actor, 'link_extended',
    jsonb_build_object('expiresAt', p_expires_at)
  );
  return jsonb_build_object('ok', true, 'linkId', v_link.id, 'expiresAt', p_expires_at);
end;
$fn$;

create or replace function public.revoke_gbp_approval_link(
  p_actor uuid,
  p_request_id uuid,
  p_now timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  v_request public.approval_requests%rowtype;
  v_link public.approval_links%rowtype;
begin
  select * into v_request from public.approval_requests where id = p_request_id for update;
  if not found then
    return public.gbp_approval_fail('not_found');
  end if;
  if not public.gbp_approval_writer(p_actor, v_request.organization_id) then
    return public.gbp_approval_fail('forbidden');
  end if;
    select * into v_link from public.approval_links where request_id = p_request_id for update;
  if not found then
    return public.gbp_approval_fail('not_found');
  end if;
  if v_link.revoked_at is null then
    update public.approval_links set revoked_at = p_now where id = v_link.id;
    insert into public.approval_events (organization_id, request_id, actor_id, kind, detail)
    values (v_request.organization_id, p_request_id, p_actor, 'link_revoked', '{}'::jsonb);
  end if;
  return jsonb_build_object('ok', true, 'linkId', v_link.id);
end;
$fn$;

create or replace function public.approval_release_current_versions(p_request_id uuid, p_item_id uuid, p_now timestamptz)
returns boolean
language plpgsql
set search_path = pg_catalog, public
as $fn$
declare
  i public.approval_items%rowtype;
  v_changed boolean;
  v_any_changed boolean := false;
begin
  for i in
    select * from public.approval_items
    where request_id = p_request_id and (p_item_id is null or id = p_item_id)
      and released_version_id is distinct from current_version_id
    order by position
    for update
  loop
    if i.released_version_id is null then
      update public.approval_items set released_version_id = current_version_id where id = i.id;
      continue;
    end if;
    select public.approval_visible_with_media(i.item_type, a.payload, a.photo_path, a.photo_paths, a.video_path, a.video_poster_path)
      is distinct from public.approval_visible_with_media(i.item_type, b.payload, b.photo_path, b.photo_paths, b.video_path, b.video_poster_path)
      into v_changed
    from public.approval_item_versions a, public.approval_item_versions b
    where a.id = i.current_version_id and b.id = i.released_version_id;
    v_changed := coalesce(v_changed, true);
    update public.approval_items
      set previous_released_version_id = released_version_id,
          released_version_id = current_version_id,
          status = case when v_changed then 'pending' else status end,
          decision_locked_at = case when v_changed then null
            when status in ('approved', 'changes_requested') then p_now else decision_locked_at end,
          decision_lock_reason = case when v_changed then null
            when status in ('approved', 'changes_requested') then 'agency_version' else decision_lock_reason end
      where id = i.id;
    v_any_changed := v_any_changed or v_changed;
  end loop;
  return v_any_changed;
end;
$fn$;

create or replace function public.get_gbp_approval_by_token(
  p_token_hash text,
  p_now timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  v_link public.approval_links%rowtype;
  v_request public.approval_requests%rowtype;
  v_client_name text;
  v_items jsonb;
  v_questions jsonb;
  v_approved integer;
  v_changes integer;
  v_pending integer;
  v_answered integer;
  v_question_count integer;
  v_had boolean;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return public.gbp_approval_fail('not_found');
  end if;
  select * into v_link from public.approval_links where token_hash = p_token_hash;
  if not found then
    return public.gbp_approval_fail('not_found');
  end if;
  -- Recheck the token after acquiring locks in the same order as send and revoke.
  select * into v_request from public.approval_requests where id = v_link.request_id for update;
  if not found then return public.gbp_approval_fail('not_found'); end if;
  select * into v_link from public.approval_links where id = v_link.id and token_hash = p_token_hash for update;
  if not found then
    return public.gbp_approval_fail('not_found');
  end if;
  select name into v_client_name from public.clients where id = v_request.client_id;
  v_had := exists (select 1 from public.approval_submissions where request_id = v_request.id);

  if v_link.revoked_at is not null or v_request.stage <> 'sent' or v_link.expires_at <= p_now then
    return jsonb_build_object(
      'ok', true,
      'state', case when v_link.revoked_at is not null or v_request.stage <> 'sent' then 'revoked' else 'expired' end,
      'title', v_request.title,
      'clientName', coalesce(v_client_name, 'your account'),
      'expiresAt', v_link.expires_at,
      'hadSubmission', v_had
    );
  end if;

  if public.gbp_approval_hit_count(p_token_hash, 'read', p_now) >= 120 then
    return public.gbp_approval_fail('rate_limited');
  end if;
  insert into public.approval_public_hits (token_hash, action, created_at)
  values (p_token_hash, 'read', p_now);
  update public.approval_links
    set view_count = view_count + 1, last_viewed_at = p_now
    where id = v_link.id;

  select coalesce(jsonb_agg(item_json order by position), '[]'::jsonb) into v_items
  from (
    select item.position,
      jsonb_build_object(
        'id', item.id,
        'position', item.position,
        'status', item.status,
        'locked', item.decision_locked_at is not null,
        'version', jsonb_build_object(
          'id', version.id,
          'versionNo', version.version_no,
          'payload', case when v_request.item_type = 'mockup' then public.approval_mockup_public_payload(version.payload) else version.payload end,
          'photoPath', version.photo_path,
          'photoPaths', version.photo_paths,
          'videoPath', version.video_path,
          'videoPosterPath', version.video_poster_path,
          'changeNote', case when v_request.item_type = 'mockup' then null else version.change_note end,
          'previous', (
            select jsonb_build_object(
              'versionNo', previous.version_no,
              'payload', case when v_request.item_type = 'mockup' then public.approval_mockup_public_payload(previous.payload) else previous.payload end,
              'photoPath', previous.photo_path,
              'photoPaths', previous.photo_paths,
              'videoPath', previous.video_path,
              'videoPosterPath', previous.video_poster_path
            )
            from public.approval_item_versions as previous
            where previous.id = item.previous_released_version_id
          )
        ),
        'comments', coalesce((
          select jsonb_agg(jsonb_build_object('body', c.body, 'photoPosition', c.photo_position) order by c.created_at, c.id)
          from public.approval_comments c
          where item.item_type='gbp_post' and c.version_id=version.id and c.author_kind='client' and c.parent_id is null
        ), '[]'::jsonb),
        'decision', (
          select jsonb_build_object(
            'decision', response.decision,
            'comment', response.comment,
            'suggestedTitle', response.suggested_title,
            'suggestedBody', response.suggested_body,
            'replacementPhotoPath', response.replacement_photo_path
          )
          from public.approval_responses as response
          join public.approval_submissions as submission on submission.id = response.submission_id
          where response.item_id = item.id and response.version_id = version.id
          order by submission.created_at desc
          limit 1
        )
      ) as item_json
    from public.approval_items as item
    join public.approval_item_versions as version on version.id = item.released_version_id
    where item.request_id = v_request.id
  ) rows;

  select coalesce(jsonb_agg(question_json order by position), '[]'::jsonb) into v_questions
  from (
    select question.position,
      jsonb_build_object(
        'id', question.id,
        'prompt', question.prompt,
        'itemId', question.item_id,
        'answer', (
          select answer.answer
          from public.approval_question_answers as answer
          join public.approval_submissions as submission on submission.id = answer.submission_id
          where answer.question_id = question.id
          order by submission.created_at desc
          limit 1
        )
      ) as question_json
    from public.approval_questions as question
    where question.request_id = v_request.id
  ) rows;

  select count(*) filter (where status = 'approved'),
         count(*) filter (where status = 'changes_requested'),
         count(*) filter (where status = 'pending')
    into v_approved, v_changes, v_pending
  from public.approval_items where request_id = v_request.id;
  select count(*) into v_question_count from public.approval_questions where request_id = v_request.id;
  select count(*) into v_answered
  from (
    select distinct on (answer.question_id) answer.answer
    from public.approval_question_answers as answer
    join public.approval_submissions as submission on submission.id = answer.submission_id
    where answer.request_id = v_request.id
    order by answer.question_id, submission.created_at desc
  ) latest
  where btrim(latest.answer) <> '';

  return jsonb_build_object(
    'ok', true,
    'state', 'active',
    'title', v_request.title,
    'clientName', coalesce(v_client_name, 'your account'),
    'dueAt', v_request.due_at,
    'round', v_request.round,
    'expiresAt', v_link.expires_at,
    'items', v_items,
    'questions', v_questions,
    'summary', jsonb_build_object(
      'approved', v_approved,
      'changesRequested', v_changes,
      'pending', v_pending,
      'questionsAnswered', v_answered,
      'questionsTotal', v_question_count
    )
  );
end;
$fn$;

create or replace function public.submit_approval(
  p_token_hash text,
  p_payload jsonb,
  p_ip_hash text,
  p_now timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  v_link public.approval_links%rowtype;
  v_request public.approval_requests%rowtype;
  v_existing public.approval_submissions%rowtype;
  v_key text;
  v_hash text;
  v_name text;
  v_email text;
  v_displayed uuid[];
  v_current uuid[];
  v_decision jsonb;
  v_answer jsonb;
  v_item public.approval_items%rowtype;
  v_prev public.approval_responses%rowtype;
  v_item_id uuid;
  v_version_id uuid;
  v_choice text;
  v_comment text;
  v_suggested_title text;
  v_suggested_body text;
  v_reservation_id uuid;
  v_reservation public.approval_upload_reservations%rowtype;
  v_seen uuid[] := '{}';
  v_verified uuid[];
  v_question_id uuid;
  v_answer_text text;
  v_submission_id uuid;
  v_response_id uuid;
  v_skip boolean;
  v_has_work boolean := false;
  v_has_answers boolean := false;
  v_comment_only boolean;
  v_approved integer;
  v_changes integer;
  v_pending integer;
  v_questions integer;
  v_answered integer;
  v_users uuid[];
  v_body text;
  v_advanced uuid;
  v_task_status text;
  v_task_due timestamptz;
  v_suggestion jsonb;
  v_c jsonb;
  v_k text;
  v_val jsonb;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_payload) <> 'object' then
    return public.gbp_approval_fail('not_found');
  end if;
  if p_ip_hash is not null and p_ip_hash !~ '^[0-9a-f]{64}$' then
    return public.gbp_approval_fail('invalid_request');
  end if;

  select * into v_link from public.approval_links where token_hash = p_token_hash;
  if not found then
    return public.gbp_approval_fail('not_found');
  end if;
  select * into v_request from public.approval_requests where id = v_link.request_id for update;
  if not found then return public.gbp_approval_fail('not_found'); end if;
  select * into v_link from public.approval_links where id = v_link.id and token_hash = p_token_hash for update;
  if not found then
    return public.gbp_approval_fail('not_found');
  end if;
  if v_link.revoked_at is not null then
    return public.gbp_approval_fail('revoked');
  end if;
  if v_link.expires_at <= p_now then
    return public.gbp_approval_fail('expired');
  end if;

  if v_request.item_type='gbp_post' then
    select jsonb_set(p_payload,'{decisions}',coalesce(jsonb_agg(d || jsonb_strip_nulls(jsonb_build_object(
      'suggestedTitle',coalesce(d->'suggestion'->'title',d->'suggestedTitle'),
      'suggestedBody',coalesce(d->'suggestion'->'body',d->'suggestedBody')))),'[]')) into p_payload
    from jsonb_array_elements(p_payload->'decisions') d;
  end if;
  v_key := p_payload->>'idempotencyKey';
  v_hash := p_payload->>'requestHash';
  if v_key is null or v_key !~ '^[A-Za-z0-9][A-Za-z0-9:_.-]{7,199}$' or v_hash is null or v_hash !~ '^[0-9a-f]{64}$' then
    return public.gbp_approval_fail('invalid_request');
  end if;

  select * into v_existing
  from public.approval_submissions
  where link_id = v_link.id and idempotency_key = v_key;
  if found then
    if v_existing.request_hash = v_hash then
      return jsonb_build_object('ok', true, 'idempotent', true, 'submissionId', v_existing.id);
    end if;
    return public.gbp_approval_fail('idempotency_conflict');
  end if;

  if public.gbp_approval_hit_count(p_token_hash, 'submit', p_now) >= 10 then
    return public.gbp_approval_fail('rate_limited');
  end if;
  insert into public.approval_public_hits (token_hash, action, created_at)
  values (p_token_hash, 'submit', p_now);

  v_name := btrim(coalesce(p_payload->>'respondentName', ''));
  if v_name = '' then
    return public.gbp_approval_fail('name_required');
  end if;
  if char_length(v_name) > 120 or position(E'\n' in v_name) > 0 or position(E'\r' in v_name) > 0 then
    return public.gbp_approval_fail('invalid_request');
  end if;
  v_email := nullif(btrim(coalesce(p_payload->>'respondentEmail', '')), '');
  if v_email is not null and (
    char_length(v_email) > 200 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  ) then
    return public.gbp_approval_fail('invalid_request');
  end if;

  begin
    select coalesce(array_agg(distinct (value #>> '{}')::uuid order by (value #>> '{}')::uuid), '{}')
      into v_displayed
    from jsonb_array_elements(coalesce(p_payload->'displayedVersionIds', '[]'::jsonb));
    select coalesce(array_agg(distinct (value #>> '{}')::uuid), '{}')
      into v_verified
    from jsonb_array_elements(coalesce(p_payload->'verifiedReservationIds', '[]'::jsonb));
  exception
    when invalid_text_representation or datatype_mismatch then
      return public.gbp_approval_fail('invalid_request');
  end;

  select coalesce(array_agg(released_version_id order by released_version_id), '{}')
    into v_current
  from public.approval_items
  where request_id = v_request.id and released_version_id is not null;
  if v_displayed is distinct from v_current then
    return public.gbp_approval_fail('refresh_required');
  end if;

  if jsonb_typeof(p_payload->'decisions') is distinct from 'array'
     or jsonb_typeof(coalesce(p_payload->'answers', '[]'::jsonb)) is distinct from 'array' then
    return public.gbp_approval_fail('invalid_request');
  end if;

  if jsonb_typeof(coalesce(p_payload->'comments','[]')) is distinct from 'array' or jsonb_array_length(coalesce(p_payload->'comments','[]'))>100 then return public.gbp_approval_fail('invalid_request'); end if;
  for v_c in select value from jsonb_array_elements(coalesce(p_payload->'comments','[]')) loop
    if jsonb_typeof(v_c) is distinct from 'object' then return public.gbp_approval_fail('invalid_request'); end if;
    if exists (select 1 from jsonb_object_keys(v_c) k where k <> all(array['itemId','versionId','anchorKind','pinTarget','sectionId','blockId','targetHash','rangeStart','rangeEnd','quote','quotePrefix','quoteSuffix','body','suggestedText','suggestedImageReservationId','photoPosition']))
      or exists (select 1 from jsonb_each(v_c) e where case when e.key in ('rangeStart','rangeEnd') then
        jsonb_typeof(e.value) is distinct from 'number' or (e.value#>>'{}') !~ '^(0|[1-9][0-9]*)$'
        when e.key = 'photoPosition' then e.value <> 'null'::jsonb and
          (jsonb_typeof(e.value) is distinct from 'number' or (e.value#>>'{}') !~ '^([1-9]|10)$')
        else jsonb_typeof(e.value) is distinct from 'string' and not (e.key='body' and e.value='null'::jsonb and v_c ? 'suggestedImageReservationId') end)
      or coalesce(v_c->>'anchorKind','') not in ('highlight','pin','page')
      or (v_c ? 'photoPosition' and v_request.item_type<>'gbp_post')
      or (v_request.item_type='gbp_post' and (v_c->>'anchorKind'<>'page'
        or v_c ?| array['pinTarget','sectionId','blockId','targetHash','rangeStart','rangeEnd','quote','quotePrefix','quoteSuffix','suggestedText','suggestedImageReservationId']))
      then return public.gbp_approval_fail('invalid_request'); end if;
    if not exists(select 1 from public.approval_items where id=public.gbp_approval_uuid_or_null(v_c->>'itemId') and request_id=v_request.id and released_version_id=public.gbp_approval_uuid_or_null(v_c->>'versionId')) then return public.gbp_approval_fail('out_of_scope'); end if;
    if v_c->>'photoPosition' is not null and not exists (
      select 1 from public.approval_item_versions
      where id=(v_c->>'versionId')::uuid and cardinality(photo_paths)>=(v_c->>'photoPosition')::integer
    ) then return public.gbp_approval_fail('invalid_request'); end if;
    v_has_work := true;
  end loop;
  for v_decision in select value from jsonb_array_elements(p_payload->'decisions')
  loop
    v_has_work := true;
    v_item_id := public.gbp_approval_uuid_or_null(v_decision->>'itemId');
    v_version_id := public.gbp_approval_uuid_or_null(v_decision->>'versionId');
    if v_item_id is null or v_version_id is null then
      return public.gbp_approval_fail('invalid_request');
    end if;
    if v_item_id = any(v_seen) then
      return public.gbp_approval_fail('invalid_request');
    end if;
    v_seen := v_seen || v_item_id;
    select * into v_item from public.approval_items where id = v_item_id and request_id = v_request.id;
    if not found then
      return public.gbp_approval_fail('out_of_scope');
    end if;
    if v_item.released_version_id is distinct from v_version_id then
      return public.gbp_approval_fail('refresh_required');
    end if;
    v_choice := v_decision->>'decision';
    if v_choice not in ('approved', 'changes_requested') then
      return public.gbp_approval_fail('invalid_request');
    end if;
    v_comment := nullif(btrim(coalesce(v_decision->>'comment', '')), '');
    v_suggested_title := nullif(btrim(coalesce(v_decision->>'suggestedTitle', '')), '');
    v_suggested_body := nullif(regexp_replace(coalesce(v_decision->>'suggestedBody', ''), '^\s+|\s+$', '', 'g'), '');
    v_reservation_id := public.gbp_approval_uuid_or_null(nullif(v_decision->>'reservationId', ''));
    if v_request.item_type='gbp_post' and v_choice = 'approved' and (v_comment is not null or v_suggested_title is not null or v_suggested_body is not null or v_reservation_id is not null) then
      return public.gbp_approval_fail('invalid_request');
    end if;
    if v_choice = 'changes_requested' and ((v_request.item_type='gbp_post' and v_comment is null) or (v_request.item_type='page' and not exists (select 1 from jsonb_array_elements(coalesce(p_payload->'comments','[]')) c where c->>'itemId'=v_item.id::text))) then
      return public.gbp_approval_fail('comment_required');
    end if;
    if char_length(coalesce(v_comment, '')) > 4000
       or char_length(coalesce(v_suggested_title, '')) > 80
       or char_length(coalesce(v_suggested_body, '')) > 2000 then
      return public.gbp_approval_fail('invalid_request');
    end if;
    v_suggestion := v_decision->'suggestion';
    if v_request.item_type='page' and (v_suggested_title is not null or v_suggested_body is not null or v_reservation_id is not null) then return public.gbp_approval_fail('invalid_request'); end if;
    if v_suggestion is not null then
      if jsonb_typeof(v_suggestion)<>'object' or pg_column_size(v_suggestion)>8192 then return public.gbp_approval_fail('invalid_request'); end if;
      for v_k,v_val in select * from jsonb_each(v_suggestion) loop
        if jsonb_typeof(v_val)<>'string' or not(v_k=any(case when v_request.item_type='page' then array[]::text[] else array['title','body'] end)) then return public.gbp_approval_fail('invalid_request'); end if;
        if char_length(v_val#>>'{}')>(case v_k when 'body' then 2000 when 'metaDescription' then 320 when 'metaTitle' then 120 when 'slug' then 200 else case when v_request.item_type='page' then 200 else 80 end end)
        or (v_k<>'metaDescription' and char_length(v_val#>>'{}')=0)
        or (v_k='slug' and (v_val#>>'{}') !~ '^[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*)*$') then return public.gbp_approval_fail('invalid_request'); end if;
      end loop;
    end if;
    if v_reservation_id is not null then
      if not (v_reservation_id = any(v_verified)) then
        return public.gbp_approval_fail('upload_not_verified');
      end if;
      select * into v_reservation
      from public.approval_upload_reservations
      where id = v_reservation_id
        and request_id = v_request.id
        and link_id = v_link.id
        and purpose = 'gbp_photo'
        and status = 'reserved'
        and expires_at > p_now
      for update;
      if not found or v_reservation.object_key is distinct from
         'gbp-approvals/' || v_request.id::text || '/' || v_reservation.id::text then
        return public.gbp_approval_fail('out_of_scope');
      end if;
    end if;
    if v_item.decision_locked_at is not null then
      select response.* into v_prev
      from public.approval_responses as response
      join public.approval_submissions as submission on submission.id = response.submission_id
      where response.item_id = v_item.id and response.version_id = v_item.released_version_id
      order by submission.created_at desc
      limit 1;
      if not found
         or v_prev.decision is distinct from v_choice
         or coalesce(v_prev.comment, '') is distinct from coalesce(v_comment, '')
         or coalesce(v_prev.suggested_title, '') is distinct from coalesce(v_suggested_title, '')
         or coalesce(v_prev.suggested_body, '') is distinct from coalesce(v_suggested_body, '')
         or coalesce(v_prev.suggestion,'{}') is distinct from coalesce(v_suggestion,'{}')
         or v_reservation_id is not null
      then
        return public.gbp_approval_fail('decision_locked');
      end if;
    end if;
  end loop;

  for v_answer in select value from jsonb_array_elements(coalesce(p_payload->'answers', '[]'::jsonb))
  loop
    v_answer_text := nullif(btrim(coalesce(v_answer->>'answer', '')), '');
    if v_answer_text is null then
      continue;
    end if;
    v_has_work := true;
    v_has_answers := true;
    if char_length(v_answer_text) > 2000 then
      return public.gbp_approval_fail('invalid_request');
    end if;
    v_question_id := public.gbp_approval_uuid_or_null(v_answer->>'questionId');
    if v_question_id is null then
      return public.gbp_approval_fail('invalid_request');
    end if;
    if not exists (
      select 1 from public.approval_questions
      where id = v_question_id and request_id = v_request.id
    ) then
      return public.gbp_approval_fail('out_of_scope');
    end if;
  end loop;

  if not v_has_work then
    return public.gbp_approval_fail('nothing_to_send');
  end if;

  select * into v_link from public.approval_links where id = v_link.id and token_hash = p_token_hash for update;
  if not found then
    return public.gbp_approval_fail('not_found');
  end if;
  if v_link.revoked_at is not null then
    return public.gbp_approval_fail('revoked');
  end if;
  if v_link.expires_at <= p_now then
    return public.gbp_approval_fail('expired');
  end if;

  insert into public.approval_submissions (
    organization_id, request_id, link_id, idempotency_key, request_hash,
    respondent_name, respondent_email, ip_hash, created_at
  ) values (
    v_request.organization_id, v_request.id, v_link.id, v_key, v_hash,
    v_name, v_email, p_ip_hash, p_now
  ) returning id into v_submission_id;

  for v_decision in select value from jsonb_array_elements(p_payload->'decisions')
  loop
    v_item_id := (v_decision->>'itemId')::uuid;
    select * into v_item from public.approval_items where id = v_item_id for update;
    v_choice := v_decision->>'decision';
    v_comment := nullif(btrim(coalesce(v_decision->>'comment', '')), '');
    v_suggested_title := nullif(btrim(coalesce(v_decision->>'suggestedTitle', '')), '');
    v_suggested_body := nullif(regexp_replace(coalesce(v_decision->>'suggestedBody', ''), '^\s+|\s+$', '', 'g'), '');
    v_reservation_id := public.gbp_approval_uuid_or_null(nullif(v_decision->>'reservationId', ''));
    v_skip := v_item.decision_locked_at is not null;
    if v_skip then
      continue;
    end if;
    insert into public.approval_responses (
      organization_id, request_id, submission_id, item_id, version_id,
      decision, comment, suggested_title, suggested_body, replacement_photo_path, created_at, suggestion
    ) values (
      v_request.organization_id, v_request.id, v_submission_id, v_item.id, v_item.released_version_id,
      v_choice, v_comment, v_suggested_title, v_suggested_body,
      case when v_reservation_id is null then null
           else (select object_key from public.approval_upload_reservations where id = v_reservation_id)
      end,
      p_now, case when v_request.item_type='gbp_post' then jsonb_strip_nulls(jsonb_build_object('title',v_suggested_title,'body',v_suggested_body)) else v_decision->'suggestion' end
    ) returning id into v_response_id;
    if v_reservation_id is not null then
      update public.approval_upload_reservations
        set status = 'attached', response_id = v_response_id
        where id = v_reservation_id and status = 'reserved';
    end if;
    update public.approval_items
      set status = case when v_choice = 'approved' then 'approved' else 'changes_requested' end
      where id = v_item.id;
  end loop;

  for v_c in select value from jsonb_array_elements(coalesce(p_payload->'comments','[]')) loop
    v_reservation_id := null;
    if v_c ? 'suggestedImageReservationId' then
      v_reservation_id := public.gbp_approval_uuid_or_null(v_c->>'suggestedImageReservationId');
      select * into v_reservation from public.approval_upload_reservations where id=v_reservation_id
        and purpose='image_replacement' and request_id=v_request.id and item_id=(v_c->>'itemId')::uuid
        and version_id=(v_c->>'versionId')::uuid and status='reserved' and expires_at>p_now for update;
      if not found or not (v_reservation_id = any(v_verified)) or v_reservation.link_id<>v_link.id or v_reservation.preview_key is null then raise exception 'invalid image reservation' using errcode='23514'; end if;
      update public.approval_upload_reservations set status='attached', response_id=(select id from public.approval_responses where submission_id=v_submission_id and item_id=v_reservation.item_id limit 1) where id=v_reservation_id;
      update public.approval_comments set suggestion_status='superseded' where request_id=v_request.id
        and item_id=(v_c->>'itemId')::uuid and coalesce(block_id,'mockup')=coalesce(v_c->>'blockId','mockup')
        and suggestion_status='pending' and suggested_image_key is not null;
    end if;
    insert into public.approval_comments(organization_id,request_id,item_id,version_id,submission_id,author_kind,author_name,
      anchor_kind,pin_target,section_id,block_id,target_hash,range_start,range_end,body,suggested_text,suggested_image_key,quote,quote_hash,quote_prefix,quote_suffix,created_at,photo_position)
    values(v_request.organization_id,v_request.id,(v_c->>'itemId')::uuid,(v_c->>'versionId')::uuid,v_submission_id,'client',v_name,
      v_c->>'anchorKind',v_c->>'pinTarget',v_c->>'sectionId',v_c->>'blockId',v_c->>'targetHash',(v_c->>'rangeStart')::integer,(v_c->>'rangeEnd')::integer,v_c->>'body',v_c->>'suggestedText',case when v_reservation_id is not null then v_reservation.object_key end,v_c->>'quote',encode(sha256(convert_to(v_c->>'quote','UTF8')),'hex'),v_c->>'quotePrefix',v_c->>'quoteSuffix',p_now,(v_c->>'photoPosition')::integer);
  end loop;

  for v_answer in select value from jsonb_array_elements(coalesce(p_payload->'answers', '[]'::jsonb))
  loop
    v_answer_text := nullif(btrim(coalesce(v_answer->>'answer', '')), '');
    if v_answer_text is null then
      continue;
    end if;
    v_question_id := (v_answer->>'questionId')::uuid;
    insert into public.approval_question_answers (
      organization_id, request_id, submission_id, question_id, answer, created_at
    ) values (
      v_request.organization_id, v_request.id, v_submission_id, v_question_id, v_answer_text, p_now
    );
  end loop;

  select count(*) filter (where status = 'approved'),
         count(*) filter (where status = 'changes_requested'),
         count(*) filter (where status = 'pending')
    into v_approved, v_changes, v_pending
  from public.approval_items
  where request_id = v_request.id;

  select count(*) into v_questions from public.approval_questions where request_id = v_request.id;
  select count(*) into v_answered
  from (
    select distinct on (answer.question_id) answer.answer
    from public.approval_question_answers as answer
    join public.approval_submissions as submission on submission.id = answer.submission_id
    where answer.request_id = v_request.id
    order by answer.question_id, submission.created_at desc
  ) latest
  where btrim(latest.answer) <> '';

  -- Comment-only GBP reviews notify staff without advancing the task.
  v_comment_only := v_request.item_type = 'gbp_post'
    and jsonb_array_length(p_payload->'decisions') = 0
    and not v_has_answers;

  select status, due_date into v_task_status, v_task_due
  from public.tasks where id = v_request.task_id;
  v_advanced := null;
  if not v_comment_only and v_pending = 0 and v_changes = 0 and v_approved > 0 and v_task_status = 'todo' then
    update public.tasks
      set status = 'in_progress',
          status_history = coalesce(status_history, '[]'::jsonb) || jsonb_build_array(jsonb_build_object(
            'status', 'in_progress',
            'at', to_char(p_now at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
            'by', 'gbp-approval'
          ))
      where id = v_request.task_id and status = 'todo'
      returning id into v_advanced;
    if v_advanced is not null then
      insert into public.approval_events (organization_id, request_id, actor_id, kind, detail, created_at)
      values (
        v_request.organization_id, v_request.id, null, 'task_advanced',
        jsonb_build_object('from', 'todo', 'to', 'in_progress'), p_now
      );
    end if;
  end if;

  select coalesce(array_agg(distinct uid), '{}') into v_users
  from (
    select unnest(coalesce(task.assignee_ids, '{}'::uuid[])) as uid
    from public.tasks as task
    where task.id = v_request.task_id
    union
    select member.user_id
    from public.organization_members as member
    where member.organization_id = v_request.organization_id and member.role = 'owner'
  ) people
  where uid is not null;

  v_body := v_name || ' sent a review of ' || v_request.title || '. '
    || v_approved || ' approved, ' || v_changes || ' changes requested.';
  if v_advanced is not null then
    v_body := v_body || ' The task is now In Progress.';
  end if;
  insert into public.notifications (
    organization_id, user_id, type, title, body, entity_type, entity_id, client_id
  )
  select v_request.organization_id, uid, case when current_setting('approval.legacy_submit',true)='on' then 'gbp_approval_response' else 'approval_request_response' end,
         'A client sent a review', v_body, case when current_setting('approval.legacy_submit',true)='on' then 'gbp_approval_request' else 'approval_request' end, v_request.id::text, v_request.client_id
  from unnest(v_users) as uid;

  update public.approval_requests set updated_at = p_now where id = v_request.id;

  return jsonb_build_object(
    'ok', true,
    'idempotent', false,
    'submissionId', v_submission_id,
    'summary', jsonb_build_object(
      'approved', v_approved,
      'changesRequested', v_changes,
      'pending', v_pending,
      'questionsAnswered', v_answered,
      'questionsTotal', v_questions
    ),
    'taskAdvanced', v_advanced is not null
  );
exception
  when invalid_text_representation or numeric_value_out_of_range or check_violation or not_null_violation or unique_violation then
    return public.gbp_approval_fail('invalid_request');
end;
$fn$;

create or replace function public.notify_approval_mockup_activity() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  r public.approval_requests%rowtype;
  v_actor uuid;
  v_type text;
  v_title text;
begin
  select * into r from public.approval_requests where id = new.request_id and item_type = 'mockup';
  if not found then return new; end if;

  if tg_table_name = 'approval_comments' then
    perform 1 from public.approval_requests where id = r.id and archived_at is null for share;
    if not found then
      raise exception 'mockup comments require an active request' using errcode = '42501';
    end if;
    if new.author_kind = 'client' then
      v_actor := null;
    elsif new.author_kind = 'staff' and public.gbp_approval_writer(new.author_user_id, r.organization_id)
      and not exists (select 1 from public.approval_bot_actors where user_id = new.author_user_id) then
      v_actor := new.author_user_id;
    else
      raise exception 'mockup comments require a staff writer' using errcode = '42501';
    end if;
    v_type := 'approval_comment';
    v_title := 'New mockup comment';
  elsif tg_table_name = 'approval_staff_reviews' then
    v_actor := new.reviewer_id;
    v_type := 'approval_decision';
    v_title := case when new.decision = 'approved' then 'Mockup approved' else 'Mockup changes requested' end;
  else
    v_actor := new.created_by;
    v_type := 'approval_draft_ready';
    v_title := case when new.version_no = 1 then 'Design mockup ready for review' else 'New design mockup version' end;
  end if;

  insert into public.notifications(organization_id,user_id,type,title,body,entity_type,entity_id,client_id)
  select distinct r.organization_id, m.user_id, v_type, v_title, r.title, 'approval_request', r.id::text, r.client_id
  from public.organization_members m
  join public.tasks t on t.id = r.task_id and t.organization_id = r.organization_id
  where m.organization_id = r.organization_id and m.user_id is distinct from v_actor
    and (m.user_id = any(t.assignee_ids) or (m.role = 'owner' and not exists (
      select 1 from public.organization_members a
      where a.organization_id = r.organization_id and a.user_id = any(t.assignee_ids)
    )));
  return new;
end $$;

create or replace function public.approval_comment_scope() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v public.approval_item_versions%rowtype; is_mockup boolean; deleting boolean := false;
 design_anchor boolean := new.pin_target is not distinct from 'design'
   or (new.anchor_kind='highlight' and new.section_id is null and new.parent_id is null);
begin
 if tg_op='INSERT' and (new.suggested_text is not null or new.suggested_image_key is not null) then new.suggestion_status := coalesce(new.suggestion_status,'pending'); end if;
 if tg_op='DELETE' then raise exception 'comments cannot be deleted' using errcode='42501'; end if;
 if tg_op='INSERT' and (new.deleted_at is not null or new.deleted_by is not null) then
   raise exception 'comments cannot be created deleted' using errcode='42501';
 end if;
 if tg_op='UPDATE' then
   -- 157: a deleted comment is frozen (no undelete, resolve, reopen or suggestion change).
   if old.deleted_at is not null then raise exception 'comment is deleted' using errcode='42501'; end if;
   -- The only delete is a soft delete by the staff author, changing nothing else.
   if new.deleted_at is not null or new.deleted_by is not null then
     if new.deleted_at is null or new.deleted_by is null or old.author_kind <> 'staff'
       or new.deleted_by is distinct from old.author_user_id
       or (to_jsonb(new)-array['deleted_at','deleted_by']) is distinct from (to_jsonb(old)-array['deleted_at','deleted_by']) then
       raise exception 'only the author can delete a staff comment' using errcode='42501';
     end if;
     deleting := true;
   end if;
 end if;
 if tg_op='UPDATE' and (to_jsonb(new)-array['resolved_at','resolved_by','resolved_in_version_id','suggestion_status','suggestion_decided_at','suggestion_decided_by','suggestion_reply','deleted_at','deleted_by']) is distinct from (to_jsonb(old)-array['resolved_at','resolved_by','resolved_in_version_id','suggestion_status','suggestion_decided_at','suggestion_decided_by','suggestion_reply','deleted_at','deleted_by']) then raise exception 'comment is immutable' using errcode='42501'; end if;
 select (i.item_type='mockup') into is_mockup from public.approval_items i
 where i.id=new.item_id and i.request_id=new.request_id and i.organization_id=new.organization_id;
 if design_anchor and is_mockup is distinct from true then
   raise exception 'design anchors require a mockup item' using errcode='23514';
 end if;
 select ver.* into v from public.approval_item_versions ver join public.approval_items i on i.id=ver.item_id
 where ver.id=new.version_id and i.id=new.item_id and i.request_id=new.request_id and i.organization_id=new.organization_id and (i.item_type='page' or new.anchor_kind='page' or (is_mockup and design_anchor))
 and ver.request_id=new.request_id and ver.organization_id=new.organization_id;
 if not found then raise exception 'comment outside request' using errcode='23514'; end if;
 if is_mockup then
   if new.author_kind not in ('staff','client') or new.submission_id is not null or new.suggested_text is not null
     or new.suggested_image_key is not null or (new.anchor_kind<>'page' and not design_anchor)
     or (new.parent_id is not null and (new.anchor_kind <> 'page' or new.author_kind <> 'staff'))
     or (new.author_kind = 'client' and new.author_user_id is not null)
     or (new.resolved_in_version_id is not null and new.resolved_in_version_id <> new.version_id) then
     raise exception 'invalid staff mockup comment' using errcode='23514';
   end if;
   if new.parent_id is null then
     if jsonb_typeof(v.payload->'pages') = 'array' then
       if new.mockup_page_id is null or not exists (
         select 1 from jsonb_array_elements(v.payload->'pages') page where page->>'id' = new.mockup_page_id
       ) then raise exception 'invalid mockup page' using errcode='23514'; end if;
     elsif new.mockup_page_id is not null then
       raise exception 'invalid mockup page' using errcode='23514';
     end if;
   elsif new.mockup_page_id is not null then
     raise exception 'invalid mockup page' using errcode='23514';
   end if;
   if tg_op='UPDATE' then
     perform 1 from public.approval_requests where id=new.request_id and archived_at is null for share;
     if not found or (new.parent_id is not null and not deleting) then
       raise exception 'only active mockup threads can be updated' using errcode='42501';
     end if;
   end if;
 end if;
 if new.photo_position is not null and (new.photo_position < 1 or new.photo_position > cardinality(v.photo_paths)
   or new.anchor_kind <> 'page' or new.parent_id is not null or not exists (
     select 1 from public.approval_items where id=v.item_id and item_type='gbp_post'
   )) then raise exception 'invalid photo position' using errcode='23514'; end if;
 if tg_op='INSERT' and new.author_kind='client' and not exists(select 1 from public.approval_items where id=new.item_id and released_version_id=new.version_id) then raise exception 'comment version is not released' using errcode='23514'; end if;
 if new.submission_id is not null and not exists (select 1 from public.approval_submissions where id=new.submission_id and request_id=new.request_id and organization_id=new.organization_id) then raise exception 'submission outside request' using errcode='23514'; end if;
 if new.resolved_in_version_id is not null and not exists (select 1 from public.approval_item_versions where id=new.resolved_in_version_id and item_id=new.item_id) then raise exception 'resolution outside item' using errcode='23514'; end if;
 if new.parent_id is not null then
   if not exists (select 1 from public.approval_comments where id=new.parent_id and parent_id is null and request_id=new.request_id and item_id=new.item_id and version_id=new.version_id and organization_id=new.organization_id) then raise exception 'invalid reply parent' using errcode='23514'; end if;
   if tg_op='INSERT' and exists (select 1 from public.approval_comments where id=new.parent_id and deleted_at is not null) then raise exception 'cannot reply to a deleted comment' using errcode='23514'; end if;
 elsif is_mockup and design_anchor then
   if new.anchor_kind='highlight' and new.quote_hash is distinct from encode(sha256(convert_to(new.quote,'UTF8')),'hex') then
     raise exception 'invalid quote hash' using errcode='23514';
   end if;
 elsif new.anchor_kind='highlight' or (new.anchor_kind='pin' and new.pin_target='block') then
   if not exists (select 1 from jsonb_array_elements(v.outline) s, jsonb_array_elements(s->'blocks') b
     where s->>'sectionId'=new.section_id and b->>'blockId'=new.block_id and b->>'hash'=new.target_hash
     and (new.suggested_image_key is null or b->>'kind'='image')
     and (new.anchor_kind<>'highlight' or new.range_end <= (b->>'len')::integer)) then raise exception 'invalid block anchor' using errcode='23514'; end if;
   if new.anchor_kind='highlight' and new.quote_hash is distinct from encode(sha256(convert_to(new.quote,'UTF8')),'hex') then raise exception 'invalid quote hash' using errcode='23514'; end if;
 elsif new.anchor_kind='pin' and new.pin_target='mockup' then
   if v.photo_path is null or new.target_hash is distinct from encode(sha256(convert_to(v.photo_path,'UTF8')),'hex') then raise exception 'invalid mockup anchor' using errcode='23514'; end if;
 end if;
 return new;
end $$;

create or replace function public.get_approval_by_token(p_token_hash text,p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare result jsonb; rid uuid; t text; items jsonb;
begin
 result := public.get_gbp_approval_by_token(p_token_hash,p_now);
 if result->>'state' is distinct from 'active' then return result; end if;
 select r.id,r.item_type into rid,t from public.approval_requests r join public.approval_links l on l.request_id=r.id where l.token_hash=p_token_hash;
 if not found then return public.gbp_approval_fail('not_found'); end if;
 if t='mockup' then return result || jsonb_build_object('itemType','mockup'); end if;
 select coalesce(jsonb_agg(
 e || jsonb_build_object('itemType',i.item_type,'pageKind',i.page_kind,
 'commentCount',(select count(*) from public.approval_comments c where c.item_id=i.id and c.request_id=rid and c.organization_id=i.organization_id and c.deleted_at is null),
 'version',(e->'version') || jsonb_build_object('outline',v.outline,
 'payload',case when t='page' then v.payload-'body'-'targetKeyword' else v.payload end,
 'previous',case when e#>'{version,previous}'='null'::jsonb then 'null'::jsonb else
 (e#>'{version,previous}') || jsonb_build_object('payload',case when t='page' then pv.payload-'body'-'targetKeyword' else pv.payload end) end),
 'decision',case when e->'decision'='null'::jsonb then 'null'::jsonb else (e->'decision') || jsonb_build_object('suggestion',(
 select coalesce(resp.suggestion,jsonb_build_object('title',resp.suggested_title,'body',resp.suggested_body)) from public.approval_responses resp
 join public.approval_submissions sub on sub.id=resp.submission_id where resp.item_id=i.id and resp.version_id=v.id order by sub.created_at desc limit 1)) end)
 order by i.position),'[]') into items
 from jsonb_array_elements(result->'items') e join public.approval_items i on i.id=(e->>'id')::uuid
 join public.approval_item_versions v on v.id=i.released_version_id left join public.approval_item_versions pv on pv.id=i.previous_released_version_id
 where i.request_id=rid and i.item_type<>'mockup';
 return result || jsonb_build_object('itemType',t,'items',items);
end $$;

create or replace function public.approval_clean_item(p_type text,p_payload jsonb,p_asset text) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare k text; lim integer; img jsonb; clean jsonb;
begin
 if p_asset is not null and (char_length(p_asset)>500 or (p_asset !~ '^https://\S+$' and p_asset !~ '^(approval-assets|gbp-approvals)/[0-9a-f-]{36}/[0-9a-f-]{36}(\.preview\.jpg)?$')) then return null; end if;
 if p_type = 'mockup' then
   if p_asset is not null or not public.approval_mockup_payload_valid(p_payload) then return null; end if;
   return jsonb_build_object('payload', p_payload, 'photo', null);
 end if;
 if p_type = 'gbp_post' then
   clean := public.gbp_approval_clean_post(p_payload,case when p_asset like 'approval-assets/%' then null else p_asset end);
   if clean is not null and p_asset like 'approval-assets/%' then clean := jsonb_set(clean,'{photo}',to_jsonb(p_asset)); end if;
   return clean;
 end if;
 if p_type is distinct from 'page' or jsonb_typeof(p_payload) is distinct from 'object'
 or p_payload->'schemaVersion' is distinct from '1'::jsonb or coalesce(p_payload->>'pageKind','') not in ('blog','service','city')
 or p_payload#>>'{body,type}' is distinct from 'doc' or jsonb_typeof(p_payload#>'{body,content}') is distinct from 'array'
 or pg_column_size(p_payload)>1048576 then return null; end if;
 foreach k in array array['title','metaTitle','metaDescription','slug','plannedDate','targetKeyword','mockupAlt'] loop
   lim := case k when 'title' then 200 when 'metaTitle' then 120 when 'metaDescription' then 320 when 'slug' then 200 when 'targetKeyword' then 120 when 'mockupAlt' then 200 else 10 end;
   if k in ('title','metaTitle','metaDescription','slug') or p_payload ? k then
     if jsonb_typeof(p_payload->k) is distinct from 'string' or char_length(p_payload->>k)>lim then return null; end if;
   end if;
 end loop;
 if char_length(p_payload->>'title')<1 or char_length(p_payload->>'metaTitle')<1
 or (p_payload->>'slug') !~ '^[a-z0-9]+(-[a-z0-9]+)*(/[a-z0-9]+(-[a-z0-9]+)*)*$'
 or (p_payload ? 'plannedDate' and public.gbp_approval_calendar_date(p_payload->>'plannedDate') is null) then return null; end if;
 for img in select * from jsonb_path_query(p_payload->'body','strict $.** ? (@.type == "image")') loop
   if coalesce(img#>>'{attrs,src}','') !~ '^https://\S+$' and not exists (select 1 from public.approval_assets where object_key = img#>>'{attrs,src}') and not public.approval_replacement_key(img#>>'{attrs,src}',null) then return null; end if;
 end loop;
 return jsonb_build_object('payload',p_payload,'photo',p_asset);
end $$;


create function public.add_mockup_client_comment(
  p_token_hash text, p_version_id uuid, p_page_id text, p_body text, p_anchor jsonb, p_now timestamptz
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_link public.approval_links%rowtype;
  v_request public.approval_requests%rowtype;
  v_item public.approval_items%rowtype;
  v_payload jsonb;
  v_id uuid;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' or p_now is null then
    return public.gbp_approval_fail('not_found');
  end if;
  select * into v_link from public.approval_links where token_hash = p_token_hash;
  if not found then return public.gbp_approval_fail('not_found'); end if;
  select * into v_request from public.approval_requests where id = v_link.request_id for update;
  if not found or v_request.item_type <> 'mockup' or v_request.stage <> 'sent' or v_request.archived_at is not null then
    return public.gbp_approval_fail('not_found');
  end if;
  select * into v_link from public.approval_links where id = v_link.id and token_hash = p_token_hash for update;
  if not found or v_link.revoked_at is not null then return public.gbp_approval_fail('revoked'); end if;
  if v_link.expires_at <= p_now then return public.gbp_approval_fail('expired'); end if;
  if p_body is null or char_length(btrim(p_body)) < 1 or char_length(p_body) > 4000 then
    return public.gbp_approval_fail('invalid_request');
  end if;
  if public.gbp_approval_hit_count(p_token_hash, 'comment', p_now) >= 40 then
    return public.gbp_approval_fail('rate_limited');
  end if;
  select * into v_item from public.approval_items
    where request_id = v_request.id and item_type = 'mockup' and released_version_id = p_version_id;
  if not found then return public.gbp_approval_fail('refresh_required'); end if;
  select payload into v_payload from public.approval_item_versions where id = p_version_id;
  if jsonb_typeof(v_payload->'pages') = 'array' then
    if p_page_id is null or not exists (
      select 1 from jsonb_array_elements(v_payload->'pages') page where page->>'id' = p_page_id
    ) then return public.gbp_approval_fail('invalid_request'); end if;
  elsif p_page_id is not null then
    return public.gbp_approval_fail('invalid_request');
  end if;
  if p_anchor is null or jsonb_typeof(p_anchor) <> 'object' then
    p_anchor := jsonb_build_object('anchor_kind', 'page');
  end if;
  if coalesce(p_anchor->>'anchor_kind','') not in ('page', 'pin', 'highlight') then
    return public.gbp_approval_fail('invalid_request');
  end if;
  insert into public.approval_public_hits (token_hash, action, created_at) values (p_token_hash, 'comment', p_now);
  insert into public.approval_comments(
    organization_id, request_id, item_id, version_id, author_kind, author_name, body, anchor_kind,
    pin_target, mockup_viewport, mockup_x_pct, mockup_y_pct, mockup_selector,
    range_start, range_end, quote, quote_hash, quote_prefix, quote_suffix, mockup_page_id, created_at
  ) values (
    v_request.organization_id, v_request.id, v_item.id, p_version_id, 'client', 'Client', btrim(p_body),
    p_anchor->>'anchor_kind', p_anchor->>'pin_target', p_anchor->>'mockup_viewport',
    nullif(p_anchor->>'mockup_x_pct','')::numeric, nullif(p_anchor->>'mockup_y_pct','')::numeric,
    p_anchor->>'mockup_selector',
    nullif(p_anchor->>'range_start','')::integer, nullif(p_anchor->>'range_end','')::integer,
    p_anchor->>'quote', p_anchor->>'quote_hash', p_anchor->>'quote_prefix', p_anchor->>'quote_suffix',
    p_page_id, p_now
  ) returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
exception
  when invalid_text_representation or check_violation or numeric_value_out_of_range or not_null_violation then
    return public.gbp_approval_fail('invalid_request');
end $$;

revoke all on function
  public.approval_mockup_public_payload(jsonb),
  public.add_mockup_client_comment(text, uuid, text, text, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function
  public.approval_mockup_public_payload(jsonb),
  public.add_mockup_client_comment(text, uuid, text, text, jsonb, timestamptz)
  to service_role;

commit;

-- Rollback: stop the app from creating mockup links first. Then, in one
-- transaction, restore the 157 copies of approval_comment_scope and
-- get_approval_by_token, and the 155 copies of the send, release, link,
-- submit, token, notify, payload, and clean-item functions. Drop
-- add_mockup_client_comment and approval_mockup_public_payload. Drop
-- mockup_page_id if no row uses it. Restore approval_requests_mockup_draft_check
-- and approval_items_mockup_unreleased_check only when every mockup is still
-- an unsent draft with no released version and no approval link.
