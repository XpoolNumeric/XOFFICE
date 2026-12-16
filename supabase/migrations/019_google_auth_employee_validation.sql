-- =====================================================================================
-- XOFFICE MIGRATION 019: GOOGLE OAUTH SIGN-IN & EMPLOYEE EMAIL ALLOWLIST VALIDATION
-- =====================================================================================
-- Safe & self-contained on both legacy Xoffice schemas and full RLS schemas:
-- 1. Ensures auth_user_id, auth_email, google_auth_user_id, google_email, email, and
--    permission columns exist cleanly without disturbing existing login/data.
-- 2. Updates Security Definer identity helpers so BOTH Employee ID + Password login
--    and Google Sign-In resolve seamlessly to the same `employees` row.
-- 3. Restricts Google Sign-In access ONLY to verified emails registered in
--    `public.employees.email` by an Administrator.
-- =====================================================================================

-- 1. Ensure identity, Google Auth, and permission columns exist safely
ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS auth_email VARCHAR(255);
    

ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS google_auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS google_email VARCHAR(255);

ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS email VARCHAR(255);

ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS dashboard_access BOOLEAN DEFAULT false;

ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS wfh_enabled BOOLEAN DEFAULT false;

ALTER TABLE public.employees
    ADD COLUMN IF NOT EXISTS salary NUMERIC;

CREATE INDEX IF NOT EXISTS idx_employees_auth_user_id
    ON public.employees(auth_user_id);

CREATE INDEX IF NOT EXISTS idx_employees_google_auth_user_id
    ON public.employees(google_auth_user_id);

CREATE INDEX IF NOT EXISTS idx_employees_lower_email
    ON public.employees(lower(trim(email)))
    WHERE email IS NOT NULL AND trim(email) <> '';

-- 2. Security Definer Identity Helpers (support both auth_user_id and google_auth_user_id)
CREATE OR REPLACE FUNCTION public.get_current_employee_id()
RETURNS UUID AS $$
    SELECT id FROM public.employees
    WHERE auth_user_id = auth.uid()
       OR google_auth_user_id = auth.uid()
    LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_current_employee_code()
RETURNS TEXT AS $$
    SELECT employee_id FROM public.employees
    WHERE auth_user_id = auth.uid()
       OR google_auth_user_id = auth.uid()
    LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_current_employee_role()
RETURNS TEXT AS $$
    SELECT role FROM public.employees
    WHERE auth_user_id = auth.uid()
       OR google_auth_user_id = auth.uid()
    LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.employees
        WHERE (auth_user_id = auth.uid() OR google_auth_user_id = auth.uid())
          AND lower(COALESCE(role, '')) = 'admin'
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_admin_or_hr()
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.employees
        WHERE (auth_user_id = auth.uid() OR google_auth_user_id = auth.uid())
          AND (
              lower(COALESCE(role, '')) = 'admin'
              OR lower(COALESCE(job_role, '')) LIKE '%hr%'
              OR lower(COALESCE(job_role, '')) LIKE '%human resource%'
              OR lower(COALESCE(job_role, '')) LIKE '%ceo%'
              OR lower(COALESCE(employee_id, '')) LIKE '%hr%'
              OR lower(COALESCE(employee_id, '')) LIKE '%ceo%'
          )
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_wfh_enabled()
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.employees
        WHERE (auth_user_id = auth.uid() OR google_auth_user_id = auth.uid())
          AND (COALESCE(wfh_enabled, false) = true OR lower(COALESCE(role, '')) = 'admin')
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_ceo()
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.employees
        WHERE (auth_user_id = auth.uid() OR google_auth_user_id = auth.uid())
          AND lower(COALESCE(role, '')) = 'admin'
          AND (
              lower(COALESCE(job_role, '')) LIKE '%ceo%'
              OR lower(COALESCE(job_role, '')) LIKE '%founder%'
              OR lower(COALESCE(employee_id, '')) LIKE '%ceo%'
              OR lower(COALESCE(name, '')) LIKE '%jagan%'
          )
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.get_current_employee_id() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_current_employee_code() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_current_employee_role() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin_or_hr() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_wfh_enabled() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_ceo() TO authenticated;

-- 3. Update existing RLS policy/trigger only if strict RLS was enabled, keeping legacy mode intact
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public'
          AND tablename = 'employees'
          AND policyname = 'employees_update_policy'
    ) THEN
        DROP POLICY IF EXISTS "employees_update_policy" ON public.employees;
        CREATE POLICY "employees_update_policy" ON public.employees
        FOR UPDATE TO authenticated
        USING (
            public.is_admin() OR auth_user_id = auth.uid() OR google_auth_user_id = auth.uid()
        )
        WITH CHECK (
            public.is_admin() OR auth_user_id = auth.uid() OR google_auth_user_id = auth.uid()
        );
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.protect_employee_privileges()
RETURNS TRIGGER AS $$
DECLARE
    v_is_verified_google_link BOOLEAN := false;
    v_jwt_email TEXT := lower(trim(COALESCE(auth.jwt() ->> 'email', '')));
BEGIN
    -- Guard only when a GoTrue-authenticated non-admin edits an employee row
    IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
        v_is_verified_google_link :=
            current_setting('xoffice.google_link_uid', true) = auth.uid()::text
            AND (
                (v_jwt_email <> '' AND lower(trim(COALESCE(OLD.email, ''))) = v_jwt_email)
                OR (NEW.google_auth_user_id IS NULL AND OLD.google_auth_user_id = auth.uid())
            );

        NEW.role := OLD.role;
        NEW.salary := OLD.salary;
        NEW.dashboard_access := OLD.dashboard_access;
        NEW.wfh_enabled := OLD.wfh_enabled;
        NEW.employee_id := OLD.employee_id;
        NEW.email := OLD.email;
        NEW.auth_user_id := OLD.auth_user_id;

        IF NOT v_is_verified_google_link THEN
            NEW.google_auth_user_id := OLD.google_auth_user_id;
            NEW.google_email := OLD.google_email;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_protect_employee_privileges ON public.employees;
CREATE TRIGGER trg_protect_employee_privileges
BEFORE UPDATE ON public.employees
FOR EACH ROW
EXECUTE FUNCTION public.protect_employee_privileges();

-- 4. Server-authoritative Google Sign-In validation & linking RPC
--    Allows ONLY verified Google emails matching Admin-added `public.employees.email`.
CREATE OR REPLACE FUNCTION public.rpc_verify_and_link_google_employee()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_uid UUID := auth.uid();
    v_jwt JSONB := auth.jwt();
    v_email TEXT;
    v_email_verified BOOLEAN;
    v_emp public.employees%ROWTYPE;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'UNAUTHENTICATED: Active Google authentication session is required.';
    END IF;

    v_email := lower(trim(COALESCE(v_jwt ->> 'email', '')));
    v_email_verified := COALESCE(
        (v_jwt -> 'user_metadata' ->> 'email_verified')::BOOLEAN,
        true
    );

    IF v_email = '' THEN
        RAISE EXCEPTION 'INVALID_GOOGLE_ACCOUNT: Google account email could not be verified.';
    END IF;

    IF NOT v_email_verified THEN
        RAISE EXCEPTION 'UNVERIFIED_GOOGLE_EMAIL: Please verify your Google email before signing in.';
    END IF;

    SELECT *
    INTO v_emp
    FROM public.employees
    WHERE lower(trim(COALESCE(email, ''))) = v_email
    ORDER BY id
    LIMIT 1;

    IF v_emp.id IS NULL THEN
        RAISE EXCEPTION 'UNAUTHORIZED_EMAIL: Access denied. % is not registered as an Xoffice employee. Ask your Admin to add your email.', v_email;
    END IF;

    IF v_emp.google_auth_user_id IS DISTINCT FROM v_uid OR lower(COALESCE(v_emp.google_email, '')) IS DISTINCT FROM v_email THEN
        -- Authorize this transaction exclusively inside protect_employee_privileges()
        PERFORM set_config('xoffice.google_link_uid', v_uid::text, true);

        -- Release stale link if Admin reassigned this email to another employee record
        UPDATE public.employees
        SET google_auth_user_id = NULL,
            google_email = NULL
        WHERE google_auth_user_id = v_uid
          AND id <> v_emp.id;

        UPDATE public.employees
        SET google_auth_user_id = v_uid,
            google_email = v_email
        WHERE id = v_emp.id
        RETURNING * INTO v_emp;

        PERFORM set_config('xoffice.google_link_uid', '', true);
    END IF;

    RETURN jsonb_build_object(
        'authorized', true,
        'employee', (to_jsonb(v_emp) - 'password')
    );
END;
$$;

GRANT EXECUTE ON FUNCTION public.rpc_verify_and_link_google_employee() TO authenticated;
