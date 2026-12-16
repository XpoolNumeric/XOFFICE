-- =====================================================================================
-- XOFFICE MIGRATION 002: POSTGRESQL SECURITY DEFINER HELPER FUNCTIONS
-- =====================================================================================

-- 1. Get Current Employee UUID from auth.uid()
CREATE OR REPLACE FUNCTION public.get_current_employee_id()
RETURNS UUID AS $$
    SELECT id FROM public.employees 
    WHERE auth_user_id = auth.uid() 
    LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- 2. Get Current Employee Code (e.g. 'XP001')
CREATE OR REPLACE FUNCTION public.get_current_employee_code()
RETURNS TEXT AS $$
    SELECT employee_id FROM public.employees 
    WHERE auth_user_id = auth.uid() 
    LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- 3. Get Current Employee Role ('admin' or 'employee')
CREATE OR REPLACE FUNCTION public.get_current_employee_role()
RETURNS TEXT AS $$
    SELECT role FROM public.employees 
    WHERE auth_user_id = auth.uid() 
    LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- 4. Check if current user is an Admin
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.employees 
        WHERE auth_user_id = auth.uid() AND role = 'admin'
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- 5. Check if current user is an Admin or HR / Executive
CREATE OR REPLACE FUNCTION public.is_admin_or_hr()
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.employees 
        WHERE auth_user_id = auth.uid() 
          AND (
            role = 'admin' 
            OR lower(job_role) LIKE '%hr%' 
            OR lower(job_role) LIKE '%human resource%'
            OR lower(job_role) LIKE '%ceo%'
            OR lower(employee_id) LIKE '%hr%'
            OR lower(employee_id) LIKE '%ceo%'
          )
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- 6. Check if current user has WFH Enabled or is Admin
CREATE OR REPLACE FUNCTION public.is_wfh_enabled()
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.employees 
        WHERE auth_user_id = auth.uid() AND (wfh_enabled = true OR role = 'admin')
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- Grant execution to authenticated users
GRANT EXECUTE ON FUNCTION public.get_current_employee_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_current_employee_code() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_current_employee_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_or_hr() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_wfh_enabled() TO authenticated;
