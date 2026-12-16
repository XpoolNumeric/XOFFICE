-- =====================================================================================
-- XOFFICE MIGRATION 004: ATTENDANCE ROW LEVEL SECURITY
-- =====================================================================================

ALTER TABLE public.attendance ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "attendance_select_policy" ON public.attendance;
DROP POLICY IF EXISTS "attendance_insert_policy" ON public.attendance;
DROP POLICY IF EXISTS "attendance_update_policy" ON public.attendance;
DROP POLICY IF EXISTS "attendance_delete_policy" ON public.attendance;

-- 1. SELECT Policy: Employees see only own attendance; Admins and HR see all
CREATE POLICY "attendance_select_policy" ON public.attendance
FOR SELECT TO authenticated
USING (
    public.is_admin_or_hr() OR employee_id = public.get_current_employee_id()
);

-- 2. INSERT Policy: Employees record own attendance; Admins record for any employee
CREATE POLICY "attendance_insert_policy" ON public.attendance
FOR INSERT TO authenticated
WITH CHECK (
    public.is_admin() OR employee_id = public.get_current_employee_id()
);

-- 3. UPDATE Policy: Employees update only own attendance (e.g. check-out); Admins update any
CREATE POLICY "attendance_update_policy" ON public.attendance
FOR UPDATE TO authenticated
USING (
    public.is_admin() OR employee_id = public.get_current_employee_id()
)
WITH CHECK (
    public.is_admin() OR employee_id = public.get_current_employee_id()
);

-- 4. DELETE Policy: Only Admins can delete attendance records
CREATE POLICY "attendance_delete_policy" ON public.attendance
FOR DELETE TO authenticated
USING (
    public.is_admin()
);
