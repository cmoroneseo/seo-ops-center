-- 196 | Catch-up plan writes, pace notices, and staff notification types.
-- Additive: two notice-tracking columns, a service-only plan writer, and new
-- notification type/entity values. Existing balances, adjustments and hours stay.
-- Viewers remain excluded from writes. Nothing expires a balance automatically.
--
-- Rollback after reverting the app and exporting plan fields:
-- drop function public.update_seo_catchup_plan(uuid, uuid, uuid, text, uuid, text, text, text, text);
-- alter table public.seo_catchup_balances
--   drop column back_on_track_notified_at,
--   drop column behind_pace_warned_month;
-- Restore the previous notifications_type_check and notifications_entity_type_check
-- after privately archiving catch-up notices.

alter table public.seo_catchup_balances
    add column back_on_track_notified_at timestamptz,
    add column behind_pace_warned_month text
        check (behind_pace_warned_month is null or behind_pace_warned_month ~ '^\d{4}-\d{2}$');

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check check (type in (
    'task_assigned', 'task_mentioned', 'note_mentioned',
    'deliverable_assigned', 'deliverable_overdue', 'deliverable_at_risk', 'deliverable_status',
    'reminder_due', 'approval_opened', 'approval_comment', 'approval_decision',
    'approval_batch_done', 'approval_doc_drifted', 'portal_feedback',
    'vault_proposal_accepted', 'vault_proposal_dismissed',
    'gbp_approval_response', 'approval_request_response', 'approval_draft_ready',
    'catchup_behind_pace', 'catchup_back_on_track'
));
alter table public.notifications drop constraint if exists notifications_entity_type_check;
alter table public.notifications add constraint notifications_entity_type_check check (entity_type is null or entity_type in (
    'task', 'task_comment', 'client_note', 'deliverable', 'reminder',
    'content_approval_batch', 'content_approval_doc', 'client_portal_feedback',
    'client_vault_suggestion', 'gbp_approval_request', 'approval_request',
    'catchup_balance'
));

create function public.update_seo_catchup_plan(
    p_org uuid, p_client uuid, p_actor uuid, p_actor_name text, p_balance uuid,
    p_action text, p_plan_start text, p_target text, p_reason text
) returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
    v_role text;
    v_status text;
begin
    select role into v_role from public.organization_members
        where organization_id = p_org and user_id = p_actor for share;
    if v_role is null or v_role not in ('owner', 'admin', 'member') then
        raise insufficient_privilege using message = 'Only staff can change a catch-up plan';
    end if;
    select status into v_status from public.seo_catchup_balances
        where id = p_balance and client_id = p_client and organization_id = p_org
          and unit = 'hours' and status <> 'closed' for update;
    if not found then
        raise sqlstate 'PT404' using message = 'Open balance not found';
    end if;

    if p_action in ('set_plan', 'extend_plan') then
        if p_plan_start is null or p_plan_start !~ '^\d{4}-\d{2}$'
           or p_target is null or p_target !~ '^\d{4}-\d{2}$' or p_target < p_plan_start then
            raise invalid_parameter_value using message = 'Choose a plan start and a target month on or after it';
        end if;
        update public.seo_catchup_balances set
            plan_start_month = p_plan_start, target_month = p_target,
            status = case when status = 'back_on_track' then status else 'catching_up' end,
            updated_at = now()
        where id = p_balance;
        insert into public.client_activity_log (organization_id, client_id, actor_id, actor_name, event_type, metadata)
        values (p_org, p_client, p_actor, p_actor_name,
            case when p_action = 'extend_plan' then 'catchup.plan_extended' else 'catchup.plan_set' end,
            jsonb_build_object('balanceId', p_balance, 'planStartMonth', p_plan_start, 'targetMonth', p_target));
    elsif p_action = 'close' then
        if p_reason is null or length(btrim(p_reason)) = 0 then
            raise invalid_parameter_value using message = 'A close reason is required';
        end if;
        update public.seo_catchup_balances set
            status = 'closed', closed_reason = btrim(p_reason), closed_at = now(), closed_by = p_actor, updated_at = now()
        where id = p_balance;
        insert into public.client_activity_log (organization_id, client_id, actor_id, actor_name, event_type, metadata)
        values (p_org, p_client, p_actor, p_actor_name, 'catchup.closed',
            jsonb_build_object('balanceId', p_balance, 'reason', btrim(p_reason)));
    elsif p_action = 'mark_behind_pace' then
        update public.seo_catchup_balances set status = 'behind_pace', updated_at = now()
        where id = p_balance and status <> 'back_on_track';
    elsif p_action = 'mark_back_on_track' then
        update public.seo_catchup_balances set status = 'back_on_track', updated_at = now()
        where id = p_balance;
    elsif p_action = 'mark_catching_up' then
        update public.seo_catchup_balances set status = 'catching_up', updated_at = now()
        where id = p_balance and status <> 'back_on_track';
    else
        raise invalid_parameter_value using message = 'Unknown catch-up plan action';
    end if;
    return p_balance;
end;
$$;
revoke all on function public.update_seo_catchup_plan(uuid, uuid, uuid, text, uuid, text, text, text, text)
    from public, anon, authenticated;
grant execute on function public.update_seo_catchup_plan(uuid, uuid, uuid, text, uuid, text, text, text, text)
    to service_role;
