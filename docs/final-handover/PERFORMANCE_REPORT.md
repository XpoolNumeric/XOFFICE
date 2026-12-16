# Xoffice (Xpool OFFICE) — Phase 4 Performance & Stability Report

**Measurement Date:** 2026-12-14  
**Environment:** Windows (Node `v24.18.0`, npm `11.16.0`), Vite `7.2.7`, Headless Google Chrome (`--headless=new`), Local Static Production Server (`127.0.0.1` over `dist/`)

---

## 1. Actual Before-and-After Build Measurements

All optimization changes were applied strictly via Vite/Rollup vendor & library chunk partitioning (`vite.config.js`) while preserving lazy route splitting in `src/App.jsx` (`React.lazy`) and dynamic library loading in `src/utils/exportToExcel.js` (`import('xlsx')`, `import('jspdf')`).

| Metric | Before Optimization (`dist` baseline) | After Optimization (`vite.config.js` `manualChunks`) | Measured Change |
|---|---:|---:|---:|
| **Vite Build Duration (`vite build`)** | `18.30 s` (`19,961 ms` total command) | `9.54 s` (`10,712 ms` total command) | **`-8.76 s` (`-47.9%`)** |
| **Total Built Files (`dist/`)** | `151` files | `100` files | **`-51` files (`-33.8%`)** |
| **JavaScript Bundle Count (`.js`)** | `107` files | `56` files | **`-51` JS chunks (`-47.7%`)** |
| **Total `dist/` Size** | `4,382,581` bytes (`4.18 MB`) | `4,373,536` bytes (`4.17 MB`) | **`-9,045` bytes (`-0.2%`)** |
| **Total JS Size** | `3,326,420` bytes (`3.17 MB`) | `3,317,036` bytes (`3.16 MB`) | **`-9,384` bytes (`-0.3%`)** |
| **Total CSS Size** | `575,059` bytes (`561.6 KB`) | `575,059` bytes (`561.6 KB`) | `0` bytes |
| **Entry Chunk (`index-*.js`) Raw / Gzip** | `545.75 kB` / `162.14 kB` | `290.41 kB` / `89.42 kB` | **`-46.8%` raw / `-44.8%` gzip** |
| **`AttendancePage-*.js` Raw / Gzip** | `413.97 kB` / `121.53 kB` | `74.95 kB` / `20.36 kB` | **`-81.9%` raw / `-83.2%` gzip** |
| **Largest Lazy Vendor / Export Chunks** | Unsplit inline bundles | `xlsx` (`429.37 kB`), `jspdf` (`386.24 kB`), `vendor-qr` (`334.88 kB`), `BarChart` (`332.65 kB`), `vendor-supabase` (`189.48 kB`), `vendor-react` (`48.72 kB`), `vendor-icons` (`37.08 kB`), `vendor-capacitor` (`11.89 kB`) | Consolidated ~50 tiny `<1 kB` icon requests into 1 cacheable `37.08 kB` chunk |

### Key Finding Caught During Optimization Testing
An initial chunking trial that grouped `recharts` + `d3-*` into a custom `vendor-charts` chunk introduced a Rollup circular initialization error at browser runtime (`TypeError: Cannot read properties of undefined (reading 'forwardRef')`). Headless Chrome QA caught the failure immediately (`pageErrorCount: 2`), prompting an immediate switch to explicit non-React dependency isolation (`react`/`react-dom`/`react-router-dom`, `@supabase/supabase-js`, `@capacitor/*`, `lucide-react`, `html5-qrcode`) while letting Vite's native route splitter handle `recharts` (`BarChart-*.js`). Post-fix Chrome QA verified **`pageErrorCount: 0`**.

---

## 2. Measured Headless Chrome Boot & Memory Telemetry (Post-Optimization)

Measured on cold first-load navigation to `http://127.0.0.1:<port>/` -> `/login` at `1366x768` in Headless Google Chrome:

| Telemetry Metric | Measured Value | Notes |
|---|---:|---|
| **DOMContentLoaded (`nav.domContentLoadedEventEnd`)** | `2,787 ms` | Cold headless boot with ES module graph + React mount + auth init |
| **Window Load Event (`nav.loadEventEnd`)** | `2,791 ms` | Completes `4 ms` after DOMContentLoaded |
| **First Contentful Paint (`FCP`)** | `2,828 ms` | Redirects cleanly to `/login` (`hasLoginForm: true`) |
| **Wall Navigation Wait Time** | `3,747 ms` | Includes Playwright/CDP wait buffer |
| **JS Heap Used (`performance.memory.usedJSHeapSize`)** | `2.98 MB` | Low initial client memory footprint on `/login` |
| **Uncaught Page Errors** | `0` | Verified across boot, unknown route fallback `*`, and all 13 viewports |

---

## 3. Caching & Delivery Improvements

1. **`vercel.json` Added:**
   - SPA fallback rewrite (`/(.*) -> /index.html`) fixes direct deep-route loads (`/login` OAuth redirect, `/attendance`, `/chat`).
   - Long-term immutable cache headers (`Cache-Control: public, max-age=31536000, immutable`) added for hashed `/assets/*` bundles, allowing returning users to reuse `vendor-react`, `vendor-supabase`, `vendor-icons`, and `vendor-capacitor` across releases.
2. **Existing Query / Backend Optimization Review:**
   - `employeeDirectoryService.js` implements TTL memory caching + explicit column selection (`EMPLOYEE_SAFE_COLUMNS`), avoiding repeated `select('*')` payloads across Sidebar/Chat/Dashboard callers.
   - `migration 017_performance_indexes.sql` defines composite indexes on hot query paths (`attendance`, `daily_tasks`, `leaves`, `messages`, `notifications`, `expenses`).

---

## 4. Remaining Untested / Blocked Performance Measurements

| Metric Category | Status | Reason / Blocker |
|---|---|---|
| **Live Supabase Query Latency (`p50`/`p95`)** | `BLOCKED` | No authenticated staging/production test credentials used (must not mutate live production data) |
| **Authenticated Page Render (`Chat` 300-msg scroll, `AdminExpenses`, `Dashboard`)** | `BLOCKED` | Requires authenticated session + populated production/staging rows |
| **Physical Android Cold Start & Memory Profiler** | `BLOCKED` | No `adb` / physical Android phone or emulator connected in workspace |
