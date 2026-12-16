-- ==========================================================
-- PROFESSIONAL COMPANY ATTENDANCE SYSTEM V2 - SCHEMA UPDATE
-- ==========================================================
-- Run this in your Supabase SQL Editor if needed:
-- 1. Go to Supabase Dashboard -> SQL Editor
-- 2. Paste and run this script
-- ==========================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. ATTENDANCE TABLE COLUMNS UPGRADE
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS attendance_date DATE DEFAULT CURRENT_DATE;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS check_in TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS check_out TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS break_start TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS break_end TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS break_minutes INTEGER DEFAULT 0;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS total_hours NUMERIC(6,2) DEFAULT 0;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS late_minutes INTEGER DEFAULT 0;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS overtime_minutes INTEGER DEFAULT 0;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'present';
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS attendance_type TEXT DEFAULT 'office'; -- 'office' or 'wfh'
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS scan_method TEXT DEFAULT 'barcode'; -- 'barcode', 'qr', 'manual', 'wfh'
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS scanner_admin_id UUID REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- 2. AUDIT TRAIL LOGS TABLE
CREATE TABLE IF NOT EXISTS attendance_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  attendance_id UUID REFERENCES attendance(id) ON DELETE CASCADE,
  employee_id UUID REFERENCES employees(id) ON DELETE CASCADE,
  changed_by UUID REFERENCES employees(id) ON DELETE SET NULL,
  action TEXT NOT NULL, -- 'ATTENDANCE_CORRECTION', 'MANUAL_OVERRIDE', 'WFH_GRANTED', etc.
  original_values JSONB,
  new_values JSONB,
  reason TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. UNIQUE CONSTRAINT ON (employee_id, attendance_date)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'attendance_employee_date_unique'
  ) THEN
    ALTER TABLE attendance 
    ADD CONSTRAINT attendance_employee_date_unique UNIQUE (employee_id, attendance_date);
  END IF;
EXCEPTION
  WHEN duplicate_table THEN NULL;
  WHEN others THEN NULL;
END $$;

-- 4. PERFORMANCE INDEXES
CREATE INDEX IF NOT EXISTS idx_attendance_emp_date ON attendance(employee_id, attendance_date);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(attendance_date);
CREATE INDEX IF NOT EXISTS idx_attendance_status ON attendance(status);
CREATE INDEX IF NOT EXISTS idx_audit_emp ON attendance_audit_logs(employee_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON attendance_audit_logs(created_at);

-- 5. RLS POLICIES FOR AUDIT LOGS
ALTER TABLE attendance_audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  DROP POLICY IF EXISTS "Allow authenticated full access to audit logs" ON attendance_audit_logs;
  CREATE POLICY "Allow authenticated full access to audit logs" 
    ON attendance_audit_logs FOR ALL 
    TO public 
    USING (true) 
    WITH CHECK (true);
EXCEPTION
  WHEN others THEN NULL;
END $$;
