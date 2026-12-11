-- Migration 179: Private notes on finished bot time logs.
-- NOT APPLIED
begin;

alter table public.time_logs add column if not exists note text;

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
  added_note_lines text;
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
        hours, elapsed_seconds, description, note, category, billable, counts_toward_budget,
        status, source, bot_key_id, bot_operation_id, bot_day_key
      ) values (
        incoming.organization_id, incoming.client_id, incoming.project_id, incoming.task_id,
        incoming.user_id, incoming.date, round(incoming.elapsed_seconds::numeric / 3600, 2),
        incoming.elapsed_seconds, incoming.description, nullif(incoming.note, ''), incoming.category, incoming.billable,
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

    -- Apply the same line merge to the private note without changing segment notes.
    select string_agg(line, E'\n' order by first_line) into added_note_lines
    from (
      select line, min(ordinality) as first_line
      from unnest(string_to_array(incoming.note, E'\n')) with ordinality as lines(line, ordinality)
      where not (line = any(string_to_array(coalesce(prior.note, ''), E'\n')))
      group by line
    ) new_lines;

    update public.time_logs set hours = round(seconds::numeric / 3600, 2), elapsed_seconds = seconds,
      description = coalesce(concat_ws(E'\n', nullif(prior.description, ''), notes), ''),
      note = nullif(concat_ws(E'\n', nullif(prior.note, ''), added_note_lines), '')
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
    'note', saved.note,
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
