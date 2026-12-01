-- Add nullable HTML extraction evidence to crawl snapshots.
-- Existing row-level security policies on site_page_snapshots still apply.
-- Rollback: drop the six columns added below from public.site_page_snapshots.

alter table public.site_page_snapshots
  add column if not exists meta_description_length integer null check (meta_description_length >= 0),
  add column if not exists h2s text[] null,
  add column if not exists h3s text[] null,
  add column if not exists x_robots_directives text[] null,
  add column if not exists image_count integer null check (image_count >= 0),
  add column if not exists images_missing_alt integer null check (images_missing_alt >= 0);
