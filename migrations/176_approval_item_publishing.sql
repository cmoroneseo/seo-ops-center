begin;

alter table public.approval_items
  add column publish_status text check (publish_status in ('scheduled', 'published', 'on_hold')),
  add column scheduled_on date,
  add column scheduled_time time,
  add column hold_reason text,
  add column internal_approved_by text check (char_length(internal_approved_by) between 1 and 120),
  add column internal_approved_at timestamptz,
  add column internal_approved_version_id uuid references public.approval_item_versions(id),
  add constraint approval_items_scheduled_time_check check (scheduled_time is null or scheduled_on is not null),
  add constraint approval_items_publish_state_check check (
    case publish_status
      when 'scheduled' then scheduled_on is not null and scheduled_time is not null
      when 'published' then scheduled_on is not null
      when 'on_hold' then scheduled_on is null and scheduled_time is null
      else true
    end
  ),
  add constraint approval_items_hold_reason_check check (
    hold_reason is null or (publish_status is not distinct from 'on_hold' and char_length(hold_reason) <= 500)
  ),
  add constraint approval_items_internal_approval_check check (
    num_nonnulls(internal_approved_by, internal_approved_at, internal_approved_version_id) in (0, 3)
  );

comment on column public.approval_items.scheduled_on is 'Pacific wall-clock date (America/Los_Angeles).';
comment on column public.approval_items.scheduled_time is 'Pacific wall-clock time (America/Los_Angeles).';

create table public.approval_item_changes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  request_id uuid not null references public.approval_requests(id) on delete cascade,
  item_id uuid not null references public.approval_items(id) on delete cascade,
  field text not null check (field in ('publish_status', 'scheduled_on', 'scheduled_time', 'hold_reason', 'internal_approval')),
  old_value jsonb,
  new_value jsonb,
  actor_id uuid,
  bot_key_id uuid references public.bot_api_keys(id),
  approver_name text,
  created_at timestamptz not null default now()
);

create index approval_item_changes_item_idx on public.approval_item_changes (item_id, created_at);
alter table public.approval_item_changes enable row level security;
create policy approval_item_changes_select on public.approval_item_changes for select to authenticated
  using (organization_id in (select public.get_user_org_ids()));
revoke all on table public.approval_item_changes from public, anon, authenticated, service_role;
grant select on table public.approval_item_changes to authenticated, service_role;

create or replace function public.bot_update_approval_items(
  p_organization_id uuid,
  p_request_id uuid,
  p_actor_id uuid,
  p_bot_key_id uuid,
  p_approval jsonb,
  p_items jsonb,
  p_now timestamptz default now()
)
returns jsonb
language plpgsql
security definer
set search_path = public
set timezone = 'UTC'
as $fn$
declare
  v_invalid constant jsonb := '{"ok":false,"code":"invalid_request"}';
  v_input jsonb;
  v_item public.approval_items%rowtype;
  v_item_id uuid;
  v_position integer;
  v_version integer;
  v_current_version integer;
  v_item_ids uuid[] := '{}';
  v_index integer;
  v_status text;
  v_scheduled_on date;
  v_scheduled_time time;
  v_hold_reason text;
  v_approver text;
  v_approved_at timestamptz;
  v_approval_by text;
  v_approval_at timestamptz;
  v_approval_version_id uuid;
  v_old_approval jsonb;
  v_new_approval jsonb;
  v_changes jsonb;
  v_items jsonb := '[]';
  v_changed integer := 0;
begin
  -- Use the same lock order as approval mutations: request, then its items.
  perform 1 from public.approval_requests
  where id = p_request_id and organization_id = p_organization_id and archived_at is null
  for update;
  if not found then
    return '{"ok":false,"code":"not_found"}';
  end if;

  if jsonb_typeof(p_items) is distinct from 'array'
    or p_actor_id is null or p_bot_key_id is null or p_now is null then
    return v_invalid;
  end if;
  if jsonb_array_length(p_items) not between 1 and 50 then
    return v_invalid;
  end if;

  if coalesce(jsonb_typeof(p_approval), 'null') <> 'null' then
    if jsonb_typeof(p_approval) <> 'object'
      or jsonb_typeof(p_approval->'approvedBy') is distinct from 'string'
      or coalesce(jsonb_typeof(p_approval->'approvedAt'), 'null') not in ('null', 'string') then
      return v_invalid;
    end if;
    v_approver := btrim(p_approval->>'approvedBy');
    if char_length(v_approver) not between 1 and 120 then
      return v_invalid;
    end if;
    begin
      v_approved_at := coalesce((p_approval->>'approvedAt')::timestamptz, p_now);
      if not isfinite(v_approved_at) then
        return v_invalid;
      end if;
    exception when data_exception then
      return v_invalid;
    end;
  end if;

  perform 1 from public.approval_items
  where request_id = p_request_id and organization_id = p_organization_id
  order by id
  for update;

  -- Resolve every selector and validate the full batch before making any writes.
  for v_input in select value from jsonb_array_elements(p_items)
  loop
    if jsonb_typeof(v_input) <> 'object'
      or (v_input ? 'itemId') = (v_input ? 'position')
      or jsonb_typeof(v_input->'version') is distinct from 'number'
      or coalesce(jsonb_typeof(v_input->'scheduledOn'), 'null') not in ('null', 'string')
      or coalesce(jsonb_typeof(v_input->'scheduledTime'), 'null') not in ('null', 'string')
      or coalesce(jsonb_typeof(v_input->'holdReason'), 'null') not in ('null', 'string') then
      return v_invalid;
    end if;

    v_status := v_input->>'status';
    v_hold_reason := v_input->>'holdReason';
    if v_status is null or v_status not in ('scheduled', 'published', 'on_hold')
      or (v_input->>'scheduledOn' is not null and v_input->>'scheduledOn' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
      or (v_input->>'scheduledTime' is not null and v_input->>'scheduledTime' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
      or (v_hold_reason is not null and (v_status <> 'on_hold' or char_length(v_hold_reason) > 500)) then
      return v_invalid;
    end if;

    v_item_id := null;
    v_position := null;
    begin
      v_version := (v_input->>'version')::numeric::integer;
      if v_version < 1 or (v_input->>'version')::numeric <> v_version then
        return v_invalid;
      end if;
      if v_input ? 'itemId' then
        if jsonb_typeof(v_input->'itemId') is distinct from 'string' then
          return v_invalid;
        end if;
        v_item_id := (v_input->>'itemId')::uuid;
      else
        if jsonb_typeof(v_input->'position') is distinct from 'number' then
          return v_invalid;
        end if;
        v_position := (v_input->>'position')::numeric::integer;
        if v_position < 1 or (v_input->>'position')::numeric <> v_position then
          return v_invalid;
        end if;
      end if;
      v_scheduled_on := (v_input->>'scheduledOn')::date;
      v_scheduled_time := (v_input->>'scheduledTime')::time;
    exception when data_exception then
      return v_invalid;
    end;

    if (v_status = 'on_hold' and (v_scheduled_on is not null or v_scheduled_time is not null))
      or (v_status in ('scheduled', 'published') and v_scheduled_on is null)
      or (v_status = 'scheduled' and v_scheduled_time is null) then
      return v_invalid;
    end if;

    select * into v_item from public.approval_items
    where request_id = p_request_id and organization_id = p_organization_id
      and (id = v_item_id or position = v_position);
    if not found then
      return jsonb_build_object('ok', false, 'code', 'item_not_found')
        || case when v_item_id is not null then jsonb_build_object('itemId', v_item_id)
                else jsonb_build_object('position', v_position) end;
    end if;
    if v_item.item_type = 'mockup' or v_item.id = any(v_item_ids) then
      return v_invalid;
    end if;

    select version_no into v_current_version from public.approval_item_versions
    where id = v_item.current_version_id and item_id = v_item.id;
    if v_current_version is distinct from v_version then
      return jsonb_build_object('ok', false, 'code', 'version_mismatch', 'expected', v_current_version, 'actual', v_version);
    end if;
    v_item_ids := array_append(v_item_ids, v_item.id);
  end loop;

  for v_index in 1..cardinality(v_item_ids)
  loop
    v_input := p_items->(v_index - 1);
    select * into strict v_item from public.approval_items where id = v_item_ids[v_index];
    v_status := v_input->>'status';
    v_scheduled_on := (v_input->>'scheduledOn')::date;
    v_scheduled_time := (v_input->>'scheduledTime')::time;
    v_hold_reason := v_input->>'holdReason';

    v_approval_by := v_item.internal_approved_by;
    v_approval_at := v_item.internal_approved_at;
    v_approval_version_id := v_item.internal_approved_version_id;
    if v_approver is not null and (v_approver is distinct from v_approval_by
      or v_item.current_version_id is distinct from v_approval_version_id) then
      v_approval_by := v_approver;
      v_approval_at := v_approved_at;
      v_approval_version_id := v_item.current_version_id;
    end if;
    v_old_approval := case when v_item.internal_approved_by is not null then
      jsonb_build_object('by', v_item.internal_approved_by, 'at', v_item.internal_approved_at,
                         'versionId', v_item.internal_approved_version_id) end;
    v_new_approval := case when v_approval_by is not null then
      jsonb_build_object('by', v_approval_by, 'at', v_approval_at, 'versionId', v_approval_version_id) end;

    with changes as (
      insert into public.approval_item_changes (
        organization_id, request_id, item_id, field, old_value, new_value,
        actor_id, bot_key_id, approver_name, created_at
      )
      select p_organization_id, p_request_id, v_item.id, field, old_value, new_value,
             p_actor_id, p_bot_key_id, v_approver, p_now
      from (values
        ('publish_status', to_jsonb(v_item.publish_status), to_jsonb(v_status)),
        ('scheduled_on', to_jsonb(v_item.scheduled_on), to_jsonb(v_scheduled_on)),
        ('scheduled_time', to_jsonb(v_item.scheduled_time), to_jsonb(v_scheduled_time)),
        ('hold_reason', to_jsonb(v_item.hold_reason), to_jsonb(v_hold_reason)),
        ('internal_approval', v_old_approval, v_new_approval)
      ) as fields(field, old_value, new_value)
      where old_value is distinct from new_value
      returning field, old_value, new_value
    )
    select coalesce(jsonb_agg(jsonb_build_object('field', field, 'old', old_value, 'new', new_value) order by field), '[]')
    into v_changes from changes;

    if v_changes <> '[]'::jsonb then
      update public.approval_items set
        publish_status = v_status,
        scheduled_on = v_scheduled_on,
        scheduled_time = v_scheduled_time,
        hold_reason = v_hold_reason,
        internal_approved_by = v_approval_by,
        internal_approved_at = v_approval_at,
        internal_approved_version_id = v_approval_version_id
      where id = v_item.id;
      v_changed := v_changed + jsonb_array_length(v_changes);
    end if;

    v_items := v_items || jsonb_build_array(jsonb_build_object(
      'itemId', v_item.id,
      'position', v_item.position,
      'version', (v_input->>'version')::numeric::integer,
      'status', v_status,
      'scheduledOn', v_scheduled_on,
      'scheduledTime', to_char(v_scheduled_on + v_scheduled_time, 'HH24:MI'),
      'scheduledAt', to_char(
        (v_scheduled_on + coalesce(v_scheduled_time, '00:00'::time)) at time zone 'America/Los_Angeles',
        'YYYY-MM-DD"T"HH24:MI:SS"Z"'
      ),
      'holdReason', v_hold_reason,
      'internalApproval', v_new_approval,
      'changes', v_changes
    ));
  end loop;

  return jsonb_build_object(
    'ok', true, 'requestId', p_request_id, 'changed', v_changed, 'unchanged', v_changed = 0, 'items', v_items
  );
end;
$fn$;

revoke all on function public.bot_update_approval_items(uuid, uuid, uuid, uuid, jsonb, jsonb, timestamptz)
  from public, anon, authenticated;
grant execute on function public.bot_update_approval_items(uuid, uuid, uuid, uuid, jsonb, jsonb, timestamptz)
  to service_role;

commit;
