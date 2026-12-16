begin;
create table public.owner_brand_profiles (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    client_id uuid not null references public.clients(id) on delete cascade,
    owner_id uuid not null references public.users(id) on delete cascade,
    revision integer not null check (revision > 0),
    entries jsonb not null check (jsonb_typeof(entries) = 'array'),
    primary key (organization_id, client_id, owner_id)
);
alter table public.owner_brand_profiles enable row level security;
revoke all on public.owner_brand_profiles from public, anon, authenticated, service_role;
grant select, insert, update on public.owner_brand_profiles to service_role;
commit;
