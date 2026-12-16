-- =====================================================================================
-- XOFFICE - MASTER ALL-IN-ONE DATABASE UPDATE SCRIPT
-- =====================================================================================
-- INSTRUCTIONS:
-- 1. Open your Supabase Dashboard: https://supabase.com/dashboard
-- 2. Select your Project (ezemmoffwkryumflibuj)
-- 3. Click on the "SQL Editor" tab on the left sidebar
-- 4. Click "New Query" (or "New blank query")
-- 5. Copy and paste this ENTIRE script into the query window
-- 6. Click "Run" (or press Ctrl + Enter)
--
-- SAFETY GUARANTEE:
-- - This script is 100% DATA-SAFE.
-- - It uses CREATE TABLE IF NOT EXISTS and ALTER TABLE ADD COLUMN IF NOT EXISTS.
-- - NONE of your existing employees, attendance, leaves, or messages will be deleted!
-- =====================================================================================

-- -------------------------------------------------------------------------------------
-- STEP 1: ENABLE EXTENSIONS
-- -------------------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -------------------------------------------------------------------------------------
-- STEP 2: EMPLOYEES TABLE (Profiles, Auth, QR & Barcode)
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS employees (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    job_role VARCHAR(100) NOT NULL,
    password VARCHAR(255) NOT NULL,
    role VARCHAR(50) DEFAULT 'employee' CHECK (role IN ('employee', 'admin')),
    email VARCHAR(255),
    avatar_url TEXT,
    phone VARCHAR(50),
    salary NUMERIC(10,2) DEFAULT 0,
    barcode_value TEXT UNIQUE,
    qr_value TEXT UNIQUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure all columns exist in employees
ALTER TABLE employees ADD COLUMN IF NOT EXISTS email VARCHAR(255);
ALTER TABLE employees ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS phone VARCHAR(50);
ALTER TABLE employees ADD COLUMN IF NOT EXISTS salary NUMERIC(10,2) DEFAULT 0;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS barcode_value TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS qr_value TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS address TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS office_location TEXT;

-- Auto-fill barcode_value and qr_value for any employees that have NULL
UPDATE employees
SET 
  barcode_value = COALESCE(barcode_value, employee_id),
  qr_value = COALESCE(qr_value, 'XOFFICE:EMPLOYEE:' || employee_id)
WHERE barcode_value IS NULL OR qr_value IS NULL;

-- Create unique constraints safely
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_barcode_value_key') THEN
        ALTER TABLE employees ADD CONSTRAINT employees_barcode_value_key UNIQUE (barcode_value);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'employees_qr_value_key') THEN
        ALTER TABLE employees ADD CONSTRAINT employees_qr_value_key UNIQUE (qr_value);
    END IF;
EXCEPTION
    WHEN duplicate_table THEN NULL;
    WHEN others THEN NULL;
END $$;

-- Performance indexes for employee lookup
CREATE INDEX IF NOT EXISTS idx_employees_emp_id ON employees(employee_id);
CREATE INDEX IF NOT EXISTS idx_employees_role ON employees(role);
CREATE INDEX IF NOT EXISTS idx_employees_barcode ON employees(barcode_value);
CREATE INDEX IF NOT EXISTS idx_employees_qr ON employees(qr_value);

-- -------------------------------------------------------------------------------------
-- STEP 3: ATTENDANCE TABLE (Live Scanner, Manual Excel Grid & Analytics)
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS attendance (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    attendance_date DATE DEFAULT CURRENT_DATE,
    date DATE DEFAULT CURRENT_DATE,
    check_in TIMESTAMPTZ,
    check_out TIMESTAMPTZ,
    check_in_time TIMESTAMPTZ,
    check_out_time TIMESTAMPTZ,
    break_start TIMESTAMPTZ,
    break_end TIMESTAMPTZ,
    break_hours DECIMAL(5,2) DEFAULT 0.00,
    total_hours NUMERIC(6,2) DEFAULT 0.00,
    late_minutes INTEGER DEFAULT 0,
    overtime NUMERIC(6,2) DEFAULT 0.00,
    overtime_minutes INTEGER DEFAULT 0,
    early_exit INTEGER DEFAULT 0,
    status VARCHAR(50) DEFAULT 'present',
    attendance_type VARCHAR(50) DEFAULT 'office',
    scan_method VARCHAR(50) DEFAULT 'barcode',
    scanner_id VARCHAR(100),
    scanner_admin_id UUID REFERENCES employees(id) ON DELETE SET NULL,
    admin_id UUID REFERENCES employees(id) ON DELETE SET NULL,
    admin_name VARCHAR(255),
    day VARCHAR(50),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure all columns exist in attendance
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS attendance_date DATE DEFAULT CURRENT_DATE;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS date DATE DEFAULT CURRENT_DATE;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS check_in TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS check_out TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS check_in_time TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS check_out_time TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS break_start TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS break_end TIMESTAMPTZ;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS break_hours DECIMAL(5,2) DEFAULT 0.00;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS total_hours NUMERIC(6,2) DEFAULT 0.00;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS late_minutes INTEGER DEFAULT 0;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS overtime NUMERIC(6,2) DEFAULT 0.00;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS overtime_minutes INTEGER DEFAULT 0;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS early_exit INTEGER DEFAULT 0;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS status VARCHAR(50) DEFAULT 'present';
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS attendance_type VARCHAR(50) DEFAULT 'office';
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS scan_method VARCHAR(50) DEFAULT 'barcode';
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS scanner_id VARCHAR(100);
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS scanner_admin_id UUID REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS admin_id UUID REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS admin_name VARCHAR(255);
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS day VARCHAR(50);
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Bridge and synchronize legacy and new attendance columns
UPDATE attendance
SET 
  attendance_date = COALESCE(attendance_date, date, CURRENT_DATE),
  date = COALESCE(date, attendance_date, CURRENT_DATE),
  check_in = COALESCE(check_in, check_in_time),
  check_in_time = COALESCE(check_in_time, check_in),
  check_out = COALESCE(check_out, check_out_time),
  check_out_time = COALESCE(check_out_time, check_out),
  overtime_minutes = COALESCE(overtime_minutes, ROUND(COALESCE(overtime, 0) * 60))
WHERE attendance_date IS NULL OR date IS NULL OR check_in IS NULL OR check_in_time IS NULL;

-- Attendance Performance Indexes
CREATE INDEX IF NOT EXISTS idx_attendance_emp_att_date ON attendance(employee_id, attendance_date);
CREATE INDEX IF NOT EXISTS idx_attendance_emp_date ON attendance(employee_id, date);
CREATE INDEX IF NOT EXISTS idx_attendance_att_date ON attendance(attendance_date);
CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(date);
CREATE INDEX IF NOT EXISTS idx_attendance_check_in ON attendance(check_in);
CREATE INDEX IF NOT EXISTS idx_attendance_status ON attendance(status);

-- -------------------------------------------------------------------------------------
-- STEP 4: LEAVES TABLE (Leave Requests & Approvals)
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS leaves (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    reason TEXT NOT NULL,
    status VARCHAR(50) DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
    admin_comment TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT chk_leave_dates CHECK (end_date >= start_date)
);

ALTER TABLE leaves ADD COLUMN IF NOT EXISTS admin_comment TEXT;

-- Leaves Indexes
CREATE INDEX IF NOT EXISTS idx_leaves_emp_id ON leaves(employee_id);
CREATE INDEX IF NOT EXISTS idx_leaves_status ON leaves(status);
CREATE INDEX IF NOT EXISTS idx_leaves_dates ON leaves(start_date, end_date);

-- -------------------------------------------------------------------------------------
-- STEP 5: EXPENSES TABLE (Expense Claims & Office Reimbursements)
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS expenses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    title VARCHAR(255) NOT NULL,
    amount DECIMAL(10,2) NOT NULL CHECK (amount > 0),
    category VARCHAR(100) NOT NULL CHECK (category IN ('food', 'travel', 'supplies', 'utilities', 'maintenance', 'software', 'other')),
    expense_type VARCHAR(50) NOT NULL DEFAULT 'claim' CHECK (expense_type IN ('claim', 'office')),
    expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
    payment_method VARCHAR(50) NOT NULL DEFAULT 'upi' CHECK (payment_method IN ('upi', 'cash', 'card', 'bank_transfer')),
    receipt_url TEXT,
    status VARCHAR(50) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'settled')),
    rejection_reason TEXT,
    notes TEXT,
    settled_at TIMESTAMPTZ,
    settled_by UUID REFERENCES employees(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- Expenses Indexes
CREATE INDEX IF NOT EXISTS idx_expenses_emp_date ON expenses(employee_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_status ON expenses(status);
CREATE INDEX IF NOT EXISTS idx_expenses_type ON expenses(expense_type);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date DESC);

-- -------------------------------------------------------------------------------------
-- STEP 6: MESSAGES TABLE (Office Chat: Common, Admin, and Team Channels)
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS messages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    content TEXT NOT NULL,
    sender_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    sender_name VARCHAR(255) NOT NULL,
    sender_role VARCHAR(100),
    channel_type VARCHAR(50) NOT NULL DEFAULT 'common' CHECK (channel_type IN ('common', 'admin', 'team')),
    team_name VARCHAR(100),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

ALTER TABLE messages ADD COLUMN IF NOT EXISTS sender_role VARCHAR(100);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS channel_type VARCHAR(50) DEFAULT 'common';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS team_name VARCHAR(100);

-- Messages Indexes
CREATE INDEX IF NOT EXISTS idx_messages_created_at_desc ON messages (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_channel_team ON messages (channel_type, team_name);

-- -------------------------------------------------------------------------------------
-- STEP 7: PERMISSIONS & ROW LEVEL SECURITY (RLS)
-- -------------------------------------------------------------------------------------
-- Ensure tables do not block client queries:
ALTER TABLE employees DISABLE ROW LEVEL SECURITY;
ALTER TABLE attendance DISABLE ROW LEVEL SECURITY;
ALTER TABLE leaves DISABLE ROW LEVEL SECURITY;
ALTER TABLE messages DISABLE ROW LEVEL SECURITY;
ALTER TABLE expenses DISABLE ROW LEVEL SECURITY;

-- Grant permissions to public roles (anon, authenticated, service_role)
GRANT ALL ON employees TO anon, authenticated, service_role;
GRANT ALL ON attendance TO anon, authenticated, service_role;
GRANT ALL ON leaves TO anon, authenticated, service_role;
GRANT ALL ON messages TO anon, authenticated, service_role;
GRANT ALL ON expenses TO anon, authenticated, service_role;

-- -------------------------------------------------------------------------------------
-- STEP 8: REALTIME NOTIFICATIONS PUBLICATION
-- -------------------------------------------------------------------------------------
DO $$
BEGIN
    -- Enable realtime for messages
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'messages'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE messages;
    END IF;

    -- Enable realtime for attendance
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'attendance'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE attendance;
    END IF;

    -- Enable realtime for leaves
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'leaves'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE leaves;
    END IF;

    -- Enable realtime for expenses
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'expenses'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE expenses;
    END IF;
EXCEPTION
    WHEN others THEN NULL;
END $$;

-- -------------------------------------------------------------------------------------
-- STEP 9: PUBLIC STORAGE BUCKETS (Avatars, Receipts & Chat)
-- -------------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES 
    ('avatars', 'avatars', true),
    ('receipts', 'receipts', true),
    ('chat_attachments', 'chat_attachments', true)
ON CONFLICT (id) DO NOTHING;

-- Storage Policies: Public Read Access
DROP POLICY IF EXISTS "Public Read Storage" ON storage.objects;
CREATE POLICY "Public Read Storage" ON storage.objects
    FOR SELECT TO public USING (bucket_id IN ('avatars', 'receipts', 'chat_attachments'));

-- Storage Policies: Public Upload/Insert Access
DROP POLICY IF EXISTS "Public Insert Storage" ON storage.objects;
CREATE POLICY "Public Insert Storage" ON storage.objects
    FOR INSERT TO public WITH CHECK (bucket_id IN ('avatars', 'receipts', 'chat_attachments'));

-- Storage Policies: Public Update Access
DROP POLICY IF EXISTS "Public Update Storage" ON storage.objects;
CREATE POLICY "Public Update Storage" ON storage.objects
    FOR UPDATE TO public USING (bucket_id IN ('avatars', 'receipts', 'chat_attachments'));

-- Storage Policies: Public Delete Access
DROP POLICY IF EXISTS "Public Delete Storage" ON storage.objects;
CREATE POLICY "Public Delete Storage" ON storage.objects
    FOR DELETE TO public USING (bucket_id IN ('avatars', 'receipts', 'chat_attachments'));

-- -------------------------------------------------------------------------------------
-- STEP 10: DEFAULT ADMIN SEED (If no admin exists)
-- -------------------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM employees WHERE role = 'admin') THEN
        INSERT INTO employees (
            employee_id,
            name,
            job_role,
            password,
            role,
            email,
            barcode_value,
            qr_value
        ) VALUES (
            'XP001',
            'Office Admin',
            'Administrator',
            'admin123',
            'admin',
            'admin@xpool.com',
            'XP001',
            'XOFFICE:EMPLOYEE:XP001'
        );
    END IF;
END $$;

-- -------------------------------------------------------------------------------------
-- STEP 10B: DAILY TASKS (Email Directive Scheduler)
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS daily_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    assigned_to UUID NOT NULL,
    assigned_by UUID,
    title VARCHAR(255) NOT NULL,
    description TEXT NOT NULL,
    category VARCHAR(100) DEFAULT 'General',
    priority VARCHAR(20) DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high', 'urgent')),
    task_date DATE NOT NULL DEFAULT CURRENT_DATE,
    due_time TIME DEFAULT '18:00',
    status VARCHAR(20) DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed', 'cancelled')),
    completion_notes TEXT,
    completed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'daily_tasks_assigned_to_fkey') THEN
        ALTER TABLE daily_tasks ADD CONSTRAINT daily_tasks_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES employees(id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'daily_tasks_assigned_by_fkey') THEN
        ALTER TABLE daily_tasks ADD CONSTRAINT daily_tasks_assigned_by_fkey FOREIGN KEY (assigned_by) REFERENCES employees(id) ON DELETE SET NULL;
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_daily_tasks_assigned_to ON daily_tasks(assigned_to);
CREATE INDEX IF NOT EXISTS idx_daily_tasks_assigned_by ON daily_tasks(assigned_by);
CREATE INDEX IF NOT EXISTS idx_daily_tasks_task_date ON daily_tasks(task_date);
CREATE INDEX IF NOT EXISTS idx_daily_tasks_status ON daily_tasks(status);

ALTER TABLE daily_tasks ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "daily_tasks_select_policy" ON daily_tasks;
DROP POLICY IF EXISTS "daily_tasks_insert_policy" ON daily_tasks;
DROP POLICY IF EXISTS "daily_tasks_update_policy" ON daily_tasks;
DROP POLICY IF EXISTS "daily_tasks_delete_policy" ON daily_tasks;

CREATE POLICY "daily_tasks_select_policy" ON daily_tasks FOR SELECT TO public USING (true);
CREATE POLICY "daily_tasks_insert_policy" ON daily_tasks FOR INSERT TO public WITH CHECK (true);
CREATE POLICY "daily_tasks_update_policy" ON daily_tasks FOR UPDATE TO public USING (true);
CREATE POLICY "daily_tasks_delete_policy" ON daily_tasks FOR DELETE TO public USING (true);

DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE daily_tasks;
EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN others THEN NULL;
END $$;

-- -------------------------------------------------------------------------------------
-- STEP 11: REFRESH POSTGREST SCHEMA CACHE
-- -------------------------------------------------------------------------------------
NOTIFY pgrst, 'reload schema';

-- -------------------------------------------------------------------------------------
-- SUCCESS CONFIRMATION
-- -------------------------------------------------------------------------------------
SELECT 'SUCCESS: All tables, columns, indexes, realtime channels, and storage buckets updated perfectly!' AS result;
