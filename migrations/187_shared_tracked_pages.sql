create table public.client_tracked_pages (
    client_id uuid not null references public.clients(id) on delete cascade,
    page_key text not null,
    title text not null,
    page_type text not null,
    primary key (client_id, page_key)
);
alter table public.client_tracked_pages enable row level security;
-- The API authorizes the client and member role before using the service role.
revoke all on public.client_tracked_pages from public, anon, authenticated;
grant select, insert, delete on public.client_tracked_pages to service_role;

insert into public.client_tracked_pages (client_id, page_key, title, page_type)
select c.id, 'luxurioushvacinc.com/our-services/' || p.slug, p.title, 'Service page'
from public.clients c cross join (values ('heating','Heating'),('air-conditioning','Air Conditioning')) p(slug,title)
where lower(trim(c.domain)) ~ '^(https?://)?(www\.)?luxurioushvacinc\.com/?$'
on conflict do nothing;

create table public.client_tracked_page_views (
    client_id uuid not null references public.clients(id) on delete cascade,
    name text not null check (char_length(name) between 1 and 80),
    page_keys text[] not null default '{}',
    page_type text,
    primary key (client_id, name)
);
alter table public.client_tracked_page_views enable row level security;
revoke all on public.client_tracked_page_views from public, anon, authenticated;
grant select, insert, update, delete on public.client_tracked_page_views to service_role;
insert into public.client_tracked_page_views(client_id,name,page_keys)
select client_id,'Website launch',array_agg(page_key order by title)
from public.client_tracked_pages group by client_id on conflict do nothing;
