# Xoffice — Supabase Security Architecture & Deployment Runbook

## 1. Security Model Overview
Xoffice secures multi-role employee data using PostgreSQL Row-Level Security (`RLS`), `SECURITY DEFINER` role helper functions, `BEFORE UPDATE` integrity triggers, Supabase Storage path/bucket rules, and Deno Edge Function verification.

---

## 2. RLS Helper Functions (`002`, `018`, `019`, `025`)
All helpers resolve the authenticated Supabase Auth user (`auth.uid()`) against **both** `employees.auth_user_id` (email/password GoTrue users) and `employees.google_auth_user_id` (Google OAuth / Android Google Sign-In users):
- `get_current_employee_id()`: Maps `auth.uid()` to `public.employees.id`.
- `is_admin()`: Checks `lower(role) = 'admin'`.
- `is_admin_or_hr()`: Checks admin/HR authorization.
- `is_wfh_enabled()`: Verifies WFH permission flag.
- `is_ceo()`: Verifies CEO-tier authorization for admin discipline-point management.

> **Important Ordering Warning:** Do **NOT** execute `supabase/PRODUCTION_MASTER_RLS_MIGRATION.sql` without following it with `019` and `025_security_hardening.sql`, because `PRODUCTION_MASTER_RLS_MIGRATION.sql` checks only `auth_user_id` and omits `google_auth_user_id`.

---

## 3. Triggers & Privilege Protection
- **`protect_employee_privileges()` (`003`, `019`, `025`):** Blocks non-admin users from altering `role`, `job_role`, `name`, `salary`, `dashboard_access`, `wfh_enabled`, `employee_id`, `auth_user_id`, `auth_email`, `google_auth_user_id` (except via transactional GUC `xoffice.google_link_uid`), and `google_email`.
- **`enforce_leave_approval_rules()` (`006`):** Ensures non-admin users cannot alter leave `status` or `approved_by`.
- **`enforce_expense_approval_rules()` (`007`, `021`, `025`):** Enforces pending/rejected edit bounds and restores `SET search_path = public` in migration `025`.

---

## 4. Authorized Owner Action Plan for Cloud Hardening
1. **Apply Pending Migration `025`:** Execute `supabase/migrations/025_security_hardening.sql` via `supabase db push` or Supabase Studio SQL Editor.
2. **Provision Legacy Employee Accounts in GoTrue:** Run an authorized provisioning pass (`scripts/provision-employees-auth.mjs` with cloud `SUPABASE_SERVICE_ROLE_KEY`, or migrate UI admin actions to `admin-manage-employee`) so every active row has `auth_user_id` or `google_auth_user_id`.
3. **Retire Hybrid Plaintext Fallback:** Once 100% of users sign in with GoTrue / Google tokens, remove the `emp.password !== password` branch in `src/context/AuthContext.jsx` and scrub legacy `employees.password` hashes/values in DB.
4. **Lock Edge Functions (`XOFFICE_STRICT_JWT=true`):** Redeploy `admin-manage-employee`, `gps-attendance`, and `send-push-notification` and set secret `XOFFICE_STRICT_JWT=true`.
5. **Migrate Private Storage URLs:** Switch `proofService.js`, `chatService.js`, and `expenseCategories.js` from `.getPublicUrl()` to `.createSignedUrl()` using private buckets (`employee_proofs`, `chat_attachments`, `receipts`), and switch directory queries in `src/` to `rpc_get_staff_directory()`.
