-- =====================================================================================
-- XOFFICE MIGRATION 009: NOTIFICATIONS ROW LEVEL SECURITY
-- =====================================================================================

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notifications_select_policy" ON public.notifications;
DROP POLICY IF EXISTS "notifications_insert_policy" ON public.notifications;
DROP POLICY IF EXISTS "notifications_update_policy" ON public.notifications;
DROP POLICY IF EXISTS "notifications_delete_policy" ON public.notifications;

-- 1. SELECT Policy: Employees can view only notifications addressed to them; Admins view all
CREATE POLICY "notifications_select_policy" ON public.notifications
FOR SELECT TO authenticated
USING (
    recipient_user_id = public.get_current_employee_id() OR public.is_admin()
);

-- 2. INSERT Policy: Employees can dispatch notifications where they are the sender, or system/admin
CREATE POLICY "notifications_insert_policy" ON public.notifications
FOR INSERT TO authenticated
WITH CHECK (
    sender_user_id = public.get_current_employee_id() 
    OR public.is_admin()
    OR sender_user_id IS NULL
);

-- 3. UPDATE Policy: Recipients can update their own notification state (e.g. mark as read)
CREATE POLICY "notifications_update_policy" ON public.notifications
FOR UPDATE TO authenticated
USING (
    recipient_user_id = public.get_current_employee_id() OR public.is_admin()
)
WITH CHECK (
    recipient_user_id = public.get_current_employee_id() OR public.is_admin()
);

-- 4. DELETE Policy: Recipients or Admins can dismiss/delete notifications
CREATE POLICY "notifications_delete_policy" ON public.notifications
FOR DELETE TO authenticated
USING (
    recipient_user_id = public.get_current_employee_id() OR public.is_admin()
);
