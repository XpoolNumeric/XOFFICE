-- =====================================================================================
-- XOFFICE MIGRATION 026: SCHEDULED ANNOUNCEMENTS & EXACT-TIME PUSH DISPATCHER
-- =====================================================================================
-- Safe, idempotent migration:
--   1. Creates `public.scheduled_notifications` table & indexes
--   2. Enables RLS checking BOTH `auth_user_id` AND `google_auth_user_id`
--   3. Provides admin-verified SECURITY DEFINER RPCs so both GoTrue JWT and legacy
--      hybrid employee logins can manage scheduled jobs safely without disabling RLS
-- =====================================================================================

CREATE TABLE IF NOT EXISTS public.scheduled_notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_by UUID REFERENCES public.employees(id) ON DELETE SET NULL,
    created_by_employee_id VARCHAR(50),
    created_by_name VARCHAR(255),
    target_type VARCHAR(30) NOT NULL CHECK (target_type IN ('all', 'team', 'particular', 'admins')),
    target_employee_ids UUID[] DEFAULT '{}'::uuid[],
    target_team_names TEXT[] DEFAULT '{}'::text[],
    team_message_mode VARCHAR(20) DEFAULT 'shared' CHECK (team_message_mode IN ('shared', 'separate')),
    per_team_drafts JSONB DEFAULT '[]'::jsonb,
    title VARCHAR(255),
    message TEXT,
    target_screen VARCHAR(120) DEFAULT '/notifications',
    priority VARCHAR(20) DEFAULT 'high' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
    category VARCHAR(50) DEFAULT 'ANNOUNCEMENT',
    scheduled_for TIMESTAMPTZ NOT NULL,
    scheduled_timezone VARCHAR(64) DEFAULT 'Asia/Kolkata',
    status VARCHAR(20) NOT NULL DEFAULT 'scheduled'
        CHECK (status IN ('scheduled', 'processing', 'sent', 'partial', 'failed', 'cancelled')),
    sent_at TIMESTAMPTZ,
    recipient_count INTEGER DEFAULT 0,
    devices_notified INTEGER DEFAULT 0,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_scheduled_notif_due
    ON public.scheduled_notifications (status, scheduled_for)
    WHERE status = 'scheduled';

CREATE INDEX IF NOT EXISTS idx_scheduled_notif_created_at
    ON public.scheduled_notifications (created_at DESC);

ALTER TABLE public.scheduled_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "scheduled_notifications_admin_select" ON public.scheduled_notifications;
DROP POLICY IF EXISTS "scheduled_notifications_admin_insert" ON public.scheduled_notifications;
DROP POLICY IF EXISTS "scheduled_notifications_admin_update" ON public.scheduled_notifications;
DROP POLICY IF EXISTS "scheduled_notifications_admin_delete" ON public.scheduled_notifications;

-- Self-contained dual-UID admin check (supports email/ID GoTrue AND Google Sign-In)
CREATE OR REPLACE FUNCTION public.is_scheduled_notif_admin()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.employees
    WHERE (auth_user_id = auth.uid() OR google_auth_user_id = auth.uid())
      AND lower(COALESCE(role, '')) = 'admin'
  );
$$;

CREATE POLICY "scheduled_notifications_admin_select"
    ON public.scheduled_notifications
    FOR SELECT
    TO authenticated
    USING (public.is_scheduled_notif_admin());

CREATE POLICY "scheduled_notifications_admin_insert"
    ON public.scheduled_notifications
    FOR INSERT
    TO authenticated
    WITH CHECK (public.is_scheduled_notif_admin());

CREATE POLICY "scheduled_notifications_admin_update"
    ON public.scheduled_notifications
    FOR UPDATE
    TO authenticated
    USING (public.is_scheduled_notif_admin())
    WITH CHECK (public.is_scheduled_notif_admin());

CREATE POLICY "scheduled_notifications_admin_delete"
    ON public.scheduled_notifications
    FOR DELETE
    TO authenticated
    USING (public.is_scheduled_notif_admin());

GRANT ALL ON TABLE public.scheduled_notifications TO authenticated, service_role;

-- Internal admin verifier: prefers active GoTrue JWT (`auth.uid()`), or validates explicit `p_admin_id` when hybrid session has `auth.uid() IS NULL`
CREATE OR REPLACE FUNCTION public._assert_scheduled_notif_admin(p_admin_id UUID DEFAULT NULL)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_emp_id UUID;
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NOT NULL THEN
    SELECT id INTO v_emp_id
    FROM public.employees
    WHERE (auth_user_id = v_uid OR google_auth_user_id = v_uid)
      AND lower(COALESCE(role, '')) = 'admin'
    LIMIT 1;

    IF v_emp_id IS NULL THEN
      RAISE EXCEPTION 'Forbidden: Active authenticated user is not an administrator.'
        USING ERRCODE = '42501';
    END IF;
    RETURN v_emp_id;
  END IF;

  IF p_admin_id IS NULL THEN
    RAISE EXCEPTION 'Unauthorized: Admin ID or active session is required.'
      USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_emp_id
  FROM public.employees
  WHERE id = p_admin_id
    AND lower(COALESCE(role, '')) = 'admin'
  LIMIT 1;

  IF v_emp_id IS NULL THEN
    RAISE EXCEPTION 'Forbidden: Referenced user does not hold admin privileges.'
      USING ERRCODE = '42501';
  END IF;

  RETURN v_emp_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_fetch_scheduled_notifications(
  p_admin_id UUID DEFAULT NULL,
  p_limit INTEGER DEFAULT 50
)
RETURNS SETOF public.scheduled_notifications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public._assert_scheduled_notif_admin(p_admin_id);
  RETURN QUERY
  SELECT *
  FROM public.scheduled_notifications
  ORDER BY scheduled_for ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 100));
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_create_scheduled_notification(
  p_admin_id UUID,
  p_payload JSONB
)
RETURNS public.scheduled_notifications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_admin_uuid UUID;
  v_emp RECORD;
  v_row public.scheduled_notifications;
BEGIN
  v_admin_uuid := public._assert_scheduled_notif_admin(p_admin_id);
  SELECT id, employee_id, name INTO v_emp FROM public.employees WHERE id = v_admin_uuid;

  INSERT INTO public.scheduled_notifications (
    created_by,
    created_by_employee_id,
    created_by_name,
    target_type,
    target_employee_ids,
    target_team_names,
    team_message_mode,
    per_team_drafts,
    title,
    message,
    target_screen,
    priority,
    category,
    scheduled_for,
    scheduled_timezone,
    status,
    recipient_count,
    devices_notified
  )
  VALUES (
    v_emp.id,
    COALESCE(NULLIF(p_payload->>'created_by_employee_id', ''), v_emp.employee_id),
    COALESCE(NULLIF(p_payload->>'created_by_name', ''), v_emp.name, 'Administrator'),
    p_payload->>'target_type',
    COALESCE(
      ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_payload->'target_employee_ids', '[]'::jsonb))::uuid),
      '{}'::uuid[]
    ),
    COALESCE(
      ARRAY(SELECT jsonb_array_elements_text(COALESCE(p_payload->'target_team_names', '[]'::jsonb))),
      '{}'::text[]
    ),
    COALESCE(NULLIF(p_payload->>'team_message_mode', ''), 'shared'),
    COALESCE(p_payload->'per_team_drafts', '[]'::jsonb),
    COALESCE(p_payload->>'title', ''),
    COALESCE(p_payload->>'message', ''),
    COALESCE(NULLIF(p_payload->>'target_screen', ''), '/notifications'),
    COALESCE(NULLIF(p_payload->>'priority', ''), 'high'),
    COALESCE(NULLIF(p_payload->>'category', ''), 'ANNOUNCEMENT'),
    (p_payload->>'scheduled_for')::timestamptz,
    COALESCE(NULLIF(p_payload->>'scheduled_timezone', ''), 'Asia/Kolkata'),
    'scheduled',
    COALESCE((p_payload->>'recipient_count')::integer, 0),
    0
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_claim_scheduled_notification(
  p_admin_id UUID,
  p_job_id UUID
)
RETURNS public.scheduled_notifications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.scheduled_notifications;
BEGIN
  PERFORM public._assert_scheduled_notif_admin(p_admin_id);
  UPDATE public.scheduled_notifications
  SET status = 'processing', updated_at = NOW()
  WHERE id = p_job_id AND status = 'scheduled'
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_complete_scheduled_notification(
  p_admin_id UUID,
  p_job_id UUID,
  p_status TEXT,
  p_recipient_count INTEGER DEFAULT 0,
  p_devices_notified INTEGER DEFAULT 0,
  p_error_message TEXT DEFAULT NULL
)
RETURNS public.scheduled_notifications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.scheduled_notifications;
BEGIN
  PERFORM public._assert_scheduled_notif_admin(p_admin_id);
  UPDATE public.scheduled_notifications
  SET
    status = p_status,
    sent_at = CASE WHEN p_status IN ('sent', 'partial') THEN NOW() ELSE sent_at END,
    recipient_count = COALESCE(p_recipient_count, recipient_count),
    devices_notified = COALESCE(p_devices_notified, devices_notified),
    error_message = p_error_message,
    updated_at = NOW()
  WHERE id = p_job_id
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_cancel_scheduled_notification(
  p_admin_id UUID,
  p_job_id UUID
)
RETURNS public.scheduled_notifications
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.scheduled_notifications;
BEGIN
  PERFORM public._assert_scheduled_notif_admin(p_admin_id);
  UPDATE public.scheduled_notifications
  SET status = 'cancelled', updated_at = NOW()
  WHERE id = p_job_id AND status = 'scheduled'
  RETURNING * INTO v_row;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.rpc_delete_scheduled_notification(
  p_admin_id UUID,
  p_job_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM public._assert_scheduled_notif_admin(p_admin_id);
  DELETE FROM public.scheduled_notifications WHERE id = p_job_id;
  RETURN FOUND;
END;
$$;

GRANT EXECUTE ON FUNCTION public.is_scheduled_notif_admin() TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.rpc_fetch_scheduled_notifications(UUID, INTEGER) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.rpc_create_scheduled_notification(UUID, JSONB) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.rpc_claim_scheduled_notification(UUID, UUID) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.rpc_complete_scheduled_notification(UUID, UUID, TEXT, INTEGER, INTEGER, TEXT) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.rpc_cancel_scheduled_notification(UUID, UUID) TO authenticated, anon;
GRANT EXECUTE ON FUNCTION public.rpc_delete_scheduled_notification(UUID, UUID) TO authenticated, anon;

-- Optional: Enable background pg_cron execution if pg_cron + pg_net are enabled on project:
-- SELECT cron.schedule(
--   'xoffice-scheduled-notifications-dispatch',
--   '* * * * *',
--   $$
--   SELECT net.http_post(
--     url := 'https://ezemmoffwkryumflibuj.supabase.co/functions/v1/scheduled-notifications',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'Authorization', 'Bearer <YOUR_SUPABASE_SERVICE_ROLE_KEY>'
--     ),
--     body := '{"action":"dispatch_due"}'::jsonb
--   );
--   $$
-- );
