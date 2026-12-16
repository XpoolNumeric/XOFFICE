-- =====================================================================================
-- XOFFICE MIGRATION 012: POSTGRESQL ROLES & PRIVILEGES HARDENING
-- =====================================================================================

-- 1. Ensure schema usage
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- 2. Authenticated role permissions (Controlled and filtered by RLS policies)
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO authenticated;

-- 3. Revoke anonymous direct table access on all sensitive tables
REVOKE ALL ON public.employees FROM anon;
REVOKE ALL ON public.attendance FROM anon;
REVOKE ALL ON public.leaves FROM anon;
REVOKE ALL ON public.expenses FROM anon;
REVOKE ALL ON public.daily_tasks FROM anon;
REVOKE ALL ON public.messages FROM anon;
REVOKE ALL ON public.notifications FROM anon;
REVOKE ALL ON public.user_devices FROM anon;
REVOKE ALL ON public.notification_preferences FROM anon;

-- 4. Allow anon execution ONLY on the login email resolver function
GRANT EXECUTE ON FUNCTION public.rpc_resolve_auth_email(TEXT) TO anon, authenticated;

-- 5. Service role maintains full administrative access for background Edge Functions
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO service_role;
