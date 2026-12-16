-- =====================================================================================
-- XOFFICE MIGRATION 001: SUPABASE AUTH IDENTITY MAPPING & AUTO-PROVISIONING
-- =====================================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Add Auth User ID and Auth Email columns to employees table
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS auth_email VARCHAR(255) UNIQUE;

CREATE INDEX IF NOT EXISTS idx_employees_auth_user_id ON public.employees(auth_user_id);
CREATE INDEX IF NOT EXISTS idx_employees_auth_email ON public.employees(auth_email);

-- 2. Deterministic Auth Email Helper Function
CREATE OR REPLACE FUNCTION public.get_deterministic_auth_email(p_emp_id TEXT)
RETURNS TEXT AS $$
    SELECT lower(regexp_replace(regexp_replace(trim(p_emp_id), '@', '.at.', 'g'), '[^a-zA-Z0-9._-]', '_', 'g')) || '@xoffice.internal';
$$ LANGUAGE sql IMMUTABLE;

-- 3. Migrate All Existing Employees into auth.users with Bcrypt Hashed Passwords
DO $$
DECLARE
    emp RECORD;
    v_user_id UUID;
    v_email TEXT;
    v_encrypted_pw TEXT;
BEGIN
    FOR emp IN SELECT id, employee_id, name, job_role, password, role, email FROM public.employees LOOP
        -- Generate unique auth email for GoTrue Auth
        v_email := public.get_deterministic_auth_email(emp.employee_id);

        -- Check if user already exists in auth.users by email
        SELECT id INTO v_user_id FROM auth.users WHERE lower(email) = lower(v_email) LIMIT 1;

        IF v_user_id IS NULL THEN
            v_user_id := gen_random_uuid();
            -- Bcrypt hash the existing employee password so login works seamlessly
            v_encrypted_pw := crypt(emp.password, gen_salt('bf'));

            INSERT INTO auth.users (
                instance_id,
                id,
                aud,
                role,
                email,
                encrypted_password,
                email_confirmed_at,
                raw_app_meta_data,
                raw_user_meta_data,
                created_at,
                updated_at,
                confirmation_token,
                recovery_token
            ) VALUES (
                '00000000-0000-0000-0000-000000000000',
                v_user_id,
                'authenticated',
                'authenticated',
                v_email,
                v_encrypted_pw,
                now(),
                '{"provider":"email","providers":["email"]}'::jsonb,
                jsonb_build_object(
                    'employee_id', emp.employee_id,
                    'name', emp.name,
                    'job_role', emp.job_role,
                    'role', emp.role
                ),
                now(),
                now(),
                '',
                ''
            );
        ELSE
            -- Existing auth user, update password hash if needed
            v_encrypted_pw := crypt(emp.password, gen_salt('bf'));
            UPDATE auth.users 
            SET encrypted_password = v_encrypted_pw,
                updated_at = now()
            WHERE id = v_user_id;
        END IF;

        -- Link the employee record to the auth user
        UPDATE public.employees
        SET auth_user_id = v_user_id,
            auth_email = v_email
        WHERE id = emp.id;
    END LOOP;
END $$;

-- 4. Trigger to Automatically Sync Newly Created Employees into auth.users
CREATE OR REPLACE FUNCTION public.sync_employee_auth_user()
RETURNS TRIGGER AS $$
DECLARE
    v_user_id UUID;
    v_email TEXT;
    v_encrypted_pw TEXT;
BEGIN
    v_email := public.get_deterministic_auth_email(NEW.employee_id);
    NEW.auth_email := v_email;

    IF TG_OP = 'INSERT' THEN
        -- Check if auth user exists
        SELECT id INTO v_user_id FROM auth.users WHERE lower(email) = lower(v_email) LIMIT 1;

        IF v_user_id IS NULL THEN
            v_user_id := gen_random_uuid();
            v_encrypted_pw := crypt(NEW.password, gen_salt('bf'));

            INSERT INTO auth.users (
                instance_id,
                id,
                aud,
                role,
                email,
                encrypted_password,
                email_confirmed_at,
                raw_app_meta_data,
                raw_user_meta_data,
                created_at,
                updated_at
            ) VALUES (
                '00000000-0000-0000-0000-000000000000',
                v_user_id,
                'authenticated',
                'authenticated',
                v_email,
                v_encrypted_pw,
                now(),
                '{"provider":"email","providers":["email"]}'::jsonb,
                jsonb_build_object(
                    'employee_id', NEW.employee_id,
                    'name', NEW.name,
                    'job_role', NEW.job_role,
                    'role', NEW.role
                ),
                now(),
                now()
            );
        END IF;
        NEW.auth_user_id := v_user_id;

    ELSIF TG_OP = 'UPDATE' THEN
        -- If password changed, update auth.users password hash
        IF NEW.password IS DISTINCT FROM OLD.password AND NEW.auth_user_id IS NOT NULL THEN
            v_encrypted_pw := crypt(NEW.password, gen_salt('bf'));
            UPDATE auth.users 
            SET encrypted_password = v_encrypted_pw,
                updated_at = now()
            WHERE id = NEW.auth_user_id;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, auth;

DROP TRIGGER IF EXISTS trg_sync_employee_auth_user ON public.employees;
CREATE TRIGGER trg_sync_employee_auth_user
BEFORE INSERT OR UPDATE ON public.employees
FOR EACH ROW
EXECUTE FUNCTION public.sync_employee_auth_user();

-- 5. Public RPC to Resolve Auth Email from Employee ID (Callable anonymously during login)
CREATE OR REPLACE FUNCTION public.rpc_resolve_auth_email(p_employee_id TEXT)
RETURNS TEXT AS $$
DECLARE
    v_email TEXT;
BEGIN
    SELECT auth_email INTO v_email 
    FROM public.employees 
    WHERE lower(employee_id) = lower(trim(p_employee_id))
    LIMIT 1;

    IF v_email IS NOT NULL THEN
        RETURN v_email;
    END IF;

    RETURN public.get_deterministic_auth_email(p_employee_id);
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

GRANT EXECUTE ON FUNCTION public.rpc_resolve_auth_email(TEXT) TO anon, authenticated;
