# Xoffice — System Architecture

## 1. High-Level Architecture Overview

Xoffice follows a **client-heavy Single-Page Application (SPA) + Native Capacitor Android Bridge + Supabase BaaS (Database, Auth, Realtime, Storage, Deno Edge Functions)** architecture.

```
┌───────────────────────────────────────────────────────────────────────┐
│                         Client Applications                           │
│  Web Browser (React 19 + Vite)  |  Android App (Capacitor 8 WebView)  │
│  - React Router 7 (SPA)         |  - 6 Custom Java Plugins:           │
│  - Contexts: Theme, Auth,       |    * CampusGeofencePlugin           │
│    Attendance, Toast            |    * ScreenSecurityPlugin           │
│  - Route-level Code Splitting   |    * GoogleAuthPlugin               │
│                                 |    * NotificationDeepLinkPlugin     │
│                                 |    * NativeFileOpenerPlugin         │
│                                 |    * SoftKeyboardPlugin             │
└───────────────────┬───────────────────────────────┬───────────────────┘
                    │ HTTPS / WSS (PKCE + REST/RPC) │ Android Native HTTPS
                    ▼                               ▼
┌───────────────────────────────────────────────────────────────────────┐
│                      Supabase Cloud (ezemmoffwkryumflibuj)            │
│  - GoTrue Auth (Email/Password + Google OAuth / ID Token)             │
│  - PostgreSQL 17.6 + PL/pgSQL Triggers & RPCs (Migrations 001–025)    │
│  - Supabase Realtime (messages, notifications, tasks, attendance,     │
│    employees permission sync)                                         │
│  - Storage Buckets (avatars [public], receipts, employee_proofs,      │
│    chat_attachments)                                                  │
│  - Deno Edge Functions:                                               │
│    * gps-attendance                                                   │
│    * send-push-notification  ──► Google FCM HTTP v1 API ──► Android   │
│    * admin-manage-employee                                            │
└───────────────────────────────────────────────────────────────────────┘
```

---

## 2. Frontend Layer Architecture

### 2.1 Context Providers (`src/context/`)
1. `ThemeContext.jsx`: Manages `'light'` / `'dark'` state persisted in `localStorage` (`xoffice_theme`), toggles `.dark` on `document.documentElement`, updates `<meta name="theme-color">`, and synchronizes Capacitor `StatusBar`.
2. `AuthContext.jsx`: Resolves active user identity from Supabase GoTrue session or hybrid `localStorage` (`employee_user`), preserves `raw_phone` (`|PERMS:` tag), coordinates login (`login`, `loginWithGoogle`, `logout`), syncs push tokens and native geofencing on session start, and handles background focus refreshes (`refreshUserProfile`).
3. `AttendanceContext.jsx`: Runs periodic work-timer intervals, 30-minute active-work verification prompts (`VerificationModal.jsx` / `Layout.jsx`), and automated 6:00 PM / stale-day check-out sweeps (`autoCheckoutService.js`).
4. `ToastContext.jsx`: App-wide transient feedback banners.

### 2.2 Navigation, Security Guards & Routing (`src/App.jsx`)
- Root `/` and `/admin` share `Dashboard.jsx` via `DashboardRoute`.
- `<PrivateRoute>` guards authenticated employee & admin views; `<RoleProtectedRoute allowedRoles={['admin']}>` enforces client-side admin gating.
- `<Route path="*" element={<Navigate to="/" replace />} />` captures unknown URLs.
- `<ScreenSecurityGuard>` subscribes to React Router `location.pathname` matching `src/config/screenSecurityConfig.js` and invokes native `ScreenSecurityPlugin` (`FLAG_SECURE`) on Android.
- `<NotificationNavigator>` bridges FCM cold-start intents, `LocalNotifications` taps, custom `xoffice:navigate` events, and `@capacitor/app` `appUrlOpen` (`com.xpool.xoffice://auth-callback`).

### 2.3 Capacitor Android Native Layer (`android/app/src/main/java/com/xpool/office/`)
- `MainActivity.java`: Registers all 6 local Capacitor plugins cleanly in `onCreate()`, configures high-importance `xoffice_channel` notification channel, and captures deep-link intent extras.
- `CampusGeofencePlugin.java`, `GeofenceRegistrar.java`, `GeofenceBroadcastReceiver.java`, `GeofenceBootReceiver.java`, `GeofenceBackendDispatcher.java`, `GeofenceStore.java`: Native Android `GeofencingClient` pipeline persisting state & up to 25 offline events in `SharedPreferences` (`xoffice_geofence_prefs`), restoring geofences on device reboot (`BOOT_COMPLETED`), and dispatching geofence transitions directly to Supabase Edge Function `gps-attendance`.
- `ScreenSecurityPlugin.java`: Enforces `FLAG_SECURE` plus Android 14 (`ScreenCaptureCallback`) & Android 15 (`addScreenRecordingCallback`) detection callbacks.
- `GoogleAuthPlugin.java`: Invokes GMS `GoogleSignIn` account chooser returning `idToken` for `supabase.auth.signInWithIdToken`.
- `NativeFileOpenerPlugin.java`: Downloads remote files to `cacheDir/documents` and opens system `Intent.ACTION_VIEW` via `FileProvider`.
- `NotificationDeepLinkPlugin.java`: Buffers cold-start/warm-start intent extras (`screen`, `channelId`) for JS navigation once router mounts.
- `SoftKeyboardPlugin.java`: Assists soft keyboard focusing inside chat WebView.

---

## 3. Code Splitting & Build Output Architecture (`vite.config.js`)
- Heavy pages load via `React.lazy` in `src/App.jsx`.
- Spreadsheet (`xlsx`) and PDF (`jspdf`, `jspdf-autotable`) libraries load dynamically only when users invoke Excel/PDF exports (`src/utils/exportToExcel.js`).
- Stable dependencies split via `manualChunks`: `vendor-react`, `vendor-supabase`, `vendor-capacitor`, `vendor-icons`, and `vendor-qr`.
