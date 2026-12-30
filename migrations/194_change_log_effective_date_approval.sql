-- 194 | Staff scope-change history. No historic dates or client hours are rewritten.
-- Additive: six columns, two indexes, and a service-only transactional writer.
-- Non-additive: replace the broad ALL policy and log_client_change(). New trigger
-- rows use the Pacific business day, record application time and exclude viewer edits.
--
-- Rollback (deploy the old app first, export the new columns before dropping them):
-- drop function public.record_scope_change(uuid, uuid, uuid, text, uuid, date, jsonb, text, jsonb);
-- drop policy change_log_read on public.client_change_log;
-- drop policy change_log_staff on public.client_change_log;
-- create policy "Org members can manage client_change_log" on public.client_change_log for all
--   using (organization_id in (select public.get_user_org_ids()))
--   with check (organization_id in (select public.get_user_org_ids()));
-- create or replace function public.log_client_change() returns trigger language plpgsql
-- security definer set search_path = pg_catalog, public as $$
-- begin
--   if current_setting('app.suppress_change_log', true) = 'on' then return new; end if;
--   if new.seo_hours is distinct from old.seo_hours or new.blogs_due_per_month is distinct from old.blogs_due_per_month then
--     insert into public.client_change_log (organization_id, client_id, changed_by_id, prev_seo_hours,
--       new_seo_hours, prev_blog_count, new_blog_count, effective_date)
--     values (new.organization_id, new.id, auth.uid(), old.seo_hours, new.seo_hours,
--       old.blogs_due_per_month, new.blogs_due_per_month, current_date);
--   end if;
--   return new;
-- end; $$;
-- drop index public.client_change_log_effective_idx, public.client_change_log_activity_idx;
-- alter table public.client_change_log drop column approval_url, drop column activity_log_id,
--   drop column status, drop column applied_at, drop column effective_date_updated_at,
--   drop column effective_date_updated_by;
-- Existing activity events and intentional corrections to effective_date survive rollback.

alter table public.client_change_log
    add column approval_url text check (approval_url is null or approval_url ~* '^https?://'),
    add column activity_log_id uuid references public.client_activity_log(id) on delete set null,
    add column status text not null default 'applied' check (status in ('applied', 'scheduled', 'cancelled')),
    add column applied_at timestamptz,
    add column effective_date_updated_at timestamptz,
    add column effective_date_updated_by uuid references public.users(id);

create index client_change_log_effective_idx on public.client_change_log (client_id, effective_date);
create index client_change_log_activity_idx on public.client_change_log (activity_log_id) where activity_log_id is not null;

drop policy if exists "Org members can manage client_change_log" on public.client_change_log;
create policy change_log_read on public.client_change_log for select to authenticated
    using (organization_id in (select public.get_user_org_ids()));

-- ALL uses the same predicate for USING and WITH CHECK. The independent SELECT
-- policy above keeps existing history readable to every dashboard member.
create policy change_log_staff on public.client_change_log for all to authenticated
    using (exists (
        select 1 from public.organization_members m
        where m.user_id = auth.uid() and m.organization_id = client_change_log.organization_id
          and (m.role = 'owner' or (m.role in ('admin', 'member')
               and (effective_date is null or effective_date >= timezone('America/Los_Angeles', now())::date)))
    ));

create or replace function public.log_client_change()
returns trigger language plpgsql security definer set search_path = pg_catalog, public as $$
begin
    if coalesce(current_setting('app.suppress_change_log', true), 'off') = 'on' then
        return new;
    end if;

    if new.seo_hours is distinct from old.seo_hours
       or new.blogs_due_per_month is distinct from old.blogs_due_per_month then
        -- This trigger runs as its owner and would otherwise bypass the write policy.
        if auth.uid() is not null and not exists (
            select 1 from public.organization_members where organization_id = new.organization_id
            and user_id = auth.uid() and role in ('owner', 'admin', 'member')
        ) then
            raise insufficient_privilege using message = 'Only staff can change client scope';
        end if;
        insert into public.client_change_log (
            organization_id, client_id, changed_by_id, prev_seo_hours, new_seo_hours,
            prev_blog_count, new_blog_count, effective_date, status, applied_at
        ) values (
            new.organization_id, new.id, auth.uid(), old.seo_hours, new.seo_hours,
            old.blogs_due_per_month, new.blogs_due_per_month,
            (timezone('America/Los_Angeles', now()))::date, 'applied', now()
        );
    end if;
    return new;
end;
$$;

-- Keep the audit event and its history mutation in one transaction. The pilot
-- panel supplies p_edit so a rejected amendment also rolls back the client edit.
-- Without p_edit a POST attaches to an existing trigger row. PATCH supplies a
-- reason and always preserves the original amendment link.
create function public.record_scope_change(
    p_org uuid, p_client uuid, p_actor uuid, p_actor_name text, p_entry uuid,
    p_date date, p_metadata jsonb, p_reason text, p_edit jsonb
) returns jsonb language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
    v_today date := timezone('America/Los_Angeles', now())::date;
    v_role text;
    v_change public.client_change_log%rowtype;
    v_activity uuid;
    v_approval text := p_metadata->>'approvalUrl';
    v_new_hours numeric := (p_metadata->>'newSeoHours')::numeric;
begin
    select role into v_role from public.organization_members
        where user_id = p_actor and organization_id = p_org for share;
    if v_role is null or v_role not in ('owner', 'admin', 'member') then
        raise insufficient_privilege using message = 'Only staff can change client scope';
    end if;
    if p_date is null or p_date > v_today then
        raise invalid_parameter_value using message = 'Choose today or an earlier effective date';
    end if;
    if p_edit is not null then
        -- Only fields editable in Edit Client, never arbitrary columns from JSON.
        update public.clients set
            name = p_edit->>'name', domain = p_edit->>'domain', logo_url = p_edit->>'logo_url',
            status = p_edit->>'status',
            launch_date = case when p_edit ? 'launch_date' then (p_edit->>'launch_date')::date else launch_date end,
            seo_hours = v_new_hours,
            blogs_due_per_month = case when setup_scope is null then (p_metadata->>'newBlogsPerMonth')::numeric else 0 end,
            setup_scope = jsonb_set(setup_scope, '{contentPieces}', p_metadata->'newBlogsPerMonth')
        where id = p_client and organization_id = p_org
          and coalesce(seo_hours, 0) = (p_metadata->>'oldSeoHours')::numeric;
        if not found then
            raise sqlstate 'PT409' using message = 'SEO hours changed. Reload this client and try again.';
        end if;
    end if;

    select * into v_change from public.client_change_log
    where organization_id = p_org and client_id = p_client and status = 'applied'
      and (p_entry is null or id = p_entry)
      and (v_new_hours is null or new_seo_hours = v_new_hours)
      and (p_edit is null or applied_at = now())
    order by date_of_change desc, id desc limit 1 for update;
    if not found then
        raise sqlstate 'PT404' using message = 'Matching scope change not found';
    end if;
    if v_role <> 'owner' and (p_date < v_today or v_change.effective_date < v_today) then
        raise insufficient_privilege using message = 'Only an organization owner can change a backdated entry.';
    end if;

    if p_reason is not null then
        if not (p_metadata ? 'approvalUrl') then v_approval := v_change.approval_url; end if;
        p_metadata := jsonb_build_object('changeLogId', v_change.id, 'previousEffectiveDate', v_change.effective_date,
            'newEffectiveDate', p_date, 'approvalUrl', v_approval, 'reason', p_reason);
    else
        if v_change.activity_log_id is not null or v_change.effective_date_updated_at is not null then
            raise sqlstate 'PT409' using message = 'This change was already recorded. Use Correct date instead.';
        end if;
        p_metadata := p_metadata || jsonb_build_object('effectiveDate', p_date, 'approvalUrl', v_approval,
            'oldSeoHours', v_change.prev_seo_hours, 'newSeoHours', v_change.new_seo_hours);
    end if;

    insert into public.client_activity_log (organization_id, client_id, actor_id, actor_name, event_type, metadata)
    values (p_org, p_client, p_actor, p_actor_name,
        case when p_reason is null then 'retainer.amended' else 'retainer.effective_date_corrected' end,
        p_metadata) returning id into v_activity;

    update public.client_change_log set
        effective_date = p_date, approval_url = v_approval,
        changed_by_id = case when p_edit is not null then p_actor else changed_by_id end,
        activity_log_id = case when p_reason is null then v_activity else activity_log_id end,
        effective_date_updated_at = case when p_reason is not null then now() else effective_date_updated_at end,
        effective_date_updated_by = case when p_reason is not null then p_actor else effective_date_updated_by end
    where id = v_change.id;
    return jsonb_build_object('activityLogId', v_activity, 'changeLogId', v_change.id,
        'effectiveDate', p_date, 'approvalUrl', v_approval);
end;
$$;
revoke all on function public.record_scope_change(uuid, uuid, uuid, text, uuid, date, jsonb, text, jsonb)
    from public, anon, authenticated;
grant execute on function public.record_scope_change(uuid, uuid, uuid, text, uuid, date, jsonb, text, jsonb)
    to service_role;
