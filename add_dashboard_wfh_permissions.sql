-- ==============================================================
-- MIGRATION: Add Dashboard Access & Work From Home Permissions
-- ==============================================================
-- Run this script in your Supabase SQL Editor:
-- https://supabase.com/dashboard/project/ezemmoffwkryumflibuj/sql

-- 1. Add dashboard_access and wfh_enabled columns to employees table
ALTER TABLE employees 
ADD COLUMN IF NOT EXISTS dashboard_access BOOLEAN DEFAULT FALSE;

ALTER TABLE employees 
ADD COLUMN IF NOT EXISTS wfh_enabled BOOLEAN DEFAULT FALSE;

-- 2. Grant full permissions by default to Admin users
UPDATE employees 
SET dashboard_access = TRUE, wfh_enabled = TRUE 
WHERE role = 'admin';

-- 3. Verify columns were created successfully
SELECT id, employee_id, name, role, dashboard_access, wfh_enabled 
FROM employees 
LIMIT 10;
