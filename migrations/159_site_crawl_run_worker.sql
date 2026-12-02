-- Adds an expiring worker lease and heartbeat to existing crawl runs.
-- Existing RLS stays enabled. Only service_role can execute the lease RPCs.
-- Rollback (after reverting app code):
-- drop function if exists public.claim_site_crawl_run_worker(uuid, uuid, boolean);
-- drop function if exists public.release_site_crawl_run_worker(uuid, uuid);
-- alter table public.site_crawl_runs drop column if exists worker_token,
--   drop column if exists worker_lease_expires_at, drop column if exists last_progress_at;

begin;

alter table public.site_crawl_runs
  add column if not exists worker_token uuid,
  add column if not exists worker_lease_expires_at timestamptz,
  add column if not exists last_progress_at timestamptz;

create or replace function public.claim_site_crawl_run_worker(p_run_id uuid, p_token uuid, p_renew boolean default false)
returns boolean
language sql security invoker set search_path = pg_catalog, public as $$
  with claimed as (
    update public.site_crawl_runs
    set worker_token = p_token,
        worker_lease_expires_at = statement_timestamp() + interval '90 seconds',
        last_progress_at = statement_timestamp()
    where id = p_run_id
      and p_token is not null
      and status in ('queued', 'running', 'paused')
      and case when p_renew then worker_token = p_token and worker_lease_expires_at > statement_timestamp()
               else worker_lease_expires_at is null or worker_lease_expires_at <= statement_timestamp()
          end
    returning id
  )
  select exists (select 1 from claimed);
$$;

create or replace function public.release_site_crawl_run_worker(p_run_id uuid, p_token uuid)
returns void
language sql security invoker set search_path = pg_catalog, public as $$
  update public.site_crawl_runs
  set worker_token = null, worker_lease_expires_at = null
  where id = p_run_id and worker_token = p_token;
$$;

revoke all on function public.claim_site_crawl_run_worker(uuid, uuid, boolean),
  public.release_site_crawl_run_worker(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_site_crawl_run_worker(uuid, uuid, boolean),
  public.release_site_crawl_run_worker(uuid, uuid) to service_role;

commit;
