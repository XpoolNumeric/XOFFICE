# Xoffice — Database Schema Documentation

**DBMS:** PostgreSQL `17.6.1.155` (Supabase Project `ezemmoffwkryumflibuj`)  
**Schema Migrations Directory:** `supabase/migrations/` (`001` through `025`)

---

## 1. Core Tables

### 1.1 `public.employees`
Stores organization directory, auth mappings, roles, profile metadata, permissions, and skills.
- **Primary Key:** `id` (`UUID`)
- **Key Columns:**
  - `employee_id` (`TEXT`, unique company code e.g. `xpl@dev406`)
  - `name` (`TEXT`), `email` (`TEXT`), `phone` / `phone_number` (`TEXT`, sometimes contains legacy `|PERMS:{"d":1,"w":1}` tag)
  - `role` (`TEXT`: `'admin'` | `'employee'`), `job_role` (`TEXT`), `salary` (`NUMERIC`), `office_location` / `address` (`TEXT`)
  - `avatar_url` (`TEXT`), `barcode_value` (`TEXT`), `qr_value` (`TEXT`)
  - `dashboard_access` (`BOOLEAN`), `wfh_enabled` (`BOOLEAN`)
  - `skills` (`JSONB`, added in migration `023`)
  - `password` (`TEXT`, legacy plaintext fallback; scrubbed to `'[MANAGED_BY_SUPABASE_AUTH]'` by V2 migration `PRODUCTION_MASTER_RLS_MIGRATION.sql` & `admin-manage-employee`)
  - `auth_user_id` (`UUID`, linked to `auth.users(id)` in migration `001`)
  - `auth_email` (`TEXT`, deterministic internal email `<id>@xoffice.internal`, migration `001`)
  - `google_auth_user_id` (`UUID`, `018`), `google_email` (`TEXT`, `019`)

### 1.2 `public.attendance`
Tracks daily attendance, office/WFH mode, punctuality metrics, auto-checkout flags, and multi-session logs.
- **Primary Key:** `id` (`UUID`)
- **Foreign Keys:** `employee_id -> public.employees(id)`
- **Key Columns:**
  - `date` (`DATE`), `attendance_date` (`DATE`), unique constraint `uq_attendance_employee_effective_date` (`020`)
  - `check_in` / `check_in_time` (`TIMESTAMPTZ`), `check_out` / `check_out_time` (`TIMESTAMPTZ`)
  - `status` (`TEXT`: `'working'`, `'late'`, `'completed'`, `'leave'`, `'absent'`)
  - `attendance_type` (`TEXT`: `'office'`, `'wfh'`, `'gps_auto'`)
  - `total_hours` (`NUMERIC`), `late_minutes` (`INTEGER`, calculated against 09:00 AM + 30 min grace in `022`)
  - `verification_status` / `auto_checkout` metadata, `work_sessions` (`JSONB`, multi-session log added in `024`)

### 1.3 `public.attendance_audit_logs`
Audit log for Admin attendance corrections and GPS adjustments (`014`).
- **Columns:** `id`, `attendance_id`, `employee_id`, `changed_by`, `action_type`, `reason`, `previous_values` (`JSONB`), `new_values` (`JSONB`), `created_at`.

### 1.4 `public.geofence_settings` & `public.geofence_events` (`014`, `022`)
- **`geofence_settings`:** Singleton/latest campus configuration (`id UUID`, `campus_name`, `latitude`, `longitude`, `radius_meters`, `is_enabled`, `auto_check_in_enabled`, `auto_check_out_enabled`, `check_out_policy`, `work_start_hour` `9`, `work_start_minute` `0`, `grace_period_minutes` `30`, `exit_dwell_minutes` `10`, `admin_push_alerts_enabled`, `alert_on_entry`, `alert_on_exit`, `updated_by`, `updated_at`).
- **`geofence_events`:** Event ledger (`id UUID`, `employee_id`, `attendance_id`, `event_type` `'ENTRY'|'EXIT'`, `event_key` unique idempotency key, `latitude`, `longitude`, `accuracy_meters`, `distance_meters`, `within_geofence`, `processing_status`, `processing_reason`, `trigger_source`, `metadata JSONB`, `event_timestamp`).

### 1.5 `public.daily_tasks`
Task assignment & tracking (`TasksPage.jsx`).
- **Columns:** `id`, `assigned_to -> employees(id)`, `assigned_by -> employees(id)`, `title`, `description`, `category`, `priority` (`'low'|'medium'|'high'`), `task_date` (`DATE`), `due_time`, `status` (`'pending'|'in_progress'|'completed'`), `created_at`, `updated_at`.

### 1.6 `public.leaves`
Leave requests & approval workflow.
- **Columns:** `id`, `employee_id -> employees(id)`, `leave_type`, `start_date`, `end_date`, `reason`, `status` (`'pending'|'approved'|'rejected'`), `approved_by`, `created_at`.

### 1.7 `public.expenses`
Employee reimbursement claims & direct office expenses.
- **Columns:** `id`, `employee_id -> employees(id)`, `expense_type`, `category`, `title`, `description`, `amount`, `expense_date`, `payment_method`, `receipt_url`, `status` (`'pending'|'approved'|'rejected'`), `approved_by`, `created_at`.

### 1.8 `public.messages`
Shared table powering Office Chat channels (`common`, `admin`, `dm_<id1>_<id2>`, `team`) as well as metadata rows (`team_name = 'system_groups'` and skills fallback `team_name = 'system_profile_skills'`).
- **Columns:** `id`, `sender_id`, `sender_name`, `content` (raw text or JSON payload with attachments/reactions/pins/edits/reply_to), `channel_type` (`'common'|'admin'|'team'|'dm'`), `team_name`, `created_at`.

### 1.9 `public.notifications`, `public.user_devices`, `public.notification_preferences`
- **`notifications`:** In-app notification inbox (`id`, `user_id`, `sender_user_id`, `type`, `title`, `message`, `data JSONB`, `is_read`, `created_at`).
- **`user_devices`:** Android FCM tokens (`id`, `user_id`, `device_token`, `platform`, `is_active`, `updated_at`).
- **`notification_preferences`:** User notification settings (`user_id`, `push_enabled`, `quiet_hours_start`, `quiet_hours_end`, etc.).

### 1.10 `public.point_transactions` (`018_discipline_points.sql`)
Monthly discipline points ledger (base 100 pts/month with deduction & revert history).
- **Columns:** `id UUID`, `employee_id -> employees(id)`, `month_key` (`'YYYY-MM'`), `rule_code` (`'MONTHLY_ALLOTMENT'|'ID_CARD'|'LACK_OF_WORK'|'UNINFORMED_LEAVE'|'INFORMED_LEAVE_EXCESS'|'UNOBEY_ORDER'`), `points_delta`, `reason`, `violation_date` (`DATE`), `reference_id` (`UUID`), `leave_day_number` (`INTEGER`), `awarded_by -> employees(id)`, `is_reverted`, `reverted_by`, `reverted_at`, `revert_reason`, `created_at`.

---

## 2. Database Functions & RPCs Index

| RPC / Function Name | Defined In | Purpose |
|---|---|---|
| `rpc_resolve_auth_email(TEXT)` | `001`, V2 Master | Resolves deterministic GoTrue email for an employee code |
| `get_current_employee_id()`, `is_admin()`, `is_admin_or_hr()`, `is_wfh_enabled()`, `is_ceo()` | `002`, `018`, `019`, `025` | Security-definer identity & role helpers for RLS (`auth_user_id` or `google_auth_user_id`) |
| `protect_employee_privileges()`, `enforce_leave_approval_rules()`, `enforce_expense_approval_rules()` | `003`, `006`, `007`, `019`, `021`, `025` | `BEFORE UPDATE` triggers protecting privileged columns & workflow transitions |
| `rpc_get_staff_directory()` | `PRODUCTION_MASTER_RLS_MIGRATION.sql` | Non-sensitive staff projection RPC (currently unused in frontend) |
| `auto_checkout_six_pm()`, `rpc_auto_checkout_expired()` | `015`, `024` | Closes overdue open sessions & 6:00 PM shifts across multi-session JSONB |
| `rpc_ensure_monthly_points()`, `rpc_deduct_employee_points()`, `rpc_revert_point_transaction()` | `018` | Monthly discipline point initialization, deductions & CEO-gated reverts |
| `rpc_verify_and_link_google_employee()` | `019` | Server-side verification matching verified Google JWT email to `employees.email` |
