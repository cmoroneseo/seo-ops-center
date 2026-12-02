-- Migration 160: Finished-work logs and Basecamp comment links.
-- NOT APPLIED — needs Carlos's separate approval
begin;

do $$
begin
  if to_regclass('public.time_logs') is null then
    raise exception 'public.time_logs must exist before migration 160';
  end if;
  if exists (
    select 1 from pg_attribute
    where attrelid = 'public.time_logs'::regclass and not attisdropped
      and ((attname = 'bot_day_key' and atttypid <> 'text'::regtype)
        or (attname = 'basecamp_comment_id' and atttypid <> 'bigint'::regtype))
  ) then
    raise exception 'time_logs.bot_day_key must be text and basecamp_comment_id must be bigint';
  end if;
end;
$$;

alter table public.time_logs
  add column if not exists bot_day_key text,
  add column if not exists basecamp_comment_id bigint;

create unique index if not exists time_logs_bot_day_key_unique
  on public.time_logs (bot_day_key) where bot_day_key is not null;

create index if not exists bot_operations_pending_time_log_idx
  on public.bot_operations (time_log_id) where status = 'pending' and time_log_id is not null;

-- Signed-in staff can edit the ledger, while slot and provider IDs are server-managed.
create or replace function public.protect_bot_time_log_links() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
begin
  if auth.role() = 'service_role' or session_user in ('postgres', 'supabase_admin') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.bot_day_key is null and new.basecamp_comment_id is null then return new; end if;
  elsif new.bot_day_key is not distinct from old.bot_day_key
    and new.basecamp_comment_id is not distinct from old.basecamp_comment_id then
    return new;
  end if;
  raise exception 'time log links are server-controlled' using errcode = '42501';
end;
$$;

drop trigger if exists protect_bot_time_log_links on public.time_logs;
create trigger protect_bot_time_log_links
  before insert or update of bot_day_key, basecamp_comment_id on public.time_logs
  for each row execute function public.protect_bot_time_log_links();

-- One transaction for the ledger, stretch, and operation checkpoint. The
-- HTTP caller re-reads and retries when the expected ledger snapshot loses.
create or replace function public.write_bot_time_log(
  p_operation_id uuid, p_log jsonb, p_expected jsonb,
  p_started_at timestamptz, p_ended_at timestamptz
) returns jsonb
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  incoming public.time_logs := jsonb_populate_record(null::public.time_logs, p_log);
  prior public.time_logs%rowtype;
  saved public.time_logs%rowtype;
  op public.bot_operations%rowtype;
  seconds integer;
  notes text;
  discard_key boolean := false;
  merged boolean := false;
  checkpoint jsonb;
  violated_constraint text;
begin
  select * into strict op from public.bot_operations
    where id = p_operation_id and bot_key_id = incoming.bot_key_id
      and organization_id = incoming.organization_id for update;
  if op.status = 'completed' then
    return jsonb_build_object('status', 'replayed', 'httpStatus', op.http_status, 'body', op.response);
  end if;
  if op.response->>'status' = 'saved' then
    select * into saved from public.time_logs where id = op.time_log_id;
    checkpoint := jsonb_set(op.response, '{status}', '"recovered"');
    if saved.basecamp_entry_id is not null then
      checkpoint := jsonb_set(checkpoint, '{log,basecampEntryId}', to_jsonb(saved.basecamp_entry_id::text));
    end if;
    return checkpoint;
  end if;

  if p_expected->>'id' is not null then
    select * into prior from public.time_logs
      where id = (p_expected->>'id')::uuid and bot_day_key = incoming.bot_day_key
        and organization_id = incoming.organization_id
        and hours = (p_expected->>'hours')::numeric
        and elapsed_seconds = (p_expected->>'elapsed_seconds')::integer
      for update;
    if not found then return jsonb_build_object('status', 'retry'); end if;

    -- Another operation gets the first chance to sync this row to Basecamp.
    -- Its lease expires if the request stops before it can save its response.
    if exists (
      select 1 from public.bot_operations pending
      where pending.time_log_id = prior.id and pending.status = 'pending'
        and pending.id <> p_operation_id
        and pending.locked_at > clock_timestamp() - interval '60 seconds'
    ) then
      return jsonb_build_object('status', 'retry');
    end if;

    discard_key := prior.voided_at is not null or prior.import_status is not distinct from 'voided'
      or prior.status <> 'logged' or prior.date is distinct from incoming.date
      or prior.task_id is distinct from incoming.task_id
      or prior.client_id is distinct from incoming.client_id
      or prior.bot_key_id is distinct from incoming.bot_key_id
      or prior.user_id is distinct from incoming.user_id
      or exists (
        select 1 from public.timesheet_approval_entries e
        join public.timesheet_client_approvals a on a.id = e.approval_id
        where e.time_log_id = prior.id and a.organization_id = incoming.organization_id
          and a.status = 'approved'
      );
  end if;

  if prior.id is null or discard_key then
    begin
      if discard_key then
        update public.time_logs set bot_day_key = null
          where id = prior.id and bot_day_key = incoming.bot_day_key;
        if not found then return jsonb_build_object('status', 'retry'); end if;
      end if;
      insert into public.time_logs (
        organization_id, client_id, project_id, task_id, user_id, date,
        hours, elapsed_seconds, description, category, billable, counts_toward_budget,
        status, source, bot_key_id, bot_operation_id, bot_day_key
      ) values (
        incoming.organization_id, incoming.client_id, incoming.project_id, incoming.task_id,
        incoming.user_id, incoming.date, round(incoming.elapsed_seconds::numeric / 3600, 2),
        incoming.elapsed_seconds, incoming.description, incoming.category, incoming.billable,
        incoming.counts_toward_budget, 'logged', 'seo_pm', incoming.bot_key_id, p_operation_id,
        incoming.bot_day_key
      ) returning * into saved;
    exception when unique_violation then
      get stacked diagnostics violated_constraint = constraint_name;
      if violated_constraint <> 'time_logs_bot_day_key_unique' then raise; end if;
      return jsonb_build_object('status', 'retry');
    end;
  else
    if p_started_at is not null and exists (
      select 1 from public.time_log_segments s
      where s.time_log_id = prior.id and s.started_at < p_ended_at
        and (s.ended_at is null or s.ended_at > p_started_at)
    ) then
      return jsonb_build_object('status', 'overlap');
    end if;

    seconds := incoming.elapsed_seconds + case
      when round(prior.elapsed_seconds::numeric / 3600, 2) = prior.hours then prior.elapsed_seconds
      else round(prior.hours * 3600)::integer end;
    -- Preserve existing lines verbatim. Append each new line at its first appearance.
    select string_agg(line, E'\n' order by first_line) into notes
    from (
      select line, min(ordinality) as first_line
      from unnest(string_to_array(incoming.description, E'\n')) with ordinality as lines(line, ordinality)
      where not (line = any(string_to_array(coalesce(prior.description, ''), E'\n')))
      group by line
    ) new_lines;

    update public.time_logs set hours = round(seconds::numeric / 3600, 2), elapsed_seconds = seconds,
      description = coalesce(concat_ws(E'\n', nullif(prior.description, ''), notes), '')
      where id = prior.id and bot_day_key = incoming.bot_day_key
        and hours = prior.hours and elapsed_seconds = prior.elapsed_seconds
      returning * into saved;
    if not found then return jsonb_build_object('status', 'retry'); end if;
    merged := true;
  end if;

  if p_started_at is not null then
    insert into public.time_log_segments (time_log_id, organization_id, user_id, started_at, ended_at, note)
      values (saved.id, saved.organization_id, saved.user_id, p_started_at, p_ended_at, incoming.description);
  end if;

  checkpoint := jsonb_build_object('status', 'saved', 'merged', merged, 'log', jsonb_build_object(
    'id', saved.id, 'taskId', saved.task_id, 'clientId', saved.client_id, 'date', saved.date,
    'hours', saved.hours, 'minutes', round(saved.elapsed_seconds::numeric / 60), 'description', saved.description,
    'countsTowardBudget', saved.counts_toward_budget is distinct from false, 'billable', saved.billable is distinct from false,
    'status', saved.status, 'basecampEntryId', saved.basecamp_entry_id::text,
    'stretches', coalesce((
      select jsonb_agg(jsonb_build_object('startedAt', s.started_at, 'endedAt', s.ended_at, 'note', s.note)
        order by s.started_at, s.id)
      from public.time_log_segments s where s.time_log_id = saved.id and s.ended_at is not null
    ), '[]'::jsonb)
  ));
  update public.bot_operations set time_log_id = saved.id, task_id = saved.task_id,
    response = checkpoint, locked_at = clock_timestamp() where id = p_operation_id;
  return checkpoint;
end;
$$;

revoke all on function public.write_bot_time_log(uuid, jsonb, jsonb, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.write_bot_time_log(uuid, jsonb, jsonb, timestamptz, timestamptz)
  to service_role;

commit;
