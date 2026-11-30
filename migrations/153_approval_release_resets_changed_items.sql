-- Migration 153: Releasing changed copy to the client resets its decision (invariants S1 / A8).
--
-- Before: send_approval_request (148) released every item's current version with
--   update approval_items set released_version_id = current_version_id
-- and nothing else. After return to draft, edit and resend, an item the client had
-- approved (or locked) kept status 'approved' and its lock on copy the client never
-- saw. The summary counted it, task auto-advance could fire, and an agency_version
-- lock stopped the client from deciding on the new copy at all.
--
-- A second path had the same flaw: a sent-stage post_approval_version compared the
-- new copy with the item's current version, not the one the client was shown. If
-- the current version was a staged (accepted but unreleased) suggestion, posting
-- that same copy released it as "unchanged", kept the old decision and locked it.
--
-- After: one helper, approval_release_current_versions, owns the "release the
-- current version to the client" transition. send_approval_request (first send and
-- resend), release_approval_revision and the sent-stage branch of
-- post_approval_version all call it, so they can no longer drift apart. For each
-- item whose current version differs from the one the client was last shown:
--   * client-visible content changed  -> status 'pending', lock cleared;
--   * content identical (new version id, same visible fields)
--                                       -> decision kept; a decided item gets the
--                                          'agency_version' lock, exactly as
--                                          release_approval_revision always did;
--   * never released (first send, or an item added while in draft)
--                                       -> released as is (status is already pending).
-- previous_released_version_id records the version the client last saw, so the
-- client page can show what changed. Items whose version did not move keep their
-- status, lock and pointers untouched. A resend whose visible content changed
-- starts a new review round (round + 1), like a sent-stage release; a first send,
-- or a resend with no visible change, keeps the round.
--
-- No table, policy or grant changes beyond the new internal helper (no grants).
-- Client submissions, responses, answers and events are not touched, and existing
-- rows are not rewritten: the fix applies to the next send, release or post.
--
-- NOT applied to production by this file's author. Apply only after an explicit yes.

begin;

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

create or replace function public.post_approval_version(
  p_actor uuid,
  p_request_id uuid,
  p_items jsonb,
  p_now timestamptz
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

revoke all on function public.approval_release_current_versions(uuid, uuid, timestamptz) from public, anon, authenticated;
revoke all on function public.send_approval_request(uuid, uuid, text, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.send_approval_request(uuid, uuid, text, timestamptz, timestamptz) to service_role;
revoke all on function public.release_approval_revision(uuid, uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.release_approval_revision(uuid, uuid, timestamptz) to service_role;
revoke all on function public.post_approval_version(uuid, uuid, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.post_approval_version(uuid, uuid, jsonb, timestamptz) to service_role;

commit;

-- Rollback (restores the 148 send_approval_request and the 149 release_approval_revision
-- and post_approval_version definitions verbatim, then drops the helper):
-- begin;
-- create or replace function public.send_approval_request(p_actor uuid,p_request_id uuid,p_token_hash text,p_expires_at timestamptz,p_now timestamptz)
-- returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
-- declare
--  r public.approval_requests%rowtype;
--  v_link public.approval_links%rowtype;
--  link_id uuid;
--  v_rotated boolean := false;
-- begin
--  select * into r from public.approval_requests where id=p_request_id for update;
--  if not found then return public.gbp_approval_fail('not_found'); end if;
--  if not public.gbp_approval_writer(p_actor,r.organization_id)
--  or exists(select 1 from public.approval_bot_actors where user_id=p_actor)
--  or not (exists(select 1 from public.organization_members where organization_id=r.organization_id and user_id=p_actor and role in ('owner','admin'))
--  or exists(select 1 from public.clients where id=r.client_id and account_manager_id=p_actor)) then return public.gbp_approval_fail('forbidden'); end if;
--  if r.archived_at is not null then return public.gbp_approval_fail('archived'); end if;
--  if r.stage<>'draft' then return public.gbp_approval_fail('already_sent'); end if;
--  if p_now is null or p_token_hash is null or p_token_hash !~ '^[0-9a-f]{64}$'
--  or p_expires_at is null or p_expires_at<=p_now or p_expires_at>p_now+interval '90 days' then return public.gbp_approval_fail('invalid_request'); end if;
--  if not exists(select 1 from public.approval_items where request_id=r.id) or exists(
--  select 1 from public.approval_items i left join public.approval_item_versions v on v.id=i.current_version_id
--  where i.request_id=r.id and (v.id is null or public.approval_clean_item(i.item_type,v.payload,v.photo_path) is null)) then return public.gbp_approval_fail('invalid_request'); end if;
--  select * into v_link from public.approval_links where request_id = r.id for update;
--  if found then
--    if v_link.revoked_at is null then return public.gbp_approval_fail('link_exists'); end if;
--    update public.approval_links
--      set token_hash = p_token_hash, expires_at = p_expires_at, revoked_at = null,
--          extended_at = p_now, created_by = p_actor
--      where id = v_link.id;
--    link_id := v_link.id;
--    v_rotated := true;
--    insert into public.approval_events (organization_id, request_id, actor_id, kind, detail, created_at)
--      values (r.organization_id, r.id, p_actor, 'link_rotated', '{}'::jsonb, p_now);
--  else
--    insert into public.approval_links(organization_id,request_id,token_hash,expires_at,created_by,created_at)
--    values(r.organization_id,r.id,p_token_hash,p_expires_at,p_actor,p_now) returning id into link_id;
--  end if;
--  update public.approval_items set released_version_id=current_version_id where request_id=r.id;
--  update public.approval_requests set stage='sent',sent_at=p_now,sent_by=p_actor,updated_at=p_now where id=r.id;
--  insert into public.approval_events(organization_id,request_id,actor_id,kind,created_at) values(r.organization_id,r.id,p_actor,'request_sent',p_now);
--  return jsonb_build_object('ok',true,'linkId',link_id,'rotated',v_rotated);
-- exception when unique_violation or check_violation then return public.gbp_approval_fail('invalid_request');
-- end $$;
-- create or replace function public.release_approval_revision(p_actor uuid,p_request_id uuid,p_now timestamptz) returns jsonb
-- language plpgsql security definer set search_path = pg_catalog, public as $$
-- declare r public.approval_requests%rowtype; i public.approval_items%rowtype; changed boolean;
-- begin
--  select * into r from public.approval_requests where id=p_request_id for update;
--  if not found then return public.gbp_approval_fail('not_found'); end if;
--  if not public.gbp_approval_writer(p_actor,r.organization_id) or exists(select 1 from public.approval_bot_actors where user_id=p_actor) then return public.gbp_approval_fail('forbidden'); end if;
--  if r.stage<>'sent' or r.archived_at is not null then return public.gbp_approval_fail('invalid_request'); end if;
--  if not exists(select 1 from public.approval_items where request_id=r.id and current_version_id<>released_version_id) then return public.gbp_approval_fail('nothing_to_release'); end if;
--  for i in select * from public.approval_items where request_id=r.id and current_version_id<>released_version_id for update loop
--  select public.approval_visible_with_media(i.item_type,a.payload,a.photo_path,a.photo_paths,a.video_path,a.video_poster_path)
--    is distinct from public.approval_visible_with_media(i.item_type,b.payload,b.photo_path,b.photo_paths,b.video_path,b.video_poster_path) into changed
--  from public.approval_item_versions a,public.approval_item_versions b where a.id=i.current_version_id and b.id=i.released_version_id;
--  update public.approval_items set previous_released_version_id=released_version_id,released_version_id=current_version_id,
--  status=case when changed then 'pending' else status end,
--  decision_locked_at=case when changed then null when status in ('approved','changes_requested') then p_now else decision_locked_at end,
--  decision_lock_reason=case when changed then null when status in ('approved','changes_requested') then 'agency_version' else decision_lock_reason end where id=i.id;
--  end loop;
--  update public.approval_requests set round=round+1,updated_at=p_now where id=r.id;
--  insert into public.approval_events(organization_id,request_id,kind,actor_id,created_at) values(r.organization_id,r.id,'revision_released',p_actor,p_now);
--  return jsonb_build_object('ok',true);
-- end $$;
-- create or replace function public.post_approval_version(
--   p_actor uuid,
--   p_request_id uuid,
--   p_items jsonb,
--   p_now timestamptz
-- )
-- returns jsonb
-- language plpgsql
-- security definer
-- set search_path = pg_catalog, public
-- as $fn$
-- declare
--   v_request public.approval_requests%rowtype;
--   v_entry jsonb;
--   v_item public.approval_items%rowtype;
--   v_current public.approval_item_versions%rowtype;
--   v_clean jsonb;
--   v_paths text[];
--   v_video text;
--   v_poster text;
--   v_note text;
--   v_source text;
--   v_source_response uuid;
--   v_changed boolean;
--   v_any_changed boolean := false;
--   v_version_id uuid;
--   v_status text;
--   v_locked_at timestamptz;
--   v_lock_reason text;
-- begin
--   if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) < 1 then
--     return public.gbp_approval_fail('invalid_request');
--   end if;
--   select * into v_request from public.approval_requests where id = p_request_id for update;
--   if not found then
--     return public.gbp_approval_fail('not_found');
--   end if;
--   if not public.gbp_approval_writer(p_actor, v_request.organization_id) then
--     return public.gbp_approval_fail('forbidden');
--   end if;
--
--   for v_entry in select value from jsonb_array_elements(p_items)
--   loop
--     select * into v_item
--     from public.approval_items
--     where id = (v_entry->>'itemId')::uuid and request_id = p_request_id
--     for update;
--     if not found then
--       raise exception 'out_of_scope' using errcode = 'P0001';
--     end if;
--     if (v_entry ? 'itemType' and v_entry->>'itemType' is distinct from v_item.item_type) then raise exception 'invalid_request' using errcode='P0001'; end if;
--     select * into v_current from public.approval_item_versions where id = v_item.current_version_id;
--     if v_entry ? 'expectedVersionId' and v_entry->>'expectedVersionId' is distinct from v_current.id::text then
--       raise exception 'conflict' using errcode = 'P0001';
--     end if;
--     v_clean := public.approval_clean_item_with_media(v_request.item_type,v_entry);
--     if v_clean is null then
--       raise exception 'invalid_request' using errcode = 'P0001';
--     end if;
--     v_video := v_clean->>'video';
--     v_poster := v_clean->>'videoPoster';
--     if v_request.item_type='gbp_post' and not (v_entry ? 'videoPath')
--       and v_entry->>'photoPath' is null and coalesce(jsonb_array_length(v_clean->'photos'),0)=0 then
--       v_video := v_current.video_path;
--       v_poster := v_current.video_poster_path;
--     end if;
--     v_paths := case when v_request.item_type <> 'gbp_post' then null
--       when v_video is not null then '{}'::text[]
--       when v_entry ? 'photoPaths' then public.approval_photo_paths(v_clean->'photos')
--       when not (v_entry ? 'photoPath') and cardinality(v_current.photo_paths) > 1 then v_current.photo_paths
--       else public.approval_replace_primary_photo(v_clean->>'photo', v_current.photo_paths)
--     end;
--     if v_clean->>'photo' like 'gbp-approvals/%' and v_clean->>'photo' not like 'gbp-approvals/' || p_request_id::text || '/%'
--        or exists (select 1 from unnest(v_paths) path
--           where path like 'gbp-approvals/%' and path not like 'gbp-approvals/' || p_request_id::text || '/%') then
--       raise exception 'out_of_scope' using errcode = 'P0001';
--     end if;
--     v_note := nullif(btrim(coalesce(v_entry->>'changeNote', '')), '');
--     v_source := coalesce(v_entry->>'source', 'manual');
--     if v_source not in ('manual', 'accepted_suggestion', 'import') then
--       raise exception 'invalid_request' using errcode = 'P0001';
--     end if;
--     v_source_response := nullif(v_entry->>'sourceResponseId', '')::uuid;
--     if v_source = 'accepted_suggestion' and not exists (
--       select 1 from public.approval_responses
--       where id = v_source_response and item_id = v_item.id and request_id = p_request_id
--     ) then
--       raise exception 'out_of_scope' using errcode = 'P0001';
--     end if;
--     v_changed := public.approval_visible_with_media(v_request.item_type,v_current.payload,v_current.photo_path,
--         v_current.photo_paths,v_current.video_path,v_current.video_poster_path)
--       is distinct from public.approval_visible_with_media(v_request.item_type,v_clean->'payload',
--         case when v_request.item_type='gbp_post' then v_paths[1] else v_clean->>'photo' end,v_paths,v_video,v_poster);
--     if v_changed and v_note is null and v_request.stage='sent' then
--       raise exception 'change_note_required' using errcode = 'P0001';
--     end if;
--     if char_length(coalesce(v_note, '')) > 500 then
--       raise exception 'invalid_request' using errcode = 'P0001';
--     end if;
--     if v_request.item_type='page' then
--       update public.approval_items set page_kind=v_clean#>>'{payload,pageKind}' where id=v_item.id;
--     end if;
--     insert into public.approval_item_versions (
--       organization_id, request_id, item_id, version_no, schema_version,
--       payload, photo_path, photo_paths, video_path, video_poster_path, change_note, source, source_response_id, created_by, outline, source_ref
--     ) values (
--       v_request.organization_id, p_request_id, v_item.id, v_current.version_no + 1, 1,
--       v_clean->'payload', case when v_request.item_type='gbp_post' then v_paths[1] else nullif(v_clean->>'photo', '') end, v_paths, v_video, v_poster, v_note, v_source, v_source_response, p_actor, v_entry->'outline', v_entry->'sourceRef'
--     ) returning id into v_version_id;
--     if v_request.stage='draft' then
--       update public.approval_items set current_version_id=v_version_id where id=v_item.id;
--       v_any_changed := v_any_changed or v_changed;
--       continue;
--     end if;
--     if v_changed then
--       v_status := 'pending';
--       v_locked_at := null;
--       v_lock_reason := null;
--       v_any_changed := true;
--     else
--       v_status := v_item.status;
--       if v_item.status in ('approved', 'changes_requested') then
--         v_locked_at := p_now;
--         v_lock_reason := 'agency_version';
--       else
--         v_locked_at := v_item.decision_locked_at;
--         v_lock_reason := v_item.decision_lock_reason;
--       end if;
--     end if;
--     update public.approval_items
--       set current_version_id = v_version_id,
--           previous_released_version_id = released_version_id, released_version_id = v_version_id,
--           status = v_status,
--           decision_locked_at = v_locked_at,
--           decision_lock_reason = v_lock_reason
--       where id = v_item.id;
--   end loop;
--
--   update public.approval_requests
--     set round = case when v_any_changed and stage='sent' then round + 1 else round end,
--         updated_at = p_now
--     where id = p_request_id;
--
--   return jsonb_build_object('ok', true, 'changed', v_any_changed);
-- exception
--   when sqlstate 'P0001' then
--     return public.gbp_approval_fail(sqlerrm);
--   when invalid_text_representation or check_violation then
--     return public.gbp_approval_fail('invalid_request');
-- end;
-- $fn$;
-- revoke all on function public.send_approval_request(uuid, uuid, text, timestamptz, timestamptz) from public, anon, authenticated;
-- grant execute on function public.send_approval_request(uuid, uuid, text, timestamptz, timestamptz) to service_role;
-- revoke all on function public.release_approval_revision(uuid, uuid, timestamptz) from public, anon, authenticated;
-- grant execute on function public.release_approval_revision(uuid, uuid, timestamptz) to service_role;
-- revoke all on function public.post_approval_version(uuid, uuid, jsonb, timestamptz) from public, anon, authenticated;
-- grant execute on function public.post_approval_version(uuid, uuid, jsonb, timestamptz) to service_role;
-- drop function if exists public.approval_release_current_versions(uuid, uuid, timestamptz);
-- commit;
