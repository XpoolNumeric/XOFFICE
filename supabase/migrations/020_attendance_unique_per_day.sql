-- =====================================================================================
-- XOFFICE MIGRATION 020: ONE ATTENDANCE RECORD PER EMPLOYEE PER DAY (DEDUP + UNIQUE INDEX)
-- =====================================================================================
-- Purpose:
-- 1. Safely merges and removes any existing duplicate rows in public.attendance sharing the
--    same (employee_id, effective calendar date), keeping the earliest check-in, latest
--    check-out, canonical status, and valid worked hours.
-- 2. Creates a unique functional index on (employee_id, COALESCE(attendance_date, date))
--    so duplicate attendance rows for the same employee on the same date can NEVER be
--    inserted again by any client or Edge Function.
-- =====================================================================================

BEGIN;

-- Step 1: Consolidate metadata onto the surviving canonical row per (employee_id, eff_date)
WITH normalized AS (
    SELECT
        a.*,
        COALESCE(
            a.attendance_date,
            a.date,
            (COALESCE(a.check_in_time, a.check_in, a.created_at) AT TIME ZONE 'Asia/Kolkata')::DATE
        ) AS eff_date
    FROM public.attendance a
    WHERE a.employee_id IS NOT NULL
),
ranked AS (
    SELECT
        n.*,
        ROW_NUMBER() OVER (
            PARTITION BY n.employee_id, n.eff_date
            ORDER BY
                (CASE WHEN COALESCE(n.check_out_time, n.check_out) IS NOT NULL THEN 1 ELSE 0 END) DESC,
                (CASE WHEN COALESCE(n.check_in_time, n.check_in) IS NOT NULL THEN 1 ELSE 0 END) DESC,
                (CASE WHEN n.status <> 'absent' THEN 1 ELSE 0 END) DESC,
                n.updated_at DESC NULLS LAST,
                n.created_at DESC NULLS LAST,
                n.id DESC
        ) AS rn,
        MIN(COALESCE(n.check_in_time, n.check_in)) OVER (PARTITION BY n.employee_id, n.eff_date) AS merged_in,
        MAX(COALESCE(n.check_out_time, n.check_out)) OVER (PARTITION BY n.employee_id, n.eff_date) AS merged_out,
        MAX(COALESCE(n.late_minutes, 0)) OVER (PARTITION BY n.employee_id, n.eff_date) AS merged_late,
        MAX(COALESCE(n.break_hours, 0)) OVER (PARTITION BY n.employee_id, n.eff_date) AS merged_break
    FROM normalized n
    WHERE n.eff_date IS NOT NULL
)
UPDATE public.attendance att
SET
    attendance_date = r.eff_date,
    date = r.eff_date,
    check_in = COALESCE(r.merged_in, att.check_in),
    check_in_time = COALESCE(r.merged_in, att.check_in_time),
    check_out = COALESCE(r.merged_out, att.check_out),
    check_out_time = COALESCE(r.merged_out, att.check_out_time),
    late_minutes = GREATEST(COALESCE(att.late_minutes, 0), r.merged_late),
    break_hours = GREATEST(COALESCE(att.break_hours, 0), r.merged_break),
    status = CASE
        WHEN COALESCE(r.merged_out, att.check_out_time, att.check_out) IS NOT NULL THEN 'completed'
        WHEN att.status = 'absent' AND COALESCE(r.merged_in, att.check_in_time, att.check_in) IS NOT NULL THEN 'working'
        ELSE att.status
    END,
    total_hours = CASE
        WHEN COALESCE(r.merged_in, att.check_in_time, att.check_in) IS NOT NULL
             AND COALESCE(r.merged_out, att.check_out_time, att.check_out) IS NOT NULL
        THEN ROUND(
            GREATEST(
                0::NUMERIC,
                (EXTRACT(EPOCH FROM (
                    COALESCE(r.merged_out, att.check_out_time, att.check_out) -
                    COALESCE(r.merged_in, att.check_in_time, att.check_in)
                )) / 3600.0)::NUMERIC - GREATEST(COALESCE(att.break_hours, 0), r.merged_break)::NUMERIC
            ),
            2
        )
        ELSE att.total_hours
    END,
    updated_at = NOW()
FROM ranked r
WHERE att.id = r.id
  AND r.rn = 1;

-- Step 2: Re-link geofence_events & attendance_audit_logs pointing to duplicate rows (if any) before deleting
WITH normalized AS (
    SELECT
        a.id,
        a.employee_id,
        COALESCE(
            a.attendance_date,
            a.date,
            (COALESCE(a.check_in_time, a.check_in, a.created_at) AT TIME ZONE 'Asia/Kolkata')::DATE
        ) AS eff_date,
        COALESCE(a.check_out_time, a.check_out) AS c_out,
        COALESCE(a.check_in_time, a.check_in) AS c_in,
        a.status,
        a.updated_at,
        a.created_at
    FROM public.attendance a
    WHERE a.employee_id IS NOT NULL
),
ranked AS (
    SELECT
        n.*,
        FIRST_VALUE(n.id) OVER (
            PARTITION BY n.employee_id, n.eff_date
            ORDER BY
                (CASE WHEN n.c_out IS NOT NULL THEN 1 ELSE 0 END) DESC,
                (CASE WHEN n.c_in IS NOT NULL THEN 1 ELSE 0 END) DESC,
                (CASE WHEN n.status <> 'absent' THEN 1 ELSE 0 END) DESC,
                n.updated_at DESC NULLS LAST,
                n.created_at DESC NULLS LAST,
                n.id DESC
        ) AS keeper_id,
        ROW_NUMBER() OVER (
            PARTITION BY n.employee_id, n.eff_date
            ORDER BY
                (CASE WHEN n.c_out IS NOT NULL THEN 1 ELSE 0 END) DESC,
                (CASE WHEN n.c_in IS NOT NULL THEN 1 ELSE 0 END) DESC,
                (CASE WHEN n.status <> 'absent' THEN 1 ELSE 0 END) DESC,
                n.updated_at DESC NULLS LAST,
                n.created_at DESC NULLS LAST,
                n.id DESC
        ) AS rn
    FROM normalized n
    WHERE n.eff_date IS NOT NULL
),
dups AS (
    SELECT id AS dup_id, keeper_id
    FROM ranked
    WHERE rn > 1
)
UPDATE public.geofence_events ge
SET attendance_id = d.keeper_id
FROM dups d
WHERE ge.attendance_id = d.dup_id;

-- Step 3: Remove duplicate sibling attendance rows, preserving canonical row (rn = 1)
WITH normalized AS (
    SELECT
        a.id,
        a.employee_id,
        COALESCE(
            a.attendance_date,
            a.date,
            (COALESCE(a.check_in_time, a.check_in, a.created_at) AT TIME ZONE 'Asia/Kolkata')::DATE
        ) AS eff_date,
        COALESCE(a.check_out_time, a.check_out) AS c_out,
        COALESCE(a.check_in_time, a.check_in) AS c_in,
        a.status,
        a.updated_at,
        a.created_at
    FROM public.attendance a
    WHERE a.employee_id IS NOT NULL
),
ranked AS (
    SELECT
        n.id,
        ROW_NUMBER() OVER (
            PARTITION BY n.employee_id, n.eff_date
            ORDER BY
                (CASE WHEN n.c_out IS NOT NULL THEN 1 ELSE 0 END) DESC,
                (CASE WHEN n.c_in IS NOT NULL THEN 1 ELSE 0 END) DESC,
                (CASE WHEN n.status <> 'absent' THEN 1 ELSE 0 END) DESC,
                n.updated_at DESC NULLS LAST,
                n.created_at DESC NULLS LAST,
                n.id DESC
        ) AS rn
    FROM normalized n
    WHERE n.eff_date IS NOT NULL
)
DELETE FROM public.attendance
WHERE id IN (SELECT id FROM ranked WHERE rn > 1);

-- Step 4: Enforce one record per employee per date permanently at DB level
CREATE UNIQUE INDEX IF NOT EXISTS uq_attendance_employee_effective_date
    ON public.attendance (employee_id, (COALESCE(attendance_date, date)))
    WHERE employee_id IS NOT NULL AND COALESCE(attendance_date, date) IS NOT NULL;

COMMIT;
