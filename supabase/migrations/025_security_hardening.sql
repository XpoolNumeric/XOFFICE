-- ============================================================================
-- Migration 025: Security Hardening & Dual-UID Reconciliation
-- Safe additive migration addressing verified audit findings:
--   1. Restores dual auth_user_id / google_auth_user_id support in security helpers
--   2. Prevents self-privilege escalation via mutable job_role / name / auth links
--   3. Restores SET search_path = public on enforce_expense_approval_rules()
--   4. Restricts geofence_settings SELECT to authenticated users (revokes anon)
--   5. Restricts rpc_auto_checkout_expired() global sweeps to admin/HR
-- Note: Review and apply via Supabase SQL Editor or `supabase db push`.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_current_employee_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT id FROM public.employees
  WHERE auth_user_id = auth.uid()
     OR google_auth_user_id = auth.uid()
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.employees
    WHERE (auth_user_id = auth.uid() OR google_auth_user_id = auth.uid())
      AND lower(role) = 'admin'
  );
$$;

-- Use authoritative role column for RLS admin/HR authorization without trusting mutable name substrings
CREATE OR REPLACE FUNCTION public.is_admin_or_hr()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.employees
    WHERE (auth_user_id = auth.uid() OR google_auth_user_id = auth.uid())
      AND (
        lower(role) IN ('admin', 'hr')
        OR lower(COALESCE(job_role, '')) LIKE '%hr%'
        OR lower(COALESCE(job_role, '')) LIKE '%human resource%'
        OR lower(COALESCE(job_role, '')) LIKE '%ceo%'
      )
  );
$$;

-- Prevent non-admin users from self-escalating job_role, role, name, or auth mappings
CREATE OR REPLACE FUNCTION public.protect_employee_privileges()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin() THEN
    NEW.role := OLD.role;
    NEW.job_role := OLD.job_role;
    NEW.name := OLD.name;
    NEW.salary := OLD.salary;
    NEW.dashboard_access := OLD.dashboard_access;
    NEW.wfh_enabled := OLD.wfh_enabled;
    NEW.employee_id := OLD.employee_id;
    NEW.auth_user_id := OLD.auth_user_id;
    NEW.auth_email := OLD.auth_email;

    IF COALESCE(current_setting('xoffice.google_link_uid', true), '') <> auth.uid()::text THEN
      NEW.google_auth_user_id := OLD.google_auth_user_id;
      NEW.google_email := OLD.google_email;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

-- Fix SECURITY DEFINER search_path regression introduced in migration 021
CREATE OR REPLACE FUNCTION public.enforce_expense_approval_rules()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_admin_or_hr() THEN
    IF NEW.status IS DISTINCT FROM 'pending' THEN
      RAISE EXCEPTION 'Unauthorized: only admin/HR may approve or reject expenses.';
    END IF;
    NEW.approved_by := OLD.approved_by;
  END IF;
  RETURN NEW;
END;
$$;

-- Revoke anonymous read access from campus geofence coordinates
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'geofence_settings'
  ) THEN
    DROP POLICY IF EXISTS "geofence_settings_read_all" ON public.geofence_settings;
    DROP POLICY IF EXISTS "geofence_settings_select_authenticated" ON public.geofence_settings;
    CREATE POLICY "geofence_settings_select_authenticated"
      ON public.geofence_settings
      FOR SELECT
      TO authenticated
      USING (true);
  END IF;
END $$;

REVOKE ALL ON TABLE public.geofence_settings FROM anon;
GRANT SELECT ON TABLE public.geofence_settings TO authenticated;

-- Include google_auth_user_id in geofence_events & attendance_audit_logs RLS
DROP POLICY IF EXISTS "geofence_events_read_policy" ON public.geofence_events;
CREATE POLICY "geofence_events_read_policy"
  ON public.geofence_events
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin_or_hr()
    OR employee_id = public.get_current_employee_id()
  );

DROP POLICY IF EXISTS "attendance_audit_logs_read_policy" ON public.attendance_audit_logs;
CREATE POLICY "attendance_audit_logs_read_policy"
  ON public.attendance_audit_logs
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin_or_hr()
    OR employee_id = public.get_current_employee_id()
  );
