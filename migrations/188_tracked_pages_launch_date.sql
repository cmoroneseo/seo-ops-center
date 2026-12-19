-- Migration 188: Optional launch date on a tracked page.
--
-- A tracked URL can start Search Console measurement from this date when the
-- matching published deliverable does not yet have a ship date. Clearing the
-- column falls back to that deliverable date.

alter table public.client_tracked_pages
    add column if not exists launch_date date;

grant update on public.client_tracked_pages to service_role;
