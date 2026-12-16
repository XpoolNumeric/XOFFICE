# Xoffice — API & Supabase Edge Functions Reference

All custom backend endpoints run on Supabase Deno Edge Functions (`supabase/functions/`), paired with PostgreSQL RPCs called via `@supabase/supabase-js`.

---

## 1. Edge Function: `gps-attendance`
**Path:** `supabase/functions/gps-attendance/index.ts`  
**Method:** `POST` JSON (`{ action, ...params }`)

| `action` | Purpose | Authorization Behavior |
|---|---|---|
| `get_settings` | Fetches active `geofence_settings` row | Public/authenticated read (`XOFFICE_STRICT_JWT` optional) |
| `save_settings` | Creates/updates campus lat/lng/radius/policy | Validates verified Admin employee (`role === 'admin'`) |
| `process_geofence_event` | Validates distance & accuracy, logs `geofence_events`, executes idempotent `GPS_AUTO` check-in/exit/check-out, triggers admin push alerts, skips WFH off-campus exits | Resolves employee via GoTrue JWT (`auth_user_id` or `google_auth_user_id`), service role, or legacy fallback unless `XOFFICE_STRICT_JWT=true` |
| `get_employee_events` | Lists recent personal `geofence_events` | Scoped to resolved employee |
| `get_admin_monitoring` | Returns today KPIs, recent events, currently checked-in staff, and `attendance_audit_logs` | Requires `admin`; returns safe employee projection (`id, employee_id, name, role, job_role, avatar_url, email`) |
| `admin_correct_attendance` | Manually updates attendance & inserts `attendance_audit_logs` | Requires `admin` |
| `run_six_pm_auto_checkout` | Auto-closes overdue/post-6 PM open sessions | Supports single employee or admin sweep |

---

## 2. Edge Function: `send-push-notification`
**Path:** `supabase/functions/send-push-notification/index.ts`  
**Method:** `POST` JSON (`{ tokens?, recipientUserId?, recipientUserIds?, broadcast?, title, message, priority?, data? }`)

- Resolves active device tokens from `public.user_devices` (`is_active = true`).
- Authenticates against Google OAuth2 (`Web Crypto RS256`) using `FIREBASE_SERVICE_ACCOUNT` to dispatch via **FCM HTTP v1** (`https://fcm.googleapis.com/v1/projects/<project_id>/messages:send`), with automatic deactivation of `UNREGISTERED` / `NOT_FOUND` / `INVALID_ARGUMENT` tokens in DB.
- **Security Hardening Applied:**
  - Enforces caller `admin` check if a user JWT sends `broadcast: "all"`.
  - Supports `XOFFICE_STRICT_JWT=true` to require verified JWT or `service_role`.
  - Redacts raw `token` and `queuedTokens` arrays from JSON responses (`targetIndex` + `queuedCount` only).

---

## 3. Edge Function: `admin-manage-employee`
**Path:** `supabase/functions/admin-manage-employee/index.ts`  
**Method:** `POST` JSON (`{ action: 'create_employee' | 'reset_password', ... }`)

- Strictly requires valid Supabase Auth `Authorization: Bearer <jwt>` matching an Admin row (`auth_user_id` or `google_auth_user_id`).
- Creates linked GoTrue user + `employees` row (`password: '[MANAGED_BY_SUPABASE_AUTH]'`) with rollback on DB failure; omits `password` from response JSON.
- *(Note: Currently not invoked by `AdminAddEmployee.jsx` or `AdminEditEmployee.jsx`, which still write directly to `employees`.)*
