-- =====================================================================================
-- XOFFICE MIGRATION 015: AUTOMATIC 6:00 PM IST CHECK-OUT (PG_CRON + BACKFILL)
-- =====================================================================================
-- Purpose:
-- 1. Automatically closes any open attendance session (check_out / check_out_time IS NULL)
--    at 06:00 PM IST (18:00:00 Asia/Kolkata) once that shift date reaches or passes 6:00 PM.
-- 2. For late evening check-ins created ON/AFTER 18:00 IST, closes at 23:59:59 IST only
--    after the calendar date rolls over so negative durations never occur.
-- 3. Immediately backfills all overdue past open rows (e.g., yesterday's unclosed shifts).
-- 4. Schedules pg_cron daily at 12:30 UTC (18:00 IST) when pg_cron is enabled.
-- =====================================================================================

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
            COALESCE(a.attendance_date, a.date, (COALESCE(a.check_in_time, a.check_in, a.created_at) AT TIME ZONE 'Asia/Kolkata')::DATE) AS eff_date,
            COALESCE(a.check_in_time, a.check_in, a.created_at) AS eff_checkin,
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
                WHEN (tr.eff_checkin AT TIME ZONE 'Asia/Kolkata') < ((tr.eff_date::TEXT || ' 18:00:00')::TIMESTAMP)
                THEN ((tr.eff_date::TEXT || ' 18:00:00')::TIMESTAMP AT TIME ZONE 'Asia/Kolkata')
                ELSE ((tr.eff_date::TEXT || ' 23:59:59')::TIMESTAMP AT TIME ZONE 'Asia/Kolkata')
            END AS target_checkout_ts,
            tr.eff_checkin,
            tr.eff_break_hours,
            tr.existing_ot_mins,
            tr.eff_date
        FROM target_rows tr
        WHERE
            (
                (tr.eff_checkin AT TIME ZONE 'Asia/Kolkata') < ((tr.eff_date::TEXT || ' 18:00:00')::TIMESTAMP)
                AND v_now_ist >= ((tr.eff_date::TEXT || ' 18:00:00')::TIMESTAMP)
            )
            OR (
                (tr.eff_checkin AT TIME ZONE 'Asia/Kolkata') >= ((tr.eff_date::TEXT || ' 18:00:00')::TIMESTAMP)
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
        updated_at = NOW()
    FROM calculated c
    WHERE att.id = c.id
      AND att.check_out_time IS NULL
      AND att.check_out IS NULL;

    GET DIAGNOSTICS v_updated_count = ROW_COUNT;
    RETURN v_updated_count;
END;
$$;

-- Optional client/authenticated RPC wrapper
CREATE OR REPLACE FUNCTION public.rpc_auto_checkout_expired()
RETURNS INTEGER
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT public.auto_checkout_six_pm();
$$;

GRANT EXECUTE ON FUNCTION public.rpc_auto_checkout_expired() TO authenticated;

-- Immediate backfill for all past unclosed sessions (e.g. yesterday's 10:53 AM / 12:34 PM rows)
SELECT public.auto_checkout_six_pm();

-- Schedule daily 06:00 PM IST (12:30 UTC) automatic check-out via pg_cron when available
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
        PERFORM cron.unschedule('xoffice-auto-6pm-checkout')
        WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'xoffice-auto-6pm-checkout');

        PERFORM cron.schedule(
            'xoffice-auto-6pm-checkout',
            '30 12 * * *',
            'SELECT public.auto_checkout_six_pm();'
        );
    END IF;
EXCEPTION
    WHEN OTHERS THEN
        NULL;
END $$;
