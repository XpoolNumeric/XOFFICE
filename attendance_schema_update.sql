-- ==========================================================
-- ATTENDANCE MODULE COMPREHENSIVE SCHEMA UPDATE
-- ==========================================================
-- Run this in your Supabase SQL Editor:
-- 1. Go to Supabase Dashboard -> SQL Editor
-- 2. Paste and run this script
-- ==========================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. EMPLOYEE BARCODE & QR FIELDS
ALTER TABLE employees
ADD COLUMN IF NOT EXISTS barcode_value TEXT UNIQUE;

ALTER TABLE employees
ADD COLUMN IF NOT EXISTS qr_value TEXT UNIQUE;

-- Auto-fill barcode_value and qr_value for existing employees if blank
UPDATE employees
SET 
  barcode_value = COALESCE(barcode_value, employee_id),
  qr_value = COALESCE(qr_value, 'XOFFICE:EMPLOYEE:' || employee_id)
WHERE barcode_value IS NULL OR qr_value IS NULL;

-- 2. ATTENDANCE TABLE COLUMNS
-- Ensure table exists
CREATE TABLE IF NOT EXISTS attendance (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  attendance_date DATE NOT NULL DEFAULT CURRENT_DATE,
  check_in TIMESTAMPTZ,
  check_out TIMESTAMPTZ,
  break_start TIMESTAMPTZ,
  break_end TIMESTAMPTZ,
  total_hours NUMERIC(6,2) DEFAULT 0,
  late_minutes INTEGER DEFAULT 0,
  overtime_minutes INTEGER DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'present',
  scan_method TEXT DEFAULT 'barcode',
  scanner_admin_id UUID REFERENCES employees(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure all required columns exist in attendance if table was previously created
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS attendance_date DATE DEFAULT CURRENT_DATE;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS check_in TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS check_out TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS break_start TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS break_end TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS total_hours NUMERIC(6,2) DEFAULT 0;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS late_minutes INTEGER DEFAULT 0;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS overtime_minutes INTEGER DEFAULT 0;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS status TEXT DEFAULT 'present';
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS scan_method TEXT DEFAULT 'barcode';
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS scanner_admin_id UUID REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Bridge legacy column names if present
DO $$
BEGIN
  -- If legacy 'date' column exists, sync with attendance_date
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='attendance' AND column_name='date') THEN
    UPDATE attendance SET attendance_date = date WHERE attendance_date IS NULL;
  END IF;

  -- If legacy 'check_in_time' column exists, sync with check_in
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='attendance' AND column_name='check_in_time') THEN
    UPDATE attendance SET check_in = check_in_time WHERE check_in IS NULL;
  END IF;

  -- If legacy 'check_out_time' column exists, sync with check_out
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='attendance' AND column_name='check_out_time') THEN
    UPDATE attendance SET check_out = check_out_time WHERE check_out IS NULL;
  END IF;
END $$;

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
CREATE INDEX IF NOT EXISTS idx_attendance_check_in ON attendance(check_in);
CREATE INDEX IF NOT EXISTS idx_employees_barcode ON employees(barcode_value);
CREATE INDEX IF NOT EXISTS idx_employees_qr ON employees(qr_value);

-- 5. ROW LEVEL SECURITY (RLS) POLICIES
ALTER TABLE attendance ENABLE ROW LEVEL SECURITY;

-- Drop prior overlapping policies if existing
DROP POLICY IF EXISTS "Public access to attendance" ON attendance;
DROP POLICY IF EXISTS "Allow all for authenticated users" ON attendance;
DROP POLICY IF EXISTS "Admins full attendance access" ON attendance;
DROP POLICY IF EXISTS "Employees own attendance access" ON attendance;
DROP POLICY IF EXISTS "Anon and authenticated full access" ON attendance;

-- Universal application access policy (for custom auth via employee table in this SPA)
CREATE POLICY "Anon and authenticated full access"
ON attendance
FOR ALL
USING (true)
WITH CHECK (true);

-- Refresh schema cache
NOTIFY pgrst, 'reload schema';
