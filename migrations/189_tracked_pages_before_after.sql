-- 189: before/after tracking fields for client_tracked_pages.
-- Apply migrations 187 and 188 before this file.
-- Idempotent: columns may already exist in production.

alter table public.client_tracked_pages
    add column if not exists tracking_mode text not null default 'launch';

alter table public.client_tracked_pages
    drop constraint if exists client_tracked_pages_tracking_mode_check;

alter table public.client_tracked_pages
    add constraint client_tracked_pages_tracking_mode_check
    check (tracking_mode in ('launch', 'optimization'));

alter table public.client_tracked_pages
    add column if not exists event_date date;

grant update on public.client_tracked_pages to service_role;
