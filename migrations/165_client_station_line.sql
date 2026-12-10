-- Migration 165: Per-client station state and transition history.
begin;

-- Keep this order in sync with lib/stations/line.ts.
create function public.client_station_position(p_station text)
returns integer
language sql immutable security invoker
set search_path = pg_catalog
as $$
  select array_position(array[
    'intake_build_sheet', 'onboarding', 'research', 'strategy_build',
    'execute_test', 'measure', 'review_renew'
  ], p_station)
$$;

-- Match String.trim() for the note and blocker rules, including Unicode whitespace.
create function public.client_station_trim(p_text text)
returns text
language sql immutable security invoker
set search_path = pg_catalog
as $$
  select btrim(p_text, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
$$;

revoke all on function public.client_station_position(text), public.client_station_trim(text)
  from public, anon, authenticated, service_role;

create table public.client_station_state (
  client_id uuid primary key references public.clients(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  station text check (station is null or public.client_station_position(station) is not null),
  owner text,
  due_date date,
  entered_at timestamptz,
  blocker_type text check (blocker_type in ('us', 'client', 'access', 'tracking')),
  blocker_text text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint client_station_state_blocker_pair check (
    (blocker_type is null and blocker_text is null)
    or (blocker_type is not null and blocker_text is not null and public.client_station_trim(blocker_text) <> '')
  )
);

create table public.client_station_transitions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  from_station text check (from_station is null or public.client_station_position(from_station) is not null),
  to_station text not null check (public.client_station_position(to_station) is not null),
  actor text not null check (public.client_station_trim(actor) <> ''),
  note text,
  gate_warnings jsonb not null default '[]'::jsonb check (jsonb_typeof(gate_warnings) = 'array'),
  created_at timestamptz not null default now()
);

create index client_station_transitions_recent
  on public.client_station_transitions (client_id, created_at desc);

alter table public.client_station_state enable row level security;
alter table public.client_station_transitions enable row level security;

create policy client_station_state_read on public.client_station_state for select to authenticated
  using (organization_id in (select public.get_user_org_ids()) and exists (
    select 1 from public.clients c where c.id = client_station_state.client_id
      and c.organization_id = client_station_state.organization_id
  ));

create policy client_station_transitions_read on public.client_station_transitions for select to authenticated
  using (organization_id in (select public.get_user_org_ids()) and exists (
    select 1 from public.clients c where c.id = client_station_transitions.client_id
      and c.organization_id = client_station_transitions.organization_id
  ));

revoke all on public.client_station_state, public.client_station_transitions
  from public, anon, authenticated, service_role;
grant select on public.client_station_state, public.client_station_transitions to authenticated, service_role;

create function public.move_client_station(
  p_organization_id uuid,
  p_client_id uuid,
  p_to_station text,
  p_actor text,
  p_note text default null,
  p_gate_warnings jsonb default '[]'::jsonb,
  -- Empty means no precondition. SQL NULL explicitly expects an unplaced client.
  p_expected_from_station text default '',
  p_owner text default null,
  p_due_date date default null
)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  v_state public.client_station_state;
  v_transition public.client_station_transitions;
  v_from text;
  v_to_position integer := public.client_station_position(p_to_station);
  v_note text := nullif(public.client_station_trim(p_note), '');
  v_moved_at timestamptz;
begin
  -- Hold the canonical client scope stable while writing station records.
  perform 1 from public.clients
    where id = p_client_id and organization_id = p_organization_id for share;
  if not found then
    raise exception using errcode = 'P0001', message = 'client_scope_mismatch';
  end if;
  if v_to_position is null then
    raise exception using errcode = 'P0001', message = 'unknown_station';
  end if;

  insert into public.client_station_state (client_id, organization_id)
    values (p_client_id, p_organization_id) on conflict (client_id) do nothing;

  select * into v_state from public.client_station_state
    where client_id = p_client_id and organization_id = p_organization_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'client_scope_mismatch';
  end if;

  v_from := v_state.station;
  if p_expected_from_station is distinct from '' and v_from is distinct from p_expected_from_station then
    raise exception using errcode = 'P0001', message = 'station_changed';
  end if;
  if v_from = p_to_station then
    raise exception using errcode = 'P0001', message = 'same_station';
  end if;
  if v_to_position - public.client_station_position(v_from) > 1 and v_note is null then
    raise exception using errcode = 'P0001', message = 'forward_skip_requires_note';
  end if;

  v_moved_at := clock_timestamp();
  update public.client_station_state
    set station = p_to_station, entered_at = v_moved_at, updated_at = v_moved_at,
        owner = coalesce(p_owner, owner), due_date = coalesce(p_due_date, due_date)
    where client_id = p_client_id and organization_id = p_organization_id
    returning * into v_state;

  insert into public.client_station_transitions
    (organization_id, client_id, from_station, to_station, actor, note, gate_warnings, created_at)
    values (p_organization_id, p_client_id, v_from, p_to_station, p_actor, v_note, p_gate_warnings, v_moved_at)
    returning * into v_transition;

  return jsonb_build_object('state', to_jsonb(v_state), 'transition', to_jsonb(v_transition));
end;
$$;

create function public.update_client_station_details(p_organization_id uuid, p_client_id uuid, p_patch jsonb)
returns jsonb
language plpgsql security definer
set search_path = pg_catalog
as $$
declare
  v_state public.client_station_state;
begin
  perform 1 from public.clients
    where id = p_client_id and organization_id = p_organization_id for share;
  if not found then
    raise exception using errcode = 'P0001', message = 'client_scope_mismatch';
  end if;

  if (p_patch ? 'blocker_type') <> (p_patch ? 'blocker_text') then
    raise exception using errcode = 'P0001', message = 'invalid_blocker';
  end if;

  insert into public.client_station_state as state
    (client_id, organization_id, owner, due_date, blocker_type, blocker_text)
    values (p_client_id, p_organization_id, p_patch->>'owner', (p_patch->>'due_date')::date,
            p_patch->>'blocker_type', p_patch->>'blocker_text')
    on conflict (client_id) do update set
      owner = case when p_patch ? 'owner' then excluded.owner else state.owner end,
      due_date = case when p_patch ? 'due_date' then excluded.due_date else state.due_date end,
      blocker_type = case when p_patch ? 'blocker_type' then excluded.blocker_type else state.blocker_type end,
      blocker_text = case when p_patch ? 'blocker_text' then excluded.blocker_text else state.blocker_text end,
      updated_at = clock_timestamp()
    where state.organization_id = p_organization_id
    returning * into v_state;
  if not found then
    raise exception using errcode = 'P0001', message = 'client_scope_mismatch';
  end if;
  return to_jsonb(v_state);
end;
$$;

revoke all on function public.move_client_station(uuid, uuid, text, text, text, jsonb, text, text, date)
  from public, anon, authenticated, service_role;
revoke all on function public.update_client_station_details(uuid, uuid, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.move_client_station(uuid, uuid, text, text, text, jsonb, text, text, date),
  public.update_client_station_details(uuid, uuid, jsonb) to service_role;

-- The pilot starts TBD. The seed is safe in environments without Floor Co.
insert into public.client_station_state (client_id, organization_id)
  select id, organization_id from public.clients where lower(name) = 'floor co design usa'
  on conflict (client_id) do nothing;

commit;

-- Rollback:
-- drop function public.update_client_station_details(uuid, uuid, jsonb);
-- drop function public.move_client_station(uuid, uuid, text, text, text, jsonb, text, text, date);
-- drop table public.client_station_transitions;
-- drop table public.client_station_state;
-- drop function public.client_station_trim(text);
-- drop function public.client_station_position(text);
