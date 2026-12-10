# Guided Setup auto-tick

For clients on the Guided Setup allowlist, loading Guided Setup or successfully saving Google configuration reconciles marketing plan to-dos with the client's connection status. An item with the `access.analytics` template key or the exact title “Connect GA4 and Search Console” requires both services. The exact legacy titles “Connect Google Search Console” and “Connect Google Analytics 4” require their respective services. Title matching ignores case and surrounding whitespace.

The job updates only open (`todo`), unlinked items. Disconnecting a service leaves completed items alone. The existing roadmap sheet mirror can pick up the new status for clients with mirroring enabled.

Each changed item gets a `setup.plan_item_auto_ticked` event in the existing `client_activity_log` table from migration 005. The event records the item ID, title, previous status, connection, match method, and timestamp. Undo writes `setup.plan_item_auto_tick_undone` pointing to the original event via `metadata.undo_of`. Undo restores the recorded prior status when the item is still done, unlinked, and has the timestamp written by that tick. A subsequent edit to the item makes the earlier event ineligible for undo.

## Preview and apply undo

Remove the client from `GUIDED_SETUP_CLIENT_IDS` before applying undo if you want the restored items to stay open while Google is still connected.

Run from the repository root with the target project's `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` in your server environment. The script previews eligible items by default. `--since` is optional and includes events at or after the given timestamp.

```bash
node --import tsx scripts/guided-setup/undo-auto-ticks.ts \
  --org-id <organization-uuid> --client-id <client-uuid> \
  --since 2026-12-10T00:00:00Z
```

Run the same command with `--apply` to restore the eligible items and write undo events. The output lists the item and original event IDs. It is safe to run again.

The application and CLI use separate requests for the item update and audit insert. They attempt to restore the prior item state when the insert is rejected and the row still has the version they wrote. If an audit write remains unconfirmed after a retry, check the reported event and item IDs in the database before attempting a manual repair.

## Undo SQL

The following statement applies the undo and writes its audit events in one transaction. Replace both UUIDs with the target organization and client. Leave `since` as `null` for all eligible events, or supply a timestamp with time zone. Use the CLI preview to check the scope and expected changes before running this statement.

```sql
with scope as (
    select '00000000-0000-0000-0000-000000000001'::uuid as organization_id,
           '00000000-0000-0000-0000-000000000002'::uuid as client_id,
           null::timestamptz as since
),
eligible as (
    select distinct on (item.id) item.id as item_id, event.id as event_id,
           item.organization_id, item.client_id, item.updated_at,
           event.metadata->>'previous_status' as previous_status
    from scope
    join public.client_activity_log as event using (organization_id, client_id)
    join public.marketing_plan_items as item
      on item.id::text = event.metadata->>'item_id'
     and item.organization_id = event.organization_id
     and item.client_id = event.client_id
    where event.event_type = 'setup.plan_item_auto_ticked'
      and (scope.since is null or event.occurred_at >= scope.since)
      and event.metadata->>'previous_status' = 'todo'
      and item.status = 'done'
      and item.task_id is null
      and item.updated_at = (event.metadata->>'ticked_at')::timestamptz
      and not exists (
          select 1
          from public.client_activity_log as undo
          where undo.organization_id = event.organization_id
            and undo.client_id = event.client_id
            and undo.event_type = 'setup.plan_item_auto_tick_undone'
            and undo.metadata->>'undo_of' = event.id::text
      )
    order by item.id, event.occurred_at desc, event.id
),
restored as (
    update public.marketing_plan_items as item
    set status = eligible.previous_status, updated_at = now()
    from eligible
    where item.id = eligible.item_id
      and item.organization_id = eligible.organization_id
      and item.client_id = eligible.client_id
      and item.status = 'done'
      and item.task_id is null
      and item.updated_at = eligible.updated_at
    returning item.organization_id, item.client_id, item.id, item.status, eligible.event_id
)
insert into public.client_activity_log (organization_id, client_id, event_type, actor_name, metadata)
select organization_id, client_id, 'setup.plan_item_auto_tick_undone', 'Guided setup',
       jsonb_build_object('item_id', id, 'restored_status', status, 'undo_of', event_id)
from restored
returning metadata;
```
