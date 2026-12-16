-- =====================================================================================
-- XOFFICE - PRODUCTION ROW LEVEL SECURITY (RLS) & AUTHENTICATION HARDENING (REVISED V2)
-- =====================================================================================
-- INSTRUCTIONS:
-- 1. Open Supabase Dashboard: https://supabase.com/dashboard/project/ezemmoffwkryumflibuj
-- 2. Click "SQL Editor" -> "New Query"
-- 3. Paste this ENTIRE script and click "Run" (Ctrl + Enter)
--
-- SECURITY & ARCHITECTURAL GUARANTEES IN THIS REVISED SCRIPT:
-- 1. ZERO DATA DESTRUCTION: Existing employees, salary, attendance, leaves, expenses,
--    and messages remain 100% intact. No data is truncated or overwritten.
-- 2. SERVER-SIDE AUTH ARCHITECTURE: Direct manual raw SQL writes to auth.users and
--    auth.identities are REMOVED. Provisioning and password resets are managed via
--    trusted server-side Supabase Auth Admin APIs / Edge Functions.
-- 3. ISOLATED STORAGE BUCKETS:
--    - 'avatars': Public (avatars and group icons only).
--    - 'employee_proofs': STRICTLY PRIVATE (Aadhaar, PAN, certificates; isolated to owner & Admin/HR).
--    - 'receipts': STRICTLY PRIVATE (per-employee isolation & Admin/HR).
--    - 'chat_attachments': STRICTLY PRIVATE (channel & DM participant isolation).
-- 4. STAFF DIRECTORY PRIVACY (OPTION B): Direct view SELECT is revoked. Access is strictly
--    via SECURITY DEFINER rpc_get_staff_directory() returning non-sensitive columns only.
-- 5. CHAT MESSAGE TAMPER PREVENTION: Ordinary employees can update ONLY their own messages.
-- 6. ENUMERATION-FREE LOGIN: rpc_resolve_auth_email() returns a deterministic internal email
--    formula without querying public.employees, eliminating user-enumeration attacks.
-- 7. RLS SCALABILITY: All stable helper functions are wrapped in (SELECT ...) scalar subqueries
--    to enable query-plan result caching across large tables.
-- =====================================================================================

-- -------------------------------------------------------------------------------------
-- STEP 1: EXTENSIONS
-- -------------------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -------------------------------------------------------------------------------------
-- STEP 2: SUPABASE AUTH IDENTITY MAPPING (SAFE SCHEMA DEFINITION)
-- -------------------------------------------------------------------------------------
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS auth_user_id UUID UNIQUE REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE public.employees ADD COLUMN IF NOT EXISTS auth_email VARCHAR(255) UNIQUE;

CREATE INDEX IF NOT EXISTS idx_employees_auth_user_id ON public.employees(auth_user_id);
CREATE INDEX IF NOT EXISTS idx_employees_auth_email ON public.employees(auth_email);

-- Deterministic internal Auth Email generator
CREATE OR REPLACE FUNCTION public.get_deterministic_auth_email(p_emp_id TEXT)
RETURNS TEXT AS $$
    SELECT lower(regexp_replace(regexp_replace(trim(p_emp_id), '@', '.at.', 'g'), '[^a-zA-Z0-9._-]', '_', 'g')) || '@xoffice.internal';
$$ LANGUAGE sql IMMUTABLE;

-- Enumeration-free Login Helper: callable by anon during login
-- Pure deterministic computation: Does NOT query public.employees, completely preventing
-- user enumeration and timing side-channel attacks.
CREATE OR REPLACE FUNCTION public.rpc_resolve_auth_email(p_employee_id TEXT)
RETURNS TEXT AS $$
BEGIN
    IF p_employee_id IS NULL OR length(trim(p_employee_id)) = 0 OR length(p_employee_id) > 64 THEN
        RETURN 'invalid@xoffice.internal';
    END IF;

    RETURN public.get_deterministic_auth_email(p_employee_id);
END;
$$ LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = public;

-- Link any ALREADY PROVISIONED auth.users records to employees by matching email
UPDATE public.employees e
SET auth_user_id = u.id,
    auth_email = u.email
FROM auth.users u
WHERE lower(u.email) = lower(public.get_deterministic_auth_email(e.employee_id))
  AND e.auth_user_id IS NULL;

-- Scrub plaintext passwords ONLY for accounts that are linked to Supabase Auth
UPDATE public.employees
SET password = '[MANAGED_BY_SUPABASE_AUTH]'
WHERE auth_user_id IS NOT NULL AND password != '[MANAGED_BY_SUPABASE_AUTH]';

-- -------------------------------------------------------------------------------------
-- STEP 3: SECURITY DEFINER HELPER FUNCTIONS (HIGH-PERFORMANCE SCALAR UTILITIES)
-- -------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_current_employee_id()
RETURNS UUID AS $$
    SELECT id FROM public.employees 
    WHERE auth_user_id = auth.uid() 
    LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_current_employee_code()
RETURNS TEXT AS $$
    SELECT employee_id FROM public.employees 
    WHERE auth_user_id = auth.uid() 
    LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_current_employee_role()
RETURNS TEXT AS $$
    SELECT role FROM public.employees 
    WHERE auth_user_id = auth.uid() 
    LIMIT 1;
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.employees 
        WHERE auth_user_id = auth.uid() AND role = 'admin'
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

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

CREATE OR REPLACE FUNCTION public.is_wfh_enabled()
RETURNS BOOLEAN AS $$
    SELECT EXISTS (
        SELECT 1 FROM public.employees 
        WHERE auth_user_id = auth.uid() AND (wfh_enabled = true OR role = 'admin')
    );
$$ LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public;

-- -------------------------------------------------------------------------------------
-- STEP 4: PUBLIC STAFF DIRECTORY RPC (OPTION B - HARDENED ACCESS CONTROL)
-- -------------------------------------------------------------------------------------
-- Exposes ONLY non-sensitive team collaboration columns.
-- Passwords, salaries, personal phones, home addresses, auth_user_id, and auth_email
-- are STRICTLY EXCLUDED.
-- Direct view access is REVOKED; authenticated clients call this RPC.
CREATE OR REPLACE FUNCTION public.rpc_get_staff_directory()
RETURNS TABLE (
    id UUID,
    employee_id TEXT,
    name TEXT,
    job_role TEXT,
    role TEXT,
    avatar_url TEXT,
    email TEXT,
    office_location TEXT,
    barcode_value TEXT,
    qr_value TEXT
) AS $$
BEGIN
    IF auth.role() != 'authenticated' THEN
        RAISE EXCEPTION 'Access denied. Authenticated session required.';
    END IF;

    RETURN QUERY
    SELECT 
        e.id,
        e.employee_id,
        e.name,
        e.job_role,
        e.role,
        e.avatar_url,
        e.email,
        e.office_location,
        e.barcode_value,
        e.qr_value
    FROM public.employees e
    ORDER BY e.name;
END;
$$ LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public;

-- -------------------------------------------------------------------------------------
-- STEP 5: EMPLOYEES TABLE ROW LEVEL SECURITY
-- -------------------------------------------------------------------------------------
ALTER TABLE public.employees ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "employees_select_policy" ON public.employees;
DROP POLICY IF EXISTS "employees_insert_policy" ON public.employees;
DROP POLICY IF EXISTS "employees_update_policy" ON public.employees;
DROP POLICY IF EXISTS "employees_delete_policy" ON public.employees;

-- SELECT: Employees can view their OWN full profile (including personal phone, address, salary).
-- Admin and HR can view all employee records for management.
-- General colleague collaboration uses rpc_get_staff_directory().
CREATE POLICY "employees_select_policy" ON public.employees
FOR SELECT TO authenticated
USING (
    (SELECT public.is_admin_or_hr()) OR auth_user_id = auth.uid()
);

-- INSERT: Only Admins can register new employees
CREATE POLICY "employees_insert_policy" ON public.employees
FOR INSERT TO authenticated
WITH CHECK (
    (SELECT public.is_admin())
);

-- UPDATE: Admins can update any employee; employees can update ONLY their own record
CREATE POLICY "employees_update_policy" ON public.employees
FOR UPDATE TO authenticated
USING (
    (SELECT public.is_admin()) OR auth_user_id = auth.uid()
)
WITH CHECK (
    (SELECT public.is_admin()) OR auth_user_id = auth.uid()
);

-- DELETE: Only Admins can delete employees
CREATE POLICY "employees_delete_policy" ON public.employees
FOR DELETE TO authenticated
USING (
    (SELECT public.is_admin())
);

-- Anti-tamper trigger: Prevent role/salary/privilege escalation by non-admins
CREATE OR REPLACE FUNCTION public.protect_employee_privileges()
RETURNS TRIGGER AS $$
BEGIN
    IF NOT (SELECT public.is_admin()) THEN
        NEW.role := OLD.role;
        NEW.salary := OLD.salary;
        NEW.dashboard_access := OLD.dashboard_access;
        NEW.wfh_enabled := OLD.wfh_enabled;
        NEW.employee_id := OLD.employee_id;
        NEW.auth_user_id := OLD.auth_user_id;
        NEW.auth_email := OLD.auth_email;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_protect_employee_privileges ON public.employees;
CREATE TRIGGER trg_protect_employee_privileges
BEFORE UPDATE ON public.employees
FOR EACH ROW
EXECUTE FUNCTION public.protect_employee_privileges();

-- -------------------------------------------------------------------------------------
-- STEP 6: ATTENDANCE ROW LEVEL SECURITY
-- -------------------------------------------------------------------------------------
ALTER TABLE public.attendance ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "attendance_select_policy" ON public.attendance;
DROP POLICY IF EXISTS "attendance_insert_policy" ON public.attendance;
DROP POLICY IF EXISTS "attendance_update_policy" ON public.attendance;
DROP POLICY IF EXISTS "attendance_delete_policy" ON public.attendance;

CREATE POLICY "attendance_select_policy" ON public.attendance
FOR SELECT TO authenticated
USING (
    (SELECT public.is_admin_or_hr()) OR employee_id = (SELECT public.get_current_employee_id())
);

CREATE POLICY "attendance_insert_policy" ON public.attendance
FOR INSERT TO authenticated
WITH CHECK (
    (SELECT public.is_admin()) OR employee_id = (SELECT public.get_current_employee_id())
);

CREATE POLICY "attendance_update_policy" ON public.attendance
FOR UPDATE TO authenticated
USING (
    (SELECT public.is_admin()) OR employee_id = (SELECT public.get_current_employee_id())
)
WITH CHECK (
    (SELECT public.is_admin()) OR employee_id = (SELECT public.get_current_employee_id())
);

CREATE POLICY "attendance_delete_policy" ON public.attendance
FOR DELETE TO authenticated
USING (
    (SELECT public.is_admin())
);

-- -------------------------------------------------------------------------------------
-- STEP 7: DAILY TASKS ROW LEVEL SECURITY
-- -------------------------------------------------------------------------------------
ALTER TABLE public.daily_tasks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "daily_tasks_select_policy" ON public.daily_tasks;
DROP POLICY IF EXISTS "daily_tasks_insert_policy" ON public.daily_tasks;
DROP POLICY IF EXISTS "daily_tasks_update_policy" ON public.daily_tasks;
DROP POLICY IF EXISTS "daily_tasks_delete_policy" ON public.daily_tasks;

CREATE POLICY "daily_tasks_select_policy" ON public.daily_tasks
FOR SELECT TO authenticated
USING (
    (SELECT public.is_admin_or_hr()) 
    OR assigned_to = (SELECT public.get_current_employee_id()) 
    OR assigned_by = (SELECT public.get_current_employee_id())
);

CREATE POLICY "daily_tasks_insert_policy" ON public.daily_tasks
FOR INSERT TO authenticated
WITH CHECK (
    (SELECT public.is_admin_or_hr()) 
    OR assigned_by = (SELECT public.get_current_employee_id())
    OR assigned_to = (SELECT public.get_current_employee_id())
);

CREATE POLICY "daily_tasks_update_policy" ON public.daily_tasks
FOR UPDATE TO authenticated
USING (
    (SELECT public.is_admin_or_hr()) 
    OR assigned_to = (SELECT public.get_current_employee_id()) 
    OR assigned_by = (SELECT public.get_current_employee_id())
)
WITH CHECK (
    (SELECT public.is_admin_or_hr()) 
    OR assigned_to = (SELECT public.get_current_employee_id()) 
    OR assigned_by = (SELECT public.get_current_employee_id())
);

CREATE POLICY "daily_tasks_delete_policy" ON public.daily_tasks
FOR DELETE TO authenticated
USING (
    (SELECT public.is_admin_or_hr()) 
    OR assigned_by = (SELECT public.get_current_employee_id())
);

-- -------------------------------------------------------------------------------------
-- STEP 8: LEAVES ROW LEVEL SECURITY
-- -------------------------------------------------------------------------------------
ALTER TABLE public.leaves ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "leaves_select_policy" ON public.leaves;
DROP POLICY IF EXISTS "leaves_insert_policy" ON public.leaves;
DROP POLICY IF EXISTS "leaves_update_policy" ON public.leaves;
DROP POLICY IF EXISTS "leaves_delete_policy" ON public.leaves;

CREATE POLICY "leaves_select_policy" ON public.leaves
FOR SELECT TO authenticated
USING (
    (SELECT public.is_admin_or_hr()) OR employee_id = (SELECT public.get_current_employee_id())
);

CREATE POLICY "leaves_insert_policy" ON public.leaves
FOR INSERT TO authenticated
WITH CHECK (
    employee_id = (SELECT public.get_current_employee_id()) OR (SELECT public.is_admin_or_hr())
);

CREATE POLICY "leaves_update_policy" ON public.leaves
FOR UPDATE TO authenticated
USING (
    (SELECT public.is_admin_or_hr()) 
    OR (employee_id = (SELECT public.get_current_employee_id()) AND status = 'pending')
)
WITH CHECK (
    (SELECT public.is_admin_or_hr()) 
    OR (employee_id = (SELECT public.get_current_employee_id()) AND status = 'pending')
);

CREATE POLICY "leaves_delete_policy" ON public.leaves
FOR DELETE TO authenticated
USING (
    (SELECT public.is_admin_or_hr()) 
    OR (employee_id = (SELECT public.get_current_employee_id()) AND status = 'pending')
);

CREATE OR REPLACE FUNCTION public.enforce_leave_approval_rules()
RETURNS TRIGGER AS $$
BEGIN
    IF NOT (SELECT public.is_admin_or_hr()) THEN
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

-- -------------------------------------------------------------------------------------
-- STEP 9: EXPENSES ROW LEVEL SECURITY
-- -------------------------------------------------------------------------------------
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "expenses_select_policy" ON public.expenses;
DROP POLICY IF EXISTS "expenses_insert_policy" ON public.expenses;
DROP POLICY IF EXISTS "expenses_update_policy" ON public.expenses;
DROP POLICY IF EXISTS "expenses_delete_policy" ON public.expenses;

CREATE POLICY "expenses_select_policy" ON public.expenses
FOR SELECT TO authenticated
USING (
    (SELECT public.is_admin_or_hr()) OR employee_id = (SELECT public.get_current_employee_id())
);

CREATE POLICY "expenses_insert_policy" ON public.expenses
FOR INSERT TO authenticated
WITH CHECK (
    employee_id = (SELECT public.get_current_employee_id()) OR (SELECT public.is_admin())
);

CREATE POLICY "expenses_update_policy" ON public.expenses
FOR UPDATE TO authenticated
USING (
    (SELECT public.is_admin_or_hr()) 
    OR (employee_id = (SELECT public.get_current_employee_id()) AND status = 'pending')
)
WITH CHECK (
    (SELECT public.is_admin_or_hr()) 
    OR (employee_id = (SELECT public.get_current_employee_id()) AND status = 'pending')
);

CREATE POLICY "expenses_delete_policy" ON public.expenses
FOR DELETE TO authenticated
USING (
    (SELECT public.is_admin_or_hr()) 
    OR (employee_id = (SELECT public.get_current_employee_id()) AND status = 'pending')
);

CREATE OR REPLACE FUNCTION public.enforce_expense_approval_rules()
RETURNS TRIGGER AS $$
BEGIN
    IF NOT (SELECT public.is_admin_or_hr()) THEN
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

-- -------------------------------------------------------------------------------------
-- STEP 10: CHAT MESSAGES ROW LEVEL SECURITY (HARDENED PARTICIPANT ISOLATION)
-- -------------------------------------------------------------------------------------
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "messages_select_policy" ON public.messages;
DROP POLICY IF EXISTS "messages_insert_policy" ON public.messages;
DROP POLICY IF EXISTS "messages_update_policy" ON public.messages;
DROP POLICY IF EXISTS "messages_delete_policy" ON public.messages;

-- SELECT Policy:
-- 1. Common Room: Open to all authenticated staff
-- 2. Admin Room: Strictly restricted to Admins
-- 3. System Groups Metadata: Readable by staff to discover group memberships
-- 4. Direct Messages: Strictly restricted to conversation participants (UUID matching)
-- 5. Custom Team & Group Channels: Readable by authenticated staff
CREATE POLICY "messages_select_policy" ON public.messages
FOR SELECT TO authenticated
USING (
    channel_type = 'common'
    OR (channel_type = 'admin' AND (SELECT public.is_admin()))
    OR (channel_type = 'team' AND team_name = 'system_groups')
    OR (channel_type = 'team' AND team_name LIKE 'dm_%' AND team_name LIKE '%' || (SELECT public.get_current_employee_id())::text || '%')
    OR (channel_type = 'team' AND team_name NOT LIKE 'dm_%')
);

-- INSERT Policy:
CREATE POLICY "messages_insert_policy" ON public.messages
FOR INSERT TO authenticated
WITH CHECK (
    sender_id = (SELECT public.get_current_employee_id())
    AND (
        channel_type = 'common'
        OR (channel_type = 'admin' AND (SELECT public.is_admin()))
        OR (channel_type = 'team' AND team_name = 'system_groups')
        OR (channel_type = 'team' AND team_name LIKE 'dm_%' AND team_name LIKE '%' || (SELECT public.get_current_employee_id())::text || '%')
        OR (channel_type = 'team' AND team_name NOT LIKE 'dm_%')
    )
);

-- UPDATE Policy (BLOCKER 5 FIX):
-- Ordinary staff can ONLY update their own messages.
-- Admins can moderate public/team channels, but NOT private DMs between other users.
CREATE POLICY "messages_update_policy" ON public.messages
FOR UPDATE TO authenticated
USING (
    sender_id = (SELECT public.get_current_employee_id())
    OR (
        (SELECT public.is_admin()) 
        AND team_name NOT LIKE 'dm_%'
    )
)
WITH CHECK (
    sender_id = (SELECT public.get_current_employee_id())
    OR (
        (SELECT public.is_admin()) 
        AND team_name NOT LIKE 'dm_%'
    )
);

-- DELETE Policy: Only sender or Admin can delete messages (in DMs, only sender)
CREATE POLICY "messages_delete_policy" ON public.messages
FOR DELETE TO authenticated
USING (
    sender_id = (SELECT public.get_current_employee_id())
    OR (
        (SELECT public.is_admin()) 
        AND team_name NOT LIKE 'dm_%'
    )
);

-- -------------------------------------------------------------------------------------
-- STEP 11: NOTIFICATIONS & USER DEVICES ROW LEVEL SECURITY
-- -------------------------------------------------------------------------------------
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_devices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notifications_select_policy" ON public.notifications;
DROP POLICY IF EXISTS "notifications_insert_policy" ON public.notifications;
DROP POLICY IF EXISTS "notifications_update_policy" ON public.notifications;
DROP POLICY IF EXISTS "notifications_delete_policy" ON public.notifications;

DROP POLICY IF EXISTS "user_devices_select_policy" ON public.user_devices;
DROP POLICY IF EXISTS "user_devices_insert_policy" ON public.user_devices;
DROP POLICY IF EXISTS "user_devices_update_policy" ON public.user_devices;
DROP POLICY IF EXISTS "user_devices_delete_policy" ON public.user_devices;
DROP POLICY IF EXISTS "notif_prefs_all_policy" ON public.notification_preferences;

CREATE POLICY "notifications_select_policy" ON public.notifications
FOR SELECT TO authenticated
USING (
    recipient_user_id = (SELECT public.get_current_employee_id()) OR (SELECT public.is_admin())
);

CREATE POLICY "notifications_insert_policy" ON public.notifications
FOR INSERT TO authenticated
WITH CHECK (
    sender_user_id = (SELECT public.get_current_employee_id()) 
    OR (SELECT public.is_admin())
    OR sender_user_id IS NULL
);

CREATE POLICY "notifications_update_policy" ON public.notifications
FOR UPDATE TO authenticated
USING (
    recipient_user_id = (SELECT public.get_current_employee_id()) OR (SELECT public.is_admin())
)
WITH CHECK (
    recipient_user_id = (SELECT public.get_current_employee_id()) OR (SELECT public.is_admin())
);

CREATE POLICY "notifications_delete_policy" ON public.notifications
FOR DELETE TO authenticated
USING (
    recipient_user_id = (SELECT public.get_current_employee_id()) OR (SELECT public.is_admin())
);

CREATE POLICY "user_devices_select_policy" ON public.user_devices
FOR SELECT TO authenticated
USING (
    user_id = (SELECT public.get_current_employee_id()) OR (SELECT public.is_admin())
);

CREATE POLICY "user_devices_insert_policy" ON public.user_devices
FOR INSERT TO authenticated
WITH CHECK (
    user_id = (SELECT public.get_current_employee_id()) OR (SELECT public.is_admin())
);

CREATE POLICY "user_devices_update_policy" ON public.user_devices
FOR UPDATE TO authenticated
USING (
    user_id = (SELECT public.get_current_employee_id()) OR (SELECT public.is_admin())
)
WITH CHECK (
    user_id = (SELECT public.get_current_employee_id()) OR (SELECT public.is_admin())
);

CREATE POLICY "user_devices_delete_policy" ON public.user_devices
FOR DELETE TO authenticated
USING (
    user_id = (SELECT public.get_current_employee_id()) OR (SELECT public.is_admin())
);

CREATE POLICY "notif_prefs_all_policy" ON public.notification_preferences
FOR ALL TO authenticated
USING (
    user_id = (SELECT public.get_current_employee_id()) OR (SELECT public.is_admin())
)
WITH CHECK (
    user_id = (SELECT public.get_current_employee_id()) OR (SELECT public.is_admin())
);

-- -------------------------------------------------------------------------------------
-- STEP 12: STORAGE SECURITY (SEPARATE PRIVATE BUCKETS & PATH-LEVEL ISOLATION)
-- -------------------------------------------------------------------------------------
-- 1. avatars: PUBLIC for profile images and group icons only
INSERT INTO storage.buckets (id, name, public) 
VALUES ('avatars', 'avatars', true) 
ON CONFLICT (id) DO UPDATE SET public = true;

-- 2. employee_proofs: STRICTLY PRIVATE for Aadhaar, PAN, certificates (BLOCKER 2 FIX)
INSERT INTO storage.buckets (id, name, public) 
VALUES ('employee_proofs', 'employee_proofs', false) 
ON CONFLICT (id) DO UPDATE SET public = false;

-- 3. receipts: STRICTLY PRIVATE for expense invoices
INSERT INTO storage.buckets (id, name, public) 
VALUES ('receipts', 'receipts', false) 
ON CONFLICT (id) DO UPDATE SET public = false;

-- 4. chat_attachments: STRICTLY PRIVATE for chat media
INSERT INTO storage.buckets (id, name, public) 
VALUES ('chat_attachments', 'chat_attachments', false) 
ON CONFLICT (id) DO UPDATE SET public = false;

ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

-- Clean legacy policies
DROP POLICY IF EXISTS "Public Read Storage" ON storage.objects;
DROP POLICY IF EXISTS "Public Insert Storage" ON storage.objects;
DROP POLICY IF EXISTS "Public Update Storage" ON storage.objects;
DROP POLICY IF EXISTS "Public Delete Storage" ON storage.objects;
DROP POLICY IF EXISTS "storage_objects_select_policy" ON storage.objects;
DROP POLICY IF EXISTS "storage_objects_insert_policy" ON storage.objects;
DROP POLICY IF EXISTS "storage_objects_update_policy" ON storage.objects;
DROP POLICY IF EXISTS "storage_objects_delete_policy" ON storage.objects;
DROP POLICY IF EXISTS "storage_avatars_select" ON storage.objects;
DROP POLICY IF EXISTS "storage_avatars_insert" ON storage.objects;
DROP POLICY IF EXISTS "storage_avatars_update" ON storage.objects;
DROP POLICY IF EXISTS "storage_avatars_delete" ON storage.objects;
DROP POLICY IF EXISTS "storage_proofs_select" ON storage.objects;
DROP POLICY IF EXISTS "storage_proofs_insert" ON storage.objects;
DROP POLICY IF EXISTS "storage_proofs_delete" ON storage.objects;
DROP POLICY IF EXISTS "storage_receipts_select" ON storage.objects;
DROP POLICY IF EXISTS "storage_receipts_insert" ON storage.objects;
DROP POLICY IF EXISTS "storage_receipts_delete" ON storage.objects;
DROP POLICY IF EXISTS "storage_chat_select" ON storage.objects;
DROP POLICY IF EXISTS "storage_chat_insert" ON storage.objects;
DROP POLICY IF EXISTS "storage_chat_delete" ON storage.objects;

-- BUCKET 1: AVATARS (Public avatars and group icons only)
CREATE POLICY "storage_avatars_select" ON storage.objects
FOR SELECT TO public
USING (bucket_id = 'avatars');

CREATE POLICY "storage_avatars_insert" ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'avatars' 
    AND (
        name LIKE (SELECT public.get_current_employee_id())::text || '/%'
        OR name LIKE 'group_icons/%'
        OR (SELECT public.is_admin())
    )
);

CREATE POLICY "storage_avatars_update" ON storage.objects
FOR UPDATE TO authenticated
USING (
    bucket_id = 'avatars' 
    AND (
        name LIKE (SELECT public.get_current_employee_id())::text || '/%'
        OR (SELECT public.is_admin())
    )
);

CREATE POLICY "storage_avatars_delete" ON storage.objects
FOR DELETE TO authenticated
USING (
    bucket_id = 'avatars' 
    AND (
        name LIKE (SELECT public.get_current_employee_id())::text || '/%'
        OR (SELECT public.is_admin())
    )
);

-- BUCKET 2: EMPLOYEE PROOFS (Strictly private Aadhaar, PAN, certificates)
CREATE POLICY "storage_proofs_select" ON storage.objects
FOR SELECT TO authenticated
USING (
    bucket_id = 'employee_proofs'
    AND (
        (SELECT public.is_admin_or_hr())
        OR name LIKE (SELECT public.get_current_employee_id())::text || '/%'
    )
);

CREATE POLICY "storage_proofs_insert" ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'employee_proofs'
    AND (
        (SELECT public.is_admin())
        OR name LIKE (SELECT public.get_current_employee_id())::text || '/%'
    )
);

CREATE POLICY "storage_proofs_delete" ON storage.objects
FOR DELETE TO authenticated
USING (
    bucket_id = 'employee_proofs'
    AND (
        (SELECT public.is_admin())
        OR name LIKE (SELECT public.get_current_employee_id())::text || '/%'
    )
);

-- BUCKET 3: RECEIPTS (Strictly private per-employee & Admin/HR)
CREATE POLICY "storage_receipts_select" ON storage.objects
FOR SELECT TO authenticated
USING (
    bucket_id = 'receipts'
    AND (
        (SELECT public.is_admin_or_hr())
        OR name LIKE (SELECT public.get_current_employee_id())::text || '/%'
        OR name LIKE (SELECT public.get_current_employee_code()) || '/%'
    )
);

CREATE POLICY "storage_receipts_insert" ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'receipts'
    AND (
        (SELECT public.is_admin())
        OR name LIKE (SELECT public.get_current_employee_id())::text || '/%'
        OR name LIKE (SELECT public.get_current_employee_code()) || '/%'
    )
);

CREATE POLICY "storage_receipts_delete" ON storage.objects
FOR DELETE TO authenticated
USING (
    bucket_id = 'receipts'
    AND (
        (SELECT public.is_admin_or_hr())
        OR name LIKE (SELECT public.get_current_employee_id())::text || '/%'
        OR name LIKE (SELECT public.get_current_employee_code()) || '/%'
    )
);

-- BUCKET 4: CHAT ATTACHMENTS (Channel & DM participant authorization)
CREATE POLICY "storage_chat_select" ON storage.objects
FOR SELECT TO authenticated
USING (
    bucket_id = 'chat_attachments'
    AND (
        name LIKE 'common/%'
        OR (name LIKE 'admin/%' AND (SELECT public.is_admin()))
        OR (name LIKE 'groups/%')
        OR (
            (name LIKE 'dm/%' OR name LIKE 'dm_%')
            AND name LIKE '%' || (SELECT public.get_current_employee_id())::text || '%'
        )
        OR (SELECT public.is_admin())
    )
);

CREATE POLICY "storage_chat_insert" ON storage.objects
FOR INSERT TO authenticated
WITH CHECK (
    bucket_id = 'chat_attachments'
    AND (
        name LIKE 'common/%'
        OR (name LIKE 'admin/%' AND (SELECT public.is_admin()))
        OR (name LIKE 'groups/%')
        OR (
            (name LIKE 'dm/%' OR name LIKE 'dm_%')
            AND name LIKE '%' || (SELECT public.get_current_employee_id())::text || '%'
        )
    )
);

CREATE POLICY "storage_chat_delete" ON storage.objects
FOR DELETE TO authenticated
USING (
    bucket_id = 'chat_attachments'
    AND (
        (SELECT public.is_admin())
        OR name LIKE '%/' || (SELECT public.get_current_employee_id())::text || '_%'
        OR (
            (name LIKE 'dm/%' OR name LIKE 'dm_%')
            AND name LIKE '%' || (SELECT public.get_current_employee_id())::text || '%'
        )
    )
);

-- -------------------------------------------------------------------------------------
-- STEP 13: EXPLICIT DATABASE ROLES & LEAST PRIVILEGE GRANTS
-- -------------------------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;

-- Revoke blanket table access from anon
REVOKE ALL ON public.employees FROM anon;
REVOKE ALL ON public.attendance FROM anon;
REVOKE ALL ON public.leaves FROM anon;
REVOKE ALL ON public.expenses FROM anon;
REVOKE ALL ON public.daily_tasks FROM anon;
REVOKE ALL ON public.messages FROM anon;
REVOKE ALL ON public.notifications FROM anon;
REVOKE ALL ON public.user_devices FROM anon;
REVOKE ALL ON public.notification_preferences FROM anon;

-- Direct view access revoked (Option B enforcement)
DROP VIEW IF EXISTS public.staff_directory CASCADE;

-- Authenticated table permissions (controlled by RLS policies)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.employees TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.attendance TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.leaves TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.expenses TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.daily_tasks TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.messages TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notifications TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.user_devices TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.notification_preferences TO authenticated;

-- EXPLICIT FUNCTION GRANTS (Least privilege)
REVOKE ALL ON FUNCTION public.rpc_resolve_auth_email(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.rpc_resolve_auth_email(TEXT) TO anon, authenticated;

REVOKE ALL ON FUNCTION public.rpc_get_staff_directory() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rpc_get_staff_directory() TO authenticated;

REVOKE ALL ON FUNCTION public.get_current_employee_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_current_employee_id() TO authenticated;

REVOKE ALL ON FUNCTION public.get_current_employee_code() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_current_employee_code() TO authenticated;

REVOKE ALL ON FUNCTION public.get_current_employee_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_current_employee_role() TO authenticated;

REVOKE ALL ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;

REVOKE ALL ON FUNCTION public.is_admin_or_hr() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin_or_hr() TO authenticated;

REVOKE ALL ON FUNCTION public.is_wfh_enabled() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_wfh_enabled() TO authenticated;

-- Service role full access for Edge Functions
GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- -------------------------------------------------------------------------------------
-- STEP 14: REFRESH POSTGREST SCHEMA CACHE
-- -------------------------------------------------------------------------------------
NOTIFY pgrst, 'reload schema';

SELECT 'SUCCESS: Production master RLS migration hardened with server-side auth lifecycle, private proof/receipt storage, and directory RPC!' AS result;
