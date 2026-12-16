-- =====================================================================================
-- XOFFICE TSK-002: GPS-BASED AUTOMATIC ATTENDANCE & CAMPUS GEOFENCING MIGRATION
-- =====================================================================================
-- Safe, idempotent migration adapted to existing Xoffice tables:
--   - Reuses public.employees, public.attendance, public.notifications, public.user_devices
--   - Preserves existing attendance_status_check ('working', 'late', 'completed', 'absent')
--   - Adds geofence_settings, geofence_events, and attendance_audit_logs
-- =====================================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -------------------------------------------------------------------------------------
-- 1. EXTEND EXISTING public.attendance TABLE (SAFE ALTERS)
-- -------------------------------------------------------------------------------------
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS source VARCHAR(50) DEFAULT 'MANUAL';
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS geofence_event_id UUID;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS location_accuracy DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS event_status VARCHAR(50);
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS check_in_lat DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS check_in_lng DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS check_out_lat DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS check_out_lng DOUBLE PRECISION;
ALTER TABLE public.attendance ADD COLUMN IF NOT EXISTS notes TEXT;

CREATE INDEX IF NOT EXISTS idx_attendance_emp_date ON public.attendance(employee_id, attendance_date);
CREATE INDEX IF NOT EXISTS idx_attendance_source ON public.attendance(source);
CREATE INDEX IF NOT EXISTS idx_attendance_geofence_event ON public.attendance(geofence_event_id);

-- -------------------------------------------------------------------------------------
-- 2. CAMPUS GEOFENCE CONFIGURATION TABLE
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.geofence_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    campus_name VARCHAR(255) NOT NULL DEFAULT 'Main Office Campus',
    latitude DOUBLE PRECISION NOT NULL CHECK (latitude >= -90 AND latitude <= 90),
    longitude DOUBLE PRECISION NOT NULL CHECK (longitude >= -180 AND longitude <= 180),
    radius_meters INTEGER NOT NULL DEFAULT 100 CHECK (radius_meters >= 20 AND radius_meters <= 5000),
    is_enabled BOOLEAN NOT NULL DEFAULT false,
    auto_check_in_enabled BOOLEAN NOT NULL DEFAULT true,
    auto_check_out_enabled BOOLEAN NOT NULL DEFAULT false,
    check_out_policy VARCHAR(50) NOT NULL DEFAULT 'exit_disabled'
        CHECK (check_out_policy IN ('exit_disabled', 'immediate_on_exit', 'after_grace_exit', 'end_of_shift_only')),
    work_start_hour INTEGER NOT NULL DEFAULT 9 CHECK (work_start_hour >= 0 AND work_start_hour <= 23),
    work_start_minute INTEGER NOT NULL DEFAULT 0 CHECK (work_start_minute >= 0 AND work_start_minute <= 59),
    grace_period_minutes INTEGER NOT NULL DEFAULT 30 CHECK (grace_period_minutes >= 0 AND grace_period_minutes <= 180),
    exit_dwell_minutes INTEGER NOT NULL DEFAULT 10 CHECK (exit_dwell_minutes >= 0 AND exit_dwell_minutes <= 240),
    admin_push_alerts_enabled BOOLEAN NOT NULL DEFAULT true,
    alert_on_entry BOOLEAN NOT NULL DEFAULT true,
    alert_on_exit BOOLEAN NOT NULL DEFAULT true,
    updated_by UUID REFERENCES public.employees(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- No hardcoded mock campus coordinates seeded; Admin configures real campus location in Console.

-- -------------------------------------------------------------------------------------
-- 3. GEOFENCE EVENT LOGS & DEDUPLICATION TABLE
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.geofence_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_key VARCHAR(180) UNIQUE NOT NULL,
    employee_id UUID NOT NULL REFERENCES public.employees(id) ON DELETE CASCADE,
    employee_code VARCHAR(80),
    geofence_id UUID REFERENCES public.geofence_settings(id) ON DELETE SET NULL,
    event_type VARCHAR(20) NOT NULL CHECK (event_type IN ('ENTRY', 'EXIT', 'DWELL')),
    latitude DOUBLE PRECISION,
    longitude DOUBLE PRECISION,
    accuracy_meters DOUBLE PRECISION,
    distance_meters DOUBLE PRECISION,
    event_timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    source VARCHAR(40) NOT NULL DEFAULT 'GPS_AUTO',
    processing_status VARCHAR(40) NOT NULL DEFAULT 'RECEIVED'
        CHECK (processing_status IN (
            'RECEIVED',
            'CHECKED_IN',
            'CHECKED_OUT',
            'EXIT_LOGGED',
            'IGNORED_DUPLICATE',
            'IGNORED_DISABLED',
            'IGNORED_OUT_OF_RANGE',
            'IGNORED_ACCURACY',
            'FAILED'
        )),
    attendance_id UUID REFERENCES public.attendance(id) ON DELETE SET NULL,
    admin_alert_sent BOOLEAN NOT NULL DEFAULT false,
    error_message TEXT,
    metadata JSONB DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_geofence_events_emp_created ON public.geofence_events(employee_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_geofence_events_type_created ON public.geofence_events(event_type, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_geofence_events_status ON public.geofence_events(processing_status);
CREATE INDEX IF NOT EXISTS idx_geofence_events_ts ON public.geofence_events(event_timestamp DESC);

-- Add FK from attendance.geofence_event_id if not yet added
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'attendance_geofence_event_id_fkey'
    ) THEN
        ALTER TABLE public.attendance
            ADD CONSTRAINT attendance_geofence_event_id_fkey
            FOREIGN KEY (geofence_event_id)
            REFERENCES public.geofence_events(id)
            ON DELETE SET NULL;
    END IF;
EXCEPTION
    WHEN others THEN NULL;
END $$;

-- -------------------------------------------------------------------------------------
-- 4. ATTENDANCE AUDIT LOGS TABLE (Admin Corrections & Trail)
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.attendance_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    attendance_id UUID REFERENCES public.attendance(id) ON DELETE SET NULL,
    employee_id UUID REFERENCES public.employees(id) ON DELETE CASCADE,
    changed_by UUID REFERENCES public.employees(id) ON DELETE SET NULL,
    action VARCHAR(80) NOT NULL DEFAULT 'ATTENDANCE_CORRECTION',
    original_values JSONB,
    new_values JSONB,
    reason TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_att_audit_created ON public.attendance_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_att_audit_emp ON public.attendance_audit_logs(employee_id, created_at DESC);

-- -------------------------------------------------------------------------------------
-- 5. SECURITY / RLS & GRANTS
-- -------------------------------------------------------------------------------------
-- Mutations on geofence_settings, geofence_events, and attendance_audit_logs are
-- strictly executed via trusted server-side Edge Function (service_role).
ALTER TABLE public.geofence_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.geofence_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.attendance_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "geofence_settings_read_policy" ON public.geofence_settings;
CREATE POLICY "geofence_settings_read_policy" ON public.geofence_settings
    FOR SELECT TO anon, authenticated
    USING (true);

DROP POLICY IF EXISTS "geofence_events_read_policy" ON public.geofence_events;
CREATE POLICY "geofence_events_read_policy" ON public.geofence_events
    FOR SELECT TO authenticated
    USING (
        (EXISTS (
            SELECT 1 FROM public.employees e
            WHERE e.id = geofence_events.employee_id
              AND (to_jsonb(e)->>'auth_user_id') = auth.uid()::text
        ))
        OR
        (EXISTS (
            SELECT 1 FROM public.employees adm
            WHERE (to_jsonb(adm)->>'auth_user_id') = auth.uid()::text
              AND adm.role = 'admin'
        ))
    );

DROP POLICY IF EXISTS "attendance_audit_logs_read_policy" ON public.attendance_audit_logs;
CREATE POLICY "attendance_audit_logs_read_policy" ON public.attendance_audit_logs
    FOR SELECT TO authenticated
    USING (
        EXISTS (
            SELECT 1 FROM public.employees adm
            WHERE (to_jsonb(adm)->>'auth_user_id') = auth.uid()::text
              AND adm.role = 'admin'
        )
    );

GRANT SELECT ON public.geofence_settings TO anon, authenticated;
GRANT ALL ON public.geofence_settings TO service_role;
GRANT SELECT ON public.geofence_events TO authenticated;
GRANT ALL ON public.geofence_events TO service_role;
GRANT SELECT ON public.attendance_audit_logs TO authenticated;
GRANT ALL ON public.attendance_audit_logs TO service_role;

-- Refresh PostgREST schema cache
NOTIFY pgrst, 'reload schema';

SELECT 'SUCCESS: TSK-002 GPS Geofencing tables and policies configured!' AS result;
