-- Migration 154: Saving a returned draft never destroys client feedback (invariants S2 / A10).
--
-- Before: update_approval_draft (149) handled "questions" by deleting every question
-- and reinserting the list. After return to draft, the delete cascaded into
-- approval_question_answers, whose trigger rejects every DELETE (42501), so "Save
-- draft details" failed with a raw Postgres error even when only the title changed.
-- "Remove from request" on an item with a client response or item event failed the
-- same way (cascade into immutable approval_responses / approval_events).
--
-- After (Carlos's choice: block, don't retire):
--   * questions are diffed, not replaced: entries keep an existing question with the
--     same prompt (and item, when itemPosition is given); the remaining entries edit the
--     remaining questions in order, in place; new entries are inserted; questions no
--     entry kept are deleted only if unanswered. An entry without itemPosition keeps
--     the existing question's item link.
--   * an answered question can be reordered but not reworded, relinked or removed;
--     an item with client history (responses, comments, item events, upload
--     reservations, answers on its questions) can't be removed. Either case returns
--     {"ok": false, "code": "has_client_feedback"} and saves nothing.
--   * backstop: any remaining 42501 (immutable client row) or 23503 (row still
--     references the item) inside the save also returns has_client_feedback,
--     never a raw Postgres error.
-- Signature, grants and every other branch are unchanged. No table, policy or data changes.
--
-- NOT applied to production by this file's author. Apply only after an explicit yes.

begin;

create or replace function public.update_approval_draft(p_actor uuid,p_request_id uuid,p_patch jsonb,p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare r public.approval_requests%rowtype; e jsonb; q jsonb; clean jsonb; iid uuid; vid uuid; pos integer; n integer; result jsonb; ids uuid[]; qid uuid;
 v_existing public.approval_questions%rowtype; v_match uuid; v_answered boolean;
 v_prompts text[] := '{}'; v_items uuid[] := '{}'; v_has_items boolean[] := '{}'; v_targets uuid[] := '{}';
begin
 select * into r from public.approval_requests where id=p_request_id for update;
 if not found then return public.gbp_approval_fail('not_found'); end if;
 if not public.gbp_approval_writer(p_actor,r.organization_id) then return public.gbp_approval_fail('forbidden'); end if;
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

revoke all on function public.update_approval_draft(uuid, uuid, jsonb, timestamptz) from public, anon, authenticated;
grant execute on function public.update_approval_draft(uuid, uuid, jsonb, timestamptz) to service_role;

commit;

-- Rollback (restores the 149 update_approval_draft definition verbatim):
-- begin;
-- create or replace function public.update_approval_draft(p_actor uuid,p_request_id uuid,p_patch jsonb,p_now timestamptz)
-- returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
-- declare r public.approval_requests%rowtype; e jsonb; q jsonb; clean jsonb; iid uuid; vid uuid; pos integer; n integer; result jsonb; ids uuid[]; qid uuid;
-- begin
--  select * into r from public.approval_requests where id=p_request_id for update;
--  if not found then return public.gbp_approval_fail('not_found'); end if;
--  if not public.gbp_approval_writer(p_actor,r.organization_id) then return public.gbp_approval_fail('forbidden'); end if;
--  if r.stage<>'draft' or r.archived_at is not null then return public.gbp_approval_fail('not_draft'); end if;
--  if jsonb_typeof(p_patch) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_patch) k where k not in ('title','dueAt','questions','items','removeItemIds','itemOrder')) then return public.gbp_approval_fail('invalid_request'); end if;
--  if p_patch ? 'title' then update public.approval_requests set title=p_patch->>'title' where id=r.id; end if;
--  if p_patch ? 'dueAt' then update public.approval_requests set due_at=(p_patch->>'dueAt')::timestamptz where id=r.id; end if;
--  for e in select value from jsonb_array_elements(coalesce(p_patch->'removeItemIds','[]')) loop
--    iid := (e#>>'{}')::uuid;
--    if not exists(select 1 from public.approval_items where id=iid and request_id=r.id) then raise exception 'out_of_scope' using errcode='P0001'; end if;
--    delete from public.approval_items where id=iid;
--  end loop;
--  for e in select value from jsonb_array_elements(coalesce(p_patch->'items','[]')) loop
--    if e ? 'itemType' and e->>'itemType' is distinct from r.item_type then raise exception 'invalid_request' using errcode='P0001'; end if;
--    if e ? 'itemId' then
--      result := public.post_approval_version(p_actor,r.id,jsonb_build_array(e),p_now);
--      if result->>'ok'<>'true' then raise exception '%',result->>'code' using errcode='P0001'; end if;
--    else
--      clean := public.approval_clean_item_with_media(r.item_type,e);
--      if clean is null then raise exception 'invalid_request' using errcode='P0001'; end if;
--      select coalesce(max(position),0)+1 into pos from public.approval_items where request_id=r.id;
--      insert into public.approval_items(organization_id,request_id,item_type,page_kind,position)
--      values(r.organization_id,r.id,r.item_type,case when r.item_type='page' then e#>>'{payload,pageKind}' end,coalesce((e->>'position')::integer,pos)) returning id into iid;
--      insert into public.approval_item_versions(organization_id,request_id,item_id,version_no,schema_version,payload,photo_path,photo_paths,video_path,video_poster_path,source,created_by,outline,source_ref)
--      values(r.organization_id,r.id,iid,1,1,clean->'payload',clean->>'photo',public.approval_photo_paths(clean->'photos'),clean->>'video',clean->>'videoPoster','create',p_actor,e->'outline',e->'sourceRef') returning id into vid;
--      update public.approval_items set current_version_id=vid where id=iid;
--    end if;
--  end loop;
--  if p_patch ? 'itemOrder' then
--    select array_agg((value#>>'{}')::uuid order by ord) into ids from jsonb_array_elements(p_patch->'itemOrder') with ordinality x(value,ord);
--    select count(*) into n from public.approval_items where request_id=r.id;
--    if coalesce(cardinality(ids),0)<>n or (select count(distinct id) from unnest(ids) id)<>n
--    or exists(select 1 from unnest(ids) id where not exists(select 1 from public.approval_items i where i.id=id and i.request_id=r.id)) then raise exception 'out_of_scope' using errcode='P0001'; end if;
--    -- Two passes keep the existing immediate unique constraint satisfied.
--    select coalesce(max(position),0)+1 into pos from public.approval_items where request_id=r.id;
--    for n in 1..coalesce(cardinality(ids),0) loop update public.approval_items set position=pos+n where id=ids[n]; end loop;
--    for n in 1..coalesce(cardinality(ids),0) loop update public.approval_items set position=n where id=ids[n]; end loop;
--  end if;
--  if p_patch ? 'questions' then
--    if jsonb_typeof(p_patch->'questions')<>'array' or jsonb_array_length(p_patch->'questions')>20 then raise exception 'invalid_request' using errcode='P0001'; end if;
--    delete from public.approval_questions where request_id=r.id;
--    n := 0;
--    for q in select value from jsonb_array_elements(p_patch->'questions') loop
--      n := n+1; qid := null;
--      if q ? 'itemPosition' then
--        select id into qid from public.approval_items where request_id=r.id and position=(q->>'itemPosition')::integer;
--        if qid is null then raise exception 'out_of_scope' using errcode='P0001'; end if;
--      end if;
--      insert into public.approval_questions(organization_id,request_id,item_id,position,prompt) values(r.organization_id,r.id,qid,n,q->>'prompt');
--    end loop;
--  end if;
--  update public.approval_requests set updated_at=p_now where id=r.id;
--  insert into public.approval_events(organization_id,request_id,actor_id,kind,created_at) values(r.organization_id,r.id,p_actor,'draft_edited',p_now);
--  return jsonb_build_object('ok',true);
-- exception when sqlstate 'P0001' then return public.gbp_approval_fail(sqlerrm);
--  when check_violation or not_null_violation or invalid_text_representation or unique_violation or datetime_field_overflow then return public.gbp_approval_fail('invalid_request');
-- end $$;
-- revoke all on function public.update_approval_draft(uuid, uuid, jsonb, timestamptz) from public, anon, authenticated;
-- grant execute on function public.update_approval_draft(uuid, uuid, jsonb, timestamptz) to service_role;
-- commit;
