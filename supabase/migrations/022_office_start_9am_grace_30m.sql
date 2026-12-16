-- =====================================================================================
-- XOFFICE MIGRATION 022: OFFICE START 09:00 AM, ON-TIME WINDOW 09:00 AM - 09:30 AM
-- =====================================================================================
-- Safe, idempotent migration:
-- 1. Updates public.geofence_settings default & existing config to 09:00 AM start + 30 min window.
-- 2. Recomputes late_minutes and open status on existing public.attendance records
--    using Asia/Kolkata (+05:30) check-in clock time (<= 09:30 AM On Time, > 09:30 AM Late).
-- =====================================================================================

DO $$
BEGIN
  IF to_regclass('public.geofence_settings') IS NOT NULL THEN
    ALTER TABLE public.geofence_settings
      ALTER COLUMN work_start_hour SET DEFAULT 9,
      ALTER COLUMN work_start_minute SET DEFAULT 0,
      ALTER COLUMN grace_period_minutes SET DEFAULT 30;

    UPDATE public.geofence_settings
    SET
      work_start_hour = 9,
      work_start_minute = 0,
      grace_period_minutes = 30,
      updated_at = NOW()
    WHERE grace_period_minutes = 10
       OR (work_start_hour = 9 AND work_start_minute = 0 AND grace_period_minutes <> 30);
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.attendance') IS NOT NULL THEN
    WITH evaluated AS (
      SELECT
        id,
        status,
        COALESCE(check_out_time, check_out) AS resolved_out,
        (
          EXTRACT(HOUR FROM ((COALESCE(check_in_time, check_in) AT TIME ZONE 'Asia/Kolkata')::TIME))::INTEGER * 60
          + EXTRACT(MINUTE FROM ((COALESCE(check_in_time, check_in) AT TIME ZONE 'Asia/Kolkata')::TIME))::INTEGER
        ) AS checkin_min
      FROM public.attendance
      WHERE COALESCE(check_in_time, check_in) IS NOT NULL
        AND COALESCE(status, '') NOT IN ('absent', 'leave')
    )
    UPDATE public.attendance att
    SET
      late_minutes = CASE
        WHEN e.checkin_min > 570 THEN GREATEST(1, e.checkin_min - 540)
        ELSE 0
      END,
      status = CASE
        WHEN e.resolved_out IS NOT NULL OR e.status = 'completed' THEN 'completed'
        WHEN e.checkin_min > 570 THEN 'late'
        WHEN e.status = 'late' THEN 'working'
        ELSE COALESCE(e.status, 'working')
      END,
      updated_at = NOW()
    FROM evaluated e
    WHERE att.id = e.id
      AND (
        COALESCE(att.late_minutes, -1) <> CASE
          WHEN e.checkin_min > 570 THEN GREATEST(1, e.checkin_min - 540)
          ELSE 0
        END
        OR att.status IS DISTINCT FROM CASE
          WHEN e.resolved_out IS NOT NULL OR e.status = 'completed' THEN 'completed'
          WHEN e.checkin_min > 570 THEN 'late'
          WHEN e.status = 'late' THEN 'working'
          ELSE COALESCE(e.status, 'working')
        END
      );
  END IF;
END $$;
