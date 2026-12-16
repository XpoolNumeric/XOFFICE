-- =====================================================================================
-- XOFFICE MIGRATION 003: EMPLOYEES TABLE ROW LEVEL SECURITY & PRIVILEGE ENFORCEMENT
-- =====================================================================================

ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;

-- 1. Drop existing policies to prevent conflicts
DROP POLICY IF EXISTS "employees_select_policy" ON public.employees;
DROP POLICY IF EXISTS "employees_insert_policy" ON public.employees;
DROP POLICY IF EXISTS "employees_update_policy" ON public.employees;
DROP POLICY IF EXISTS "employees_delete_policy" ON public.employees;

-- 2. SELECT Policy: Authenticated staff can view employee directory
CREATE POLICY "employees_select_policy" ON public.employees
FOR SELECT TO authenticated
USING (true);

-- 3. INSERT Policy: Only Admins can register new employees
CREATE POLICY "employees_insert_policy" ON public.employees
FOR INSERT TO authenticated
WITH CHECK (
    public.is_admin()
);

-- 4. UPDATE Policy: Admins can update any employee; employees can update their own record
CREATE POLICY "employees_update_policy" ON public.employees
FOR UPDATE TO authenticated
USING (
    public.is_admin() OR auth_user_id = auth.uid()
)
WITH CHECK (
    public.is_admin() OR auth_user_id = auth.uid()
);

-- 5. DELETE Policy: Only Admins can delete employees
CREATE POLICY "employees_delete_policy" ON public.employees
FOR DELETE TO authenticated
USING (
    public.is_admin()
);

-- 6. Trigger to Prevent Non-Admin Role/Privilege Escalation on Update
CREATE OR REPLACE FUNCTION public.protect_employee_privileges()
RETURNS TRIGGER AS $$
BEGIN
    -- If updater is not an Admin, lock down sensitive administrative columns
    IF NOT public.is_admin() THEN
        NEW.role := OLD.role;
        NEW.salary := OLD.salary;
        NEW.dashboard_access := OLD.dashboard_access;
        NEW.wfh_enabled := OLD.wfh_enabled;
        NEW.employee_id := OLD.employee_id;
        NEW.auth_user_id := OLD.auth_user_id;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_protect_employee_privileges ON public.employees;
CREATE TRIGGER trg_protect_employee_privileges
BEFORE UPDATE ON public.employees
FOR EACH ROW
EXECUTE FUNCTION public.protect_employee_privileges();
