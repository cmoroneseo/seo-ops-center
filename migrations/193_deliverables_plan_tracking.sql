-- 193_deliverables_plan_tracking.sql
-- Plan slots share the timeline tables. Existing rows, RLS and table grants stay intact.
begin;

alter table public.deliverable_pieces
    add column if not exists commitment_id uuid references public.deliverable_commitments(id) on delete set null,
    add column if not exists plan_line_id text,
    add column if not exists period_key text,
    add column if not exists slot_index integer check (slot_index is null or slot_index >= 1),
    add column if not exists proof_url text,
    add column if not exists proof_note text,
    add column if not exists shipped_at timestamptz,
    add column if not exists shipped_by uuid references public.users(id),
    add column if not exists linked_task_id uuid references public.tasks(id) on delete set null;

create unique index if not exists deliverable_pieces_plan_slot_key
    on public.deliverable_pieces (client_id, commitment_id, period_key, slot_index)
    where commitment_id is not null and period_key is not null and slot_index is not null;
create index if not exists deliverable_pieces_plan_period_idx
    on public.deliverable_pieces (client_id, period_key) where commitment_id is not null;
create index if not exists deliverable_pieces_linked_task_idx
    on public.deliverable_pieces (linked_task_id) where linked_task_id is not null;

alter table public.deliverable_pieces drop constraint if exists deliverable_pieces_content_type_check;
alter table public.deliverable_pieces add constraint deliverable_pieces_content_type_check check (
    content_type in ('blog', 'service_page', 'product_page', 'about_page', 'faq', 'seo_optimization', 'other',
        'articles', 'page_improvements', 'gbp_upkeep', 'reviews', 'technical_checks')
);

create or replace function public.deliverable_piece_proof_valid(p_content_type text, p_proof_url text, p_proof_note text)
returns boolean language sql immutable set search_path = pg_catalog as $$
    select btrim(coalesce(p_proof_url, '')) ~* '^https?://[^\s/$.?#][^\s]*$'
        or (coalesce(p_content_type, '') not in ('articles', 'page_improvements', 'blog', 'service_page',
            'product_page', 'about_page', 'faq', 'seo_optimization')
            and char_length(btrim(coalesce(p_proof_note, ''))) >= 3);
$$;

create or replace function public.guard_deliverable_plan_proof()
returns trigger language plpgsql set search_path = pg_catalog as $$
begin
    if new.origin = 'app' and new.commitment_id is not null and new.stage = 'published'
        and not public.deliverable_piece_proof_valid(new.content_type, new.proof_url, new.proof_note) then
        raise exception 'Valid shipping proof is required to publish this plan piece' using errcode = '23514';
    end if;
    return new;
end;
$$;

drop trigger if exists deliverable_pieces_plan_proof on public.deliverable_pieces;
create trigger deliverable_pieces_plan_proof before insert or update on public.deliverable_pieces
    for each row execute function public.guard_deliverable_plan_proof();

-- Only the two definer RPCs below may supply a locked client and creator.
create or replace function public.insert_deliverables_plan_pieces(
    v_client public.clients, p_reference_date date, p_created_by uuid
) returns integer language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
    v_line public.deliverable_commitments%rowtype;
    v_month date := date_trunc('month', p_reference_date)::date;
    v_quarter date := date_trunc('quarter', p_reference_date)::date;
    v_period_key text;
    v_anchor date;
    v_start date;
    v_due date;
    v_quantity integer;
    v_content_type text;
    v_inserted integer;
    v_total integer := 0;
begin
    for v_line in
        select * from public.deliverable_commitments
        where client_id = v_client.id and organization_id = v_client.organization_id
            and is_active and custom_fields->>'deliverablesPlan' = 'true'
        order by id
    loop
        v_anchor := coalesce(v_line.starts_on, v_client.launch_date, v_client.onboarding_date);
        continue when v_anchor is null;
        case v_line.cadence
            when 'monthly' then
                continue when v_month < date_trunc('month', v_anchor) or v_month > date_trunc('month', current_date);
                v_period_key := to_char(v_month, 'YYYY-MM');
                v_start := v_month;
                v_due := (v_start + interval '1 month - 1 day')::date;
                if v_line.due_day is not null then
                    v_due := least(v_due, v_start + (v_line.due_day - 1));
                end if;
            when 'quarterly' then
                continue when v_quarter < date_trunc('quarter', v_anchor) or v_quarter > date_trunc('quarter', current_date);
                v_period_key := to_char(v_quarter, 'YYYY-"Q"Q');
                v_start := v_quarter;
                v_due := (v_start + interval '3 months - 1 day')::date;
            when 'one_time' then
                continue when current_date < v_anchor or v_month < date_trunc('month', v_anchor)
                    or v_month > date_trunc('month', current_date);
                v_period_key := 'one_time';
                v_start := date_trunc('month', v_anchor)::date;
                v_due := coalesce(v_line.ends_on, v_anchor + 30);
        end case;
        v_quantity := coalesce(nullif(v_line.custom_fields->>'quantity', '')::int,
            case when v_line.cadence = 'one_time' then coalesce(v_line.total_quantity, 1)
                else coalesce(v_line.quantity_per_month, 1) end);
        v_content_type := coalesce(nullif(v_line.custom_fields->>'deliverableType', ''),
            case when v_line.subtype in ('articles', 'page_improvements', 'gbp_upkeep', 'reviews', 'technical_checks')
                then v_line.subtype else 'other' end);

        insert into public.deliverable_pieces (
            organization_id, client_id, contract_month_start, title, content_type, due_on, stage, origin,
            created_by, assignee_id, commitment_id, plan_line_id, period_key, slot_index
        )
        select v_client.organization_id, v_client.id, v_start,
            case when v_quantity = 1 then v_line.title else v_line.title || ' #' || slot::text end,
            v_content_type, v_due, 'brief', 'app', p_created_by, v_client.account_manager_id, v_line.id,
            v_line.custom_fields->>'lineId', v_period_key, slot
        from generate_series(1, v_quantity) as slots(slot)
        on conflict (client_id, commitment_id, period_key, slot_index)
            where commitment_id is not null and period_key is not null and slot_index is not null
            do nothing;
        get diagnostics v_inserted = row_count;
        v_total := v_total + v_inserted;
    end loop;
    return v_total;
end;
$$;

revoke all on function public.insert_deliverables_plan_pieces(public.clients, date, uuid)
    from public, anon, authenticated, service_role;

create or replace function public.ensure_deliverables_plan_pieces(
    p_client_id uuid, p_reference_date date default current_date
) returns setof public.deliverable_pieces language plpgsql security definer set search_path = pg_catalog, public as $$
declare
    v_client public.clients%rowtype;
begin
    -- Serialize with setup edits, which synchronize commitments in the client update trigger.
    select c.* into v_client from public.clients c
    where c.id = p_client_id and exists (
        select 1 from public.organization_members m
        where m.organization_id = c.organization_id and m.user_id = auth.uid()
            and m.role in ('owner', 'admin', 'member')
    ) for share;
    if not found then
        raise exception 'Client not found or access denied' using errcode = '42501';
    end if;
    if p_reference_date is null then raise exception 'Reference date is required'; end if;

    if v_client.setup_scope->>'mode' = 'deliverables' and v_client.status = 'active' then
        perform public.insert_deliverables_plan_pieces(v_client, p_reference_date, auth.uid());
    end if;

    return query select * from public.deliverable_pieces
        where client_id = p_client_id and organization_id = v_client.organization_id
            and commitment_id is not null and period_key in (
                to_char(p_reference_date, 'YYYY-MM'), to_char(p_reference_date, 'YYYY-"Q"Q'), 'one_time'
            )
        order by period_key, commitment_id, slot_index;
end;
$$;

create or replace function public.generate_active_deliverables_plan_pieces(p_reference_date date default current_date)
returns integer language plpgsql security definer set search_path = pg_catalog, public as $$
declare
    v_client public.clients%rowtype;
    v_total integer := 0;
begin
    if p_reference_date is null then raise exception 'Reference date is required'; end if;
    for v_client in
        select * from public.clients
        where status = 'active' and setup_scope->>'mode' = 'deliverables'
        order by id for share
    loop
        v_total := v_total + public.insert_deliverables_plan_pieces(v_client, p_reference_date, null);
    end loop;
    return v_total;
end;
$$;

revoke all on function public.generate_active_deliverables_plan_pieces(date) from public, anon, authenticated;
grant execute on function public.generate_active_deliverables_plan_pieces(date) to service_role;

-- Owner-only helper shared by the three mutation RPCs. Lock before checking
-- proof or capturing from_stage so concurrent transitions see the latest row.
create or replace function public.lock_deliverable_plan_piece(p_piece_id uuid)
returns public.deliverable_pieces language plpgsql security invoker set search_path = public as $$
declare
    v_piece public.deliverable_pieces;
begin
    select p.* into v_piece from public.deliverable_pieces p
    where p.id = p_piece_id and p.origin = 'app' and p.commitment_id is not null
        and exists (
            select 1 from public.organization_members m
            where m.organization_id = p.organization_id and m.user_id = auth.uid()
                and m.role in ('owner', 'admin', 'member')
        )
    for update;
    if not found then
        raise exception 'Plan piece not found or access denied' using errcode = '42501';
    end if;
    return v_piece;
end;
$$;

create or replace function public.update_deliverable_plan_piece(
    p_piece_id uuid, p_assignee_id uuid default null, p_clear_assignee boolean default false,
    p_due_on date default null, p_clear_due_on boolean default false, p_title text default null,
    p_notes text default null, p_linked_task_id uuid default null, p_clear_linked_task boolean default false
) returns public.deliverable_pieces language plpgsql security definer set search_path = public as $$
declare
    v_piece public.deliverable_pieces := public.lock_deliverable_plan_piece(p_piece_id);
begin
    if p_assignee_id is not null and not exists (
        select 1 from public.organization_members where organization_id = v_piece.organization_id and user_id = p_assignee_id
    ) then raise exception 'Assignee must belong to this organization'; end if;
    if p_linked_task_id is not null and not exists (
        select 1 from public.tasks where id = p_linked_task_id
            and organization_id = v_piece.organization_id and client_id = v_piece.client_id
        for share
    ) then raise exception 'Linked task must belong to this organization and client'; end if;

    update public.deliverable_pieces set
        assignee_id = case when p_clear_assignee then null else coalesce(p_assignee_id, assignee_id) end,
        due_on = case when p_clear_due_on then null else coalesce(p_due_on, due_on) end,
        title = coalesce(nullif(btrim(p_title), ''), title),
        notes = coalesce(p_notes, notes),
        linked_task_id = case when p_clear_linked_task then null else coalesce(p_linked_task_id, linked_task_id) end
    where id = p_piece_id returning * into v_piece;
    return v_piece;
end;
$$;

create or replace function public.mark_deliverable_piece_shipped(
    p_piece_id uuid, p_proof_url text default null, p_proof_note text default null, p_note text default null
) returns public.deliverable_pieces language plpgsql security definer set search_path = public as $$
declare
    v_piece public.deliverable_pieces := public.lock_deliverable_plan_piece(p_piece_id);
    v_old_stage text := v_piece.stage;
begin
    if not public.deliverable_piece_proof_valid(v_piece.content_type, p_proof_url, p_proof_note) then
        raise exception 'Invalid shipping proof. Provide an HTTP(S) URL or, for non-content work, a note of at least 3 characters'
            using errcode = '23514';
    end if;
    update public.deliverable_pieces set
        stage = 'published', proof_url = nullif(btrim(p_proof_url), ''), proof_note = nullif(btrim(p_proof_note), ''),
        shipped_at = now(), shipped_by = auth.uid()
    where id = p_piece_id returning * into v_piece;
    insert into public.deliverable_stage_events (
        organization_id, client_id, piece_id, from_stage, to_stage, source, recorded_by, dates_verified, occurred_on, kind, note
    ) values (
        v_piece.organization_id, v_piece.client_id, v_piece.id, v_old_stage, 'published', 'app', auth.uid(), true,
        current_date, 'publish_confirm', coalesce(nullif(btrim(p_note), ''), v_piece.proof_note, v_piece.proof_url)
    );
    return v_piece;
end;
$$;

create or replace function public.reopen_deliverable_piece(
    p_piece_id uuid, p_to_stage text default 'draft', p_note text default null
) returns public.deliverable_pieces language plpgsql security definer set search_path = public as $$
declare
    v_piece public.deliverable_pieces := public.lock_deliverable_plan_piece(p_piece_id);
    v_old_stage text := v_piece.stage;
begin
    if p_to_stage is null or p_to_stage not in ('brief', 'draft', 'approved', 'delivered') then
        raise exception 'Invalid stage for reopening a plan piece';
    end if;
    -- Preserve prior proof for reference. Shipping again requires fresh input.
    update public.deliverable_pieces set stage = p_to_stage, shipped_at = null, shipped_by = null
    where id = p_piece_id returning * into v_piece;
    insert into public.deliverable_stage_events (
        organization_id, client_id, piece_id, from_stage, to_stage, source, recorded_by, dates_verified, occurred_on, kind, note
    ) values (
        v_piece.organization_id, v_piece.client_id, v_piece.id, v_old_stage, p_to_stage, 'app', auth.uid(), true,
        current_date, 'stage', nullif(btrim(p_note), '')
    );
    return v_piece;
end;
$$;

revoke all on function public.lock_deliverable_plan_piece(uuid), public.guard_deliverable_plan_proof()
    from public, anon, authenticated, service_role;
revoke all on function public.deliverable_piece_proof_valid(text, text, text),
    public.ensure_deliverables_plan_pieces(uuid, date),
    public.update_deliverable_plan_piece(uuid, uuid, boolean, date, boolean, text, text, uuid, boolean),
    public.mark_deliverable_piece_shipped(uuid, text, text, text),
    public.reopen_deliverable_piece(uuid, text, text) from public, anon;
grant execute on function public.deliverable_piece_proof_valid(text, text, text),
    public.ensure_deliverables_plan_pieces(uuid, date),
    public.update_deliverable_plan_piece(uuid, uuid, boolean, date, boolean, text, text, uuid, boolean),
    public.mark_deliverable_piece_shipped(uuid, text, text, text),
    public.reopen_deliverable_piece(uuid, text, text) to authenticated;

commit;

-- ROLLBACK NOTE: Disable the Deliverables plan flag and revoke access to the
-- tracking and batch RPCs first. Keep the nullable columns, proof guard, indexes,
-- expanded type check and append-only events to preserve shipped history.
-- Restore the 178 type check only after verifying no rows use the added types.
