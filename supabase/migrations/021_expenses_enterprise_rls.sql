-- Migration: 021_expenses_enterprise_rls.sql
-- Purpose: Allow employees to edit/resubmit or withdraw both 'pending' and 'rejected'
-- reimbursement claims while preventing self-approval or payout tampering.

-- 1. Allow employees to update their own 'pending' or 'rejected' claims (must end in 'pending')
DROP POLICY IF EXISTS "expenses_update_policy" ON public.expenses;
CREATE POLICY "expenses_update_policy" ON public.expenses
    FOR UPDATE TO authenticated
    USING (
        public.is_admin_or_hr()
        OR (employee_id = public.get_current_employee_id() AND status IN ('pending', 'rejected'))
    )
    WITH CHECK (
        public.is_admin_or_hr()
        OR (employee_id = public.get_current_employee_id() AND status = 'pending')
    );

-- 2. Allow employees to delete/withdraw their own 'pending' or 'rejected' claims
DROP POLICY IF EXISTS "expenses_delete_policy" ON public.expenses;
CREATE POLICY "expenses_delete_policy" ON public.expenses
    FOR DELETE TO authenticated
    USING (
        public.is_admin_or_hr()
        OR (employee_id = public.get_current_employee_id() AND status IN ('pending', 'rejected'))
    );

-- 3. Harden approval trigger so resubmitting a rejected claim resets approval metadata cleanly
CREATE OR REPLACE FUNCTION public.enforce_expense_approval_rules()
RETURNS TRIGGER AS $$
BEGIN
    IF NOT public.is_admin_or_hr() THEN
        NEW.status := 'pending';
        NEW.rejection_reason := NULL;
        NEW.settled_at := NULL;
        NEW.settled_by := NULL;
        NEW.expense_type := OLD.expense_type;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER;
