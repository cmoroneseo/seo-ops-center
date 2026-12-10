-- 166_client_keywords.sql
-- Additive. NOT applied to prod. Owner applies only after Carlos approves.
-- Depends on the keyword tracking normalizer and scope guard from migration 115.

begin;

create table public.client_keywords (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  keyword text not null,
  normalized_key text generated always as (public.normalize_tracker_query(keyword)) stored,
  intent text check (intent in ('informational', 'commercial', 'transactional', 'navigational', 'local')),
  service text check (char_length(service) between 1 and 160 and service !~ '^[[:space:]]|[[:space:]]$'),
  location text check (char_length(location) between 1 and 160 and location !~ '^[[:space:]]|[[:space:]]$'),
  priority smallint check (priority between 1 and 5),
  source text not null check (source in ('manual', 'gsc', 'suggested', 'backfill', 'import')),
  active boolean not null default true,
  tags text[] not null default '{}' check (cardinality(tags) <= 20),
  created_by uuid references public.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_keywords_keyword_length check (char_length(normalized_key) between 1 and 500),
  unique (client_id, normalized_key)
);

comment on column public.client_keywords.id is 'Target of the future page_playbooks.target_keyword_id.';
comment on column public.client_keywords.organization_id is 'Organization scope shared with page_playbooks.organization_id.';
comment on column public.client_keywords.client_id is 'Client scope shared with page_playbooks.client_id and the playbook uniqueness rule.';
comment on column public.client_keywords.keyword is 'Target query text resolved from page_playbooks.target_keyword_id.';
comment on column public.client_keywords.normalized_key is 'Normalized target query key for deduplicating client_keywords.keyword per client.';
comment on column public.client_keywords.intent is 'Search intent of the target query, used to select the page intent.';
comment on column public.client_keywords.service is 'SlotDef.binding client_keywords.service and page_playbooks.service.';
comment on column public.client_keywords.location is 'SlotDef.binding client_keywords.location and page_playbooks.location. City or service area as written.';
comment on column public.client_keywords.priority is 'Target query priority for planning playbooks. 1 is highest.';
comment on column public.client_keywords.source is 'Target keyword provenance. SlotDef.source describes how a slot is filled.';
comment on column public.client_keywords.active is 'Whether the target keyword is available for new playbooks.';
comment on column public.client_keywords.tags is 'Labels on the target keyword for grouping and filtering.';
comment on column public.client_keywords.created_by is 'User attribution for the target keyword.';
comment on column public.client_keywords.created_at is 'Creation timestamp for the target keyword.';
comment on column public.client_keywords.updated_at is 'Last update timestamp for the target keyword.';

create index client_keywords_active_org_client_idx
  on public.client_keywords (organization_id, client_id) where active;

create function public.touch_guided_setup_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger client_keywords_scope
  before insert or update on public.client_keywords
  for each row execute function public.guard_keyword_tracking_scope();

create trigger client_keywords_touch_updated_at
  before update on public.client_keywords
  for each row execute function public.touch_guided_setup_updated_at();

alter table public.client_keywords enable row level security;

create policy client_keywords_auth on public.client_keywords
  for all to authenticated
  using (organization_id in (select public.get_user_org_ids()))
  with check (organization_id in (select public.get_user_org_ids()));

revoke all on public.client_keywords from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.client_keywords to authenticated, service_role;

commit;

-- Rollback:
-- drop table public.client_keywords;
-- drop function public.touch_guided_setup_updated_at();
