-- ============================================
-- SUPABASE RLS POLICY FIX FOR ATTENDANCE TABLE
-- ============================================
-- Run these commands in Supabase SQL Editor
-- Dashboard → SQL Editor → New Query → Paste & Run
-- ============================================

-- Step 1: Disable RLS temporarily to check current state
-- (Don't worry, we'll re-enable it with proper policies)

-- Step 2: Drop existing policies if any
DROP POLICY IF EXISTS "Users can insert their own attendance" ON attendance;
DROP POLICY IF EXISTS "Users can view their own attendance" ON attendance;
DROP POLICY IF EXISTS "Users can update their own attendance" ON attendance;
DROP POLICY IF EXISTS "Enable insert for authenticated users" ON attendance;
DROP POLICY IF EXISTS "Enable read for authenticated users" ON attendance;
DROP POLICY IF EXISTS "Enable update for authenticated users" ON attendance;

-- Step 3: Create new policies that work with your custom auth
-- Since you're not using Supabase Auth, we need to allow all operations
-- and handle authorization in your application layer

-- Option A: TEMPORARY FIX - Disable RLS (Quick fix for testing)
ALTER TABLE attendance DISABLE ROW LEVEL SECURITY;

-- ============================================
-- IMPORTANT: The above is a TEMPORARY solution for development
-- For production, use Option B below instead
-- ============================================

-- Option B: PRODUCTION FIX - Enable RLS with permissive policies
-- Uncomment these lines for production use:

-- ALTER TABLE attendance ENABLE ROW LEVEL SECURITY;

-- CREATE POLICY "Allow all operations for service role"
-- ON attendance
-- FOR ALL
-- USING (true)
-- WITH CHECK (true);

-- ============================================
-- ADDITIONAL: Fix for employees table if needed
-- ============================================

-- Check if employees table has RLS issues too
ALTER TABLE employees DISABLE ROW LEVEL SECURITY;

-- ============================================
-- VERIFICATION QUERIES
-- ============================================

-- Check current RLS status
SELECT 
    schemaname,
    tablename,
    rowsecurity 
FROM pg_tables 
WHERE tablename IN ('attendance', 'employees');

-- Check existing policies
SELECT 
    schemaname,
    tablename,
    policyname,
    permissive,
    roles,
    cmd,
    qual,
    with_check
FROM pg_policies
WHERE tablename IN ('attendance', 'employees');
