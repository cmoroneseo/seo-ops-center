-- Keep AI clicks and impressions in dedicated tables. Many web history readers
-- do not filter search_type, and AI clicks already count toward web totals.
-- This additive migration avoids rewriting or scanning the ~372 MB web facts
-- table and can be reversed by dropping the new function and tables.
begin;

-- Keep a timestamp even when Google returned no rows. An older overlapping
-- import must not restore rows after a newer zero day.
create table public.gsc_ai_daily_snapshots (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  property text not null check (length(property) > 0),
  data_date date not null check (data_date >= date '2026-05-18'),
  fetched_at timestamptz not null,
  primary key (client_id, property, data_date)
);

create table public.gsc_ai_daily_facts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null,
  property text not null,
  data_date date not null check (data_date >= date '2026-05-18'),
  grain text not null check (grain in ('property', 'page')),
  page text not null default '',
  clicks bigint not null check (clicks >= 0),
  impressions bigint not null check (impressions >= 0),
  fetched_at timestamptz not null,
  imported_at timestamptz not null default now(),
  check ((grain = 'property' and page = '') or (grain = 'page' and page <> '')),
  unique (client_id, property, data_date, grain, page),
  foreign key (client_id, property, data_date)
    references public.gsc_ai_daily_snapshots(client_id, property, data_date) on delete cascade
);
-- The unique index starts with client_id, property, data_date for range reads.

alter table public.gsc_ai_daily_snapshots enable row level security;
alter table public.gsc_ai_daily_facts enable row level security;

create policy gsc_ai_daily_snapshots_read on public.gsc_ai_daily_snapshots for select to authenticated
  using (organization_id in (select public.get_user_org_ids()));
create policy gsc_ai_daily_facts_read on public.gsc_ai_daily_facts for select to authenticated
  using (organization_id in (select public.get_user_org_ids()));

revoke all on public.gsc_ai_daily_snapshots, public.gsc_ai_daily_facts from public, anon, authenticated;
grant select on public.gsc_ai_daily_snapshots, public.gsc_ai_daily_facts to authenticated;
grant all on public.gsc_ai_daily_snapshots, public.gsc_ai_daily_facts to service_role;

create function public.replace_gsc_ai_day(
  p_organization_id uuid,
  p_client_id uuid,
  p_property text,
  p_date date,
  p_fetched_at timestamptz,
  p_facts jsonb
)
returns boolean
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
begin
  if p_date is null or p_date < date '2026-05-18'
    or p_date > (now() at time zone 'America/Los_Angeles')::date then
    raise exception 'AI Search dates must be between May 18, 2026 and today (Pacific)';
  end if;
  if p_fetched_at is null or jsonb_typeof(p_facts) is distinct from 'array' then
    raise exception 'Invalid AI Search batch';
  end if;
  perform 1 from public.clients where id = p_client_id and organization_id = p_organization_id;
  if not found then raise exception 'Client organization mismatch'; end if;
  perform 1 from public.client_integrations
  where client_id = p_client_id
    and organization_id = p_organization_id
    and service = 'gsc'
    and sync_status in ('active','error')
    and credentials->>'site_url' = p_property
  for update;
  if not found then raise exception 'GSC property changed; restart import'; end if;

  insert into public.gsc_ai_daily_snapshots as snapshot (organization_id, client_id, property, data_date, fetched_at)
  values (p_organization_id, p_client_id, p_property, p_date, p_fetched_at)
  on conflict (client_id, property, data_date) do update
    set fetched_at = excluded.fetched_at, organization_id = excluded.organization_id
    where snapshot.fetched_at <= excluded.fetched_at;
  if not found then return false; end if;

  delete from public.gsc_ai_daily_facts
  where client_id = p_client_id and property = p_property and data_date = p_date;

  insert into public.gsc_ai_daily_facts (organization_id, client_id, property, data_date, grain, page, clicks, impressions, fetched_at)
  select p_organization_id, p_client_id, p_property, p_date, x.grain, coalesce(x.page, ''), x.clicks, x.impressions, p_fetched_at
  from jsonb_to_recordset(p_facts) as x(grain text, page text, clicks bigint, impressions bigint);

  return true;
end;
$$;

revoke all on function public.replace_gsc_ai_day(uuid, uuid, text, date, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.replace_gsc_ai_day(uuid, uuid, text, date, timestamptz, jsonb) to service_role;

commit;

-- Rollback:
-- drop function public.replace_gsc_ai_day(uuid, uuid, text, date, timestamptz, jsonb);
-- drop table public.gsc_ai_daily_facts;
-- drop table public.gsc_ai_daily_snapshots;
