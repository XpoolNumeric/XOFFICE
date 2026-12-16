-- =====================================================================================
-- XOFFICE MIGRATION 005: DAILY TASKS (EMAIL DIRECTIVES) ROW LEVEL SECURITY
-- =====================================================================================

ALTER TABLE public.daily_tasks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "daily_tasks_select_policy" ON public.daily_tasks;
DROP POLICY IF EXISTS "daily_tasks_insert_policy" ON public.daily_tasks;
DROP POLICY IF EXISTS "daily_tasks_update_policy" ON public.daily_tasks;
DROP POLICY IF EXISTS "daily_tasks_delete_policy" ON public.daily_tasks;

-- 1. SELECT Policy: Staff see tasks assigned to them, created by them, or all if Admin/HR
CREATE POLICY "daily_tasks_select_policy" ON public.daily_tasks
FOR SELECT TO authenticated
USING (
    public.is_admin_or_hr() 
    OR assigned_to = public.get_current_employee_id() 
    OR assigned_by = public.get_current_employee_id()
);

-- 2. INSERT Policy: Staff can create tasks where they are creator or assignee; Admins can assign to anyone
CREATE POLICY "daily_tasks_insert_policy" ON public.daily_tasks
FOR INSERT TO authenticated
WITH CHECK (
    public.is_admin_or_hr() 
    OR assigned_by = public.get_current_employee_id()
    OR assigned_to = public.get_current_employee_id()
);

-- 3. UPDATE Policy: Assignee can update status/notes; Creator or Admin can update full task
CREATE POLICY "daily_tasks_update_policy" ON public.daily_tasks
FOR UPDATE TO authenticated
USING (
    public.is_admin_or_hr() 
    OR assigned_to = public.get_current_employee_id() 
    OR assigned_by = public.get_current_employee_id()
)
WITH CHECK (
    public.is_admin_or_hr() 
    OR assigned_to = public.get_current_employee_id() 
    OR assigned_by = public.get_current_employee_id()
);

-- 4. DELETE Policy: Only Task Creator or Admin/HR can delete tasks
CREATE POLICY "daily_tasks_delete_policy" ON public.daily_tasks
FOR DELETE TO authenticated
USING (
    public.is_admin_or_hr() 
    OR assigned_by = public.get_current_employee_id()
);
