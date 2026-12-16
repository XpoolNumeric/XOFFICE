# Xoffice (Xpool OFFICE) — Project Overview

## 1. Introduction
**Xoffice (Xpool OFFICE)** is a hybrid cross-platform enterprise workforce management application built for internal company operations across desktop browsers, mobile web browsers, and native Android devices.

- **Web Package Name (`package.json`):** `employee_app` (`version: 0.0.0`)
- **Capacitor App ID / Android Application ID:** `com.xpool.xoffice` (`capacitor.config.json`, `android/app/build.gradle`)
- **Android Kotlin/Java Namespace:** `com.xpool.office` (`android/app/build.gradle:12`, `android/app/src/main/java/com/xpool/office/`)
- **Android Version:** `versionCode 2`, `versionName "1.1"` (`minSdkVersion 24`, `compileSdkVersion 36`, `targetSdkVersion 36`)
- **Primary Backend Project Ref:** `ezemmoffwkryumflibuj` (`aws-0-ap-northeast-1`, PostgreSQL `17.6.1.155`, GoTrue `v2.197.0`)
- **Firebase Project:** `xoffice-app` (`project_number: 194457579788`)

---

## 2. Technology Stack

| Layer | Technologies Used (Exact Installed Versions) |
|---|---|
| **Frontend UI** | React `19.2.0`, React DOM `19.2.0`, React Router DOM `7.10.1`, Lucide React `0.559.0`, Recharts `3.5.1` |
| **Build & Tooling** | Vite `7.2.4` (`vite v7.2.7` installed), ESLint `9.39.1` (`eslint-plugin-react-hooks ^7.0.1`) |
| **Mobile Runtime** | Capacitor `8.4.1` (`@capacitor/core`, `@capacitor/android`, `@capacitor/cli`, `@capacitor/app 8.1.0`, `@capacitor/filesystem 8.1.2`, `@capacitor/local-notifications 8.3.1`, `@capacitor/push-notifications 8.1.2`, `@capacitor/share 8.0.1`, `@capacitor/splash-screen 8.0.1`, `@capacitor/status-bar 8.0.2`) |
| **Backend & Database** | Supabase JS `2.87.1` (PostgreSQL, GoTrue Auth PKCE & Google ID Token, Realtime Channels, Storage Buckets, Deno Edge Functions) |
| **Push Messaging** | Firebase Cloud Messaging (HTTP v1 in `send-push-notification` Edge Function + Capacitor Push Notifications `firebase-messaging:25.0.1`) |
| **Utilities & Exports** | `html5-qrcode 2.3.8`, `qrcode 1.5.4`, `jspdf 4.2.1`, `jspdf-autotable 5.0.8`, `xlsx 0.18.5` |

---

## 3. Core Capabilities Implemented
1. **Authentication:** Hybrid Employee ID + Password (GoTrue email/password + legacy plaintext fallback) and Google Sign-In (Web OAuth PKCE & Android native Google ID Token verified against `employees.email`).
2. **Attendance & Barcode/QR Scanning:** Camera scanner (`html5-qrcode`), image upload scanning, office vs. Work-From-Home tracking, multi-session resume/pause (`work_sessions`), 09:00 AM start + 30-min grace window (`09:31+` marked late), automatic 6:00 PM check-out (`autoCheckoutService.js`, migration `015`/`024`), and manual bulk sheet (`ManualAttendance.jsx`).
3. **GPS Geofence Attendance:** Background geofence registration (`CampusGeofencePlugin.java` + `GeofenceBroadcastReceiver.java`), offline queue (`GeofenceStore.java`), Prominent Disclosure dialog (`GpsGeofenceStatusCard.jsx`), WFH exit protection, and Admin live monitor (`AdminGpsAttendance.jsx`).
4. **Workforce Operations:** Daily Tasks (`TasksPage.jsx`), Leaves (`EmployeeLeaves.jsx`, `AdminLeaves.jsx`), Expenses & Receipts (`Expenses.jsx`, `AdminExpenses.jsx`), Employee Proof Vault (`AdminEmployeeProofs.jsx`, `Profile.jsx`), Discipline Points & CEO Admin Points (`AdminPoints.jsx`, `AdminPointsDeduct.jsx`, `AdminPointsHistory.jsx`), and Employee Skills (`ManageSkills.jsx`).
5. **Communication & Alerts:** Real-time Office Chat (`Chat.jsx` with DMs, custom groups, media/voice/document attachments, reactions, pins, edits, forwards) and Announcement Center / FCM Push (`AdminBroadcast.jsx`, `NotificationsPage.jsx`).
6. **Cross-Platform UX & Security:** Adaptive Light/Dark Mode (`ThemeContext.jsx`), responsive mobile bottom nav/drawer & desktop sidebar (`Layout.jsx`), and native Android `FLAG_SECURE` + screenshot/recording callbacks (`ScreenSecurityPlugin.java`).
