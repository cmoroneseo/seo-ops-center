-- 190: WhatConverts. One agency profile cannot feed two clients.
create table if not exists public.client_whatconverts_profiles (
    client_id uuid primary key references public.clients(id) on delete cascade,
    organization_id uuid not null references public.organizations(id),
    account_id bigint not null check (account_id > 0),
    profile_id bigint not null unique check (profile_id > 0),
    host_aliases text[] not null default '{}',
    sync_status text not null default 'never_synced'
        check (sync_status in ('never_synced', 'ok', 'invalid_profile_410', 'error')),
    last_synced_at timestamptz,
    last_error text,
    -- Merged UTC intervals of successful pulls, including empty windows.
    synced_ranges jsonb not null default '[]' check (jsonb_typeof(synced_ranges) = 'array'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
);

-- Only attribution and conversion metadata. tracking_number belongs to the business.
create table if not exists public.whatconverts_leads (
    lead_id bigint primary key,
    organization_id uuid not null references public.organizations(id),
    client_id uuid not null references public.clients(id) on delete cascade,
    profile_id bigint not null,
    date_created timestamptz not null,
    lead_date_pt date not null,
    lead_type text not null check (lead_type in ('Phone Call', 'Web Form', 'Text Message')),
    lead_status text,
    call_duration_seconds integer,
    answer_status text,
    is_qualified_call boolean not null default false,
    landing_host text,
    landing_path text,
    page_key text,
    lead_source text,
    lead_medium text,
    lead_campaign text,
    channel_bucket text not null check (channel_bucket in ('organic', 'gbp', 'ai', 'paid', 'direct', 'referral', 'other')),
    tracking_number text,
    phone_name text,
    has_gclid boolean not null default false,
    has_fbclid boolean not null default false,
    spam boolean not null default false,
    duplicate boolean not null default false,
    synced_at timestamptz not null default now()
);

create index if not exists whatconverts_leads_client_date_idx
    on public.whatconverts_leads (client_id, lead_date_pt);
create index if not exists whatconverts_leads_page_date_idx
    on public.whatconverts_leads (client_id, page_key, lead_date_pt);
create index if not exists whatconverts_leads_org_client_idx
    on public.whatconverts_leads (organization_id, client_id);

-- As with tracked pages, access goes through the authorized server API.
alter table public.client_whatconverts_profiles enable row level security;
alter table public.whatconverts_leads enable row level security;
revoke all on public.client_whatconverts_profiles from public, anon, authenticated;
revoke all on public.whatconverts_leads from public, anon, authenticated;
grant select, insert, update, delete on public.client_whatconverts_profiles to service_role;
grant select, insert, update, delete on public.whatconverts_leads to service_role;
