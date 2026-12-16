-- =====================================================================================
-- XOFFICE MIGRATION 007: EXPENSE REIMBURSEMENTS ROW LEVEL SECURITY
-- =====================================================================================

ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "expenses_select_policy" ON public.expenses;
DROP POLICY IF EXISTS "expenses_insert_policy" ON public.expenses;
DROP POLICY IF EXISTS "expenses_update_policy" ON public.expenses;
DROP POLICY IF EXISTS "expenses_delete_policy" ON public.expenses;

-- 1. SELECT Policy: Employees see own claims; Admin/Finance/HR see all
CREATE POLICY "expenses_select_policy" ON public.expenses
FOR SELECT TO authenticated
USING (
    public.is_admin_or_hr() OR employee_id = public.get_current_employee_id()
);

-- 2. INSERT Policy: Employees submit claims for themselves; Admin can submit office expenses
CREATE POLICY "expenses_insert_policy" ON public.expenses
FOR INSERT TO authenticated
WITH CHECK (
    employee_id = public.get_current_employee_id() OR public.is_admin()
);

-- 3. UPDATE Policy: Admin/HR approve/settle; Employees edit only their own PENDING claims
CREATE POLICY "expenses_update_policy" ON public.expenses
FOR UPDATE TO authenticated
USING (
    public.is_admin_or_hr() 
    OR (employee_id = public.get_current_employee_id() AND status = 'pending')
)
WITH CHECK (
    public.is_admin_or_hr() 
    OR (employee_id = public.get_current_employee_id() AND status = 'pending')
);

-- 4. DELETE Policy: Employees delete only their own PENDING claims; Admin/HR can delete
CREATE POLICY "expenses_delete_policy" ON public.expenses
FOR DELETE TO authenticated
USING (
    public.is_admin_or_hr() 
    OR (employee_id = public.get_current_employee_id() AND status = 'pending')
);

-- 5. Anti-Tamper Trigger: Prevent Self-Approval & Unauthorized Settlement
CREATE OR REPLACE FUNCTION public.enforce_expense_approval_rules()
RETURNS TRIGGER AS $$
BEGIN
    IF NOT public.is_admin_or_hr() THEN
        NEW.status := 'pending';
        NEW.rejection_reason := OLD.rejection_reason;
        NEW.settled_at := OLD.settled_at;
        NEW.settled_by := OLD.settled_by;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_enforce_expense_approval ON public.expenses;
CREATE TRIGGER trg_enforce_expense_approval
BEFORE UPDATE ON public.expenses
FOR EACH ROW
EXECUTE FUNCTION public.enforce_expense_approval_rules();
