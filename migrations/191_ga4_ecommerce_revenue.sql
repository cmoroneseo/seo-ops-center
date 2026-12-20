-- 191: Earned SEO purchases and revenue. Service-role sync, member reads.
-- The authoritative landing snapshot survives organic page replacement and
-- includes Shopping/AI-only pages. After publication, sync mirrors earned sales
-- onto existing organic rows for accepted days and clears stale amounts.
-- The composite foreign keys need a unique index covering both referenced columns.
create unique index if not exists clients_id_org_ga4_idx on public.clients (id, organization_id);

create table if not exists public.ga4_ecommerce_daily (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    client_id uuid not null,
    foreign key (client_id, organization_id) references public.clients(id, organization_id) on delete cascade,
    property text not null check (property ~ '^properties/[0-9]+$'),
    day date not null,
    channel_group text not null check (channel_group in ('organic_search','organic_shopping','ai_assistant')),
    purchases integer not null default 0 check (purchases >= 0),
    purchase_revenue numeric not null default 0 check (purchase_revenue >= 0 and purchase_revenue < 'Infinity'::numeric),
    sync_id uuid not null default gen_random_uuid(),
    primary key (client_id, day, channel_group)
);

create table if not exists public.ga4_ecommerce_items_daily (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    client_id uuid not null,
    foreign key (client_id, organization_id) references public.clients(id, organization_id) on delete cascade,
    property text not null check (property ~ '^properties/[0-9]+$'),
    day date not null,
    channel_group text not null check (channel_group in ('organic_search','organic_shopping','ai_assistant')),
    item_name text not null check (length(btrim(item_name)) > 0 and length(item_name) <= 500),
    items_purchased integer not null default 0 check (items_purchased >= 0),
    item_revenue numeric not null default 0 check (item_revenue >= 0 and item_revenue < 'Infinity'::numeric),
    sync_id uuid not null default gen_random_uuid(),
    primary key (client_id, day, channel_group, item_name)
);

create table if not exists public.ga4_ecommerce_landing_daily (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    client_id uuid not null,
    foreign key (client_id, organization_id) references public.clients(id, organization_id) on delete cascade,
    property text not null check (property ~ '^properties/[0-9]+$'),
    day date not null,
    landing_page_norm text not null check (length(landing_page_norm) between 1 and 2000),
    ecommerce_purchases integer not null default 0 check (ecommerce_purchases >= 0),
    purchase_revenue numeric not null default 0 check (purchase_revenue >= 0 and purchase_revenue < 'Infinity'::numeric),
    sync_id uuid not null default gen_random_uuid(),
    primary key (client_id, day, landing_page_norm)
);
create index if not exists ga4_ecommerce_landing_lookup_idx
    on public.ga4_ecommerce_landing_daily (client_id, landing_page_norm, day);

-- Best-effort mirror. Reports read the independent landing snapshot above.
alter table public.ga4_landing_page_days
    add column if not exists ecommerce_purchases integer not null default 0 check (ecommerce_purchases >= 0),
    add column if not exists purchase_revenue numeric not null default 0 check (purchase_revenue >= 0 and purchase_revenue < 'Infinity'::numeric);

alter table public.ga4_ecommerce_daily enable row level security;
alter table public.ga4_ecommerce_items_daily enable row level security;
alter table public.ga4_ecommerce_landing_daily enable row level security;

do $$
begin
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ga4_ecommerce_daily' and policyname = 'ga4_ecommerce_daily_read') then
        create policy ga4_ecommerce_daily_read on public.ga4_ecommerce_daily
            for select to authenticated using (organization_id in (select public.get_user_org_ids()));
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ga4_ecommerce_items_daily' and policyname = 'ga4_ecommerce_items_daily_read') then
        create policy ga4_ecommerce_items_daily_read on public.ga4_ecommerce_items_daily
            for select to authenticated using (organization_id in (select public.get_user_org_ids()));
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'ga4_ecommerce_landing_daily' and policyname = 'ga4_ecommerce_landing_daily_read') then
        create policy ga4_ecommerce_landing_daily_read on public.ga4_ecommerce_landing_daily
            for select to authenticated using (organization_id in (select public.get_user_org_ids()));
    end if;
end;
$$;

revoke all on public.ga4_ecommerce_daily, public.ga4_ecommerce_items_daily, public.ga4_ecommerce_landing_daily from anon, authenticated;
grant select on public.ga4_ecommerce_daily, public.ga4_ecommerce_items_daily, public.ga4_ecommerce_landing_daily to authenticated;
grant all on public.ga4_ecommerce_daily, public.ga4_ecommerce_items_daily, public.ga4_ecommerce_landing_daily to service_role;
