-- 178_deliverable_pieces_events.sql
-- Additive. Depends on 177. Apply only after Carlos approves this migration.

begin;

create table if not exists public.deliverable_import_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  client_id uuid not null references public.clients(id),
  source_sheet_id text not null,
  gid text not null,
  snapshot_sha256 text not null check (snapshot_sha256 ~ '^[0-9a-f]{64}$'),
  row_count integer not null check (row_count >= 0),
  mode text not null check (mode = 'apply'),
  applied_by uuid not null references public.users(id),
  applied_at timestamptz not null default now(),
  report jsonb not null,
  unique (client_id),
  unique (id, organization_id, client_id)
);

create table if not exists public.deliverable_pieces (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  client_id uuid not null references public.clients(id),
  contract_month_start date not null,
  title text not null check (btrim(title) <> ''),
  content_type text not null check (content_type in ('blog', 'service_page', 'product_page', 'about_page', 'faq', 'seo_optimization', 'other')),
  assignee_id uuid references public.users(id),
  due_on date,
  notes text,
  stage text not null check (stage in ('brief', 'draft', 'approved', 'delivered', 'published', 'waived', 'unknown')),
  origin text not null check (origin in ('app', 'import')),
  import_batch_id uuid,
  import_source_row integer check (import_source_row >= 2),
  import_raw jsonb,
  source_label text,
  created_at timestamptz not null default now(),
  created_by uuid references public.users(id),
  unique (id, organization_id, client_id),
  foreign key (import_batch_id, organization_id, client_id)
    references public.deliverable_import_batches(id, organization_id, client_id),
  check (
    (origin = 'import' and import_batch_id is not null and import_source_row is not null and import_raw is not null)
    or (origin = 'app' and import_batch_id is null and import_source_row is null and import_raw is null)
  )
);

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.deliverable_pieces'::regclass
    and conname = 'deliverable_pieces_import_row_key') then
    alter table public.deliverable_pieces add constraint deliverable_pieces_import_row_key
      unique (import_batch_id, import_source_row);
  end if;
end;
$$;

create index if not exists deliverable_pieces_client_month_idx on public.deliverable_pieces (client_id, contract_month_start);

create table if not exists public.deliverable_stage_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  client_id uuid not null references public.clients(id),
  piece_id uuid not null,
  from_stage text check (from_stage in ('brief', 'draft', 'approved', 'delivered', 'published', 'waived', 'unknown')),
  to_stage text not null check (to_stage in ('brief', 'draft', 'approved', 'delivered', 'published', 'waived', 'unknown')),
  source text not null check (source in ('app', 'import', 'system')),
  recorded_at timestamptz not null default now(),
  recorded_by uuid references public.users(id),
  dates_verified boolean not null,
  occurred_on date,
  kind text not null check (kind in ('stage', 'reassign_month', 'waive', 'import_seed', 'publish_confirm')),
  note text,
  import_batch_id uuid,
  foreign key (import_batch_id, organization_id, client_id)
    references public.deliverable_import_batches(id, organization_id, client_id),
  foreign key (piece_id, organization_id, client_id)
    references public.deliverable_pieces(id, organization_id, client_id),
  check (
    (source = 'import' and not dates_verified and kind = 'import_seed' and import_batch_id is not null and from_stage is null)
    or (source <> 'import' and recorded_by is not null and kind <> 'import_seed' and import_batch_id is null
      and (source <> 'app' or dates_verified))
  )
);

create index if not exists deliverable_stage_events_client_idx
  on public.deliverable_stage_events (client_id, recorded_at, id);
create index if not exists deliverable_stage_events_piece_idx
  on public.deliverable_stage_events (piece_id, recorded_at);
create unique index if not exists deliverable_stage_events_import_seed_idx
  on public.deliverable_stage_events (piece_id) where kind = 'import_seed';

drop trigger if exists deliverable_import_batches_scope on public.deliverable_import_batches;
create trigger deliverable_import_batches_scope before insert on public.deliverable_import_batches
  for each row execute function public.guard_deliverable_timeline_client();

drop trigger if exists deliverable_pieces_scope on public.deliverable_pieces;
create trigger deliverable_pieces_scope before insert or update on public.deliverable_pieces
  for each row execute function public.guard_deliverable_timeline_client();

drop trigger if exists deliverable_stage_events_append_only on public.deliverable_stage_events;
create trigger deliverable_stage_events_append_only before update or delete on public.deliverable_stage_events
  for each row execute function public.guard_deliverable_timeline_history();

alter table public.deliverable_import_batches enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public'
    and tablename = 'deliverable_import_batches' and policyname = 'deliverable_import_batches_select') then
    create policy deliverable_import_batches_select on public.deliverable_import_batches for select to authenticated
      using (organization_id in (select public.get_user_org_ids()));
  end if;
end;
$$;
revoke all on table public.deliverable_import_batches from public, anon, authenticated, service_role;
grant select on table public.deliverable_import_batches to authenticated, service_role;

alter table public.deliverable_pieces enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public'
    and tablename = 'deliverable_pieces' and policyname = 'deliverable_pieces_select') then
    create policy deliverable_pieces_select on public.deliverable_pieces for select to authenticated
      using (organization_id in (select public.get_user_org_ids()));
  end if;
end;
$$;
revoke all on table public.deliverable_pieces from public, anon, authenticated, service_role;
grant select on table public.deliverable_pieces to authenticated, service_role;

alter table public.deliverable_stage_events enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public'
    and tablename = 'deliverable_stage_events' and policyname = 'deliverable_stage_events_select') then
    create policy deliverable_stage_events_select on public.deliverable_stage_events for select to authenticated
      using (organization_id in (select public.get_user_org_ids()));
  end if;
end;
$$;
revoke all on table public.deliverable_stage_events from public, anon, authenticated, service_role;
grant select on table public.deliverable_stage_events to authenticated, service_role;

-- Clamp against the launch day independently in each calendar month.
create or replace function public.deliverable_calendar_month_start(p_launch date, p_calendar_date date)
returns date
language sql immutable strict
set search_path = pg_catalog
as $$
  select first_day + (least(
    extract(day from p_launch)::integer,
    extract(day from first_day + interval '1 month - 1 day')::integer
  ) - 1)
  from (select date_trunc('month', p_calendar_date::timestamp)::date as first_day) as calendar;
$$;

-- A failed insert aborts the entire function call. The unique client key
-- serializes concurrent applies and also blocks imports from later snapshots.
create or replace function public.apply_deliverable_import(
  p_organization_id uuid,
  p_client_id uuid,
  p_actor_id uuid,
  p_source_sheet_id text,
  p_gid text,
  p_snapshot_sha256 text,
  p_row_count integer,
  p_launch date,
  p_report jsonb,
  p_pieces jsonb,
  p_term jsonb,
  p_settings jsonb
)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_batch_id uuid;
  v_launch date;
  v_count numeric;
  v_piece record;
  v_piece_id uuid;
  v_effective_from date;
  v_import_date constant date := date '2026-12-10';
  v_current_start date;
  v_publisher_assignee uuid;
begin
  perform 1 from public.organization_members
  where organization_id = p_organization_id and user_id = p_actor_id and role in ('owner', 'admin')
  for share;
  if not found then
    raise exception 'Organization administrator required' using errcode = '42501';
  end if;

  select coalesce(launch_date_override, launch_date), blogs_due_per_month into v_launch, v_count
  from public.clients where id = p_client_id and organization_id = p_organization_id
  for share;
  if not found or v_launch is null or v_launch is distinct from p_launch then
    raise exception 'Client launch date changed; regenerate the preview' using errcode = '23514';
  end if;

  insert into public.deliverable_import_batches
    (organization_id, client_id, source_sheet_id, gid, snapshot_sha256, row_count, mode, applied_by, report)
  values (p_organization_id, p_client_id, p_source_sheet_id, p_gid, p_snapshot_sha256, p_row_count, 'apply', p_actor_id, p_report)
  on conflict (client_id) do nothing
  returning id into v_batch_id;
  if v_batch_id is null then return false; end if;

  for v_piece in
    select * from jsonb_to_recordset(p_pieces) as piece(
      contract_month_start date, title text, content_type text, assignee_id uuid, due_on date,
      notes text, stage text, import_source_row integer, import_raw jsonb, occurred_on date
    )
  loop
    if v_piece.contract_month_start < v_launch or v_piece.contract_month_start is distinct from
      public.deliverable_calendar_month_start(v_launch, v_piece.contract_month_start) then
      raise exception 'Piece must start on a contract month' using errcode = '23514';
    end if;
    if v_piece.assignee_id is not null and not exists (
      select 1 from public.organization_members
      where organization_id = p_organization_id and user_id = v_piece.assignee_id
    ) then
      raise exception 'Piece assignee must belong to the organization' using errcode = '23514';
    end if;

    insert into public.deliverable_pieces (
      organization_id, client_id, contract_month_start, title, content_type, assignee_id, due_on, notes,
      stage, origin, import_batch_id, import_source_row, import_raw, source_label, created_by
    ) values (
      p_organization_id, p_client_id, v_piece.contract_month_start, v_piece.title, v_piece.content_type,
      v_piece.assignee_id, v_piece.due_on, v_piece.notes, v_piece.stage, 'import', v_batch_id,
      v_piece.import_source_row, v_piece.import_raw, 'Imported from the old sheet, Dec 10', p_actor_id
    ) returning id into v_piece_id;

    insert into public.deliverable_stage_events (
      organization_id, client_id, piece_id, to_stage, source, dates_verified, occurred_on, kind, import_batch_id
    ) values (
      p_organization_id, p_client_id, v_piece_id, v_piece.stage, 'import', false,
      v_piece.occurred_on, 'import_seed', v_batch_id
    );
  end loop;

  if p_term is not null then
    v_effective_from := (p_term->>'effectiveFrom')::date;
    v_current_start := public.deliverable_calendar_month_start(v_launch, v_import_date);
    if v_current_start > v_import_date then
      v_current_start := public.deliverable_calendar_month_start(v_launch, (v_import_date - interval '1 month')::date);
    end if;
    if v_effective_from is distinct from v_current_start or v_effective_from < v_launch
      or (p_term->>'piecesPerMonth')::numeric is distinct from v_count then
      raise exception 'Seeded term must start on the import contract month and match the client count' using errcode = '23514';
    end if;
    insert into public.client_content_terms
      (organization_id, client_id, effective_from, pieces_per_month, allowed_types, source, set_by)
    values (p_organization_id, p_client_id, v_effective_from, (p_term->>'piecesPerMonth')::smallint,
      array(select jsonb_array_elements_text(p_term->'allowedTypes')), 'seeded', p_actor_id);
  end if;

  if p_settings is not null then
    v_publisher_assignee := (p_settings->>'publisherAssigneeId')::uuid;
    if v_publisher_assignee is null or not exists (
      select 1 from public.organization_members where organization_id = p_organization_id and user_id = v_publisher_assignee
    ) then
      raise exception 'Publisher assignee must belong to the organization' using errcode = '23514';
    end if;
    insert into public.client_deliverable_settings (client_id, organization_id, publisher, publisher_assignee_id, updated_by)
    values (p_client_id, p_organization_id, p_settings->>'publisher', v_publisher_assignee, p_actor_id)
    on conflict (client_id) do nothing;
  end if;

  return true;
end;
$$;

revoke all on function public.deliverable_calendar_month_start(date, date) from public, anon, authenticated, service_role;
revoke all on function public.apply_deliverable_import(uuid, uuid, uuid, text, text, text, integer, date, jsonb, jsonb, jsonb, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.apply_deliverable_import(uuid, uuid, uuid, text, text, text, integer, date, jsonb, jsonb, jsonb, jsonb)
  to service_role;

commit;
