-- ============================================
-- COMPLETE SUPABASE FIX & VERIFICATION SCRIPT
-- ============================================
-- Copy and paste this ENTIRE script into Supabase SQL Editor
-- ============================================

-- STEP 1: Disable RLS on both tables
-- ============================================
ALTER TABLE attendance DISABLE ROW LEVEL SECURITY;
ALTER TABLE employees DISABLE ROW LEVEL SECURITY;

-- STEP 2: Verify table structure
-- ============================================
-- Check if attendance table exists and has correct columns
SELECT 
    column_name, 
    data_type, 
    is_nullable,
    column_default
FROM information_schema.columns
WHERE table_name = 'attendance'
ORDER BY ordinal_position;

-- STEP 3: Check if the table has the required columns
-- ============================================
-- If any columns are missing, we'll add them

-- Ensure all required columns exist
DO $$ 
BEGIN
    -- Add employee_id if missing
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'attendance' AND column_name = 'employee_id'
    ) THEN
        ALTER TABLE attendance ADD COLUMN employee_id UUID REFERENCES employees(id);
    END IF;

    -- Add check_in_time if missing
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'attendance' AND column_name = 'check_in_time'
    ) THEN
        ALTER TABLE attendance ADD COLUMN check_in_time TIMESTAMPTZ;
    END IF;

    -- Add check_out_time if missing
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'attendance' AND column_name = 'check_out_time'
    ) THEN
        ALTER TABLE attendance ADD COLUMN check_out_time TIMESTAMPTZ;
    END IF;

    -- Add status if missing
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'attendance' AND column_name = 'status'
    ) THEN
        ALTER TABLE attendance ADD COLUMN status TEXT;
    END IF;

    -- Add date if missing
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'attendance' AND column_name = 'date'
    ) THEN
        ALTER TABLE attendance ADD COLUMN date DATE;
    END IF;

    -- Add total_hours if missing
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns 
        WHERE table_name = 'attendance' AND column_name = 'total_hours'
    ) THEN
        ALTER TABLE attendance ADD COLUMN total_hours DECIMAL(5,2) DEFAULT 0;
    END IF;

    -- Add attendance_type if missing
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attendance' AND column_name = 'attendance_type') THEN
        ALTER TABLE attendance ADD COLUMN attendance_type VARCHAR(50) DEFAULT 'office';
    END IF;

    -- Add scan_method if missing
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attendance' AND column_name = 'scan_method') THEN
        ALTER TABLE attendance ADD COLUMN scan_method VARCHAR(50) DEFAULT 'barcode';
    END IF;

    -- Add scanner_id if missing
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attendance' AND column_name = 'scanner_id') THEN
        ALTER TABLE attendance ADD COLUMN scanner_id VARCHAR(100);
    END IF;

    -- Add admin_id if missing
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attendance' AND column_name = 'admin_id') THEN
        ALTER TABLE attendance ADD COLUMN admin_id UUID REFERENCES employees(id) ON DELETE SET NULL;
    END IF;

    -- Add admin_name if missing
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attendance' AND column_name = 'admin_name') THEN
        ALTER TABLE attendance ADD COLUMN admin_name VARCHAR(255);
    END IF;

    -- Add day if missing
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attendance' AND column_name = 'day') THEN
        ALTER TABLE attendance ADD COLUMN day VARCHAR(50);
    END IF;

    -- Add break_hours if missing
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attendance' AND column_name = 'break_hours') THEN
        ALTER TABLE attendance ADD COLUMN break_hours DECIMAL(5,2) DEFAULT 0.00;
    END IF;

    -- Add overtime if missing
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attendance' AND column_name = 'overtime') THEN
        ALTER TABLE attendance ADD COLUMN overtime DECIMAL(5,2) DEFAULT 0.00;
    END IF;

    -- Add late_minutes if missing
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attendance' AND column_name = 'late_minutes') THEN
        ALTER TABLE attendance ADD COLUMN late_minutes INTEGER DEFAULT 0;
    END IF;

    -- Add early_exit if missing
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'attendance' AND column_name = 'early_exit') THEN
        ALTER TABLE attendance ADD COLUMN early_exit INTEGER DEFAULT 0;
    END IF;
END $$;

-- STEP 4: Verify RLS is disabled
-- ============================================
SELECT 
    tablename,
    rowsecurity as rls_enabled
FROM pg_tables 
WHERE tablename IN ('attendance', 'employees');

-- STEP 5: Test insert (this should work now)
-- ============================================
-- This is just a verification - we'll delete it immediately
-- Replace 'YOUR_EMPLOYEE_UUID' with an actual employee ID from your employees table

-- First, let's see what employees exist
SELECT id, employee_id, name FROM employees LIMIT 5;

-- STEP 6: Grant permissions to anon and authenticated roles
-- ============================================
GRANT ALL ON attendance TO anon;
GRANT ALL ON attendance TO authenticated;
GRANT ALL ON employees TO anon;
GRANT ALL ON employees TO authenticated;

-- STEP 7: Final verification
-- ============================================
SELECT 'Setup Complete! RLS disabled and permissions granted.' as status;
