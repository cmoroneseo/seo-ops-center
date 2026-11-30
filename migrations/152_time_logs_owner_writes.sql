-- Migration 152: Restrict time_logs writes to the entry owner (invariants S4 / T6 / T7 / T14).
--
-- Before: one FOR ALL policy, "Org members can manage time_logs", checked only
-- organization membership, so any member or viewer could edit or delete any
-- teammate's entry and any bot-created entry in the organization.
--
-- After:
--   SELECT  unchanged: every organization member can read the organization's entries.
--   INSERT  only rows for yourself (user_id = auth.uid()) in one of your organizations.
--           Bot attribution stays blocked by the protect_bot_attribution trigger.
--   UPDATE / DELETE
--           members and viewers: only their own entries that no bot created;
--           owners and admins: any entry in their organization, which keeps the
--           admin edit flows (activity feed, monthly planner card, accepting a
--           capped bot timer) working.
-- Bot timers and every server route write with the service role, which bypasses RLS.
-- SECURITY DEFINER timer RPCs run as the table owner and are unaffected.
--
-- NOT applied to production by this file's author. Apply only after an explicit yes.

BEGIN;

-- One definition shared by the UPDATE and DELETE policies and by the app's
-- pre-check before it removes a synced Basecamp entry. Plain SQL, STABLE and
-- SECURITY INVOKER, so the planner can inline it into the policies.
CREATE OR REPLACE FUNCTION public.time_log_write_allowed(
  p_organization_id uuid,
  p_user_id uuid,
  p_bot_key_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = pg_catalog, public
AS $$
  SELECT p_organization_id IN (SELECT public.get_user_org_ids())
    AND (
      (p_user_id = (SELECT auth.uid()) AND p_bot_key_id IS NULL)
      OR p_organization_id IN (SELECT public.get_user_admin_org_ids())
    );
$$;

REVOKE ALL ON FUNCTION public.time_log_write_allowed(uuid, uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.time_log_write_allowed(uuid, uuid, uuid) TO authenticated;

DROP POLICY IF EXISTS "Org members can manage time_logs" ON public.time_logs;
DROP POLICY IF EXISTS "Org members can view time_logs" ON public.time_logs;
DROP POLICY IF EXISTS "Users can insert their own time_logs" ON public.time_logs;
DROP POLICY IF EXISTS "Entry owners or org admins can update time_logs" ON public.time_logs;
DROP POLICY IF EXISTS "Entry owners or org admins can delete time_logs" ON public.time_logs;

CREATE POLICY "Org members can view time_logs"
  ON public.time_logs FOR SELECT TO authenticated
  USING ( organization_id IN (SELECT public.get_user_org_ids()) );

CREATE POLICY "Users can insert their own time_logs"
  ON public.time_logs FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND organization_id IN (SELECT public.get_user_org_ids())
  );

CREATE POLICY "Entry owners or org admins can update time_logs"
  ON public.time_logs FOR UPDATE TO authenticated
  USING ( public.time_log_write_allowed(organization_id, user_id, bot_key_id) )
  WITH CHECK ( public.time_log_write_allowed(organization_id, user_id, bot_key_id) );

CREATE POLICY "Entry owners or org admins can delete time_logs"
  ON public.time_logs FOR DELETE TO authenticated
  USING ( public.time_log_write_allowed(organization_id, user_id, bot_key_id) );

COMMIT;

-- Rollback:
-- BEGIN;
-- DROP POLICY IF EXISTS "Org members can view time_logs" ON public.time_logs;
-- DROP POLICY IF EXISTS "Users can insert their own time_logs" ON public.time_logs;
-- DROP POLICY IF EXISTS "Entry owners or org admins can update time_logs" ON public.time_logs;
-- DROP POLICY IF EXISTS "Entry owners or org admins can delete time_logs" ON public.time_logs;
-- CREATE POLICY "Org members can manage time_logs"
--   ON public.time_logs FOR ALL
--   USING      ( organization_id IN (SELECT get_user_org_ids()) )
--   WITH CHECK ( organization_id IN (SELECT get_user_org_ids()) );
-- DROP FUNCTION IF EXISTS public.time_log_write_allowed(uuid, uuid, uuid);
-- COMMIT;
