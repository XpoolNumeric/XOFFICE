# Xoffice (Xpool OFFICE) — Phase 2 QA Test Report

**QA Date:** 2026-12-14  
**Test Environment:** Node `v24.18.0`, ESLint `9.39.1`, Vite `7.2.7`, Headless Google Chrome (`1366x768` & 13-viewport matrix over built `dist/`)  
**Truthfulness Policy:** Every `PASS` entry reflects actual command/script execution after final code edits. Authenticated end-to-end DB workflows and physical Android hardware interactions are explicitly marked `BLOCKED` where live credentials, devices, or external consoles were unavailable.

---

## 1. Execution Summary

| Suite / Category | Passed | Failed | Blocked (External / Device / Auth) | Total |
|---|---:|---:|---:|---:|
| **Static Analysis & Production Build (`npm run lint`, `npm run build`)** | 2 | 0 | 0 | 2 |
| **Pure Business Logic Unit Verification (`run_unit_checks.mjs`)** | 7 | 0 | 0 | 7 |
| **Headless Chrome Boot, Routing & 13-Viewport Responsive Check (`run_browser_qa.mjs`)** | 15 | 0 | 0 | 15 |
| **Authenticated Live Supabase & Physical Android Native Workflows** | 0 | 0 | 12 | 12 |
| **Total Executed Automated Checks** | **24** | **0** | **12** | **36** |

---

## 2. Automated Test Cases (Executed After Final Code Edits)

### 2.1 Build & Static Verification
| Test Case | Expected Result | Actual Result | Status | Evidence / Fix Applied |
|---|---|---|---|---|
| **TC-BUILD-01:** `npm run lint` | Zero ESLint errors across `src/` | Exited `0`: `0 errors, 74 warnings` (down from `38` errors before Phase 2) | **PASS** | Fixed hook ordering in `ImageCropModal.jsx` & `WhatsAppGroupProfileModal.jsx`; eliminated `set-state-in-effect`, `no-empty`, and `only-export-components` in chat modals & `appOpener.js`; ignored `XOFFICE-main/**` in `eslint.config.js` |
| **TC-BUILD-02:** `npm run build` | Clean production Vite build with zero errors | Exited `0`: `2918 modules transformed`, built in `9.54 s` (`100` dist files) | **PASS** | Configured safe `manualChunks` in `vite.config.js`; fixed `.js` ESM imports in `performanceCalculations.js` |

### 2.2 Pure Module & Policy Unit Tests (`scratch/run_unit_checks.mjs`, `UNIT_EXIT=0`)
| Test Case | Expected Result | Actual Result | Status | Evidence / Fix Applied |
|---|---|---|---|---|
| **TC-UNIT-01:** `dateUtils.parseLocalDate` & `formatLocalDate` | `'2026-12-14'` without UTC day shift | `'2026-12-14'` (`year=2026, month=11, day=14`) | **PASS** | Created `src/utils/dateUtils.js` |
| **TC-UNIT-02:** `dateUtils.formatLocalDate` at `00:30` local morning (IST 00:00–05:30 edge case) | `'2026-12-14'` | `'2026-12-14'` | **PASS** | Replaced 9 active file `.toISOString().split('T')[0]` calls with local calendar formatting |
| **TC-UNIT-03:** `dateUtils.addLocalDays` across year rollover (`2026-12-26` + 6) | `'2027-01-01'` | `'2027-01-01'` | **PASS** | Verified in `AdminExport.jsx` preset ranges |
| **TC-UNIT-04:** `attendancePolicy.calculateCheckInLateStatus` | `09:30` -> On Time (`working`, `0m`); `09:31` -> Late (`late`, `31m`) | `09:30=>working`, `09:31=>late (31m)` | **PASS** | Matches 09:00 AM + 30-min grace rule (`OFFICE_ATTENDANCE_POLICY`) |
| **TC-UNIT-05:** `attendancePolicy.resolveRecordPunctuality` exemption | Leave & absent rows never flagged late | `leave & absent safely exempt` | **PASS** | Exact match |
| **TC-UNIT-06:** `performanceCalculations.calculateExpectedWorkingDays` | `4` working days (`2026-12-07`..`2026-12-13` minus `2026-12-09` leave) | `4 days (Audit Cycle Q4)` | **PASS** | Updated `performanceCalculations.js` to use `parseLocalDate`/`formatLocalDate` |
| **TC-UNIT-07:** `screenSecurityConfig.getProtectedRouteRule` | `/chat`, `/profile/skills`, `/points-history`, `/admin/gps-attendance` protected; `/login`, `/tasks`, `/attendance` unprotected (`null`) | All route policy rules matched expected state | **PASS** | Changed `/profile` to `prefix` and added `/points-history` rule |

### 2.3 Headless Chrome Browser & Cross-Device Matrix (`scratch/run_browser_qa.mjs`, `BROWSER_QA_EXIT=0`)
*Note: Tested on real unauthenticated Chromium boot against `dist/` served with SPA fallback.*

| Test Case | Expected Result | Actual Result | Status | Evidence / Observations |
|---|---|---|---|---|
| **TC-WEB-01:** App Boot (`/`) & Auth Guard | Redirect to `/login`, visible Sign In form, zero JS errors | `pathname: "/login"`, `hasLoginForm: true`, `pageErrorCount: 0` | **PASS** | Caught and fixed `vendor-charts` Rollup `forwardRef` crash during optimization |
| **TC-WEB-02:** Unknown Route `*` Fallback (`/nonexistent-qa-route-check`) | Graceful redirect instead of blank screen / 404 | Redirected to `/login` (`hasForm: true`), `pageErrorCount: 0` | **PASS** | Added `<Route path="*" element={<Navigate to="/" replace />} />` in `src/App.jsx` |
| **TC-WEB-03:** Small Phone Portrait (`320x568`) Light & Dark | Zero X-overflow, visible 46px Submit btn | `overflowX: 0`, `submitHeight: 46px`, `submitVisible: true` | **PASS** | Note: secondary icon/link buttons on `Login` measured `minBtnH: 18px` |
| **TC-WEB-04:** Small Phone Landscape (`568x320`) | Zero X-overflow, visible Submit btn | `overflowX: 0`, `submitHeight: 46px` | **PASS** | — |
| **TC-WEB-05:** Standard Phone (`360x800`) + Dark BG | Zero X-overflow, Dark BG `#000000` | `overflowX: 0`, `darkBg: rgb(0, 0, 0)` | **PASS** | — |
| **TC-WEB-06:** Modern Phone (`390x844`) | Zero X-overflow, visible controls | `overflowX: 0`, `submitHeight: 46px` | **PASS** | — |
| **TC-WEB-07:** Large Phone (`430x932`) | Zero X-overflow, visible controls | `overflowX: 0`, `submitHeight: 46px` | **PASS** | — |
| **TC-WEB-08:** Small Tablet (`600x960`) | Zero X-overflow, visible controls | `overflowX: 0`, `submitHeight: 46px` | **PASS** | — |
| **TC-WEB-09:** Tablet Portrait (`768x1024`) | Zero X-overflow, visible controls | `overflowX: 0`, `submitHeight: 46px` | **PASS** | — |
| **TC-WEB-10:** Tablet Landscape (`1024x768`) | Zero X-overflow, visible controls | `overflowX: 0`, `submitHeight: 46px` | **PASS** | — |
| **TC-WEB-11:** Large Tablet (`1024x1366`) | Zero X-overflow, visible controls | `overflowX: 0`, `submitHeight: 46px` | **PASS** | — |
| **TC-WEB-12:** Foldable Narrow (`673x841`) | Zero X-overflow, visible controls | `overflowX: 0`, `submitHeight: 46px` | **PASS** | Hardware hinge posture requires physical foldable (`BLOCKED`) |
| **TC-WEB-13:** Foldable Expanded (`884x1104`) | Zero X-overflow, visible controls | `overflowX: 0`, `submitHeight: 46px` | **PASS** | Hardware hinge posture requires physical foldable (`BLOCKED`) |
| **TC-WEB-14:** Laptop (`1366x768`) & Desktop (`1920x1080`) | Zero X-overflow across both desktop sizes | Both `overflowX: 0`, `submitHeight: 46px` | **PASS** | — |

---

## 3. Blocked Manual / Live Integration Test Cases (Not Executed)

| Test ID | Workflow / Module | Status | Blocker / Owner Action Required |
|---|---|---|---|
| **TC-LIVE-01** | Employee ID & Password Login + GoTrue Session Persistence | **BLOCKED** | Requires live staging/production account credentials without mutating production data |
| **TC-LIVE-02** | Google OAuth Web & Android Native (`GoogleAuthPlugin` + `com.xpool.xoffice://auth-callback`) | **BLOCKED** | Requires real Google account sign-in & Android device/Play App Signing SHA-1 verification |
| **TC-LIVE-03** | Authenticated Dashboard, Work Timer & 30m Prompt | **BLOCKED** | Requires authenticated employee session on live Supabase DB |
| **TC-LIVE-04** | Barcode Camera Scan (`html5-qrcode` + Camera permission) | **BLOCKED** | Requires physical device/emulator with camera |
| **TC-LIVE-05** | Background GPS Geofencing (`ACCESS_BACKGROUND_LOCATION` + Prominent Disclosure + `GeofenceBroadcastReceiver`) | **BLOCKED** | Requires physical Android device moving across geofence perimeter |
| **TC-LIVE-06** | Tasks, Leaves, Expenses & Employee Proofs CRUD + File Uploads | **BLOCKED** | Requires authenticated session & Supabase Storage buckets |
| **TC-LIVE-07** | Real-Time Chat Send/Edit/Forward/Media/Voice & Reactions | **BLOCKED** | Requires authenticated session & Realtime WebSocket channel |
| **TC-LIVE-08** | Push Notification Delivery (Foreground & Killed State via FCM HTTP v1) | **BLOCKED** | Requires deployed `send-push-notification` Edge Function + physical Android FCM token |
| **TC-LIVE-09** | Scheduled Notification Campaigns | **BLOCKED / NOT IMPLEMENTED** | Feature does not exist in codebase (`AdminBroadcast.jsx` dispatches immediate sends only) |
| **TC-LIVE-10** | Android `FLAG_SECURE` Screenshot & Screen-Recording Detection | **BLOCKED** | Requires physical Android 14/15 device |
| **TC-LIVE-11** | Authenticated Responsive Matrix Across Inner Pages (`/chat`, `/attendance`, `/admin/*`) | **BLOCKED** | Requires live authenticated session (only unauthenticated shell/login & theme verified in Headless Chrome) |
| **TC-LIVE-12** | Admin Role/RLS SQL Enforcement (`025_security_hardening.sql`) | **BLOCKED** | Migration `025` authored locally; requires Supabase SQL Editor / `supabase db push` apply + `013_rls_tests.sql` execution |
