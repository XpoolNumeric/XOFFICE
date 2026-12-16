-- =====================================================================================
-- XOFFICE MIGRATION 024: MULTI-SESSION ATTENDANCE & POST-6PM RESUME SUPPORT
-- =====================================================================================
-- Safe, idempotent migration:
-- 1. Adds `work_sessions JSONB DEFAULT '[]'::jsonb` to `public.attendance` while keeping
--    strictly 1 row per (employee_id, date) (`uq_attendance_employee_effective_date`).
-- 2. Backfills `work_sessions` for existing checked-in/completed rows cleanly.
-- 3. Updates `public.auto_checkout_six_pm()` so daytime open sessions (< 18:00 IST)
--    auto-close at 06:00 PM IST while post-6:00 PM resumed sessions stay open until
--    manual Stop/Check-Out (or midnight rollover) and accumulate Session 1 + Session 2...
-- =====================================================================================

BEGIN;

ALTER TABLE IF EXISTS public.attendance
    ADD COLUMN IF NOT EXISTS work_sessions JSONB DEFAULT '[]'::jsonb;

-- Backfill single initial session into work_sessions where missing/empty
UPDATE public.attendance att
SET work_sessions = jsonb_build_array(
    jsonb_strip_nulls(
        jsonb_build_object(
            'session_number', 1,
            'check_in', COALESCE(att.check_in_time, att.check_in),
            'check_out', COALESCE(att.check_out_time, att.check_out),
            'duration_hours', ROUND(COALESCE(att.total_hours, 0)::NUMERIC, 2),
            'attendance_type', COALESCE(att.attendance_type, 'office'),
            'scan_method', COALESCE(att.scan_method, 'manual')
        )
    )
)
WHERE COALESCE(att.check_in_time, att.check_in) IS NOT NULL
  AND COALESCE(att.status, '') NOT IN ('absent', 'leave')
  AND (att.work_sessions IS NULL OR jsonb_array_length(att.work_sessions) = 0);

-- Update auto_checkout_six_pm() to evaluate the ACTIVE session start time rather than
-- only the morning's earliest check_in_time, allowing late/evening resumes after 6:00 PM.
CREATE OR REPLACE FUNCTION public.auto_checkout_six_pm()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_now_ist TIMESTAMP := (NOW() AT TIME ZONE 'Asia/Kolkata');
    v_today_ist DATE := (NOW() AT TIME ZONE 'Asia/Kolkata')::DATE;
    v_updated_count INTEGER := 0;
BEGIN
    WITH target_rows AS (
        SELECT
            a.id,
            COALESCE(
                a.attendance_date,
                a.date,
                (COALESCE(a.check_in_time, a.check_in, a.created_at) AT TIME ZONE 'Asia/Kolkata')::DATE
            ) AS eff_date,
            COALESCE(a.check_in_time, a.check_in, a.created_at) AS eff_checkin,
            COALESCE(
                NULLIF(
                    (
                        SELECT (elem->>'check_in')::TIMESTAMPTZ
                        FROM jsonb_array_elements(COALESCE(a.work_sessions, '[]'::jsonb)) elem
                        WHERE elem->>'check_out' IS NULL
                        ORDER BY (elem->>'check_in')::TIMESTAMPTZ DESC
                        LIMIT 1
                    ),
                    NULL
                ),
                CASE
                    WHEN COALESCE(a.total_hours, 0) > 0 AND a.break_end IS NOT NULL AND a.break_end > COALESCE(a.check_in_time, a.check_in, a.created_at)
                    THEN a.break_end
                    ELSE NULL
                END,
                COALESCE(a.check_in_time, a.check_in, a.created_at)
            ) AS active_session_start,
            COALESCE(a.break_hours, 0) AS eff_break_hours,
            a.overtime_minutes AS existing_ot_mins
        FROM public.attendance a
        WHERE a.check_out_time IS NULL
          AND a.check_out IS NULL
          AND COALESCE(a.status, 'working') NOT IN ('absent', 'leave')
          AND COALESCE(a.check_in_time, a.check_in) IS NOT NULL
    ),
    calculated AS (
        SELECT
            tr.id,
            CASE
                WHEN (tr.active_session_start AT TIME ZONE 'Asia/Kolkata') < ((tr.eff_date::TEXT || ' 18:00:00')::TIMESTAMP)
                THEN ((tr.eff_date::TEXT || ' 18:00:00')::TIMESTAMP AT TIME ZONE 'Asia/Kolkata')
                ELSE ((tr.eff_date::TEXT || ' 23:59:59')::TIMESTAMP AT TIME ZONE 'Asia/Kolkata')
            END AS target_checkout_ts,
            tr.eff_checkin,
            tr.active_session_start,
            tr.eff_break_hours,
            tr.existing_ot_mins,
            tr.eff_date
        FROM target_rows tr
        WHERE
            (
                (tr.active_session_start AT TIME ZONE 'Asia/Kolkata') < ((tr.eff_date::TEXT || ' 18:00:00')::TIMESTAMP)
                AND v_now_ist >= ((tr.eff_date::TEXT || ' 18:00:00')::TIMESTAMP)
            )
            OR (
                (tr.active_session_start AT TIME ZONE 'Asia/Kolkata') >= ((tr.eff_date::TEXT || ' 18:00:00')::TIMESTAMP)
                AND tr.eff_date < v_today_ist
            )
    )
    UPDATE public.attendance att
    SET
        check_out = c.target_checkout_ts,
        check_out_time = c.target_checkout_ts,
        status = 'completed',
        total_hours = ROUND(
            GREATEST(
                0::NUMERIC,
                (EXTRACT(EPOCH FROM (c.target_checkout_ts - c.eff_checkin)) / 3600.0)::NUMERIC - COALESCE(c.eff_break_hours, 0)::NUMERIC
            ),
            2
        ),
        overtime_minutes = COALESCE(
            c.existing_ot_mins,
            GREATEST(
                0,
                ROUND(
                    (
                        GREATEST(
                            0::NUMERIC,
                            (EXTRACT(EPOCH FROM (c.target_checkout_ts - c.eff_checkin)) / 3600.0)::NUMERIC - COALESCE(c.eff_break_hours, 0)::NUMERIC
                        ) - 8.0
                    ) * 60
                )::INTEGER
            )
        ),
        work_sessions = CASE
            WHEN att.work_sessions IS NOT NULL AND jsonb_array_length(att.work_sessions) > 0 THEN (
                SELECT jsonb_agg(
                    CASE
                        WHEN (elem->>'check_out') IS NULL THEN
                            elem || jsonb_build_object(
                                'check_out', c.target_checkout_ts,
                                'duration_hours', ROUND(
                                    GREATEST(
                                        0::NUMERIC,
                                        (EXTRACT(EPOCH FROM (c.target_checkout_ts - COALESCE((elem->>'check_in')::TIMESTAMPTZ, c.active_session_start))) / 3600.0)::NUMERIC
                                    ),
                                    2
                                ),
                                'auto_checked_out', true
                            )
                        ELSE elem
                    END
                )
                FROM jsonb_array_elements(att.work_sessions) elem
            )
            ELSE att.work_sessions
        END,
        updated_at = NOW()
    FROM calculated c
    WHERE att.id = c.id
      AND att.check_out_time IS NULL
      AND att.check_out IS NULL;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;
    RETURN v_updated_count;
END;
$$;

COMMIT;
