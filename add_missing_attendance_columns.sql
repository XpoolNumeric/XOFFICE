-- ==========================================================
-- ADD MISSING COLUMNS TO ATTENDANCE TABLE
-- ==========================================================
-- Run this script in your Supabase SQL Editor:
-- 1. Go to your Supabase Dashboard: https://supabase.com
-- 2. Select your project: ezemmoffwkryumflibuj
-- 3. Click on the "SQL Editor" tab on the left sidebar
-- 4. Click "New Query" (or "New blank query")
-- 5. Copy and paste this ENTIRE script
-- 6. Click "Run" (or press Ctrl+Enter)
-- ==========================================================

-- Ensure the uuid-ossp extension is enabled
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- Add missing columns safely if they do not exist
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

-- Refresh the PostgREST schema cache to ensure the changes are picked up immediately
NOTIFY pgrst, 'reload schema';
