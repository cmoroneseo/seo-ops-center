BEGIN;

ALTER FUNCTION public.get_user_org_ids() SET search_path = pg_catalog, public;
ALTER FUNCTION public.get_user_admin_org_ids() SET search_path = pg_catalog, public;
ALTER FUNCTION public.handle_new_user() SET search_path = pg_catalog, public;
ALTER FUNCTION public.log_client_change() SET search_path = pg_catalog, public;
ALTER FUNCTION public.log_commitment_change() SET search_path = pg_catalog, public;

-- Read memberships as the function owner to avoid recursion through RLS.
CREATE OR REPLACE FUNCTION public.get_shared_org_user_ids()
RETURNS SETOF uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT DISTINCT teammate.user_id
  FROM public.organization_members AS viewer
  JOIN public.organization_members AS teammate USING (organization_id)
  WHERE viewer.user_id = (SELECT auth.uid());
$$;

REVOKE ALL ON FUNCTION public.get_shared_org_user_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_shared_org_user_ids() TO authenticated;

DROP POLICY IF EXISTS "Users can view all public profiles" ON public.users;
DROP POLICY IF EXISTS "Users can view own and shared organization profiles" ON public.users;
CREATE POLICY "Users can view own and shared organization profiles"
  ON public.users FOR SELECT TO authenticated
  USING (
    id = (SELECT auth.uid())
    OR id IN (SELECT public.get_shared_org_user_ids())
  );

-- Public reads still serve both existing and organization-prefixed URLs.
DROP POLICY IF EXISTS "Authenticated users can upload client logos" ON storage.objects;
CREATE POLICY "Authenticated users can upload client logos"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'client-logos'
    AND (storage.foldername(name))[1] IN (SELECT public.get_user_org_ids()::text)
  );

DROP POLICY IF EXISTS "Authenticated users can update client logos" ON storage.objects;
CREATE POLICY "Authenticated users can update client logos"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'client-logos'
    AND (storage.foldername(name))[1] IN (SELECT public.get_user_org_ids()::text)
  )
  WITH CHECK (
    bucket_id = 'client-logos'
    AND (storage.foldername(name))[1] IN (SELECT public.get_user_org_ids()::text)
  );

DROP POLICY IF EXISTS "Authenticated users can delete client logos" ON storage.objects;
CREATE POLICY "Authenticated users can delete client logos"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'client-logos'
    AND (storage.foldername(name))[1] IN (SELECT public.get_user_org_ids()::text)
  );

DROP POLICY IF EXISTS "Allow authenticated uploads" ON storage.objects;
CREATE POLICY "Allow authenticated uploads"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'campaign-screenshots'
    AND (storage.foldername(name))[1] IN (SELECT public.get_user_org_ids()::text)
  );

DROP POLICY IF EXISTS "Authenticated users can update campaign screenshots" ON storage.objects;
CREATE POLICY "Authenticated users can update campaign screenshots"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'campaign-screenshots'
    AND (storage.foldername(name))[1] IN (SELECT public.get_user_org_ids()::text)
  )
  WITH CHECK (
    bucket_id = 'campaign-screenshots'
    AND (storage.foldername(name))[1] IN (SELECT public.get_user_org_ids()::text)
  );

DROP POLICY IF EXISTS "Allow authenticated deletes" ON storage.objects;
CREATE POLICY "Allow authenticated deletes"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'campaign-screenshots'
    AND (storage.foldername(name))[1] IN (SELECT public.get_user_org_ids()::text)
  );

-- Approval uploads and updates use the service role.
DROP POLICY IF EXISTS "Authenticated can delete approval content" ON storage.objects;
CREATE POLICY "Authenticated can delete approval content"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'approval-content'
    AND (storage.foldername(name))[1] IN (SELECT public.get_user_org_ids()::text)
  );

COMMIT;

-- Rollback (public storage read policies are untouched):
-- BEGIN;
-- DROP POLICY IF EXISTS "Users can view own and shared organization profiles" ON public.users;
-- DROP POLICY IF EXISTS "Users can view all public profiles" ON public.users;
-- CREATE POLICY "Users can view all public profiles"
--   ON public.users FOR SELECT TO public USING (true);
-- DROP FUNCTION IF EXISTS public.get_shared_org_user_ids();
--
-- DROP POLICY IF EXISTS "Authenticated users can upload client logos" ON storage.objects;
-- CREATE POLICY "Authenticated users can upload client logos"
--   ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'client-logos');
-- DROP POLICY IF EXISTS "Authenticated users can update client logos" ON storage.objects;
-- CREATE POLICY "Authenticated users can update client logos"
--   ON storage.objects FOR UPDATE TO authenticated USING (bucket_id = 'client-logos');
-- DROP POLICY IF EXISTS "Authenticated users can delete client logos" ON storage.objects;
-- CREATE POLICY "Authenticated users can delete client logos"
--   ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'client-logos');
--
-- DROP POLICY IF EXISTS "Allow authenticated uploads" ON storage.objects;
-- CREATE POLICY "Allow authenticated uploads"
--   ON storage.objects FOR INSERT TO authenticated WITH CHECK (bucket_id = 'campaign-screenshots');
-- DROP POLICY IF EXISTS "Authenticated users can update campaign screenshots" ON storage.objects;
-- DROP POLICY IF EXISTS "Allow authenticated deletes" ON storage.objects;
-- CREATE POLICY "Allow authenticated deletes"
--   ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'campaign-screenshots');
--
-- DROP POLICY IF EXISTS "Authenticated can delete approval content" ON storage.objects;
-- CREATE POLICY "Authenticated can delete approval content"
--   ON storage.objects FOR DELETE TO authenticated USING (bucket_id = 'approval-content');
--
-- ALTER FUNCTION public.get_user_org_ids() RESET search_path;
-- ALTER FUNCTION public.get_user_admin_org_ids() RESET search_path;
-- ALTER FUNCTION public.handle_new_user() RESET search_path;
-- ALTER FUNCTION public.log_client_change() RESET search_path;
-- ALTER FUNCTION public.log_commitment_change() RESET search_path;
-- COMMIT;
