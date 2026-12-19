-- 188: before/after tracking fields for client_tracked_pages.
-- Apply migration 187 before this file. Additive only: new columns and an
-- service_role needs permission to edit tracking mode and event date.

alter table public.client_tracked_pages
    add column if not exists tracking_mode text not null default 'launch'
    check (tracking_mode in ('launch', 'optimization'));

alter table public.client_tracked_pages
    add column if not exists event_date date;

grant update on public.client_tracked_pages to service_role;
