-- 195 | Additive staff-only SEO catch-up ledger. No backfill or edits to client history.
-- Rollback after reverting the app and exporting the ledger:
-- drop function public.record_seo_catchup(uuid, uuid, uuid, text, uuid, jsonb, jsonb);
-- drop table public.seo_catchup_adjustments;
-- drop table public.seo_catchup_balances;
-- Keep the activity restriction while audit events exist. After privately archiving
-- and removing those events, drop policy catchup_activity_staff on public.client_activity_log;

create table public.seo_catchup_balances (
    id uuid default uuid_generate_v4() primary key,
    organization_id uuid references public.organizations(id) on delete cascade not null,
    client_id uuid references public.clients(id) on delete cascade not null,
    change_log_id uuid references public.client_change_log(id) on delete set null,
    unit text not null default 'hours' check (unit in ('hours', 'items')),
    commitment_id uuid references public.deliverable_commitments(id) on delete set null,
    period_start date not null,
    period_end date not null check (period_end >= period_start),
    opening_hours numeric(8, 2) not null check (opening_hours >= 0),
    rule_snapshot jsonb not null default '{}'::jsonb,
    status text not null default 'catching_up' check (status in ('catching_up', 'behind_pace', 'back_on_track', 'closed')),
    target_month text check (target_month is null or target_month ~ '^\d{4}-\d{2}$'),
    plan_start_month text check (plan_start_month is null or plan_start_month ~ '^\d{4}-\d{2}$'),
    closed_reason text,
    closed_at timestamptz,
    closed_by uuid references public.users(id),
    created_by uuid references public.users(id),
    approved_by uuid references public.users(id),
    approved_at timestamptz,
    created_at timestamptz default timezone('utc'::text, now()) not null,
    updated_at timestamptz default timezone('utc'::text, now()) not null
);
create index seo_catchup_balances_client_idx on public.seo_catchup_balances (client_id, status);
create index seo_catchup_balances_org_idx on public.seo_catchup_balances (organization_id, status);
-- Concurrent approvals must not spend the same overage twice.
create unique index seo_catchup_one_open_hours_idx on public.seo_catchup_balances (client_id)
    where unit = 'hours' and status <> 'closed';

create table public.seo_catchup_adjustments (
    id uuid default uuid_generate_v4() primary key,
    organization_id uuid references public.organizations(id) on delete cascade not null,
    balance_id uuid references public.seo_catchup_balances(id) on delete cascade not null,
    client_id uuid references public.clients(id) on delete cascade not null,
    hours_delta numeric(8, 2) not null check (hours_delta <> 0),
    reason text not null check (length(btrim(reason)) > 0),
    adjustment_month text check (adjustment_month is null or adjustment_month ~ '^\d{4}-\d{2}$'),
    created_by uuid references public.users(id),
    created_at timestamptz default timezone('utc'::text, now()) not null
);
create index seo_catchup_adjustments_balance_idx on public.seo_catchup_adjustments (balance_id, created_at);

alter table public.seo_catchup_balances enable row level security;
alter table public.seo_catchup_adjustments enable row level security;
grant select, insert, update, delete on public.seo_catchup_balances to authenticated, service_role;
grant select, insert on public.seo_catchup_adjustments to authenticated, service_role;

create policy catchup_read on public.seo_catchup_balances for select to authenticated
    using (organization_id in (select organization_id from public.organization_members
        where user_id = (select auth.uid()) and role in ('owner', 'admin', 'member')));
create policy catchup_create on public.seo_catchup_balances for insert to authenticated
    with check (organization_id in (select organization_id from public.organization_members
        where user_id = (select auth.uid()) and role = 'owner'));
create policy catchup_update on public.seo_catchup_balances for update to authenticated
    using (organization_id in (select organization_id from public.organization_members
        where user_id = (select auth.uid()) and role in ('owner', 'admin', 'member')))
    with check (organization_id in (select organization_id from public.organization_members
        where user_id = (select auth.uid()) and role in ('owner', 'admin', 'member')));
create policy catchup_delete on public.seo_catchup_balances for delete to authenticated
    using (organization_id in (select organization_id from public.organization_members
        where user_id = (select auth.uid()) and role = 'owner'));
create policy catchup_client_scope on public.seo_catchup_balances as restrictive for all to authenticated
    using (true) with check (exists (select 1 from public.clients c
        where c.id = seo_catchup_balances.client_id and c.organization_id = seo_catchup_balances.organization_id));

create policy catchup_adjustments_read on public.seo_catchup_adjustments for select to authenticated
    using (organization_id in (select organization_id from public.organization_members
        where user_id = (select auth.uid()) and role in ('owner', 'admin', 'member')));
create policy catchup_adjustments_add on public.seo_catchup_adjustments for insert to authenticated
    with check (organization_id in (select organization_id from public.organization_members
        where user_id = (select auth.uid()) and role in ('owner', 'admin', 'member'))
        and (created_by is null or created_by = (select auth.uid()))
        and exists (select 1 from public.seo_catchup_balances b
            where b.id = seo_catchup_adjustments.balance_id
              and b.organization_id = seo_catchup_adjustments.organization_id
              and b.client_id = seo_catchup_adjustments.client_id));
-- No UPDATE or DELETE policy for adjustments. The existing activity SELECT
-- policy includes viewers, so also restrict the new event types at the source.
create policy catchup_activity_staff on public.client_activity_log as restrictive for select to authenticated
    using (event_type not like 'catchup.%' or organization_id in (select organization_id from public.organization_members
        where user_id = (select auth.uid()) and role in ('owner', 'admin', 'member')));

-- Service-only transaction. The API computes the opening from authoritative logs.
-- Lock membership and the source row before binding the approval and its audit.
create function public.record_seo_catchup(
    p_org uuid, p_client uuid, p_actor uuid, p_actor_name text,
    p_balance uuid, p_opening jsonb, p_adjustment jsonb
) returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
    v_role text;
    v_balance uuid := p_balance;
    v_adjustment uuid;
begin
    select role into v_role from public.organization_members
        where organization_id = p_org and user_id = p_actor for share;
    if v_role is null or v_role not in ('owner', 'admin', 'member') then
        raise insufficient_privilege using message = 'Only staff can record catch-up hours';
    end if;
    if p_balance is null then
        if v_role <> 'owner' then
            raise insufficient_privilege using message = 'Only an owner can approve a balance';
        end if;
        perform 1 from public.client_change_log l join public.clients c on c.id = l.client_id
            where l.id = (p_opening->>'changeLogId')::uuid and l.client_id = p_client
              and l.organization_id = p_org and c.organization_id = p_org and l.status = 'applied'
              and l.effective_date = (p_opening->>'periodStart')::date
              and coalesce(l.prev_seo_hours, 0) = (p_opening#>>'{ruleSnapshot,prevHours}')::numeric
              and l.new_seo_hours = (p_opening#>>'{ruleSnapshot,newHours}')::numeric
              and l.new_seo_hours > coalesce(l.prev_seo_hours, 0)
              and (c.engagement_model is distinct from 'Campaign' or
                   (c.campaign_total_hours is null and (c.campaign_start is null or c.campaign_end is null)))
            for share;
        if not found then
            raise sqlstate 'PT409' using message = 'Scope changed. Refresh the preview.';
        end if;
        insert into public.seo_catchup_balances (organization_id, client_id, change_log_id,
            period_start, period_end, opening_hours, rule_snapshot, created_by, approved_by, approved_at)
        values (p_org, p_client, (p_opening->>'changeLogId')::uuid, (p_opening->>'periodStart')::date,
            (p_opening->>'periodEnd')::date, (p_opening->>'openingHours')::numeric,
            p_opening->'ruleSnapshot', p_actor, p_actor, now()) returning id into v_balance;
        insert into public.client_activity_log (organization_id, client_id, actor_id, actor_name, event_type, metadata)
        values (p_org, p_client, p_actor, p_actor_name, 'catchup.created',
            jsonb_build_object('balanceId', v_balance, 'openingHours', p_opening->'openingHours',
                'periodStart', p_opening->'periodStart', 'periodEnd', p_opening->'periodEnd'));
    else
        perform 1 from public.seo_catchup_balances where id = p_balance and client_id = p_client
            and organization_id = p_org and unit = 'hours' and status <> 'closed' for share;
        if not found or p_adjustment is null then
            raise sqlstate 'PT404' using message = 'Open balance not found';
        end if;
    end if;
    if p_adjustment is not null then
        insert into public.seo_catchup_adjustments (organization_id, client_id, balance_id,
            hours_delta, reason, adjustment_month, created_by)
        values (p_org, p_client, v_balance, (p_adjustment->>'hoursDelta')::numeric,
            p_adjustment->>'reason', p_adjustment->>'adjustmentMonth', p_actor) returning id into v_adjustment;
        insert into public.client_activity_log (organization_id, client_id, actor_id, actor_name, event_type, metadata)
        values (p_org, p_client, p_actor, p_actor_name, 'catchup.adjusted',
            p_adjustment || jsonb_build_object('balanceId', v_balance, 'adjustmentId', v_adjustment));
    end if;
    return v_balance;
end;
$$;
revoke all on function public.record_seo_catchup(uuid, uuid, uuid, text, uuid, jsonb, jsonb)
    from public, anon, authenticated;
grant execute on function public.record_seo_catchup(uuid, uuid, uuid, text, uuid, jsonb, jsonb)
    to service_role;
