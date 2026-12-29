-- Rollback: disable the flag first. Before restoring the previous scope check,
-- reconcile any Deliverables clients and retire their managed lines without
-- deleting history. Restore the pre-192 create and activation functions and
-- grants, then remove validate_deliverables_plan_lines(jsonb).

alter table public.clients drop constraint if exists clients_setup_scope_check;
alter table public.clients add constraint clients_setup_scope_check check (
    setup_scope is null or coalesce(
        setup_scope->>'version' = '1'
        and setup_scope->>'hoursMode' in ('committed', 'allowance')
        and setup_scope->>'onboardingBudget' in ('separate', 'first_month')
        and (setup_scope->>'contentPieces')::numeric between 0 and 999
        and (setup_scope->>'contentPieces')::numeric = trunc((setup_scope->>'contentPieces')::numeric)
        and case when setup_scope->>'mode' = 'deliverables' then
            -- Hours-only updates do not fire clients_activate_setup.
            seo_hours = 0 and (setup_scope->>'contentPieces')::numeric = 0
            and (setup_scope->>'tier' is null or setup_scope->>'tier' in ('foundation', 'momentum', 'empire', 'custom'))
            and case when jsonb_typeof(setup_scope->'deliverables') = 'array'
                then jsonb_array_length(setup_scope->'deliverables') between 1 and 50
                else false end
        else setup_scope->>'mode' in ('monthly', 'custom') end,
        false
    )
);

-- Both writers consume the same validated projection. This helper cannot write
-- commitments independently of the client creation RPC or the update trigger.
create or replace function public.validate_deliverables_plan_lines(p_lines jsonb)
returns table (
    line_id text, type text, subtype text, title text, cadence text,
    quantity_per_month integer, total_quantity integer, custom_fields jsonb
) language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
    v_line jsonb;
    v_ids text[] := '{}';
    v_label text;
    v_qty numeric;
begin
    if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 50 then
        raise exception 'Choose between 1 and 50 deliverables';
    end if;
    for v_line in select value from jsonb_array_elements(p_lines) loop
        line_id := v_line->>'id';
        if jsonb_typeof(v_line) is distinct from 'object' or jsonb_typeof(v_line->'id') is distinct from 'string'
            or char_length(line_id) not between 1 and 80 or line_id ~ '^[[:space:]]|[[:space:]]$'
            or line_id = any(v_ids) then
            raise exception 'Invalid or duplicate deliverable line ID';
        end if;
        v_ids := array_append(v_ids, line_id);
        subtype := v_line->>'type';
        if subtype is null or subtype not in ('articles', 'page_improvements', 'gbp_upkeep', 'reviews', 'technical_checks', 'other') then
            raise exception 'Invalid deliverable type';
        end if;
        v_label := v_line->>'label';
        if (v_line ? 'label' and jsonb_typeof(v_line->'label') <> 'string')
            or char_length(v_label) > 120 or v_label ~ '^[[:space:]]|[[:space:]]$'
            or (subtype = 'other' and nullif(v_label, '') is null) then
            raise exception 'Invalid deliverable label';
        end if;
        if jsonb_typeof(v_line->'quantity') is distinct from 'number' then
            raise exception 'Invalid deliverable quantity';
        end if;
        v_qty := (v_line->>'quantity')::numeric;
        if v_qty not between 1 and 999 or v_qty <> trunc(v_qty) then
            raise exception 'Invalid deliverable quantity';
        end if;
        cadence := v_line->>'cadence';
        if cadence is null or cadence not in ('monthly', 'quarterly', 'one_time') then
            raise exception 'Invalid deliverable cadence';
        end if;

        type := case when subtype in ('articles', 'page_improvements') then 'Content'
            when subtype = 'gbp_upkeep' then 'GBP' else 'Other' end;
        title := coalesce(nullif(v_label, ''), case subtype
            when 'articles' then 'Articles'
            when 'page_improvements' then 'Page improvements'
            when 'gbp_upkeep' then 'GBP upkeep'
            when 'reviews' then 'Reviews'
            when 'technical_checks' then 'Technical checks'
            else 'Other' end);
        quantity_per_month := case when cadence = 'monthly' then v_qty::integer else 0 end;
        total_quantity := case when cadence <> 'monthly' then v_qty::integer end;
        custom_fields := jsonb_build_object('setupManaged', true, 'deliverablesPlan', true,
            'lineId', line_id, 'deliverableType', subtype, 'quantity', v_qty);
        return next;
    end loop;
end;
$$;

revoke all on function public.validate_deliverables_plan_lines(jsonb) from public, anon;
grant execute on function public.validate_deliverables_plan_lines(jsonb) to postgres, authenticated, service_role;

create or replace function public.create_client_with_setup(
    p_request_id uuid, p_organization_id uuid, p_name text, p_domain text,
    p_account_manager_id uuid, p_onboarding_date date, p_launch_date date,
    p_seo_hours numeric, p_scope jsonb, p_steps jsonb, p_items jsonb
) returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
    v_manager text;
    v_plan uuid;
    v_item jsonb;
    v_order integer := 0;
    v_content integer;
    v_source text;
    v_key text;
begin
    if auth.uid() is null or not exists (select 1 from public.organization_members where organization_id = p_organization_id and user_id = auth.uid() and role in ('owner', 'admin', 'member')) then
        raise exception 'You cannot create clients in this organization';
    end if;
    -- Retry after a lost response returns the original client; never duplicates work.
    perform pg_advisory_xact_lock(hashtextextended(p_request_id::text, 0));
    if exists (select 1 from public.clients where id = p_request_id and organization_id = p_organization_id) then return p_request_id; end if;
    if nullif(trim(p_name), '') is null or length(p_name) > 200 then raise exception 'Enter a client name (200 characters maximum)'; end if;
    if p_onboarding_date is null or p_onboarding_date > current_date or p_launch_date < p_onboarding_date or p_launch_date > current_date then raise exception 'Choose valid onboarding and launched dates'; end if;
    if p_domain is not null and (length(p_domain) > 2048 or p_domain !~ '^https?://[^[:space:]]+$') then raise exception 'Enter a valid website URL'; end if;
    if p_seo_hours is null or p_seo_hours < 0 or p_seo_hours > 9999 or p_seo_hours = 'NaN'::numeric then raise exception 'Invalid SEO hours'; end if;
    if p_scope is null or p_scope->>'version' is distinct from '1' or coalesce(p_scope->>'mode', '') not in ('monthly', 'custom', 'deliverables') or coalesce(p_scope->>'hoursMode', '') not in ('committed', 'allowance') or coalesce(p_scope->>'onboardingBudget', '') not in ('separate', 'first_month') then raise exception 'Invalid service scope'; end if;
    if p_scope->>'mode' = 'deliverables' and p_seo_hours <> 0 then raise exception 'Deliverables plans require zero SEO hours'; end if;
    v_content := (p_scope->>'contentPieces')::integer;
    if v_content is null or v_content < 0 or v_content > 999 then raise exception 'Invalid content quantity'; end if;
    if p_scope->>'targetDate' is not null and (p_scope->>'targetDate')::date < p_onboarding_date then raise exception 'Invalid target date'; end if;
    if p_scope->>'mode' = 'monthly' and p_seo_hours = 0 and v_content = 0 and not coalesce((p_scope->>'gbp')::boolean, false) and not coalesce((p_scope->>'listings')::boolean, false) then raise exception 'Choose at least one service'; end if;
    if jsonb_typeof(p_steps) <> 'array' or jsonb_array_length(p_steps) = 0 or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 200 then raise exception 'Invalid SEO plan'; end if;
    if p_account_manager_id is not null then
        select u.full_name into v_manager from public.organization_members m join public.users u on u.id = m.user_id where m.organization_id = p_organization_id and m.user_id = p_account_manager_id;
        if not found then raise exception 'Account manager must belong to this organization'; end if;
    end if;
    insert into public.clients (id, organization_id, name, domain, account_manager_id, account_manager_name, onboarding_date, launch_date, seo_hours, engagement_model, status, tier, blogs_due_per_month, setup_scope, campaign_end, campaign_total_hours)
    values (p_request_id, p_organization_id, trim(p_name), p_domain, p_account_manager_id, v_manager, p_onboarding_date, p_launch_date, p_seo_hours, case when p_scope->>'mode' in ('monthly', 'deliverables') then 'Retainer' else 'Campaign' end, 'onboarding', 1, 0, p_scope, (p_scope->>'targetDate')::date, case when p_scope->>'mode' = 'custom' then p_seo_hours end);
    if p_scope->>'mode' = 'monthly' and v_content > 0 then
        insert into public.deliverable_commitments (organization_id, client_id, type, title, quantity_per_month, cadence, engagement_model, starts_on, is_active, counts_toward_hours, custom_fields)
        values (p_organization_id, p_request_id, 'Content', 'Content pieces', v_content, 'monthly', 'Retainer', coalesce(p_launch_date, p_onboarding_date), false, false, '{"setupManaged":true,"fulfillment":"delivered","mixedContent":true}');
    elsif p_scope->>'mode' = 'deliverables' then
        -- An invalid line aborts the whole transaction, including the client insert.
        insert into public.deliverable_commitments (
            organization_id, client_id, type, subtype, title, quantity_per_month, total_quantity,
            cadence, engagement_model, starts_on, is_active, counts_toward_hours, custom_fields
        )
        select p_organization_id, p_request_id, line.type, line.subtype, line.title, line.quantity_per_month,
            line.total_quantity, line.cadence, 'Retainer', coalesce(p_launch_date, p_onboarding_date),
            false, false, line.custom_fields
        from public.validate_deliverables_plan_lines(p_scope->'deliverables') line;
    end if;
    insert into public.marketing_plans (organization_id, client_id, title, steps) values (p_organization_id, p_request_id, trim(p_name) || ' — SEO Plan', p_steps) returning id into v_plan;
    for v_item in select value from jsonb_array_elements(p_items) loop
        if nullif(trim(v_item->>'title'), '') is null or length(v_item->>'title') > 500 or not exists (select 1 from jsonb_array_elements(p_steps) s where s->>'key' = v_item->>'stepKey') then raise exception 'Invalid plan item'; end if;
        v_source := coalesce(nullif(trim(v_item->>'source'), ''), 'template');
        if v_source not in ('template', 'onboarding', 'custom', 'basecamp') then raise exception 'Invalid plan item source'; end if;
        v_key := nullif(trim(v_item->>'templateKey'), '');
        if v_key is not null and (char_length(v_key) > 80 or v_key !~ '^[a-z0-9]+(\.[a-z0-9]+)*$') then raise exception 'Invalid plan item'; end if;
        insert into public.marketing_plan_items (marketing_plan_id, organization_id, client_id, step_key, title, description, priority, sort_order, is_custom, roadmap_included, roadmap_phase, template_key, source)
        values (v_plan, p_organization_id, p_request_id, v_item->>'stepKey', v_item->>'title', v_item->>'description', v_item->>'priority', v_order, (v_item->>'custom')::boolean, (v_item->>'included')::boolean, v_item->>'phase', v_key, v_source);
        v_order := v_order + 1;
    end loop;
    return p_request_id;
end;
$$;

revoke all on function public.create_client_with_setup(uuid, uuid, text, text, uuid, date, date, numeric, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.create_client_with_setup(uuid, uuid, text, text, uuid, date, date, numeric, jsonb, jsonb, jsonb) to postgres, authenticated, service_role;

create or replace function public.activate_client_setup_scope()
returns trigger language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
    v_line record;
    v_ids text[] := '{}';
begin
    -- Retire only plan lines, even when the scope is cleared entirely.
    if old.setup_scope->>'mode' = 'deliverables' and new.setup_scope->>'mode' is distinct from 'deliverables' then
        update public.deliverable_commitments set is_active = false
        where client_id = new.id and organization_id = new.organization_id and is_active
            and custom_fields->>'setupManaged' = 'true' and custom_fields->>'deliverablesPlan' = 'true';
    end if;
    if new.setup_scope is null then return new; end if;
    if new.status = 'active' and (new.launch_date is null or new.launch_date > current_date or new.launch_date < new.onboarding_date) then raise exception 'Confirm an actual launched date before activating this client'; end if;
    if new.status is distinct from old.status or new.launch_date is distinct from old.launch_date or new.setup_scope is distinct from old.setup_scope then
        if new.setup_scope->>'mode' = 'deliverables' then
            if old.setup_scope is null then
                raise exception 'Cannot switch a client without a setup scope to Deliverables';
            end if;
            if coalesce(new.launch_date, new.onboarding_date) is null then
                raise exception 'Deliverables plans require a launch date or onboarding date';
            end if;
            if new.seo_hours is distinct from 0 or
                (old.setup_scope->>'mode' is distinct from 'deliverables' and coalesce(old.seo_hours, 0) <> 0) then
                raise exception 'Cannot switch a client with contracted SEO hours to Deliverables';
            end if;

            -- The client update serializes edits. Reuse inactive lines too so
            -- restoring a removed line preserves its original commitment ID.
            for v_line in select * from public.validate_deliverables_plan_lines(new.setup_scope->'deliverables') loop
                v_ids := array_append(v_ids, v_line.line_id);
                update public.deliverable_commitments set
                    is_active = new.status = 'active', starts_on = coalesce(new.launch_date, new.onboarding_date),
                    type = v_line.type, subtype = v_line.subtype, title = v_line.title, cadence = v_line.cadence,
                    quantity_per_month = v_line.quantity_per_month, total_quantity = v_line.total_quantity,
                    engagement_model = 'Retainer', counts_toward_hours = false, custom_fields = v_line.custom_fields
                where client_id = new.id and organization_id = new.organization_id
                    and custom_fields->>'setupManaged' = 'true' and custom_fields->>'lineId' = v_line.line_id;
                if not found then
                    insert into public.deliverable_commitments (
                        organization_id, client_id, type, subtype, title, quantity_per_month, total_quantity,
                        cadence, engagement_model, starts_on, is_active, counts_toward_hours, custom_fields
                    ) values (
                        new.organization_id, new.id, v_line.type, v_line.subtype, v_line.title, v_line.quantity_per_month,
                        v_line.total_quantity, v_line.cadence, 'Retainer', coalesce(new.launch_date, new.onboarding_date),
                        new.status = 'active', false, v_line.custom_fields
                    );
                end if;
            end loop;
            update public.deliverable_commitments set is_active = false
            where client_id = new.id and organization_id = new.organization_id and is_active
                and custom_fields->>'setupManaged' = 'true'
                and (custom_fields->>'lineId' is null or custom_fields->>'lineId' <> all(v_ids));
            return new;
        end if;

        -- FOUND must reflect only the legacy setup-managed commitment.
        update public.deliverable_commitments set is_active = new.status = 'active' and new.setup_scope->>'mode' = 'monthly' and (new.setup_scope->>'contentPieces')::integer > 0, starts_on = coalesce(new.launch_date, new.onboarding_date), quantity_per_month = (new.setup_scope->>'contentPieces')::integer
        where client_id = new.id and organization_id = new.organization_id and custom_fields->>'setupManaged' = 'true'
            and custom_fields->>'deliverablesPlan' is distinct from 'true';
        if not found and new.setup_scope->>'mode' = 'monthly' and (new.setup_scope->>'contentPieces')::integer > 0 then
            insert into public.deliverable_commitments (organization_id, client_id, type, title, quantity_per_month, cadence, engagement_model, starts_on, is_active, counts_toward_hours, custom_fields)
            values (new.organization_id, new.id, 'Content', 'Content pieces', (new.setup_scope->>'contentPieces')::integer, 'monthly', 'Retainer', coalesce(new.launch_date, new.onboarding_date), new.status = 'active', false, '{"setupManaged":true,"fulfillment":"delivered","mixedContent":true}');
        end if;
    end if;
    return new;
end;
$$;

revoke all on function public.activate_client_setup_scope() from public, anon;
grant execute on function public.activate_client_setup_scope() to postgres, authenticated, service_role;
