-- =====================================================================================
-- XOFFICE MIGRATION 006: LEAVES MANAGEMENT ROW LEVEL SECURITY
-- =====================================================================================

ALTER TABLE public.leaves ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "leaves_select_policy" ON public.leaves;
DROP POLICY IF EXISTS "leaves_insert_policy" ON public.leaves;
DROP POLICY IF EXISTS "leaves_update_policy" ON public.leaves;
DROP POLICY IF EXISTS "leaves_delete_policy" ON public.leaves;

-- 1. SELECT Policy: Employees see only own leave requests; Admin/HR see all
CREATE POLICY "leaves_select_policy" ON public.leaves
FOR SELECT TO authenticated
USING (
    public.is_admin_or_hr() OR employee_id = public.get_current_employee_id()
);

-- 2. INSERT Policy: Employees submit requests for themselves; Admin/HR can submit for any
CREATE POLICY "leaves_insert_policy" ON public.leaves
FOR INSERT TO authenticated
WITH CHECK (
    employee_id = public.get_current_employee_id() OR public.is_admin_or_hr()
);

-- 3. UPDATE Policy: Admin/HR can approve/reject; Employees can edit only their own PENDING requests
CREATE POLICY "leaves_update_policy" ON public.leaves
FOR UPDATE TO authenticated
USING (
    public.is_admin_or_hr() 
    OR (employee_id = public.get_current_employee_id() AND status = 'pending')
)
WITH CHECK (
    public.is_admin_or_hr() 
    OR (employee_id = public.get_current_employee_id() AND status = 'pending')
);

-- 4. DELETE Policy: Employees can cancel only their own PENDING requests; Admin/HR can delete
CREATE POLICY "leaves_delete_policy" ON public.leaves
FOR DELETE TO authenticated
USING (
    public.is_admin_or_hr() 
    OR (employee_id = public.get_current_employee_id() AND status = 'pending')
);

-- 5. Anti-Tamper Trigger: Prevent Self-Approval by Employees
CREATE OR REPLACE FUNCTION public.enforce_leave_approval_rules()
RETURNS TRIGGER AS $$
BEGIN
    -- If non-admin/HR tries to set status to approved or rejected, force pending
    IF NOT public.is_admin_or_hr() THEN
        NEW.status := 'pending';
        NEW.admin_comment := OLD.admin_comment;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_enforce_leave_approval ON public.leaves;
CREATE TRIGGER trg_enforce_leave_approval
BEFORE UPDATE ON public.leaves
FOR EACH ROW
EXECUTE FUNCTION public.enforce_leave_approval_rules();
