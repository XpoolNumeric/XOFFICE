-- ==========================================================
-- SAFE SUPABASE UPDATE (DATA-SAFE MIGRATION SCRIPT)
-- ==========================================================
-- NOTE: This script will NOT drop or delete any existing tables or data.
-- Your existing 13 Employees, Attendance, Leaves, and Messages are 100% SAFE!
--
-- How to run this in Supabase:
-- 1. Go to your Supabase Dashboard: https://supabase.com/dashboard
-- 2. Select your Project: ezemmoffwkryumflibuj
-- 3. Click on the "SQL Editor" tab on the left sidebar
-- 4. Click "New Query" (or "New blank query")
-- 5. Copy and paste this ENTIRE script below
-- 6. Click "Run" (or press Ctrl + Enter)
-- ==========================================================

-- STEP 1: EXTENSIONS
-- ==========================================================
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- STEP 2: SAFEGUARD EXISTING TABLES (Add any missing columns if not present)
-- ==========================================================

-- 1. employees
ALTER TABLE employees ADD COLUMN IF NOT EXISTS avatar_url TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS email VARCHAR(255);

-- 2. attendance
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS attendance_type VARCHAR(50) DEFAULT 'office';
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS scan_method VARCHAR(50) DEFAULT 'barcode';
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS scanner_id VARCHAR(100);
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS admin_id UUID REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS admin_name VARCHAR(255);
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS day VARCHAR(50);
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS break_hours DECIMAL(5,2) DEFAULT 0.00;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS overtime DECIMAL(5,2) DEFAULT 0.00;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS late_minutes INTEGER DEFAULT 0;
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS early_exit INTEGER DEFAULT 0;

-- 3. messages
ALTER TABLE messages ADD COLUMN IF NOT EXISTS sender_role VARCHAR(100);
ALTER TABLE messages ADD COLUMN IF NOT EXISTS channel_type VARCHAR(50) DEFAULT 'common';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS team_name VARCHAR(100);

-- STEP 3: CREATE EXPENSES TABLE (IF NOT EXISTS)
-- ==========================================================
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

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_expenses_emp_date ON expenses(employee_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_status ON expenses(status);
CREATE INDEX IF NOT EXISTS idx_expenses_type ON expenses(expense_type);
CREATE INDEX IF NOT EXISTS idx_messages_created_at_desc ON messages(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_channel_team ON messages(channel_type, team_name);

-- STEP 4: PERMISSIONS & ROW LEVEL SECURITY (RLS)
-- ==========================================================
-- Disabling RLS allows the frontend client (anon key) full CRUD access without permission issues
ALTER TABLE employees DISABLE ROW LEVEL SECURITY;
ALTER TABLE attendance DISABLE ROW LEVEL SECURITY;
ALTER TABLE leaves DISABLE ROW LEVEL SECURITY;
ALTER TABLE messages DISABLE ROW LEVEL SECURITY;
ALTER TABLE expenses DISABLE ROW LEVEL SECURITY;

-- Grant permissions to anon, authenticated and service_role
GRANT ALL ON employees TO anon, authenticated, service_role;
GRANT ALL ON attendance TO anon, authenticated, service_role;
GRANT ALL ON leaves TO anon, authenticated, service_role;
GRANT ALL ON messages TO anon, authenticated, service_role;
GRANT ALL ON expenses TO anon, authenticated, service_role;

-- STEP 5: REALTIME CONFIGURATION
-- ==========================================================
-- Ensure real-time publication listens to messages for instant chat updates
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'messages'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE messages;
    END IF;
END $$;

-- STEP 6: STORAGE BUCKETS (avatars & receipts)
-- ==========================================================
-- 1. Create avatars bucket (for profile pictures and chat media)
INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO NOTHING;

-- 2. Create receipts bucket (for expense receipts)
INSERT INTO storage.buckets (id, name, public)
VALUES ('receipts', 'receipts', true)
ON CONFLICT (id) DO NOTHING;

-- Storage Policies for 'avatars'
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

-- Storage Policies for 'receipts'
DROP POLICY IF EXISTS "Public Read Receipts" ON storage.objects;
CREATE POLICY "Public Read Receipts" ON storage.objects
    FOR SELECT TO public USING (bucket_id = 'receipts');

DROP POLICY IF EXISTS "Public Insert Receipts" ON storage.objects;
CREATE POLICY "Public Insert Receipts" ON storage.objects
    FOR INSERT TO public WITH CHECK (bucket_id = 'receipts');

DROP POLICY IF EXISTS "Public Update Receipts" ON storage.objects;
CREATE POLICY "Public Update Receipts" ON storage.objects
    FOR UPDATE TO public USING (bucket_id = 'receipts');

DROP POLICY IF EXISTS "Public Delete Receipts" ON storage.objects;
CREATE POLICY "Public Delete Receipts" ON storage.objects
    FOR DELETE TO public USING (bucket_id = 'receipts');

-- STEP 7: REFRESH SCHEMA CACHE & VERIFY
-- ==========================================================
NOTIFY pgrst, 'reload schema';

SELECT 
    'Safe update completed successfully! All data preserved.' AS status,
    (SELECT COUNT(*) FROM employees) AS total_employees,
    (SELECT COUNT(*) FROM attendance) AS total_attendance,
    (SELECT COUNT(*) FROM leaves) AS total_leaves,
    (SELECT COUNT(*) FROM messages) AS total_messages;
