# Xoffice — Complete 18-Module Documentation

This document maps all 18 operational modules in Xoffice to their actual source files, routes, backend tables/functions, role permissions, and implementation status.

---

## 1. Login & Google Authentication
- **Routes:** `/login` (public)
- **Source Files:** `src/pages/Login.jsx`, `src/context/AuthContext.jsx`, `src/services/googleAuthService.js`, `src/lib/supabase.js`, `src/components/RoleProtectedRoute.jsx`, `android/.../GoogleAuthPlugin.java`
- **Backend:** Table `employees`, GoTrue Auth (`signInWithPassword`, `signInWithIdToken`, `signInWithOAuth`), RPC `rpc_verify_and_link_google_employee`.
- **Workflow:** Supports Google Sign-In (validated against registered `employees.email` + optional domain allowlist) alongside Employee ID + Password login (`goTrue` primary with legacy plaintext fallback). Caches profile state in `localStorage` (`employee_user`).
- **Status:** Implemented; relies on legacy plaintext password fallback until all employee accounts are provisioned in GoTrue.

## 2. Employee Management & Profile
- **Routes:** `/admin/employees`, `/admin/add-employee`, `/admin/edit-employee/:id`, `/admin/result/:id`, `/profile`, `/profile/skills`
- **Source Files:** `AdminEmployees.jsx`, `AdminAddEmployee.jsx`, `AdminEditEmployee.jsx`, `AdminEmployeeStats.jsx`, `Profile.jsx`, `ManageSkills.jsx`, `src/services/employeeDirectoryService.js`, `src/utils/skillsStorage.js`, `src/components/ImageCropModal.jsx`
- **Backend:** Table `employees`, Storage `avatars`, fallback `messages` (`system_profile_skills`), unused Edge Function `admin-manage-employee`.
- **Permissions:** Admin routes require `role === 'admin'`; Profile edit prevents non-admins from changing `job_role` (`Profile.jsx:636`) and preserves `raw_phone` (`|PERMS:` tag) across saves.

## 3. Attendance & Barcode/QR Scanning
- **Routes:** `/attendance`, `/admin/scanner`, `/history`
- **Source Files:** `src/pages/attendance/AttendancePage.jsx`, `attendanceService.js`, `ScannerPanel.jsx`, `ManualAttendance.jsx`, `EmployeeAttendanceSummary.jsx`, `AttendanceKpis.jsx`, `RecentScans.jsx`, `WeeklyAttendanceChart.jsx`, `src/pages/History.jsx`, `src/utils/attendance.js`, `src/utils/attendancePolicy.js`, `src/utils/attendanceSessions.js`
- **Backend:** Tables `attendance`, `employees`, `leaves`, `attendance_audit_logs`.
- **Business Rules:** Workday starts 09:00 AM with 30-min grace (`09:00–09:30` On Time, `09:31+` Late). Supports multi-session pause/resume (`work_sessions`) and post-6:00 PM overtime resume. Non-admins may only scan their own ID/barcode.
- **Note:** Legacy files (`AdminAttendanceScanner.jsx`, `EmployeeManualAttendance.jsx`, `AttendanceHeader.jsx`, `ScannerResult.jsx`) exist unused.

## 4. GPS-Based Automatic Attendance
- **Routes:** `/admin/gps-attendance` (Admin), status card on `/attendance` (Employee)
- **Source Files:** `src/services/geofenceService.js`, `src/pages/AdminGpsAttendance.jsx`, `src/pages/attendance/components/GpsGeofenceStatusCard.jsx`, `CampusGeofencePlugin.java` (+ 5 companion Java classes)
- **Backend:** Tables `geofence_settings`, `geofence_events`, `attendance`, `attendance_audit_logs`; Edge Functions `gps-attendance`, `send-push-notification`.
- **Compliance:** In-app Prominent Disclosure modal shown in `GpsGeofenceStatusCard.jsx` before requesting Android `ACCESS_BACKGROUND_LOCATION`.

## 5. Admin Attendance Management
- **Routes:** `/admin/scanner`, `/admin/gps-attendance`
- **Source Files:** `ManualAttendance.jsx`, `AdminGpsAttendance.jsx`, `attendanceService.js` (`saveManualAttendance`, `correctAttendance`), `src/services/autoCheckoutService.js`
- **Capabilities:** Bulk roster attendance checkboxes, Admin attendance correction modal with mandatory audit log reason, and 6:00 PM / stale-day auto-checkout execution.

## 6. Dashboard & Work Timer
- **Routes:** `/` and `/admin` (both mount `Dashboard.jsx`)
- **Source Files:** `src/pages/Dashboard.jsx`, `src/context/AttendanceContext.jsx`, `src/components/VerificationModal.jsx`, `src/components/WfhPermissionSection.jsx`, `src/components/QRCodeGenerator.jsx`, `src/components/MemberPointsSection.jsx`
- **Permissions:** Work Timer visible for Admin, HR, or WFH-permitted users (`hasTimerAccess`); prompts active session verification every 30 minutes with a 5-minute auto-checkout grace timer. (`AdminDashboard.jsx` exists unused.)

## 7. Tasks Management
- **Routes:** `/tasks`
- **Source Files:** `src/pages/TasksPage.jsx`, `src/components/tasks/TaskEmailComposerModal.jsx`, `TaskEmailReaderModal.jsx`, `src/services/taskService.js`
- **Backend:** Table `daily_tasks`, Realtime channel `tasks_live_sync`.
- **Permissions:** Admin/HR can assign tasks, view all tasks, and delete tasks; employees update status (`pending` -> `in_progress` -> `completed` / reopen). Uses local calendar dates (`formatLocalDate()`).

## 8. Leave Management
- **Routes:** `/leaves`, `/admin/leaves`
- **Source Files:** `src/pages/EmployeeLeaves.jsx`, `src/pages/AdminLeaves.jsx`
- **Backend:** Table `leaves`, `employees`, `notifications`.
- **Workflow:** Staff submit leave applications (`/leaves`). Admins manage staff leave requests (`/admin/leaves`) and their own executive leave requests (approval gated to CEO-tier users).

## 9. Expense Management
- **Routes:** `/expenses`, `/admin/expenses`
- **Source Files:** `src/pages/Expenses.jsx`, `src/pages/AdminExpenses.jsx`, `src/components/ReceiptModal.jsx`, `src/utils/expenseCategories.js`
- **Backend:** Table `expenses`, Storage bucket `receipts`.
- **Capabilities:** Employee expense submission & bill image compression/preview; Admin separation into Staff Claims, Admin Claims, Direct Office Overheads, Recharts Analytics, and Excel/PDF export.

## 10. Employee Proof Management
- **Routes:** `/admin/employee-proofs`, `/admin/employee-proofs/:employeeId`, personal section in `/profile`
- **Source Files:** `src/pages/AdminEmployeeProofs.jsx`, `src/pages/Profile.jsx`, `src/services/proofService.js`
- **Backend:** Storage bucket `avatars` (`proofs/<employeeId>/...`).
- **Permissions:** Employees upload/view own proofs; Admins view all employee proof vaults and hold exclusive delete permissions (`deleteEmployeeProof`). *(Security note: requires migration to private bucket `employee_proofs` + signed URLs.)*

## 11. Real-Time Chat
- **Routes:** `/chat`
- **Source Files:** `src/pages/Chat.jsx`, `src/services/chat/chatService.js`, `src/components/chat/*`, `emojiConstants.js`
- **Backend:** Table `messages` (DMs `dm_*`, `common`, `admin`, custom groups `system_groups`), Storage bucket `avatars`, Realtime `public:messages_realtime` & `xpool_presence_activity`.
- **Features:** Multi-image/document/camera/voice attachments, emoji reactions, pinning, quoting, editing, forwarding, search, unread counts, and typing/presence status.

## 12. Notification Management & Scheduled Campaigns
- **Routes:** `/notifications`, `/admin/broadcast`, `/admin/notifications`
- **Source Files:** `src/pages/AdminBroadcast.jsx`, `src/pages/NotificationsPage.jsx`, `notificationService.js`, `pushNotificationService.js`, `localNotificationService.js`, `NotificationNavigator.jsx`, `NotificationBanner.jsx`
- **Backend:** Tables `notifications`, `user_devices`; Edge Function `send-push-notification`.
- **Status Note:** Immediate broadcasts (`All`, `Team-Wise` separate/shared, `Particular Employees & Admins`, `Admins`) are implemented. **Scheduled Notification Campaigns are NOT implemented** (no scheduler UI, campaign queue table, or cron dispatcher exists).

## 13. Dark Mode
- **Source Files:** `src/context/ThemeContext.jsx`, `src/components/ThemeSwitcher.jsx`, CSS `.dark` selectors across 38+ stylesheets.
- **Behavior:** Persists `'light'` | `'dark'` in `localStorage.xoffice_theme`, toggles `<html class="dark">`, and updates native Android StatusBar styling.

## 14. Responsive UI
- **Source Files:** `src/components/Layout.jsx`, `Layout.css`, `index.css`, page CSS breakpoints (`Chat.css`, `History.css`, `Dashboard.css`, etc.), `src/utils/capacitor.js`.
- **Behavior:** Collapsible desktop sidebar, mobile hamburger drawer + 5-item bottom bar (`navItems.slice(0, 5)`), responsive table-to-card layouts, and Android hardware back-button support.

## 15. Screenshot & Screen Recording Restrictions
- **Source Files:** `src/config/screenSecurityConfig.js`, `src/services/screenSecurityService.js`, `src/components/ScreenSecurityGuard.jsx`, `android/.../ScreenSecurityPlugin.java`
- **Protected Routes (Android Native Only):** `/chat`, `/expenses`, `/history`, `/points-history`, `/profile` (including `/profile/skills`), `/admin` and all `/admin/*` sub-routes. Uses `FLAG_SECURE`, Android 14 `ScreenCaptureCallback`, Android 15 `addScreenRecordingCallback`, and external display checks.

## 16. QR Generator
- **Location:** `src/components/QRCodeGenerator.jsx` (rendered on `Dashboard.jsx`)
- **Behavior:** Generates/downloads/shares employee ID QR/barcode locally via `qrcode`, `@capacitor/filesystem`, and `@capacitor/share`.

## 17. Reports & Analytics
- **Routes:** `/admin/reports` (detached from sidebar `navItems`), `/admin/export`, `/admin/result/:id`, `/history`
- **Source Files:** `AdminReports.jsx`, `AdminExport.jsx`, `AdminEmployeeStats.jsx`, `History.jsx`, `performanceService.js`, `performanceCalculations.js`, `exportToExcel.js`
- **Exports:** Generates Excel (`.xlsx` via `xlsx`) and formatted PDF tables (via `jspdf` + `jspdf-autotable`) using local timezone calendar ranges (`dateUtils.js`).

## 18. Admin Settings, Permissions, Discipline Points & Skills
- **Routes:** `/admin/points`, `/admin/points/deduct/:employeeId`, `/admin/points/history/:employeeId`, `/points-history`, `/profile/skills`, Dashboard `WfhPermissionSection`
- **Source Files:** `WfhPermissionSection.jsx`, `permissionService.js`, `AdminPoints.jsx`, `AdminPointsDeduct.jsx`, `AdminPointsHistory.jsx`, `pointsService.js`, `ManageSkills.jsx`, `skillsStorage.js`
- **Notes:** No separate `/admin/settings` route exists; WFH toggles persist to `employees.wfh_enabled` & `|PERMS:` phone tag; monthly discipline points start at `100` with deduction/revert audit logs and CEO protection for Admin accounts.
