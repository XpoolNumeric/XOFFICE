-- ==========================================================
-- XPOOL OFFICE - EXPENSES & REIMBURSEMENTS SCHEMA
-- ==========================================================
-- Run this script in your Supabase SQL Editor:
-- 1. Open your Supabase Dashboard (https://supabase.com/dashboard).
-- 2. Go to "SQL Editor".
-- 3. Click "New Query", paste this file, and click "Run".
-- ==========================================================

-- 1. Create expenses table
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

-- 2. Create performance indexes
CREATE INDEX IF NOT EXISTS idx_expenses_emp_date ON expenses(employee_id, expense_date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_status ON expenses(status);
CREATE INDEX IF NOT EXISTS idx_expenses_type ON expenses(expense_type);
CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(expense_date DESC);

-- 3. Row Level Security & Permissions
-- Disabling RLS allows the frontend client (using anon key) full CRUD access
ALTER TABLE expenses DISABLE ROW LEVEL SECURITY;

GRANT ALL ON expenses TO anon;
GRANT ALL ON expenses TO authenticated;
GRANT ALL ON expenses TO service_role;

-- 4. Create public storage bucket for receipts
INSERT INTO storage.buckets (id, name, public)
VALUES ('receipts', 'receipts', true)
ON CONFLICT (id) DO NOTHING;

-- Public Storage Policies for receipts bucket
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

-- Verification
SELECT 'Expenses table and receipts storage bucket created successfully!' AS status;
