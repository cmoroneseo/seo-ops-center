-- 177_deliverable_client_settings.sql
-- Additive. Apply only after Carlos approves this migration.

begin;

create table if not exists public.client_content_terms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  client_id uuid not null references public.clients(id),
  effective_from date not null,
  pieces_per_month smallint not null check (pieces_per_month >= 0),
  allowed_types text[] not null check (
    coalesce(array_ndims(allowed_types), 1) = 1
    and allowed_types <@ array['blog', 'service_page', 'product_page', 'about_page', 'faq', 'seo_optimization', 'other']
  ),
  source text not null check (source in ('app', 'seeded')),
  note text,
  set_by uuid references public.users(id),
  set_at timestamptz not null default now(),
  superseded_at timestamptz
);

create unique index if not exists client_content_terms_current_idx
  on public.client_content_terms (client_id, effective_from) where superseded_at is null;

create table if not exists public.client_deliverable_settings (
  client_id uuid primary key references public.clients(id),
  organization_id uuid not null references public.organizations(id),
  publisher text check (publisher in ('team', 'client')),
  publisher_assignee_id uuid references public.users(id),
  pace_from date,
  updated_by uuid references public.users(id),
  updated_at timestamptz not null default now()
);

do $$
begin
  if not exists (select 1 from pg_constraint where conrelid = 'public.client_deliverable_settings'::regclass
    and conname = 'client_deliverable_settings_team_assignee') then
    alter table public.client_deliverable_settings add constraint client_deliverable_settings_team_assignee
      check (publisher_assignee_id is null or publisher is not distinct from 'team');
  end if;
end;
$$;

create table if not exists public.client_deliverable_setting_changes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  client_id uuid not null references public.clients(id),
  field text not null check (field in ('publisher', 'publisher_assignee_id', 'pace_from')),
  old_value jsonb,
  new_value jsonb,
  actor_id uuid not null references public.users(id),
  created_at timestamptz not null default now()
);

create index if not exists client_deliverable_setting_changes_client_idx
  on public.client_deliverable_setting_changes (client_id, created_at);

create or replace function public.guard_deliverable_timeline_client()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if not exists (
    select 1 from public.clients where id = new.client_id and organization_id = new.organization_id
  ) then
    raise exception 'Deliverables timeline client does not belong to this organization' using errcode = '23514';
  end if;
  if tg_op = 'UPDATE' and (
    new.client_id is distinct from old.client_id or new.organization_id is distinct from old.organization_id
  ) then
    raise exception 'Deliverables timeline rows stay on their client' using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function public.guard_client_content_term_history()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'Content terms cannot be deleted' using errcode = '23514';
  end if;
  if (to_jsonb(new) - 'superseded_at') is distinct from (to_jsonb(old) - 'superseded_at')
    or (old.superseded_at is not null and new.superseded_at is distinct from old.superseded_at) then
    raise exception 'Content terms can only be superseded' using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function public.guard_deliverable_timeline_history()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  raise exception 'Deliverables timeline history is append-only' using errcode = '23514';
end;
$$;

create or replace function public.audit_client_deliverable_settings()
returns trigger
language plpgsql
set search_path = pg_catalog
as $$
begin
  insert into public.client_deliverable_setting_changes
    (organization_id, client_id, field, old_value, new_value, actor_id)
  select new.organization_id, new.client_id, field, old_value, new_value, new.updated_by
  from (values
    ('publisher', to_jsonb(old.publisher), to_jsonb(new.publisher)),
    ('publisher_assignee_id', to_jsonb(old.publisher_assignee_id), to_jsonb(new.publisher_assignee_id)),
    ('pace_from', to_jsonb(old.pace_from), to_jsonb(new.pace_from))
  ) as fields(field, old_value, new_value)
  where old_value is distinct from new_value;
  return new;
end;
$$;

drop trigger if exists client_content_terms_scope on public.client_content_terms;
create trigger client_content_terms_scope before insert on public.client_content_terms
  for each row execute function public.guard_deliverable_timeline_client();

drop trigger if exists client_content_terms_append_only on public.client_content_terms;
create trigger client_content_terms_append_only before update or delete on public.client_content_terms
  for each row execute function public.guard_client_content_term_history();

drop trigger if exists client_deliverable_settings_scope on public.client_deliverable_settings;
create trigger client_deliverable_settings_scope before insert or update on public.client_deliverable_settings
  for each row execute function public.guard_deliverable_timeline_client();

drop trigger if exists client_deliverable_settings_audit on public.client_deliverable_settings;
create trigger client_deliverable_settings_audit after insert or update on public.client_deliverable_settings
  for each row execute function public.audit_client_deliverable_settings();

drop trigger if exists client_deliverable_setting_changes_append_only on public.client_deliverable_setting_changes;
create trigger client_deliverable_setting_changes_append_only before update or delete on public.client_deliverable_setting_changes
  for each row execute function public.guard_deliverable_timeline_history();

alter table public.client_content_terms enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public'
    and tablename = 'client_content_terms' and policyname = 'client_content_terms_select') then
    create policy client_content_terms_select on public.client_content_terms for select to authenticated
      using (organization_id in (select public.get_user_org_ids()));
  end if;
end;
$$;
revoke all on table public.client_content_terms from public, anon, authenticated, service_role;
grant select on table public.client_content_terms to authenticated, service_role;

alter table public.client_deliverable_settings enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public'
    and tablename = 'client_deliverable_settings' and policyname = 'client_deliverable_settings_select') then
    create policy client_deliverable_settings_select on public.client_deliverable_settings for select to authenticated
      using (organization_id in (select public.get_user_org_ids()));
  end if;
end;
$$;
revoke all on table public.client_deliverable_settings from public, anon, authenticated, service_role;
grant select on table public.client_deliverable_settings to authenticated, service_role;

alter table public.client_deliverable_setting_changes enable row level security;
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'public'
    and tablename = 'client_deliverable_setting_changes' and policyname = 'client_deliverable_setting_changes_select') then
    create policy client_deliverable_setting_changes_select on public.client_deliverable_setting_changes for select to authenticated
      using (organization_id in (select public.get_user_org_ids()));
  end if;
end;
$$;
revoke all on table public.client_deliverable_setting_changes from public, anon, authenticated, service_role;
grant select on table public.client_deliverable_setting_changes to authenticated, service_role;

revoke all on function public.guard_deliverable_timeline_client(),
  public.guard_client_content_term_history(), public.guard_deliverable_timeline_history(),
  public.audit_client_deliverable_settings() from public, anon, authenticated, service_role;

commit;
