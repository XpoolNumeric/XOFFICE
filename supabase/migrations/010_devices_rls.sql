-- =====================================================================================
-- XOFFICE MIGRATION 010: USER DEVICES & FCM PUSH TOKENS ROW LEVEL SECURITY
-- =====================================================================================

ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "user_devices_select_policy" ON public.user_devices;
DROP POLICY IF EXISTS "user_devices_insert_policy" ON public.user_devices;
DROP POLICY IF EXISTS "user_devices_update_policy" ON public.user_devices;
DROP POLICY IF EXISTS "user_devices_delete_policy" ON public.user_devices;

DROP POLICY IF EXISTS "notif_prefs_all_policy" ON public.notification_preferences;

-- 1. USER DEVICES Policies: Strict user isolation for FCM device tokens
CREATE POLICY "user_devices_select_policy" ON public.user_devices
FOR SELECT TO authenticated
USING (
    user_id = public.get_current_employee_id() OR public.is_admin()
);

CREATE POLICY "user_devices_insert_policy" ON public.user_devices
FOR INSERT TO authenticated
WITH CHECK (
    user_id = public.get_current_employee_id() OR public.is_admin()
);

CREATE POLICY "user_devices_update_policy" ON public.user_devices
FOR UPDATE TO authenticated
USING (
    user_id = public.get_current_employee_id() OR public.is_admin()
)
WITH CHECK (
    user_id = public.get_current_employee_id() OR public.is_admin()
);

CREATE POLICY "user_devices_delete_policy" ON public.user_devices
FOR DELETE TO authenticated
USING (
    user_id = public.get_current_employee_id() OR public.is_admin()
);

-- 2. NOTIFICATION PREFERENCES Policy
CREATE POLICY "notif_prefs_all_policy" ON public.notification_preferences
FOR ALL TO authenticated
USING (
    user_id = public.get_current_employee_id() OR public.is_admin()
)
WITH CHECK (
    user_id = public.get_current_employee_id() OR public.is_admin()
);
