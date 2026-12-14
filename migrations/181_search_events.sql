-- 181_search_events.sql
-- Additive. Apply only after Carlos approves this migration.
-- Search events: Google Search Status Dashboard updates and outages (shared by
-- every agency) plus each agency's own notes (Search Console data problems,
-- AI model changes, rank tracker outages). Google rows have no organization;
-- manual rows belong to one organization. started_at stays null until an
-- update actually starts rolling out, so nothing blames a preannounced update.
-- The browser only reads. The ingest cron and the Settings route write
-- through the service role after their own checks.

begin;

create table public.search_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  source text not null check (source in ('google_status', 'manual')),
  external_id text check (external_id is null or length(external_id) > 0),
  kind text not null check (kind in (
    'core_update', 'spam_update', 'other_ranking_update', 'search_outage',
    'gsc_data_issue', 'ai_model_change', 'rank_tracker_outage', 'other'
  )),
  title text not null check (length(btrim(title)) between 1 and 200),
  detail text check (detail is null or length(detail) <= 2000),
  status text not null check (status in ('announced', 'rolling_out', 'complete')),
  announced_at timestamptz,
  started_at timestamptz,
  ended_at timestamptz,
  source_url text,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Google facts are global; manual notes always belong to one organization.
  check ((source = 'google_status') = (organization_id is null)),
  check (source = 'manual' or external_id is not null),
  check (status <> 'announced' or started_at is null),
  check (ended_at is null or started_at is null or ended_at >= started_at),
  -- NULL external ids (manual notes) never collide, so this is the upsert key.
  unique (source, external_id)
);

create index search_events_org_started_idx on public.search_events (organization_id, started_at);

alter table public.search_events enable row level security;

create policy search_events_read on public.search_events for select to authenticated
  using (organization_id is null or organization_id in (select public.get_user_org_ids()));

revoke all on public.search_events from public, anon, authenticated;
grant select on public.search_events to authenticated;
grant all on public.search_events to service_role;

commit;

-- Rollback:
-- drop table public.search_events;
