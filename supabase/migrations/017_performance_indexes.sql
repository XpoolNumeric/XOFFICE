-- =====================================================================================
-- XOFFICE MIGRATION 017: COMPOSITE QUERY PERFORMANCE INDEXES
-- =====================================================================================
-- Accelerates high-frequency queries across chat channels, notifications inbox,
-- employee roster lookups, task dashboards, leave approvals, and expense tracking.
-- =====================================================================================

-- 1. Employees lookup & role/directory filters
CREATE INDEX IF NOT EXISTS idx_employees_employee_id ON public.employees(employee_id);
CREATE INDEX IF NOT EXISTS idx_employees_role_name ON public.employees(role, name);

-- 2. Chat messages channel routing & chronological fetches
CREATE INDEX IF NOT EXISTS idx_messages_channel_team_created
    ON public.messages(channel_type, team_name, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_messages_created_at_desc
    ON public.messages(created_at DESC);

-- 3. Notifications inbox & unread badge count queries
CREATE INDEX IF NOT EXISTS idx_notifications_recipient_read_created
    ON public.notifications(recipient_user_id, is_read, created_at DESC);

-- 4. Daily tasks assignment, status, and due tracking
CREATE INDEX IF NOT EXISTS idx_daily_tasks_assigned_status_created
    ON public.daily_tasks(assigned_to, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_daily_tasks_created_desc
    ON public.daily_tasks(created_at DESC);

-- 5. Leaves employee history & admin pending queue
CREATE INDEX IF NOT EXISTS idx_leaves_employee_status_start
    ON public.leaves(employee_id, status, start_date DESC);

-- 6. Expenses employee reimbursements & admin review queue
CREATE INDEX IF NOT EXISTS idx_expenses_employee_status_created
    ON public.expenses(employee_id, status, created_at DESC);

-- 7. Push notification token resolution per user
CREATE INDEX IF NOT EXISTS idx_user_devices_user_id
    ON public.user_devices(user_id);
