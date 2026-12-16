# Xoffice — Known Issues & Pending Blockers

## 1. Confirmed Limitations / Unimplemented Scope
1. **Scheduled Notification Campaigns:** `AdminBroadcast.jsx` dispatches immediate broadcasts only (`All`, `Team-Wise`, `Particular`, `Admins`). No campaign scheduling UI, cron trigger, or scheduled queue table exists.
2. **Physical iOS Target:** Repository contains Capacitor Web + Android (`android/`) configuration only; no `ios/` Capacitor project exists in workspace (`screenSecurityConfig` documents Android-only native protection).
3. **Dead / Unrouted Legacy Code Files Present in Repo:**
   - `src/pages/AdminDashboard.jsx` (unrouted; `/` & `/admin` render `Dashboard.jsx`; contains legacy UTC date calls)
   - `src/pages/AdminAttendanceScanner.jsx` & `src/pages/attendance/components/EmployeeManualAttendance.jsx`, `AttendanceHeader.jsx`, `ScannerResult.jsx` (superseded by `AttendancePage.jsx`)
   - `Xoffice/XOFFICE-main/src/pages/Chat.jsx` (stale duplicate subfolder, excluded in `eslint.config.js`)
   - `src/context/abi.html` (empty file)
   - `firebase-debug.log` (stale `2026-10-01` log referencing old project/package)
4. **`/admin/reports` Detached from Sidebar:** Route exists and builds cleanly, but `Layout.jsx` sidebar omits its navigation item while `pageInfo.jsx` and notification fallbacks still reference it.

---

## 2. Security & Compliance Blockers Requiring Owner Action
1. **Cloud Deployment of Security Hardening (`025_security_hardening.sql` & Edge Functions):** Updated Edge Functions and migration `025` are committed to disk locally and must be deployed to Supabase Cloud (`ezemmoffwkryumflibuj`).
2. **Legacy Plaintext Password Auth Fallback:** `AuthContext.jsx` retains plaintext password fallback and `localStorage` offline bypass for employees without GoTrue accounts. Full removal requires provisioning all employees into Supabase Auth (`admin-manage-employee`) and setting `XOFFICE_STRICT_JWT=true`.
3. **Public Storage Buckets (`employee_proofs`, `receipts`, `chat_attachments`) & `public/barcodes/`:** Frontend proof/chat uploads still target public `avatars` via `.getPublicUrl()`, and 13 barcode PNGs are bundled in `public/barcodes/`.
4. **Google Play Store Pre-Launch Declarations:**
   - Play App Signing SHA-1 / SHA-256 (assigned after first `.aab` upload to Play Console) must be added to Firebase Console (`xoffice-app`) -> `google-services.json` before Play-signed builds run Google Sign-In.
   - Play Console Background Location declaration form & video walkthrough must reference the Prominent Disclosure modal added in `GpsGeofenceStatusCard.jsx`.
5. **Android Release Gaps Still Recommended Later:**
   - `android/app/build.gradle`: `minifyEnabled false` (no R8 obfuscation yet) & `namespace "com.xpool.office"` vs `applicationId "com.xpool.xoffice"` split naming.
   - `GeofenceStore.java`: persists tokens in standard `SharedPreferences` rather than `EncryptedSharedPreferences`.
   - `GoogleAuthPlugin.java`: uses deprecated GMS `GoogleSignInClient` (`play-services-auth:21.3.0`) instead of `androidx.credentials` Credential Manager (compiles cleanly on SDK 36, deprecation cleanup recommended post-handover).
   - Secondary icon/link buttons on `/login` (`minBtnH: 18px`) remain below `44x44px` tap target recommendation, while primary Submit and Google buttons measure `>= 46px`.
