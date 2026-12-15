-- Private pilot. Only the owner-gated records endpoint may read or append.
begin;
create table public.owner_operations_records (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    owner_id uuid not null references public.users(id) on delete cascade,
    kind text not null check (kind in ('audit','checkin','event')),
    subject_id uuid not null,
    record_key text not null check (length(record_key) between 1 and 128),
    revision integer not null check (revision > 0),
    body jsonb not null check (jsonb_typeof(body) = 'object'),
    created_at timestamptz not null default now(),
    unique (organization_id,owner_id,kind,subject_id,record_key,revision)
);
alter table public.owner_operations_records enable row level security;
revoke all on public.owner_operations_records from public,anon,authenticated,service_role;
grant select,insert on public.owner_operations_records to service_role;
commit;
