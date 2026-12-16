-- =====================================================================================
-- MASTER TASKS MIGRATION: DAILY TASK SCHEDULER (EMAIL FORMAT)
-- Project: ezemmoffwkryumflibuj
-- Instructions: Copy and paste this script in your Supabase SQL Editor and click RUN
-- =====================================================================================

-- Step 1: Create daily_tasks table if not exists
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

-- Step 2: Ensure Foreign Key Constraints with explicit names for Supabase join queries
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'daily_tasks_assigned_to_fkey'
    ) THEN
        ALTER TABLE daily_tasks 
        ADD CONSTRAINT daily_tasks_assigned_to_fkey 
        FOREIGN KEY (assigned_to) REFERENCES employees(id) ON DELETE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'daily_tasks_assigned_by_fkey'
    ) THEN
        ALTER TABLE daily_tasks 
        ADD CONSTRAINT daily_tasks_assigned_by_fkey 
        FOREIGN KEY (assigned_by) REFERENCES employees(id) ON DELETE SET NULL;
    END IF;
END $$;

-- Step 3: Indexes for high-speed queries
CREATE INDEX IF NOT EXISTS idx_daily_tasks_assigned_to ON daily_tasks(assigned_to);
CREATE INDEX IF NOT EXISTS idx_daily_tasks_assigned_by ON daily_tasks(assigned_by);
CREATE INDEX IF NOT EXISTS idx_daily_tasks_task_date ON daily_tasks(task_date);
CREATE INDEX IF NOT EXISTS idx_daily_tasks_status ON daily_tasks(status);
CREATE INDEX IF NOT EXISTS idx_daily_tasks_priority ON daily_tasks(priority);

-- Step 4: Enable Row Level Security (RLS)
ALTER TABLE daily_tasks ENABLE ROW LEVEL SECURITY;

-- Step 5: Safe policies for SELECT, INSERT, UPDATE, DELETE
DROP POLICY IF EXISTS "daily_tasks_select_policy" ON daily_tasks;
DROP POLICY IF EXISTS "daily_tasks_insert_policy" ON daily_tasks;
DROP POLICY IF EXISTS "daily_tasks_update_policy" ON daily_tasks;
DROP POLICY IF EXISTS "daily_tasks_delete_policy" ON daily_tasks;

CREATE POLICY "daily_tasks_select_policy" ON daily_tasks
    FOR SELECT TO public USING (true);

CREATE POLICY "daily_tasks_insert_policy" ON daily_tasks
    FOR INSERT TO public WITH CHECK (true);

CREATE POLICY "daily_tasks_update_policy" ON daily_tasks
    FOR UPDATE TO public USING (true);

CREATE POLICY "daily_tasks_delete_policy" ON daily_tasks
    FOR DELETE TO public USING (true);

-- Step 6: Enable Realtime updates
DO $$
BEGIN
    ALTER PUBLICATION supabase_realtime ADD TABLE daily_tasks;
EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN others THEN NULL;
END $$;

-- Step 7: Force PostgREST schema cache to refresh immediately
NOTIFY pgrst, 'reload schema';
