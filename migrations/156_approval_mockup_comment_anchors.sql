-- Migration 156: Anchors for staff design mockup comments.
begin;

alter table public.approval_comments
  add column mockup_viewport text check (mockup_viewport in ('desktop','mobile')),
  add column mockup_x_pct numeric check (mockup_x_pct between 0 and 100 and scale(mockup_x_pct)<=6),
  add column mockup_y_pct numeric check (mockup_y_pct between 0 and 100 and scale(mockup_y_pct)<=6),
  add column mockup_selector text check (char_length(mockup_selector)<=240 and mockup_selector ~
    '^(#[A-Za-z_][A-Za-z0-9_-]{0,79}|[a-z][a-z0-9-]*:nth-of-type\([1-9][0-9]*\))( > [a-z][a-z0-9-]*:nth-of-type\([1-9][0-9]*\))*$'),
  drop constraint approval_comments_pin_target_check,
  add constraint approval_comments_pin_target_check check (pin_target in ('block','mockup','design')),
  drop constraint approval_comments_anchor_shape,
  add constraint approval_comments_anchor_shape check (case
 when parent_id is not null then
   mockup_viewport is null and mockup_x_pct is null and mockup_y_pct is null and mockup_selector is null
   and pin_target is null and section_id is null and block_id is null and target_hash is null
   and range_start is null and range_end is null and quote is null and quote_hash is null and quote_prefix is null and quote_suffix is null
 when pin_target='design' then
   anchor_kind='pin' and mockup_viewport is not null
   and mockup_x_pct is not null and mockup_y_pct is not null and target_hash is null
   and section_id is null and block_id is null and range_start is null and range_end is null
   and quote is null and quote_hash is null and quote_prefix is null and quote_suffix is null
 when anchor_kind='highlight' and section_id is null then
   pin_target is null and block_id is null and target_hash is null
   and mockup_x_pct is null and mockup_y_pct is null and mockup_selector is null
   and range_start is not null and range_end is not null and range_start >= 0 and range_end > range_start
   and quote is not null and char_length(btrim(quote))>0 and quote_hash is not null
   and quote_prefix is not null and quote_suffix is not null and range_end-range_start=char_length(quote)
 when mockup_viewport is not null or mockup_x_pct is not null or mockup_y_pct is not null or mockup_selector is not null then false
 when anchor_kind='highlight' then
   pin_target is null and section_id is not null and block_id is not null and target_hash is not null
   and range_start is not null and range_end is not null and range_start >= 0 and range_end > range_start
   and quote is not null and quote_hash is not null and range_end-range_start=char_length(quote)
 when anchor_kind='pin' then
   pin_target is not null and target_hash is not null and range_start is null and range_end is null
   and quote is null and quote_hash is null and quote_prefix is null and quote_suffix is null
   and ((pin_target='block' and section_id is not null and block_id is not null)
     or (pin_target='mockup' and section_id is null and block_id is null))
 when anchor_kind='page' then
   pin_target is null and section_id is null and block_id is null and target_hash is null
   and range_start is null and range_end is null and quote is null and quote_hash is null and quote_prefix is null and quote_suffix is null
 else false end);

create or replace function public.approval_comment_scope() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v public.approval_item_versions%rowtype; is_mockup boolean;
 design_anchor boolean := new.pin_target is not distinct from 'design'
   or (new.anchor_kind='highlight' and new.section_id is null and new.parent_id is null);
begin
 if tg_op='INSERT' and (new.suggested_text is not null or new.suggested_image_key is not null) then new.suggestion_status := coalesce(new.suggestion_status,'pending'); end if;
 if tg_op='DELETE' then raise exception 'comments cannot be deleted' using errcode='42501'; end if;
 if tg_op='UPDATE' and (to_jsonb(new)-array['resolved_at','resolved_by','resolved_in_version_id','suggestion_status','suggestion_decided_at','suggestion_decided_by','suggestion_reply']) is distinct from (to_jsonb(old)-array['resolved_at','resolved_by','resolved_in_version_id','suggestion_status','suggestion_decided_at','suggestion_decided_by','suggestion_reply']) then raise exception 'comment is immutable' using errcode='42501'; end if;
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
     if not found or new.parent_id is not null then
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
 if not found or t='mockup' then return public.gbp_approval_fail('not_found'); end if;
 select coalesce(jsonb_agg(
 e || jsonb_build_object('itemType',i.item_type,'pageKind',i.page_kind,
 'commentCount',(select count(*) from public.approval_comments c where c.item_id=i.id and c.request_id=rid and c.organization_id=i.organization_id),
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
 select coalesce(jsonb_agg((to_jsonb(c) - array['mockup_viewport','mockup_x_pct','mockup_y_pct','mockup_selector']) || jsonb_build_object('carryState',case
 when coalesce(root.anchor_kind,c.anchor_kind)='page' then 'unchanged'
 when coalesce(root.pin_target,c.pin_target)='mockup' then case when coalesce(root.target_hash,c.target_hash)=encode(sha256(convert_to(v.photo_path,'UTF8')),'hex') then 'unchanged' else 'image_changed' end
 when exists(select 1 from jsonb_array_elements(v.outline) s,jsonb_array_elements(s->'blocks') b where b->>'blockId'=coalesce(root.block_id,c.block_id) and b->>'hash'=coalesce(root.target_hash,c.target_hash)) then 'unchanged'
 when exists(select 1 from jsonb_array_elements(v.outline) s,jsonb_array_elements(s->'blocks') b where b->>'blockId'=coalesce(root.block_id,c.block_id)) then 'text_changed'
 when exists(select 1 from jsonb_array_elements(v.outline) s where s->>'sectionId'=coalesce(root.section_id,c.section_id)) then 'text_changed'
 else 'earlier'  end, 'carrySectionId',coalesce(
 (select s->>'sectionId' from jsonb_array_elements(v.outline) s,jsonb_array_elements(s->'blocks') b where b->>'blockId'=coalesce(root.block_id,c.block_id) limit 1),
 (select s->>'sectionId' from jsonb_array_elements(v.outline) s where s->>'sectionId'=coalesce(root.section_id,c.section_id) limit 1))) order by c.created_at),'[]') into cs from public.approval_comments c left join public.approval_comments root on root.id=c.parent_id where c.item_id=i.id and c.request_id=i.request_id
 and c.organization_id=i.organization_id and c.pin_target is distinct from 'design'
 and (c.anchor_kind<>'highlight' or c.section_id is not null);
 return jsonb_build_object('ok',true,'itemId',i.id,'itemType',i.item_type,'pageKind',i.page_kind,
 'version',jsonb_build_object('id',v.id,'versionNo',v.version_no,'payload',v.payload-'targetKeyword','photoPath',v.photo_path,'outline',v.outline,'bodyHash',v.body_hash),
 'previous',case when pv.id is null then null else jsonb_build_object('id',pv.id,'versionNo',pv.version_no,'payload',pv.payload-'targetKeyword','photoPath',pv.photo_path,'outline',pv.outline) end,'comments',cs);
end $$;

-- The existing SELECT policy restricts reads to organization members.
-- Writes go through the staff API and the existing service-only comment RPCs.
-- 155 already rejects mockup requests in get_gbp_approval_by_token and
-- submit_approval. The /ir request selector, item projection and feedback writer
-- require GBP items. The guards above additionally fence the v2 item/comment projections.
revoke all on function public.approval_comment_scope(),
  public.get_approval_by_token(text,timestamptz),
  public.get_approval_item_by_token(text,uuid,timestamptz) from public, anon, authenticated;
grant execute on function public.approval_comment_scope(),
  public.get_approval_by_token(text,timestamptz),
  public.get_approval_item_by_token(text,uuid,timestamptz) to service_role;

commit;

-- Rollback: revert the viewer/API, export anchored comments (including their
-- replies/resolution history), then restore the pre-156 function bodies and
-- checks. To preserve rows, a maintenance transaction can temporarily disable
-- approval_comment_scope and convert design anchors to page comments (clear
-- pin_target, mockup_* and quote/range/hash/context fields); re-enable the
-- trigger, restore the legacy pin_target/anchor_shape checks and drop mockup_*
-- columns. The 155 notifications, request privacy guards and storage remain.
