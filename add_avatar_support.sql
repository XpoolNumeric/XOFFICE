-- ==========================================================
-- ADD PROFILE PICTURE SUPPORT & ATTENDANCE SCANNER COLUMNS
-- ==========================================================
-- Run this script in your Supabase SQL Editor:
-- 1. Go to https://supabase.com/dashboard
-- 2. Open your project and select the "SQL Editor" tab.
-- 3. Click "New query" and paste this code.
-- 4. Click "Run" or press Ctrl+Enter.
-- ==========================================================

-- 1. Add avatar_url column to employees table if it doesn't exist
ALTER TABLE employees ADD COLUMN IF NOT EXISTS avatar_url TEXT;

-- 2. Create the avatars storage bucket if it doesn't exist
INSERT INTO storage.buckets (id, name, public)
VALUES ('avatars', 'avatars', true)
ON CONFLICT (id) DO NOTHING;

-- 3. Set up Storage Policies for the avatars bucket
-- This permits uploading, updating, and deleting images inside the avatars bucket.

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

-- 4. Add columns to the attendance table for Scanner and Calculations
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

SELECT 'Migration successful! Column additions and avatars storage policies configured.' AS status;
