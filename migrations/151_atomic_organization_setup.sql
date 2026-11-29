-- Create a self-serve organization and its first membership in the same transaction.
CREATE FUNCTION public.create_organization_with_owner(p_name text)
RETURNS TABLE (
  id uuid,
  name text,
  slug text,
  subscription_status text,
  plan_type text,
  created_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  caller_id uuid := auth.uid();
  display_name text := btrim(regexp_replace(p_name, '[[:space:]]+', ' ', 'g'));
  normalized_name text := lower(display_name);
  organization public.organizations%ROWTYPE;
  base_slug text;
  candidate_slug text;
  suffix integer := 1;
BEGIN
  IF caller_id IS NULL THEN
    RAISE EXCEPTION 'authentication required' USING ERRCODE = '42501';
  END IF;
  IF display_name IS NULL OR display_name = '' THEN
    RAISE EXCEPTION 'agency name is required' USING ERRCODE = '22023';
  END IF;

  -- Serialize retries for this creator and name, even before any row exists.
  PERFORM pg_advisory_xact_lock(hashtext(caller_id::text), hashtext(normalized_name));

  SELECT org.* INTO organization
  FROM public.organizations AS org
  LEFT JOIN public.organization_members AS owner_member
    ON owner_member.organization_id = org.id
    AND owner_member.user_id = caller_id AND owner_member.role = 'owner'
  WHERE org.created_by = caller_id
    AND org.is_internal = false
    AND lower(btrim(regexp_replace(org.name, '[[:space:]]+', ' ', 'g'))) = normalized_name
    AND (owner_member.user_id IS NOT NULL OR NOT EXISTS (
      SELECT 1 FROM public.organization_members AS member WHERE member.organization_id = org.id
    ))
  ORDER BY (owner_member.user_id IS NOT NULL) DESC, org.created_at, org.id
  LIMIT 1
  FOR UPDATE OF org;

  IF NOT FOUND THEN
    base_slug := coalesce(nullif(btrim(regexp_replace(
      replace(normalized_name, ' ', '-'), '[^a-z0-9-]', '', 'g'
    ), '-'), ''), 'agency');
    candidate_slug := base_slug;

    -- The unique key arbitrates concurrent requests from different creators.
    LOOP
      INSERT INTO public.organizations (name, slug, created_by, is_internal)
      VALUES (display_name, candidate_slug, caller_id, false)
      ON CONFLICT ON CONSTRAINT organizations_slug_key DO NOTHING
      RETURNING * INTO organization;
      EXIT WHEN FOUND;
      suffix := suffix + 1;
      candidate_slug := base_slug || '-' || suffix;
    END LOOP;
  END IF;

  -- Recheck after locking the row so a legacy bootstrap that just completed
  -- and the new setup call can both succeed without adding a second membership.
  IF NOT EXISTS (
    SELECT 1 FROM public.organization_members AS member
    WHERE member.organization_id = organization.id
      AND member.user_id = caller_id AND member.role = 'owner'
  ) THEN
    PERFORM public.bootstrap_organization_owner(organization.id);
  END IF;

  RETURN QUERY SELECT organization.id, organization.name, organization.slug,
    organization.subscription_status, organization.plan_type, organization.created_at;
END;
$$;

REVOKE ALL ON FUNCTION public.create_organization_with_owner(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_organization_with_owner(text) TO authenticated;

-- Rollback preserves organizations and memberships already created.
-- DROP FUNCTION IF EXISTS public.create_organization_with_owner(text);
