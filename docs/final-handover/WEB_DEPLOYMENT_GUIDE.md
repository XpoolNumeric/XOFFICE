# Xoffice — Web Deployment Guide

## 1. Web Build Pipeline
- **Framework:** React `19.2.0` + React Router DOM `7.10.1` (`<BrowserRouter>`)
- **Bundler:** Vite `7.2.7` (`npm run build` outputs static bundle to `Xoffice/dist/`)
- **SPA Routing Config (`vercel.json`):** Added at `Xoffice/vercel.json` to rewrite all routes (`/(.*)`) to `/index.html` and serve hashed `/assets/*` bundles with `Cache-Control: public, max-age=31536000, immutable`.

---

## 2. Deployment Checklist (Vercel / Static Hosts)

1. **Root Directory Setting:** Set project Root Directory to `Xoffice` in hosting dashboard (`Build Command: npm run build`, `Output Directory: dist`).
2. **Environment Variables:** Configure `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, and `VITE_GOOGLE_WEB_CLIENT_ID` in hosting Environment Settings (never set `service_role` or OAuth secrets here).
3. **OAuth Redirect Allowlists:**
   - **Google Cloud Console (Project `xoffice-app`):** Add the production HTTPS origin (e.g. `https://<your-domain>`) under Authorized JavaScript origins, alongside `https://ezemmoffwkryumflibuj.supabase.co/auth/v1/callback` under Authorized redirect URIs.
   - **Supabase Authentication -> URL Configuration:** Add `https://<your-domain>/**` and `com.xpool.xoffice://auth-callback` under Redirect URLs.
4. **HTTPS Enforcement:** Serve strictly over HTTPS (`window.isSecureContext` is required for browser Web Crypto, Clipboard, Push, Geolocation, and `html5-qrcode` camera access).

---

## 3. Web Deployment Status
- **Production `npm run build`:** **PASS** (`9.54 s`, `100` files, `4,373,536` bytes total, `pageErrorCount: 0` in Headless Chrome).
- **`vercel.json` SPA Rewrites:** **Added** and verified against static SPA server (`GET /nonexistent-qa-route-check` -> `index.html` -> redirects cleanly to `/login`).
- **Live Hosting Deployment (`vercel deploy` / Custom Domain DNS):** **NOT EXECUTED** (requires explicit authorization and Vercel/DNS credentials; public `dist/barcodes/` static exposure also flagged for remediation prior to open internet exposure).
