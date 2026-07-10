-- ==========================================================
-- OFFICE STAFF MANAGEMENT PROJECT - COMPLETE DATABASE SETUP
-- ==========================================================
-- This script sets up a clean, complete database schema for:
-- 1. employees - Staff profile, custom auth, and permissions
-- 2. attendance - Check-in/out records, working hours, and statuses
-- 3. leaves - Employee leave applications and approval statuses
-- 4. messages - Chat room messaging (Common, Admin, and Team rooms)
--
-- How to run this:
-- 1. Open your Supabase Dashboard (https://supabase.com/dashboard).
-- 2. Select your Project.
-- 3. Go to the "SQL Editor" tab on the left navigation panel.
-- 4. Click "New Query" (or "New blank query").
-- 5. Copy and paste this ENTIRE script.
-- 6. Click "Run" (or press Ctrl+Enter).
-- ==========================================================

-- STEP 1: CLEANUP (Drop tables if they exist to allow a clean reinstall)
-- ==========================================================
DROP TABLE IF EXISTS messages CASCADE;
DROP TABLE IF EXISTS leaves CASCADE;
DROP TABLE IF EXISTS attendance CASCADE;
DROP TABLE IF EXISTS employees CASCADE;

-- Enable UUID generation extension if not enabled
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- STEP 2: CREATE TABLES
-- ==========================================================

-- 1. Employees Table
CREATE TABLE employees (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    job_role VARCHAR(100) NOT NULL,
    password VARCHAR(255) NOT NULL,
    role VARCHAR(50) DEFAULT 'employee' CHECK (role IN ('employee', 'admin')),
    email VARCHAR(255),
    avatar_url TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Attendance Table
CREATE TABLE attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    check_in_time TIMESTAMPTZ NOT NULL,
    check_out_time TIMESTAMPTZ,
    status VARCHAR(50) DEFAULT 'working' CHECK (status IN ('working', 'completed', 'absent', 'late')),
    date DATE NOT NULL DEFAULT CURRENT_DATE,
    total_hours DECIMAL(5,2) DEFAULT 0.00,
    attendance_type VARCHAR(50) DEFAULT 'office',
    scan_method VARCHAR(50) DEFAULT 'barcode',
    scanner_id VARCHAR(100),
    admin_id UUID REFERENCES employees(id) ON DELETE SET NULL,
    admin_name VARCHAR(255),
    day VARCHAR(50),
    break_hours DECIMAL(5,2) DEFAULT 0.00,
    overtime DECIMAL(5,2) DEFAULT 0.00,
    late_minutes INTEGER DEFAULT 0,
    early_exit INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Leaves Table
CREATE TABLE leaves (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    reason TEXT NOT NULL,
    status VARCHAR(50) DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT chk_leave_dates CHECK (end_date >= start_date)
);

-- 4. Messages Table
CREATE TABLE messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    content TEXT NOT NULL,
    sender_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    sender_name VARCHAR(255) NOT NULL,
    sender_role VARCHAR(100),
    channel_type VARCHAR(50) NOT NULL CHECK (channel_type IN ('common', 'admin', 'team')),
    team_name VARCHAR(100),
    created_at TIMESTAMPTZ DEFAULT NOW()
);


-- STEP 3: CREATE INDEXES FOR OPTIMAL QUERY PERFORMANCE
-- ==========================================================
CREATE INDEX IF NOT EXISTS idx_employees_emp_id ON employees(employee_id);
CREATE INDEX IF NOT EXISTS idx_attendance_emp_date ON attendance(employee_id, date);
CREATE INDEX IF NOT EXISTS idx_attendance_check_in ON attendance(check_in_time);
CREATE INDEX IF NOT EXISTS idx_leaves_emp_id ON leaves(employee_id);
CREATE INDEX IF NOT EXISTS idx_leaves_status ON leaves(status);
CREATE INDEX IF NOT EXISTS idx_messages_channel ON messages(channel_type, team_name);
CREATE INDEX IF NOT EXISTS idx_messages_created_at ON messages(created_at ASC);


-- STEP 4: ROW LEVEL SECURITY (RLS) & PERMISSIONS SETUP
-- ==========================================================
-- Note: Since the web application uses client-side queries with the standard
-- 'anon' key (custom login matching), we must ensure the application has full
-- access to insert, update, select, and delete. 
--
-- The safest development setup is to DISABLE RLS and GRANT ALL permissions.

-- Disable RLS
ALTER TABLE employees DISABLE ROW LEVEL SECURITY;
ALTER TABLE attendance DISABLE ROW LEVEL SECURITY;
ALTER TABLE leaves DISABLE ROW LEVEL SECURITY;
ALTER TABLE messages DISABLE ROW LEVEL SECURITY;

-- Grant Permissions to anon (client-side) and authenticated roles
GRANT ALL ON employees TO anon;
GRANT ALL ON employees TO authenticated;
GRANT ALL ON employees TO service_role;

GRANT ALL ON attendance TO anon;
GRANT ALL ON attendance TO authenticated;
GRANT ALL ON attendance TO service_role;

GRANT ALL ON leaves TO anon;
GRANT ALL ON leaves TO authenticated;
GRANT ALL ON leaves TO service_role;

GRANT ALL ON messages TO anon;
GRANT ALL ON messages TO authenticated;
GRANT ALL ON messages TO service_role;

-- Set up storage policies for the avatars bucket
DROP POLICY IF EXISTS "Public Read Access" ON storage.objects;
CREATE POLICY "Public Read Access" ON storage.objects
    FOR SELECT TO public USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Public Insert Access" ON storage.objects;
CREATE POLICY "Public Insert Access" ON storage.objects
    FOR INSERT TO public WITH CHECK (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Public Update Access" ON storage.objects;
CREATE POLICY "Public Update Access" ON storage.objects
    FOR UPDATE TO public USING (bucket_id = 'avatars');

DROP POLICY IF EXISTS "Public Delete Access" ON storage.objects;
CREATE POLICY "Public Delete Access" ON storage.objects
    FOR DELETE TO public USING (bucket_id = 'avatars');


-- STEP 5: SEED INITIAL DATA (Default Accounts)
-- ==========================================================
-- IMPORTANT: Without seeding default accounts, your database will be 
-- empty, preventing you from logging in initially.
--
-- Default Admin Account:
-- Employee ID: EMP001
-- Password: adminpassword
--
-- Default Employee Account:
-- Employee ID: EMP002
-- Password: password123

-- Create avatars bucket
INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO NOTHING;

-- Insert Admin
INSERT INTO employees (employee_id, name, job_role, password, role, email)
VALUES (
    'EMP001', 
    'Administrator', 
    'HR Manager', 
    'adminpassword', 
    'admin', 
    'admin@company.com'
) ON CONFLICT (employee_id) DO NOTHING;

-- Insert Employee
INSERT INTO employees (employee_id, name, job_role, password, role, email)
VALUES (
    'EMP002', 
    'John Doe', 
    'Developer', 
    'password123', 
    'employee', 
    'john.doe@company.com'
) ON CONFLICT (employee_id) DO NOTHING;


-- STEP 6: VERIFICATION CHECK
-- ==========================================================
SELECT 'Schema creation successful!' AS status,
       (SELECT COUNT(*) FROM employees) AS total_employees,
       (SELECT tablename || ' (RLS: ' || rowsecurity || ')' FROM pg_tables WHERE tablename = 'employees') AS employees_rls,
       (SELECT tablename || ' (RLS: ' || rowsecurity || ')' FROM pg_tables WHERE tablename = 'attendance') AS attendance_rls;
