-- Migration 155: Internal design mockups use approvals v2 drafts and immutable versions.
begin;

alter table public.approval_requests drop constraint approval_requests_item_type_check,
  add constraint approval_requests_item_type_check check (item_type in ('gbp_post', 'page', 'mockup')),
  add constraint approval_requests_mockup_draft_check check (item_type <> 'mockup'
    or (stage = 'draft' and sent_at is null and sent_by is null
      and ((created_via = 'app' and bot_key_id is null) or (created_via = 'bot' and bot_key_id is not null))));

alter table public.approval_items drop constraint approval_items_type_check,
  add constraint approval_items_type_check check (item_type in ('gbp_post', 'page', 'mockup')),
  add constraint approval_items_mockup_unreleased_check check (item_type <> 'mockup'
    or (released_version_id is null and previous_released_version_id is null
      and status = 'pending' and decision_locked_at is null and decision_lock_reason is null));

create unique index approval_items_one_mockup_per_request
  on public.approval_items (request_id) where item_type = 'mockup';

-- The existing insert and identity triggers require the item's type to match its
-- request and prevent an item from moving. Close the parent-side mutation too.
create function public.approval_request_type_immutable() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
begin
  if new.item_type is distinct from old.item_type then
    raise exception 'approval request item type cannot change' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger approval_request_type_immutable before update of item_type on public.approval_requests
  for each row execute function public.approval_request_type_immutable();

-- A token row itself is forbidden, even for service-role writes that bypass RLS.
create function public.approval_mockup_link_guard() returns trigger
language plpgsql security invoker set search_path = pg_catalog, public as $$
begin
  if exists (select 1 from public.approval_requests where id = new.request_id and item_type = 'mockup') then
    raise exception 'mockup requests cannot have approval links' using errcode = '23514';
  end if;
  return new;
end $$;

create trigger approval_mockup_link_guard before insert or update of request_id on public.approval_links
  for each row execute function public.approval_mockup_link_guard();
create trigger approval_mockup_link_guard before insert or update of request_id on public.approval_internal_links
  for each row execute function public.approval_mockup_link_guard();

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('design-mockups', 'design-mockups', false, 20971520, array['text/html', 'image/png']);

-- Reads go through the staff viewer, so an authenticated storage caller cannot
-- mint a bearer download URL. Only inserts are permitted for org writers.
create policy design_mockups_protect_objects on storage.objects as restrictive
  for all to anon, authenticated
  using (bucket_id <> 'design-mockups')
  with check (bucket_id <> 'design-mockups' or (
    (storage.foldername(name))[1] in (select public.get_user_org_ids()::text)
    and exists (select 1 from public.organization_members m
      where m.organization_id::text = (storage.foldername(name))[1] and m.user_id = auth.uid()
        and m.role in ('owner', 'admin', 'member'))
  ));

create policy design_mockups_protect_updates on storage.objects as restrictive
  for update to anon, authenticated with check (bucket_id <> 'design-mockups');

create policy design_mockups_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'design-mockups'
    and (storage.foldername(name))[1] in (select public.get_user_org_ids()::text));

create function public.approval_mockup_payload_valid(p_payload jsonb, p_org uuid default null) returns boolean
language sql immutable security invoker set search_path = pg_catalog, public as $$
  select coalesce(
    jsonb_typeof(p_payload) = 'object' and pg_column_size(p_payload) <= 8192
    and p_payload - array['htmlKey', 'desktopPngKey', 'mobilePngKey', 'docUrl'] = '{}'::jsonb
    and jsonb_typeof(p_payload->'htmlKey') = 'string'
    and not exists (
      select 1 from (values ('htmlKey', 'html'), ('desktopPngKey', 'png'), ('mobilePngKey', 'png')) f(k, ext)
      where p_payload->>f.k is not null and (
        (p_payload->>f.k) !~ ('^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.' || f.ext || '$')
        or (p_org is not null and split_part(p_payload->>f.k, '/', 1) <> p_org::text)
        or split_part(p_payload->>f.k, '/', 2) <> split_part(p_payload->>'htmlKey', '/', 2)
      )
    )
    and (p_payload->>'docUrl' is null or (jsonb_typeof(p_payload->'docUrl') = 'string'
      and char_length(p_payload->>'docUrl') <= 2048 and position(chr(92) in p_payload->>'docUrl') = 0 and p_payload->>'docUrl' ~ '^https://[^[:space:]/?#]+[^[:space:]]*$')),
    false
  );
$$;

-- Reuse generic create and post version transactions. The row trigger verifies
-- the org prefix too, including for direct inserts by privileged maintenance.


create or replace function public.approval_clean_item_with_media(p_type text, p_item jsonb)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare clean jsonb; video text := p_item->>'videoPath'; poster text := p_item->>'videoPosterPath';
begin
  if p_type = 'mockup' then
    if not public.approval_mockup_payload_valid(p_item->'payload')
      or p_item ?| array['photoPath', 'photoPaths', 'videoPath', 'videoPosterPath', 'outline', 'sourceRef'] then return null; end if;
    return jsonb_build_object('payload', p_item->'payload', 'photos', '[]'::jsonb);
  end if;
  clean := public.approval_clean_item_with_photos(p_type,p_item->'payload',p_item->>'photoPath',p_item->'photoPaths');
  if clean is null then return null; end if;
  if video is not null and (
    p_type <> 'gbp_post' or jsonb_typeof(p_item->'videoPath') <> 'string'
    or public.approval_photo_paths(jsonb_build_array(video)) is null
    or p_item->>'photoPath' is not null or jsonb_array_length(clean->'photos') > 0
  ) then return null; end if;
  if poster is not null and (
    video is null or poster = video or jsonb_typeof(p_item->'videoPosterPath') <> 'string'
    or public.approval_photo_paths(jsonb_build_array(poster)) is null
  ) then return null; end if;
  return clean || jsonb_build_object('video',video,'videoPoster',poster);
end $$;

create or replace function public.approval_version_scope() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare t text; pk text; img jsonb; path text; s jsonb; b jsonb; sections text[] := '{}'; blocks text[] := '{}';
begin
 if tg_op <> 'INSERT' then
   -- Draft item removal cascades to its immutable versions; standalone deletes stay forbidden.
   if tg_op = 'DELETE' and pg_trigger_depth()>1 and not exists (select 1 from public.approval_items where id=old.item_id) then return old; end if;
   raise exception 'approval item versions are immutable' using errcode = '42501';
 end if;
 select item_type,page_kind into t,pk from public.approval_items where id=new.item_id and request_id=new.request_id and organization_id=new.organization_id;
 if t = 'mockup' then
   if new.schema_version <> 1 or not public.approval_mockup_payload_valid(new.payload, new.organization_id)
     or new.photo_path is not null or coalesce(cardinality(new.photo_paths), 0) <> 0
     or new.video_path is not null or new.video_poster_path is not null
     or new.outline is not null or new.body_hash is not null or new.source_ref is not null then
     raise exception 'invalid mockup payload or scope' using errcode = '23514';
   end if;
   new.photo_paths := '{}'::text[];
   return new;
 end if;
 if new.payload ?| array['htmlKey', 'desktopPngKey', 'mobilePngKey', 'docUrl'] then
   raise exception 'mockup fields require a mockup item' using errcode = '23514';
 end if;
 if t is null or (new.payload->>'schemaVersion') is distinct from new.schema_version::text
 or public.approval_clean_item(t,new.payload,new.photo_path) is null
 or pg_column_size(new.payload) > (case when t='page' then 1048576 else 16384 end)
 or (t='page' and new.payload->>'pageKind' is distinct from pk) then raise exception 'invalid version payload or scope' using errcode = '23514'; end if;
 -- Omitted arrays still work for single-photo callers and page mockups.
 new.photo_paths := coalesce(new.photo_paths, array_remove(array[new.photo_path], null));
 if new.photo_path is distinct from new.photo_paths[1]
   or (t='gbp_post' and new.photo_paths is distinct from public.approval_photo_paths(to_jsonb(new.photo_paths)))
   or (t='page' and new.photo_paths is distinct from array_remove(array[new.photo_path], null))
 then raise exception 'invalid photo paths' using errcode='23514'; end if;
 if new.video_path is not null then
   if t <> 'gbp_post' or new.photo_path is not null or cardinality(new.photo_paths) > 0 then
     raise exception 'invalid GBP media selection' using errcode='23514';
   end if;
 end if;
 foreach path in array array_remove(array[new.video_path,new.video_poster_path], null) loop
   if path like 'approval-assets/%' and not exists (select 1 from public.approval_assets
     where object_key=path and request_id=new.request_id and organization_id=new.organization_id
       and (item_id is null or item_id=new.item_id)
       and (case when path=new.video_path then kind='video' and video_verified_at is not null
         else kind='video_poster' end))
   then raise exception 'unverified video or media outside request' using errcode='23514'; end if;
   if path like 'gbp-approvals/%' and path not like 'gbp-approvals/' || new.request_id::text || '/%'
   then raise exception 'media outside request' using errcode='23514'; end if;
 end loop;
 foreach path in array new.photo_paths loop
   if path like 'approval-assets/%' and not exists (select 1 from public.approval_assets
     where object_key=path and request_id=new.request_id and organization_id=new.organization_id
       and (item_id is null or item_id=new.item_id) and kind not in ('video','video_poster'))
   then raise exception 'asset outside request' using errcode='23514'; end if;
   if t='gbp_post' and path like 'gbp-approvals/%' and path not like 'gbp-approvals/' || new.request_id::text || '/%'
   then raise exception 'image outside request' using errcode='23514'; end if;
 end loop;
 if t='page' then
   if new.photo_path like 'gbp-approvals/%' and not public.approval_replacement_key(new.photo_path,new.request_id) then raise exception 'image outside request' using errcode='23514'; end if;
   for img in select * from jsonb_path_query(new.payload->'body','strict $.** ? (@.type == "image")') loop
     if coalesce(img#>>'{attrs,src}','') !~ '^https://\S+$' and not exists (select 1 from public.approval_assets where object_key=img#>>'{attrs,src}' and request_id=new.request_id and organization_id=new.organization_id and (item_id is null or item_id=new.item_id) and kind not in ('video','video_poster')) and not public.approval_replacement_key(img#>>'{attrs,src}',new.request_id) then raise exception 'image outside request' using errcode='23514'; end if;
   end loop;
   new.body_hash := encode(sha256(convert_to(public.approval_canonical_json(new.payload->'body'),'UTF8')),'hex');
   for s in select value from jsonb_array_elements(coalesce(new.outline,'[]')) loop
     if jsonb_typeof(s) <> 'object' or coalesce(s->>'sectionId','') !~ '^[A-Za-z0-9._:-]{1,80}$' or (s->>'sectionId')=any(sections)
     or jsonb_typeof(s->'blocks') is distinct from 'array' or coalesce(s->>'hash','') !~ '^[0-9a-f]{64}$' then raise exception 'invalid outline' using errcode='23514'; end if;
     sections := sections || (s->>'sectionId');
     for b in select value from jsonb_array_elements(s->'blocks') loop
       if coalesce(b->>'blockId','') !~ '^[A-Za-z0-9._:-]{1,80}$' or (b->>'blockId')=any(blocks)
       or jsonb_typeof(b->'len') is distinct from 'number' or coalesce(b->>'len','') !~ '^(0|[1-9][0-9]*)$'
       or (b->>'len')::numeric > 2147483647
       or coalesce(b->>'kind','') not in ('heading','paragraph','list','table','image','quote') or coalesce(b->>'hash','') !~ '^[0-9a-f]{64}$' then raise exception 'invalid outline block' using errcode='23514'; end if;
       blocks := blocks || (b->>'blockId');
     end loop;
   end loop;
 elsif new.outline is not null or new.body_hash is not null then raise exception 'GBP outline not allowed' using errcode='23514'; end if;
 return new;
end $$;

create or replace function public.create_approval_request(
  p_actor uuid,
  p_organization_id uuid,
  p_client_id uuid,
  p_task_id uuid,
  p_item_type text,
  p_title text,
  p_due_at timestamptz,
  p_questions jsonb,
  p_items jsonb,
  p_created_via text default 'app',
  p_bot_key_id uuid default null,
  p_idempotency_key text default null,
  p_request_hash text default null
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public
as $fn$
declare
  v_request_id uuid;
  v_item jsonb;
  v_question jsonb;
  v_clean jsonb;
  v_item_id uuid;
  v_version_id uuid;
  v_paths text[];
  v_count integer := 0;
  v_qcount integer := 0;
  v_position integer;
  v_seen integer[] := '{}';
  v_prompt text;
  v_item_position integer;
  v_question_item uuid;
  v_existing public.approval_requests%rowtype;
begin
  if p_actor is null or not public.gbp_approval_writer(p_actor, p_organization_id) then
    return public.gbp_approval_fail('forbidden');
  end if;
  if p_item_type = 'mockup' then
    if p_task_id is null or coalesce(p_questions, '[]'::jsonb) <> '[]'::jsonb
      or not coalesce(
        (p_created_via = 'app' and p_bot_key_id is null
          and not exists (select 1 from public.approval_bot_actors where user_id = p_actor))
        or (p_created_via = 'bot' and p_bot_key_id is not null), false
      ) then return public.gbp_approval_fail('invalid_request'); end if;
    if p_created_via = 'bot' and not exists (select 1 from public.bot_api_keys
      where id = p_bot_key_id and organization_id = p_organization_id and revoked_at is null)
    then return public.gbp_approval_fail('forbidden'); end if;
  end if;
  if p_idempotency_key is not null then
    -- Serialize retries before inspecting or creating the org-scoped key.
    perform pg_advisory_xact_lock(hashtextextended(p_organization_id::text || ':' || p_idempotency_key, 0));
    select * into v_existing from public.approval_requests
      where organization_id = p_organization_id and idempotency_key = p_idempotency_key;
    if found then
      if v_existing.request_hash is distinct from p_request_hash then
        return public.gbp_approval_fail('idempotency_conflict');
      end if;
      return jsonb_build_object('ok', true, 'requestId', v_existing.id, 'round', v_existing.round);
    end if;
  end if;
  if coalesce(p_item_type,'') not in ('gbp_post','page','mockup') or coalesce(p_created_via,'') not in ('app','bot') then return public.gbp_approval_fail('invalid_request'); end if;
  if p_bot_key_id is not null and not exists (select 1 from public.bot_api_keys where id=p_bot_key_id and organization_id=p_organization_id) then return public.gbp_approval_fail('forbidden'); end if;
  if p_title is null or char_length(btrim(p_title)) < 1 or char_length(btrim(p_title)) > 200 then
    return public.gbp_approval_fail('invalid_request');
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 then
    return public.gbp_approval_fail('invalid_request');
  end if;
  if p_item_type = 'mockup' and jsonb_array_length(p_items) is distinct from 1 then
    return public.gbp_approval_fail('invalid_request');
  end if;
  if p_questions is null then
    p_questions := '[]'::jsonb;
  end if;
  if jsonb_typeof(p_questions) <> 'array' or jsonb_array_length(p_questions) > 20 then
    return public.gbp_approval_fail('invalid_request');
  end if;

  insert into public.approval_requests (
    organization_id, client_id, task_id, title, due_at, created_by, idempotency_key, request_hash, item_type, created_via, owner_id, bot_key_id
  ) values (
    p_organization_id, p_client_id, p_task_id, btrim(p_title), p_due_at, p_actor, p_idempotency_key, p_request_hash, p_item_type, p_created_via, case when p_created_via='app' then p_actor end, p_bot_key_id
  ) returning id into v_request_id;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_count := v_count + 1;
    if jsonb_typeof(v_item) <> 'object' then
      raise exception 'invalid_request' using errcode = 'P0001';
    end if;
    if (v_item ? 'itemType' and v_item->>'itemType' is distinct from p_item_type) or (v_item ? 'item_type' and v_item->>'item_type' is distinct from p_item_type) then raise exception 'invalid_request' using errcode='P0001'; end if;
    v_position := (v_item->>'position')::integer;
    if v_position is null or v_position < 1 or v_position = any(v_seen) then
      raise exception 'invalid_request' using errcode = 'P0001';
    end if;
    v_seen := v_seen || v_position;
    v_clean := public.approval_clean_item_with_media(p_item_type,v_item);
    if v_clean is null then
      raise exception 'invalid_request' using errcode = 'P0001';
    end if;
    v_paths := public.approval_photo_paths(v_clean->'photos');
    if v_clean->>'photo' like 'gbp-approvals/%' or v_clean->>'video' like 'gbp-approvals/%'
       or v_clean->>'videoPoster' like 'gbp-approvals/%'
       or exists (select 1 from unnest(v_paths) path where path like 'gbp-approvals/%') then
      raise exception 'invalid_request' using errcode = 'P0001';
    end if;
    insert into public.approval_items (
      organization_id, request_id, item_type, position, status, page_kind
    ) values (
      p_organization_id, v_request_id, p_item_type, v_position, 'pending', case when p_item_type='page' then v_item#>>'{payload,pageKind}' end
    ) returning id into v_item_id;
    insert into public.approval_item_versions (
      organization_id, request_id, item_id, version_no, schema_version,
      payload, photo_path, photo_paths, video_path, video_poster_path, source, created_by, outline, source_ref
    ) values (
      p_organization_id, v_request_id, v_item_id, 1, 1,
      v_clean->'payload', nullif(v_clean->>'photo', ''), v_paths, v_clean->>'video', v_clean->>'videoPoster', 'create', p_actor, v_item->'outline', v_item->'sourceRef'
    ) returning id into v_version_id;
    update public.approval_items
      set current_version_id = v_version_id
      where id = v_item_id;
  end loop;

  for v_question in select value from jsonb_array_elements(p_questions)
  loop
    v_qcount := v_qcount + 1;
    v_prompt := btrim(coalesce(v_question->>'prompt', ''));
    if char_length(v_prompt) < 1 or char_length(v_prompt) > 500 then
      raise exception 'invalid_request' using errcode = 'P0001';
    end if;
    v_question_item := null;
    if nullif(v_question->>'itemPosition', '') is not null then
      v_item_position := (v_question->>'itemPosition')::integer;
      select id into v_question_item
      from public.approval_items
      where request_id = v_request_id and position = v_item_position;
      if v_question_item is null then
        raise exception 'invalid_request' using errcode = 'P0001';
      end if;
    end if;
    insert into public.approval_questions (
      organization_id, request_id, item_id, position, prompt
    ) values (
      p_organization_id, v_request_id, v_question_item, v_qcount, v_prompt
    );
  end loop;

  insert into public.approval_events(organization_id,request_id,actor_id,kind) values(p_organization_id,v_request_id,p_actor,'request_created');
  if p_created_via='bot' and p_item_type <> 'mockup' then
    insert into public.notifications(organization_id,user_id,type,title,body,entity_type,entity_id,client_id)
    select p_organization_id,uid,'approval_draft_ready','Approval draft ready',p_title,'approval_request',v_request_id::text,p_client_id
    from (select unnest(assignee_ids) uid from public.tasks where id=p_task_id
      union select user_id from public.organization_members where organization_id=p_organization_id and role='owner'
      and not exists(select 1 from public.tasks where id=p_task_id and cardinality(assignee_ids)>0)) recipients;
  end if;
  return jsonb_build_object('ok', true, 'requestId', v_request_id, 'round', 1);
exception
  when sqlstate 'P0001' then
    return public.gbp_approval_fail(sqlerrm);
  when invalid_text_representation or numeric_value_out_of_range or check_violation or unique_violation then
    return public.gbp_approval_fail('invalid_request');
end;
$fn$;

create function public.post_approval_version(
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
    if v_changed and v_note is null and v_request.stage='sent' then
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

-- The original service RPC keeps its argument list for staff callers.
create or replace function public.post_approval_version(
  p_actor uuid, p_request_id uuid, p_items jsonb, p_now timestamptz
)
returns jsonb language sql security definer set search_path = pg_catalog, public as $$
  select public.post_approval_version(p_actor, p_request_id, p_items, p_now, null::uuid);
$$;

-- A successful completion consumes the reservation and records the immutable
-- version IDs in the same transaction as the approval write.
create function public.complete_bot_mockup_upload(
  p_actor uuid, p_bot_key_id uuid, p_organization_id uuid, p_upload_id uuid,
  p_idempotency_key text, p_request_hash text, p_title text, p_payload jsonb
)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  v_operation_id uuid;
  v_existing public.bot_operations%rowtype;
  v_reservation public.bot_operations%rowtype;
  v_target jsonb;
  v_client_id uuid;
  v_request_id uuid;
  v_result jsonb;
  v_version public.approval_item_versions%rowtype;
begin
  if not public.gbp_approval_writer(p_actor, p_organization_id) or not exists (
    select 1 from public.bot_api_keys where id = p_bot_key_id
      and organization_id = p_organization_id and revoked_at is null for share
  ) then return public.gbp_approval_fail('forbidden'); end if;

  insert into public.bot_operations (organization_id, bot_key_id, idempotency_key, request_hash)
  values (p_organization_id, p_bot_key_id, p_idempotency_key, p_request_hash)
  on conflict (bot_key_id, idempotency_key) do nothing returning id into v_operation_id;
  if v_operation_id is null then
    select * into v_existing from public.bot_operations
      where bot_key_id = p_bot_key_id and idempotency_key = p_idempotency_key and organization_id = p_organization_id;
    if not found or v_existing.request_hash is distinct from p_request_hash then
      return public.gbp_approval_fail('idempotency_conflict');
    end if;
    if v_existing.status <> 'completed' then return public.gbp_approval_fail('idempotency_in_progress'); end if;
    return v_existing.response;
  end if;

  select * into v_reservation from public.bot_operations
    where id = p_upload_id and organization_id = p_organization_id and bot_key_id = p_bot_key_id
      and status = 'completed' and response->>'kind' = 'mockup_reservation' for update;
  if not found then raise exception 'upload_not_found' using errcode = 'P0001'; end if;
  if v_reservation.response->>'completed' = 'true' then
    raise exception 'upload_completed' using errcode = 'P0001';
  end if;
  if not public.approval_mockup_payload_valid(p_payload, p_organization_id)
    or split_part(p_payload->>'htmlKey', '/', 2) is distinct from p_upload_id::text
    or p_payload - 'docUrl' is distinct from (select jsonb_object_agg(key, value->'objectKey')
      from jsonb_each(v_reservation.response->'files'))
  then raise exception 'invalid_request' using errcode = 'P0001'; end if;

  v_target := v_reservation.response->'target';
  v_client_id := (v_target->>'clientId')::uuid;
  perform 1 from public.tasks where id = v_reservation.task_id
    and organization_id = p_organization_id and client_id = v_client_id for share;
  if not found then raise exception 'not_found' using errcode = 'P0001'; end if;

  v_request_id := (v_target->>'approvalId')::uuid;
  if v_request_id is null then
    v_result := public.create_approval_request(p_actor, p_organization_id, v_client_id, v_reservation.task_id,
      'mockup', p_title, null, '[]', jsonb_build_array(jsonb_build_object('position', 1, 'payload', p_payload)),
      'bot', p_bot_key_id);
    v_request_id := (v_result->>'requestId')::uuid;
  else
    perform 1 from public.approval_requests where id = v_request_id and organization_id = p_organization_id
      and client_id = v_client_id and task_id = v_reservation.task_id and item_type = 'mockup' for update;
    if not found then raise exception 'not_found' using errcode = 'P0001'; end if;
    v_result := public.post_approval_version(p_actor, v_request_id, jsonb_build_array(jsonb_build_object(
      'itemId', v_target->>'itemId', 'expectedVersionId', v_target->>'expectedVersionId', 'payload', p_payload
    )), now(), p_bot_key_id);
  end if;
  if v_result->>'ok' is distinct from 'true' then
    raise exception '%', coalesce(v_result->>'code', 'invalid_request') using errcode = 'P0001';
  end if;
  select * into v_version from public.approval_item_versions
    where request_id = v_request_id and created_by = p_actor and payload = p_payload
    order by version_no desc limit 1;
  if not found then raise exception 'invalid_request' using errcode = 'P0001'; end if;

  v_result := jsonb_build_object('ok', true, 'approvalId', v_request_id, 'itemId', v_version.item_id,
    'versionId', v_version.id, 'versionNo', v_version.version_no);
  update public.bot_operations set status = 'completed', task_id = v_reservation.task_id,
    completed_at = now(), http_status = 200, response = v_result where id = v_operation_id;
  update public.bot_operations set response = response || '{"completed":true}'::jsonb where id = p_upload_id;
  return v_result;
exception when sqlstate 'P0001' then return public.gbp_approval_fail(sqlerrm);
end $$;

create or replace function public.update_approval_draft(p_actor uuid,p_request_id uuid,p_patch jsonb,p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare r public.approval_requests%rowtype; e jsonb; q jsonb; clean jsonb; iid uuid; vid uuid; pos integer; n integer; result jsonb; ids uuid[]; qid uuid;
 v_existing public.approval_questions%rowtype; v_match uuid; v_answered boolean;
 v_prompts text[] := '{}'; v_items uuid[] := '{}'; v_has_items boolean[] := '{}'; v_targets uuid[] := '{}';
begin
 select * into r from public.approval_requests where id=p_request_id for update;
 if not found then return public.gbp_approval_fail('not_found'); end if;
 if not public.gbp_approval_writer(p_actor,r.organization_id) then return public.gbp_approval_fail('forbidden'); end if;
 if r.item_type = 'mockup' then return public.gbp_approval_fail('invalid_request'); end if;
 if r.stage<>'draft' or r.archived_at is not null then return public.gbp_approval_fail('not_draft'); end if;
 if jsonb_typeof(p_patch) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_patch) k where k not in ('title','dueAt','questions','items','removeItemIds','itemOrder')) then return public.gbp_approval_fail('invalid_request'); end if;
 if p_patch ? 'title' then update public.approval_requests set title=p_patch->>'title' where id=r.id; end if;
 if p_patch ? 'dueAt' then update public.approval_requests set due_at=(p_patch->>'dueAt')::timestamptz where id=r.id; end if;
 for e in select value from jsonb_array_elements(coalesce(p_patch->'removeItemIds','[]')) loop
   iid := (e#>>'{}')::uuid;
   if not exists(select 1 from public.approval_items where id=iid and request_id=r.id) then raise exception 'out_of_scope' using errcode='P0001'; end if;
   -- A10 / S2: removing an item would destroy the client's history on it (immutable rows).
   if exists(select 1 from public.approval_responses where item_id=iid)
     or exists(select 1 from public.approval_comments where item_id=iid)
     or exists(select 1 from public.approval_events where item_id=iid)
     or exists(select 1 from public.approval_upload_reservations where item_id=iid)
     or exists(select 1 from public.approval_question_answers a join public.approval_questions qq on qq.id=a.question_id where qq.item_id=iid) then
     raise exception 'has_client_feedback' using errcode='P0001';
   end if;
   delete from public.approval_items where id=iid;
 end loop;
 for e in select value from jsonb_array_elements(coalesce(p_patch->'items','[]')) loop
   if e ? 'itemType' and e->>'itemType' is distinct from r.item_type then raise exception 'invalid_request' using errcode='P0001'; end if;
   if e ? 'itemId' then
     result := public.post_approval_version(p_actor,r.id,jsonb_build_array(e),p_now);
     if result->>'ok'<>'true' then raise exception '%',result->>'code' using errcode='P0001'; end if;
   else
     clean := public.approval_clean_item_with_media(r.item_type,e);
     if clean is null then raise exception 'invalid_request' using errcode='P0001'; end if;
     select coalesce(max(position),0)+1 into pos from public.approval_items where request_id=r.id;
     insert into public.approval_items(organization_id,request_id,item_type,page_kind,position)
     values(r.organization_id,r.id,r.item_type,case when r.item_type='page' then e#>>'{payload,pageKind}' end,coalesce((e->>'position')::integer,pos)) returning id into iid;
     insert into public.approval_item_versions(organization_id,request_id,item_id,version_no,schema_version,payload,photo_path,photo_paths,video_path,video_poster_path,source,created_by,outline,source_ref)
     values(r.organization_id,r.id,iid,1,1,clean->'payload',clean->>'photo',public.approval_photo_paths(clean->'photos'),clean->>'video',clean->>'videoPoster','create',p_actor,e->'outline',e->'sourceRef') returning id into vid;
     update public.approval_items set current_version_id=vid where id=iid;
   end if;
 end loop;
 if p_patch ? 'itemOrder' then
   select array_agg((value#>>'{}')::uuid order by ord) into ids from jsonb_array_elements(p_patch->'itemOrder') with ordinality x(value,ord);
   select count(*) into n from public.approval_items where request_id=r.id;
   if coalesce(cardinality(ids),0)<>n or (select count(distinct id) from unnest(ids) id)<>n
   or exists(select 1 from unnest(ids) id where not exists(select 1 from public.approval_items i where i.id=id and i.request_id=r.id)) then raise exception 'out_of_scope' using errcode='P0001'; end if;
   -- Two passes keep the existing immediate unique constraint satisfied.
   select coalesce(max(position),0)+1 into pos from public.approval_items where request_id=r.id;
   for n in 1..coalesce(cardinality(ids),0) loop update public.approval_items set position=pos+n where id=ids[n]; end loop;
   for n in 1..coalesce(cardinality(ids),0) loop update public.approval_items set position=n where id=ids[n]; end loop;
 end if;
 if p_patch ? 'questions' then
   if jsonb_typeof(p_patch->'questions')<>'array' or jsonb_array_length(p_patch->'questions')>20 then raise exception 'invalid_request' using errcode='P0001'; end if;
   -- A10 / S2: diff the questions instead of delete-all + reinsert, so answered
   -- questions (whose answers are immutable) survive an unrelated save.
   -- 1. Parse every entry; an entry without itemPosition keeps an existing question's item link.
   n := 0;
   for q in select value from jsonb_array_elements(p_patch->'questions') loop
     n := n+1; qid := null;
     if jsonb_typeof(q) is distinct from 'object' or jsonb_typeof(q->'prompt') is distinct from 'string' then raise exception 'invalid_request' using errcode='P0001'; end if;
     if q ? 'itemPosition' then
       select id into qid from public.approval_items where request_id=r.id and position=(q->>'itemPosition')::integer;
       if qid is null then raise exception 'out_of_scope' using errcode='P0001'; end if;
     end if;
     v_prompts := v_prompts || (q->>'prompt'); v_items := v_items || qid; v_has_items := v_has_items || (q ? 'itemPosition'); v_targets := v_targets || null::uuid;
   end loop;
   -- 2. Keep existing questions whose prompt (and item, when given) is unchanged.
   for i in 1..n loop
     select id into v_match from public.approval_questions x
       where x.request_id=r.id and x.prompt=v_prompts[i] and (not v_has_items[i] or x.item_id is not distinct from v_items[i])
         and not (x.id = any(array_remove(v_targets, null)))
       order by x.position limit 1;
     v_targets[i] := v_match;
   end loop;
   -- 3. Pair the remaining entries with the remaining questions in order: an in-place edit.
   for i in 1..n loop
     if v_targets[i] is null then
       select id into v_match from public.approval_questions x
         where x.request_id=r.id and not (x.id = any(array_remove(v_targets, null)))
         order by x.position limit 1;
       v_targets[i] := v_match;
     end if;
   end loop;
   -- 4. Questions no entry kept are removed; an answered one can't be.
   for v_existing in select * from public.approval_questions where request_id=r.id and not (id = any(array_remove(v_targets, null))) loop
     if exists(select 1 from public.approval_question_answers where question_id=v_existing.id) then raise exception 'has_client_feedback' using errcode='P0001'; end if;
     delete from public.approval_questions where id=v_existing.id;
   end loop;
   -- 5. Edits in place; an answered question's prompt or item can't change. Kept
   --    questions park above every final position first (unique (request_id, position)).
   select coalesce(max(position),0) into pos from public.approval_questions where request_id=r.id;
   pos := greatest(pos, n);
   for i in 1..n loop
     if v_targets[i] is not null then
       select * into v_existing from public.approval_questions where id=v_targets[i];
       v_answered := exists(select 1 from public.approval_question_answers where question_id=v_existing.id);
       if v_answered and (v_existing.prompt is distinct from v_prompts[i]
         or (v_has_items[i] and v_existing.item_id is distinct from v_items[i])) then
         raise exception 'has_client_feedback' using errcode='P0001';
       end if;
       update public.approval_questions set position=pos+i where id=v_existing.id;
     end if;
   end loop;
   for i in 1..n loop
     if v_targets[i] is null then
       insert into public.approval_questions(organization_id,request_id,item_id,position,prompt) values(r.organization_id,r.id,v_items[i],i,v_prompts[i]);
     else
       update public.approval_questions
         set position=i, prompt=v_prompts[i], item_id=case when v_has_items[i] then v_items[i] else item_id end
         where id=v_targets[i];
     end if;
   end loop;
 end if;
 update public.approval_requests set updated_at=p_now where id=r.id;
 insert into public.approval_events(organization_id,request_id,actor_id,kind,created_at) values(r.organization_id,r.id,p_actor,'draft_edited',p_now);
 return jsonb_build_object('ok',true);
exception when sqlstate 'P0001' then return public.gbp_approval_fail(sqlerrm);
 when check_violation or not_null_violation or invalid_text_representation or unique_violation or datetime_field_overflow then return public.gbp_approval_fail('invalid_request');
 -- Backstop: any remaining cascade into immutable client rows (42501) or rows that
 -- keep a reference to the item (23503) is reported as client feedback, never raw.
 when insufficient_privilege or foreign_key_violation then return public.gbp_approval_fail('has_client_feedback');
end $$;

create or replace function public.approval_visible_with_media(
  p_type text, p_payload jsonb, p_photo text, p_photos text[], p_video text, p_poster text
)
returns jsonb language sql security definer set search_path = pg_catalog, public as $$
  select case when p_type = 'mockup' then '{}'::jsonb else public.approval_visible(p_type,p_payload,p_photo) || case when p_type = 'gbp_post'
    then jsonb_build_object('photos',p_photos,'video',p_video,'videoPoster',p_poster) else '{}'::jsonb end end;
$$;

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
 if r.item_type = 'mockup' then return public.gbp_approval_fail('internal_only'); end if;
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
 if r.item_type = 'mockup' then return public.gbp_approval_fail('internal_only'); end if;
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
  if v_request.item_type = 'mockup' then return public.gbp_approval_fail('internal_only'); end if;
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
  if v_request.item_type = 'mockup' then return public.gbp_approval_fail('internal_only'); end if;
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
  if v_request.item_type = 'mockup' then return public.gbp_approval_fail('internal_only'); end if;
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
  if exists (select 1 from public.approval_requests where id = p_request_id and item_type = 'mockup') then
    raise exception 'mockup requests cannot be released' using errcode = '23514';
  end if;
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
  if not found or v_request.item_type = 'mockup' then return public.gbp_approval_fail('not_found'); end if;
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
          'payload', version.payload,
          'photoPath', version.photo_path,
          'photoPaths', version.photo_paths,
          'videoPath', version.video_path,
          'videoPosterPath', version.video_poster_path,
          'changeNote', version.change_note,
          'previous', (
            select jsonb_build_object(
              'versionNo', previous.version_no,
              'payload', previous.payload,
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
  if not found or v_request.item_type = 'mockup' then return public.gbp_approval_fail('not_found'); end if;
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

create or replace function public.reserve_gbp_approval_upload(
  p_token_hash text,
  p_content_type text,
  p_byte_size integer,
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
  v_id uuid := gen_random_uuid();
  v_key text;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return public.gbp_approval_fail('not_found');
  end if;
  select * into v_link from public.approval_links where token_hash = p_token_hash;
  if not found then
    return public.gbp_approval_fail('not_found');
  end if;
  select * into v_request from public.approval_requests where id = v_link.request_id for update;
  if not found or v_request.item_type = 'mockup' then return public.gbp_approval_fail('not_found'); end if;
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
  if p_content_type not in ('image/jpeg', 'image/png', 'image/webp', 'image/gif')
     or p_byte_size is null or p_byte_size < 1 or p_byte_size > 10485760 then
    return public.gbp_approval_fail('invalid_request');
  end if;
  if public.gbp_approval_hit_count(p_token_hash, 'upload', p_now) >= 20 then
    return public.gbp_approval_fail('rate_limited');
  end if;
  v_key := 'gbp-approvals/' || v_request.id::text || '/' || v_id::text;
  insert into public.approval_upload_reservations (
    id, organization_id, request_id, link_id, object_key, content_type, byte_size, expires_at
  ) values (
    v_id, v_request.organization_id, v_request.id, v_link.id, v_key,
    p_content_type, p_byte_size, p_now + interval '15 minutes'
  );
  insert into public.approval_public_hits (token_hash, action, created_at)
  values (p_token_hash, 'upload', p_now);
  return jsonb_build_object(
    'ok', true,
    'reservationId', v_id,
    'objectKey', v_key,
    'expiresAt', p_now + interval '15 minutes'
  );
end;
$fn$;

create or replace function public.reserve_approval_image_upload(
  p_token_hash text,
  p_item_id uuid,
  p_version_id uuid,
  p_content_type text,
  p_size integer,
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
  v_id uuid := gen_random_uuid();
  v_key text;
begin
  if p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$' then
    return public.gbp_approval_fail('not_found');
  end if;
  select * into v_link from public.approval_links where token_hash = p_token_hash;
  if not found then
    return public.gbp_approval_fail('not_found');
  end if;
  select * into v_request from public.approval_requests where id = v_link.request_id for update;
  if not found or v_request.item_type = 'mockup' then return public.gbp_approval_fail('not_found'); end if;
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
  if p_content_type is null or p_content_type not in ('image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif')
     or p_size is null or p_size < 1 or p_size > 15728640 then
    return public.gbp_approval_fail('invalid_request');
  end if;
  if not exists(select 1 from public.approval_items where id=p_item_id and request_id=v_request.id and item_type='page' and released_version_id=p_version_id) then return public.gbp_approval_fail('invalid_request'); end if;
  if public.gbp_approval_hit_count(p_token_hash, 'upload', p_now) >= 20 then
    return public.gbp_approval_fail('rate_limited');
  end if;
  v_key := 'gbp-approvals/' || v_request.id::text || '/' || v_id::text;
  insert into public.approval_upload_reservations (
    id, organization_id, request_id, link_id, object_key, content_type, byte_size, expires_at, purpose, item_id, version_id, created_at
  ) values (
    v_id, v_request.organization_id, v_request.id, v_link.id, v_key,
    p_content_type, p_size, p_now + interval '15 minutes', 'image_replacement', p_item_id, p_version_id, p_now
  );
  insert into public.approval_public_hits (token_hash, action, created_at)
  values (p_token_hash, 'upload', p_now);
  return jsonb_build_object(
    'ok', true,
    'reservationId', v_id,
    'objectKey', v_key,
    'expiresAt', p_now + interval '15 minutes', 'image_replacement', p_item_id, p_version_id, p_now
  );
end;
$fn$;

-- Internal review (144/149) already requires a GBP post at issue, read and feedback.
-- Reuse the approvals bell notifications and task-assignee/owner fallback. All
-- recipients must still be organization members, and the acting staffer is skipped.
create function public.notify_approval_mockup_activity() returns trigger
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
    if not found or new.author_kind <> 'staff' or not public.gbp_approval_writer(new.author_user_id, r.organization_id)
      or exists (select 1 from public.approval_bot_actors where user_id = new.author_user_id) then
      raise exception 'mockup comments require a staff writer' using errcode = '42501';
    end if;
    v_actor := new.author_user_id;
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

create trigger notify_approval_mockup_comment after insert on public.approval_comments
  for each row execute function public.notify_approval_mockup_activity();
create trigger notify_approval_mockup_review after insert on public.approval_staff_reviews
  for each row execute function public.notify_approval_mockup_activity();
create trigger notify_approval_mockup_version after insert on public.approval_item_versions
  for each row execute function public.notify_approval_mockup_activity();

revoke all on function
  public.approval_request_type_immutable(),
  public.approval_mockup_link_guard(),
  public.approval_mockup_payload_valid(jsonb, uuid),
  public.notify_approval_mockup_activity(),
  public.approval_version_scope(),
  public.post_approval_version(uuid, uuid, jsonb, timestamptz, uuid),
  public.approval_clean_item_with_media(text, jsonb),
  public.approval_visible_with_media(text, jsonb, text, text[], text, text),
  public.approval_release_current_versions(uuid, uuid, timestamptz)
from public, anon, authenticated, service_role;

revoke all on function
  public.create_approval_request(uuid, uuid, uuid, uuid, text, text, timestamptz, jsonb, jsonb, text, uuid, text, text),
  public.post_approval_version(uuid, uuid, jsonb, timestamptz),
  public.complete_bot_mockup_upload(uuid, uuid, uuid, uuid, text, text, text, jsonb),
  public.update_approval_draft(uuid, uuid, jsonb, timestamptz),
  public.send_approval_request(uuid, uuid, text, timestamptz, timestamptz),
  public.release_approval_revision(uuid, uuid, timestamptz),
  public.issue_gbp_approval_link(uuid, uuid, text, timestamptz, timestamptz),
  public.extend_gbp_approval_link(uuid, uuid, timestamptz, timestamptz),
  public.revoke_gbp_approval_link(uuid, uuid, timestamptz),
  public.get_gbp_approval_by_token(text, timestamptz),
  public.submit_approval(text, jsonb, text, timestamptz),
  public.reserve_gbp_approval_upload(text, text, integer, timestamptz),
  public.reserve_approval_image_upload(text, uuid, uuid, text, integer, timestamptz)
from public, anon, authenticated;

grant execute on function
  public.create_approval_request(uuid, uuid, uuid, uuid, text, text, timestamptz, jsonb, jsonb, text, uuid, text, text),
  public.post_approval_version(uuid, uuid, jsonb, timestamptz),
  public.complete_bot_mockup_upload(uuid, uuid, uuid, uuid, text, text, text, jsonb),
  public.update_approval_draft(uuid, uuid, jsonb, timestamptz),
  public.send_approval_request(uuid, uuid, text, timestamptz, timestamptz),
  public.release_approval_revision(uuid, uuid, timestamptz),
  public.issue_gbp_approval_link(uuid, uuid, text, timestamptz, timestamptz),
  public.extend_gbp_approval_link(uuid, uuid, timestamptz, timestamptz),
  public.revoke_gbp_approval_link(uuid, uuid, timestamptz),
  public.get_gbp_approval_by_token(text, timestamptz),
  public.submit_approval(text, jsonb, text, timestamptz),
  public.reserve_gbp_approval_upload(text, text, integer, timestamptz),
  public.reserve_approval_image_upload(text, uuid, uuid, text, integer, timestamptz)
to service_role;

commit;

-- Rollback: first remove or export mockup requests and their dependent approval
-- records and delete their stored objects through Storage. Restore the function
-- definitions and grants from 131/132/146/148/149/153/154, drop the new triggers,
-- helpers, partial index and mockup checks, restore both original type checks,
-- then drop the three storage policies and remove the empty bucket.
-- If keeping the approval history, leave 155 in place and roll back the UI only.
-- Existing approval_comments have immutable rows and non-cascading references;
-- a data-removal rollback needs to handle them explicitly before deleting requests.
--
-- After the function restore and data cleanup, run in one transaction:
-- drop trigger notify_approval_mockup_comment on public.approval_comments;
-- drop trigger notify_approval_mockup_review on public.approval_staff_reviews;
-- drop trigger notify_approval_mockup_version on public.approval_item_versions;
-- drop trigger approval_mockup_link_guard on public.approval_links;
-- drop trigger approval_mockup_link_guard on public.approval_internal_links;
-- drop trigger approval_request_type_immutable on public.approval_requests;
-- drop function public.complete_bot_mockup_upload(uuid, uuid, uuid, uuid, text, text, text, jsonb);
-- Restore the four-argument version RPC before dropping its internal overload.
-- drop function public.post_approval_version(uuid, uuid, jsonb, timestamptz, uuid);
-- drop function public.notify_approval_mockup_activity(), public.approval_mockup_link_guard(),
--   public.approval_request_type_immutable(), public.approval_mockup_payload_valid(jsonb, uuid);
-- drop index public.approval_items_one_mockup_per_request;
-- alter table public.approval_items drop constraint approval_items_mockup_unreleased_check,
--   drop constraint approval_items_type_check,
--   add constraint approval_items_type_check check (item_type in ('gbp_post', 'page'));
-- alter table public.approval_requests drop constraint approval_requests_mockup_draft_check,
--   drop constraint approval_requests_item_type_check,
--   add constraint approval_requests_item_type_check check (item_type in ('gbp_post', 'page'));
-- drop policy design_mockups_insert on storage.objects;
-- drop policy design_mockups_protect_updates on storage.objects;
-- drop policy design_mockups_protect_objects on storage.objects;
-- delete from storage.buckets where id = 'design-mockups';
