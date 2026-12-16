# Xoffice (Xpool OFFICE) — Phase 3 Security Audit Report

**Audit Date:** 2026-12-14  
**Scope:** Supabase PostgreSQL schema & migrations (`001`–`025`, `PRODUCTION_MASTER_RLS_MIGRATION.sql`, legacy root SQL files), Supabase Edge Functions (`admin-manage-employee`, `gps-attendance`, `send-push-notification`), Frontend Auth/Storage/Routing (`src/`), Environment & Secret Hygiene, and Android Manifest / Native Persistence (`android/`).

> **Note:** Security findings below are verified by static inspection of source code, SQL migrations, Edge Functions, and native Android configs. Live runtime penetration testing against hosted Supabase Cloud / Production Edge Functions is marked **BLOCKED** pending staging/production deployment verification.

---

## 1. Security Posture Summary

| Area | Severity | Initial Audit Status | Action Taken in Repo | Post-Fix / Deployment Status |
|---|---|---|---|---|
| Hybrid Password Fallback & Local Auth Cache (`AuthContext.jsx`) | Critical | Plaintext `emp.password` fallback + `localStorage` cache bypass if GoTrue fails | Preserved hybrid login temporarily per existing legacy accounts; fixed `raw_phone` preservation (`AuthContext.jsx:62,126`) | **OPEN (Blocked on full GoTrue user provisioning in DB)** |
| Self-Privilege Escalation via `job_role` / `name` | Critical | `is_admin_or_hr()` / `is_ceo()` trust mutable `job_role`/`name`; `protect_employee_privileges()` left `job_role` & `name` unlocked; `Profile.jsx` passed `editRole` | Hardened `Profile.jsx:636` (only `isAdmin` may update `job_role`); authored `supabase/migrations/025_security_hardening.sql` locking `job_role`, `name`, `auth_email`, `google_auth_user_id`, `google_email` | **MITIGATED IN CODE; SQL Migration `025` pending Cloud DB apply** |
| Google-Only Admin/Employee Helper Drift (`google_auth_user_id`) | High | `admin-manage-employee`, `gps-attendance`, `014`, and `PRODUCTION_MASTER_RLS_MIGRATION.sql` checked only `auth_user_id` | Fixed `admin-manage-employee/index.ts`, `gps-attendance/index.ts`, `googleAuthService.js:199-207`, and `025_security_hardening.sql` to support both `auth_user_id` and `google_auth_user_id` | **FIXED IN REPO; Edge Functions & SQL pending Cloud deploy** |
| Edge Function Spoofing & Token Exposure (`gps-attendance`, `send-push-notification`) | Critical | `gps-attendance` trusted client `body.employeeId`/`body.adminId` without JWT; `send-push-notification` allowed unauthenticated `broadcast: "all"` and leaked FCM `token` / `queuedTokens` | Added `XOFFICE_STRICT_JWT` gate & `admin` JWT role verification in both Edge Functions; redacted `queuedTokens` & raw `results[].token`; projected non-sensitive `employees` columns in `get_admin_monitoring` | **FIXED IN REPO; requires Edge Function redeploy & `XOFFICE_STRICT_JWT=true` after full GoTrue provisioning** |
| Storage Bucket Exposure (`employee_proofs`, `receipts`, `chat_attachments`) | High | `proofService.js` and `chatService.js` upload private docs/media to public `avatars` bucket via `.getPublicUrl()`; `011_storage_policies.sql` allows `anon` reads on non-`proofs/%` objects | Audited & documented exact bucket/prefix mismatch (`receipts` path prefix, `016` vs V2 `storage_proofs_delete`) | **OPEN — requires coordinated bucket policy apply + `createSignedUrl()` migration** |
| Expense Trigger `search_path` Regression (`021`) | Medium | `021_expenses_enterprise_rls.sql:28-40` recreated `enforce_expense_approval_rules()` (`SECURITY DEFINER`) without `SET search_path = public` | Restored `SET search_path = public` in `supabase/migrations/025_security_hardening.sql` | **FIXED IN MIGRATION `025`; pending Cloud DB apply** |
| Anonymous `geofence_settings` Policy (`014`) | Medium | `014_gps_geofence_attendance.sql:142-144,174` allowed `anon` `SELECT` on campus coordinates | Revoked `anon` and restricted `SELECT` to `authenticated` in `025_security_hardening.sql` | **FIXED IN MIGRATION `025`; pending Cloud DB apply** |
| Android Backup & Cleartext Flags | High | `AndroidManifest.xml` set `allowBackup="true"` and `usesCleartextTraffic="true"` | Changed both to `"false"` in `AndroidManifest.xml` | **FIXED IN CODE & SYNCED** |
| Screen Recording / Screenshot Route Bypass | Medium | `screenSecurityConfig.js` `/profile` (`exact`) left `/profile/skills` & `/points-history` unprotected | Switched `/profile` to `prefix` and added `/points-history` rule | **FIXED IN CODE** |
| Untrusted URL Scheme in Chat Document Opener | Low | `OpenWithModal.jsx` passed `fileUrl` to `window.open` without protocol allowlist | Restricted `drive`/`mipdf` `window.open` URLs to `^https?://` | **FIXED IN CODE** |
| Secret Hygiene & `.gitignore` | Medium | No `service_role` or Firebase private keys in `src/`; `.gitignore` omitted `google-services.json`; `public/barcodes/` holds 13 PNG assets | Added `google-services.json` to `.gitignore`; documented public `barcodes/` web risk | **PARTIALLY MITIGATED** |

---

## 2. Detailed Verification Across Security Domains

### 2.1 Supabase RLS, Employee Mapping & Authorization
- **Database Identity Architecture:** `001_auth_identity.sql` and `018_discipline_points.sql` link `public.employees` rows to Supabase GoTrue `auth.users` via `auth_user_id` and `google_auth_user_id`.
- **Conflict Between `019` and `PRODUCTION_MASTER_RLS_MIGRATION.sql`:**
  - `019_google_auth_employee_validation.sql` updated `get_current_employee_id()`, `is_admin()`, `is_admin_or_hr()`, `is_ceo()`, etc. to match `auth_user_id = auth.uid() OR google_auth_user_id = auth.uid()`.
  - `supabase/PRODUCTION_MASTER_RLS_MIGRATION.sql` still checks only `auth_user_id = auth.uid()`. Executing `PRODUCTION_MASTER_RLS_MIGRATION.sql` after `019` breaks Google OAuth users.
  - **Remediation:** Additive migration `supabase/migrations/025_security_hardening.sql` restores dual-UID matching across core RLS helpers, locks `job_role`, `name`, `auth_email`, `google_auth_user_id`, and `google_email` inside `protect_employee_privileges()`, and restores `SET search_path = public` on `enforce_expense_approval_rules()`.
- **Legacy Root SQL Files Warning:** Root scripts (`MASTER_SUPABASE_ALL_FEATURES.sql`, `MASTER_PUSH_NOTIFICATIONS_SETUP.sql`, `add_expenses_table.sql`, `supabase_rls_fix.sql`) contain legacy `DISABLE ROW LEVEL SECURITY` and `GRANT ALL TO anon` statements used during initial bootstrapping. Production must **never** re-run those bootstrap scripts and must confirm strict `001`–`025` RLS policies are active.
- **Directory Query Hygiene:** Frontend `employeeDirectoryService.js`, `AdminEmployees.jsx`, `Dashboard.jsx`, and `AdminBroadcast.jsx` still query `employees` directly instead of `rpc_get_staff_directory()`. Tightening `employees_select_policy` to self/admin in DB requires updating remaining frontend directory callers to use `rpc_get_staff_directory()`.

### 2.2 Storage Bucket Privacy
- **Verified Gap:**
  - `src/services/proofService.js:4,54-57` uploads Aadhaar/PAN/certificates to bucket `avatars` (`proofs/${employeeId}/...`) and resolves `.getPublicUrl()`.
  - `src/services/chat/chatService.js:73-94,177-193` uploads chat images, voice notes, documents, and group icons to `avatars` via `.getPublicUrl()`.
  - `src/utils/expenseCategories.js:154-168` uploads receipts to `receipts` (`receipts/...`) via `.getPublicUrl()`, whereas `PRODUCTION_MASTER_RLS_MIGRATION.sql` defines private buckets `employee_proofs`, `receipts`, and `chat_attachments` (`public = false`) expecting owner-scoped prefixes and short-lived `.createSignedUrl()`.
- **Impact:** Public buckets serve files over unauthenticated CDN URLs once a URL is known. Migrating storage paths to private buckets + `.createSignedUrl()` requires synchronized frontend + bucket policy deployment across existing DB records.

### 2.3 Edge Function Security (`supabase/functions/`)
1. **`admin-manage-employee/index.ts`**:
   - Requires caller bearer token and verifies admin role via Supabase Auth `getUser(token)`.
   - Fixed in code: now checks `auth_user_id.eq.<uid>,google_auth_user_id.eq.<uid>` and strips `password` from response JSON. Frontend `AdminAddEmployee.jsx` / `AdminEditEmployee.jsx` still need migration away from direct `employees` table inserts.
2. **`gps-attendance/index.ts`**:
   - Fixed in code: supports both `auth_user_id` and `google_auth_user_id`; projects non-sensitive columns in `get_admin_monitoring` instead of `select("*")`; fixes IST day boundary (`+05:30`); supports fail-closed `XOFFICE_STRICT_JWT=true` env flag.
   - **Blocker:** Until `XOFFICE_STRICT_JWT=true` is enabled in Supabase Edge Function secrets (after all employees have valid GoTrue sessions), legacy hybrid fallback remains active when no JWT is sent.
3. **`send-push-notification/index.ts`**:
   - Fixed in code: validates caller JWT role (`admin`) when a bearer JWT is sent with `broadcast: "all"`; supports `XOFFICE_STRICT_JWT=true` to require verified caller or service-role key; removes raw `queuedTokens` and raw `results[].token` from HTTP JSON responses.
   - Server-side Firebase Service Account credentials (`FIREBASE_SERVICE_ACCOUNT`) remain strictly server-side in Deno environment variables (`Deno.env.get`), never bundled in frontend code.

### 2.4 Secrets, Environment Variables & Android Transport/Storage
- `.env` contains only client-safe Vite variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_GOOGLE_WEB_CLIENT_ID`.
- Zero `service_role`, database passwords, OAuth client secrets, or Firebase private keys were found anywhere inside `src/`.
- `android/app/src/main/AndroidManifest.xml` now enforces `android:allowBackup="false"` and `android:usesCleartextTraffic="false"`.
- `GeofenceStore.java` still stores `access_token`, `employee_id`, and `supabase_anon_key` in standard `SharedPreferences` (`xoffice_geofence_prefs`); upgrading to Jetpack Security `EncryptedSharedPreferences` is recommended for future hardening.
- `public/barcodes/` contains 13 static employee barcode PNGs bundled into web `dist/barcodes/`. Move barcode images behind authenticated private storage for zero web enumeration risk.
