-- 167_client_setup_progress.sql
-- Additive. NOT applied to prod. Owner applies only after Carlos approves.
-- Roll this migration back before 166, which supplies the updated_at trigger function.

begin;

create table public.client_setup_progress (
  client_id uuid primary key references public.clients(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  skipped_steps text[] not null default '{}',
  dismissed_at timestamptz,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint client_setup_progress_step_ids check (
    coalesce(array_ndims(skipped_steps), 1) = 1
    and skipped_steps <@ array['business-profile', 'connect-tracking', 'keywords-competitors', 'team-workspace', 'turn-on-tools']
  )
);

create trigger client_setup_progress_scope
  before insert or update on public.client_setup_progress
  for each row execute function public.guard_keyword_tracking_scope();

create trigger client_setup_progress_touch_updated_at
  before update on public.client_setup_progress
  for each row execute function public.touch_guided_setup_updated_at();

alter table public.client_setup_progress enable row level security;

create policy client_setup_progress_auth on public.client_setup_progress
  for all to authenticated
  using (organization_id in (select public.get_user_org_ids()))
  with check (organization_id in (select public.get_user_org_ids()));

revoke all on public.client_setup_progress from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.client_setup_progress to authenticated, service_role;

-- Apply each action to the current row so concurrent skips and dismissals compose.
create function public.update_client_setup_progress(
  p_client_id uuid, p_organization_id uuid, p_action text, p_step text
)
returns table (skipped_steps text[], dismissed_at timestamptz)
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  if p_action is null or p_action not in ('skip', 'unskip', 'dismiss')
    or (p_action in ('skip', 'unskip') and p_step is null)
  then
    raise exception 'Invalid guided setup action' using errcode = '22023';
  end if;

  return query
  insert into public.client_setup_progress as progress (client_id, organization_id, skipped_steps, dismissed_at)
    values (
      p_client_id, p_organization_id,
      case when p_action = 'skip' then array[p_step] else '{}'::text[] end,
      case when p_action = 'dismiss' then now() end
    )
  on conflict (client_id) do update set
    skipped_steps = case
      when p_action = 'unskip' then array_remove(progress.skipped_steps, p_step)
      when p_action = 'skip' and not (p_step = any(progress.skipped_steps)) then array_append(progress.skipped_steps, p_step)
      else progress.skipped_steps
    end,
    dismissed_at = coalesce(progress.dismissed_at, excluded.dismissed_at)
  where progress.organization_id = excluded.organization_id
  returning progress.skipped_steps, progress.dismissed_at;
end;
$$;

revoke all on function public.update_client_setup_progress(uuid, uuid, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.update_client_setup_progress(uuid, uuid, text, text) to service_role;

commit;

-- Rollback:
-- drop function public.update_client_setup_progress(uuid, uuid, text, text);
-- drop table public.client_setup_progress;
