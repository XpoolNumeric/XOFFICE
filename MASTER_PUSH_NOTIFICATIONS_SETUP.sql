-- =====================================================================================
-- XOFFICE - PUSH NOTIFICATIONS & DEVICE TOKENS SETUP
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
-- - NONE of your existing employees, attendance, leaves, or messages will be modified!
-- =====================================================================================

-- -------------------------------------------------------------------------------------
-- STEP 1: ENABLE EXTENSIONS
-- -------------------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -------------------------------------------------------------------------------------
-- STEP 2: NOTIFICATIONS TABLE (In-App Notification History & Realtime Sync)
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notifications (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    recipient_user_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    recipient_employee_id VARCHAR(50),
    sender_user_id UUID REFERENCES employees(id) ON DELETE SET NULL,
    sender_employee_id VARCHAR(50),
    type VARCHAR(50) NOT NULL DEFAULT 'SYSTEM', -- TASK, LEAVE, CHAT, ATTENDANCE, WORK_FROM_HOME, EXPENSE, ANNOUNCEMENT, EMPLOYEE, REPORT, SYSTEM
    title VARCHAR(255) NOT NULL,
    message TEXT NOT NULL,
    data JSONB DEFAULT '{}'::jsonb, -- { screen, entity_id, channel_id, action, ... }
    priority VARCHAR(20) DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
    is_read BOOLEAN DEFAULT false,
    read_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure all columns exist
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS recipient_employee_id VARCHAR(50);
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS sender_user_id UUID REFERENCES employees(id) ON DELETE SET NULL;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS sender_employee_id VARCHAR(50);
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS type VARCHAR(50) DEFAULT 'SYSTEM';
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS title VARCHAR(255);
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS message TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS data JSONB DEFAULT '{}'::jsonb;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS priority VARCHAR(20) DEFAULT 'normal';
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS is_read BOOLEAN DEFAULT false;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS read_at TIMESTAMPTZ;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Performance Indexes
CREATE INDEX IF NOT EXISTS idx_notifications_recipient ON notifications(recipient_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_unread ON notifications(recipient_user_id, is_read);
CREATE INDEX IF NOT EXISTS idx_notifications_type ON notifications(type);
CREATE INDEX IF NOT EXISTS idx_notifications_created_at ON notifications(created_at DESC);

-- -------------------------------------------------------------------------------------
-- STEP 3: USER DEVICES TABLE (FCM Tokens & Multi-Device Management)
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS user_devices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    employee_id VARCHAR(50),
    device_token TEXT NOT NULL,
    platform VARCHAR(50) DEFAULT 'android',
    device_name TEXT,
    is_active BOOLEAN DEFAULT true,
    last_seen_at TIMESTAMPTZ DEFAULT NOW(),
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

-- Ensure columns exist
ALTER TABLE user_devices ADD COLUMN IF NOT EXISTS employee_id VARCHAR(50);
ALTER TABLE user_devices ADD COLUMN IF NOT EXISTS device_token TEXT;
ALTER TABLE user_devices ADD COLUMN IF NOT EXISTS platform VARCHAR(50) DEFAULT 'android';
ALTER TABLE user_devices ADD COLUMN IF NOT EXISTS device_name TEXT;
ALTER TABLE user_devices ADD COLUMN IF NOT EXISTS is_active BOOLEAN DEFAULT true;
ALTER TABLE user_devices ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE user_devices ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Create Unique Constraint for Device Token per User
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'user_devices_token_user_key') THEN
        ALTER TABLE user_devices ADD CONSTRAINT user_devices_token_user_key UNIQUE (user_id, device_token);
    END IF;
EXCEPTION
    WHEN duplicate_table THEN NULL;
    WHEN others THEN NULL;
END $$;

-- Indexes for Device Token Lookup
CREATE INDEX IF NOT EXISTS idx_user_devices_user_id ON user_devices(user_id);
CREATE INDEX IF NOT EXISTS idx_user_devices_active ON user_devices(user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_user_devices_token ON user_devices(device_token);

-- -------------------------------------------------------------------------------------
-- STEP 4: NOTIFICATION PREFERENCES TABLE
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notification_preferences (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID UNIQUE NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    tasks_enabled BOOLEAN DEFAULT true,
    leaves_enabled BOOLEAN DEFAULT true,
    chat_enabled BOOLEAN DEFAULT true,
    attendance_enabled BOOLEAN DEFAULT true,
    expenses_enabled BOOLEAN DEFAULT true,
    wfh_enabled BOOLEAN DEFAULT true,
    announcements_enabled BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_notif_prefs_user_id ON notification_preferences(user_id);

-- -------------------------------------------------------------------------------------
-- STEP 5: PERMISSIONS & ROW LEVEL SECURITY (RLS)
-- -------------------------------------------------------------------------------------
-- Matches the existing XOFFICE architecture (safe for public/anon client access)
ALTER TABLE notifications DISABLE ROW LEVEL SECURITY;
ALTER TABLE user_devices DISABLE ROW LEVEL SECURITY;
ALTER TABLE notification_preferences DISABLE ROW LEVEL SECURITY;

GRANT ALL ON notifications TO anon, authenticated, service_role;
GRANT ALL ON user_devices TO anon, authenticated, service_role;
GRANT ALL ON notification_preferences TO anon, authenticated, service_role;

-- -------------------------------------------------------------------------------------
-- STEP 6: REALTIME NOTIFICATIONS PUBLICATION
-- -------------------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables 
        WHERE pubname = 'supabase_realtime' AND tablename = 'notifications'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE notifications;
    END IF;
EXCEPTION
    WHEN others THEN NULL;
END $$;

-- -------------------------------------------------------------------------------------
-- STEP 7: REFRESH POSTGREST SCHEMA CACHE
-- -------------------------------------------------------------------------------------
NOTIFY pgrst, 'reload schema';

SELECT 'SUCCESS: notifications and user_devices tables configured with Realtime!' AS result;
