-- Migration 157: Author-only soft delete for staff approval comments.
-- Rows stay in place for history. deleted_at/deleted_by are set once by the
-- comment's staff author through delete_approval_comment; hard deletes stay
-- blocked, client comments can never be deleted, and a deleted row is frozen.
begin;

alter table public.approval_comments
  add column deleted_at timestamptz,
  add column deleted_by uuid references public.users(id),
  add constraint approval_comments_deleted_pair check ((deleted_at is null) = (deleted_by is null)),
  add constraint approval_comments_deleted_staff check (deleted_at is null or author_kind = 'staff');

alter table public.approval_events drop constraint approval_events_kind_check;
alter table public.approval_events add constraint approval_events_kind_check check (kind in (
 'link_issued','link_extended','link_revoked','link_rotated','item_marked_final','task_advanced',
 'request_created','request_sent','draft_edited','request_archived','request_unarchived','owner_changed','comment_resolved','comment_reopened','comment_replied','suggestion_accepted','suggestion_declined','revision_released',
 'comment_deleted'));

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
   if new.author_kind <> 'staff' or new.submission_id is not null or new.suggested_text is not null
     or new.suggested_image_key is not null or (new.anchor_kind<>'page' and not design_anchor)
     or (new.parent_id is not null and new.anchor_kind <> 'page')
     or (new.resolved_in_version_id is not null and new.resolved_in_version_id <> new.version_id) then
     raise exception 'invalid staff mockup comment' using errcode='23514';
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

create or replace function public.delete_approval_comment(p_actor uuid, p_comment_id uuid, p_now timestamptz default now())
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare c public.approval_comments%rowtype; archived timestamptz;
begin
 select * into c from public.approval_comments where id=p_comment_id for update;
 if not found then return public.gbp_approval_fail('not_found'); end if;
 if not public.gbp_approval_writer(p_actor,c.organization_id) or exists(select 1 from public.approval_bot_actors where user_id=p_actor) then return public.gbp_approval_fail('forbidden'); end if;
 -- Author only: client comments and other people's comments can never be deleted.
 if c.author_kind <> 'staff' or c.author_user_id is distinct from p_actor then return public.gbp_approval_fail('forbidden'); end if;
 if c.deleted_at is not null then return jsonb_build_object('ok',true,'alreadyDeleted',true); end if;
 select archived_at into archived from public.approval_requests where id=c.request_id and organization_id=c.organization_id for share;
 if archived is not null then return public.gbp_approval_fail('archived'); end if;
 update public.approval_comments set deleted_at=p_now,deleted_by=p_actor where id=c.id;
 insert into public.approval_events(organization_id,request_id,item_id,actor_id,kind,detail,created_at)
 values(c.organization_id,c.request_id,c.item_id,p_actor,'comment_deleted',jsonb_build_object('commentId',c.id),p_now);
 return jsonb_build_object('ok',true);
end $$;

-- Client projections never show deleted comments (or replies under a deleted
-- root) and do not count them. Only staff comments can be deleted and staff
-- top-level comments only exist on mockups, which these projections exclude.
create or replace function public.get_approval_by_token(p_token_hash text,p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare result jsonb; rid uuid; t text; items jsonb;
begin
 result := public.get_gbp_approval_by_token(p_token_hash,p_now);
 if result->>'state' is distinct from 'active' then return result; end if;
 select r.id,r.item_type into rid,t from public.approval_requests r join public.approval_links l on l.request_id=r.id where l.token_hash=p_token_hash;
 if not found or t='mockup' then return public.gbp_approval_fail('not_found'); end if;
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

create or replace function public.get_approval_item_by_token(p_token_hash text,p_item_id uuid,p_now timestamptz)
returns jsonb language plpgsql security definer set search_path = pg_catalog, public as $$
declare result jsonb; i public.approval_items%rowtype; v public.approval_item_versions%rowtype; pv public.approval_item_versions%rowtype; cs jsonb;
begin
 result := public.get_approval_by_token(p_token_hash,p_now);
 if result->>'state' is distinct from 'active' then return result; end if;
 select item.* into i from public.approval_items item join public.approval_links l on l.request_id=item.request_id where l.token_hash=p_token_hash and item.id=p_item_id and item.item_type<>'mockup';
 if not found then return public.gbp_approval_fail('out_of_scope'); end if;
 select * into v from public.approval_item_versions where id=i.released_version_id;
 select * into pv from public.approval_item_versions where id=i.previous_released_version_id;
 select coalesce(jsonb_agg((to_jsonb(c) - array['mockup_viewport','mockup_x_pct','mockup_y_pct','mockup_selector','deleted_at','deleted_by']) || jsonb_build_object('carryState',case
 when coalesce(root.anchor_kind,c.anchor_kind)='page' then 'unchanged'
 when coalesce(root.pin_target,c.pin_target)='mockup' then case when coalesce(root.target_hash,c.target_hash)=encode(sha256(convert_to(v.photo_path,'UTF8')),'hex') then 'unchanged' else 'image_changed' end
 when exists(select 1 from jsonb_array_elements(v.outline) s,jsonb_array_elements(s->'blocks') b where b->>'blockId'=coalesce(root.block_id,c.block_id) and b->>'hash'=coalesce(root.target_hash,c.target_hash)) then 'unchanged'
 when exists(select 1 from jsonb_array_elements(v.outline) s,jsonb_array_elements(s->'blocks') b where b->>'blockId'=coalesce(root.block_id,c.block_id)) then 'text_changed'
 when exists(select 1 from jsonb_array_elements(v.outline) s where s->>'sectionId'=coalesce(root.section_id,c.section_id)) then 'text_changed'
 else 'earlier'  end, 'carrySectionId',coalesce(
 (select s->>'sectionId' from jsonb_array_elements(v.outline) s,jsonb_array_elements(s->'blocks') b where b->>'blockId'=coalesce(root.block_id,c.block_id) limit 1),
 (select s->>'sectionId' from jsonb_array_elements(v.outline) s where s->>'sectionId'=coalesce(root.section_id,c.section_id) limit 1))) order by c.created_at),'[]') into cs from public.approval_comments c left join public.approval_comments root on root.id=c.parent_id where c.item_id=i.id and c.request_id=i.request_id
 and c.organization_id=i.organization_id and c.pin_target is distinct from 'design'
 and c.deleted_at is null and root.deleted_at is null
 and (c.anchor_kind<>'highlight' or c.section_id is not null);
 return jsonb_build_object('ok',true,'itemId',i.id,'itemType',i.item_type,'pageKind',i.page_kind,
 'version',jsonb_build_object('id',v.id,'versionNo',v.version_no,'payload',v.payload-'targetKeyword','photoPath',v.photo_path,'outline',v.outline,'bodyHash',v.body_hash),
 'previous',case when pv.id is null then null else jsonb_build_object('id',pv.id,'versionNo',pv.version_no,'payload',pv.payload-'targetKeyword','photoPath',pv.photo_path,'outline',pv.outline) end,'comments',cs);
end $$;

revoke all on function public.approval_comment_scope(),
  public.get_approval_by_token(text,timestamptz),
  public.get_approval_item_by_token(text,uuid,timestamptz),
  public.delete_approval_comment(uuid,uuid,timestamptz) from public, anon, authenticated;
grant execute on function public.approval_comment_scope(),
  public.get_approval_by_token(text,timestamptz),
  public.get_approval_item_by_token(text,uuid,timestamptz),
  public.delete_approval_comment(uuid,uuid,timestamptz) to service_role;

commit;

-- Rollback: revert the app first (it stops sending the delete action and
-- reading deleted_at). Then, in one transaction: drop function
-- public.delete_approval_comment(uuid,uuid,timestamptz) and restore
-- approval_comment_scope, get_approval_by_token and get_approval_item_by_token
-- from 156 (the saved pre-157 prod copies match 156). approval_events is
-- append-only, so keep 'comment_deleted' in approval_events_kind_check. If any
-- comment is already deleted, keep deleted_at/deleted_by (dropping them would
-- un-hide those comments); otherwise drop both constraints and both columns.
