# Xoffice — Environment Setup Guide

## 1. Local Development Prerequisites
- **Node.js:** `v24.18.0` (Node 20+ recommended) & `npm` (`11.16.0`)
- **Java JDK:** OpenJDK `17.0.20.1` (note: `android/build.gradle` configures Java/Kotlin toolchain 17 compatibility for Capacitor 8 plugins)
- **Android Build Tools:** Android SDK Platform `36` (`compileSdk 36`, `targetSdk 36`, `minSdk 24`), Gradle Wrapper `8.14.3`, Android Gradle Plugin `8.13.0`

---

## 2. Frontend Environment Variables (`.env`)
Copy `.env.example` to `.env` in `Xoffice/` and set only client-safe public configuration:

| Variable Name | Required | Purpose | Secret? |
|---|---|---|---|
| `VITE_SUPABASE_URL` | Yes | Supabase project HTTPS base URL (`https://<project-ref>.supabase.co`) | Public |
| `VITE_SUPABASE_ANON_KEY` | Yes | Supabase public `anon` JWT key | Public (RLS enforced) |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Optional | Publishable key reference (unused directly in `src/`) | Public |
| `VITE_GOOGLE_WEB_CLIENT_ID` | Yes | Google OAuth 2.0 Web Client ID (`.apps.googleusercontent.com`) for Web & Android ID Token requests | Public ID only |
| `VITE_ALLOWED_GOOGLE_DOMAINS` | Optional | Comma-separated email domain restriction override | Public |

> **Security Rule:** NEVER place `SUPABASE_SERVICE_ROLE_KEY`, database passwords, OAuth Client Secrets, or Firebase Admin SDK private JSON into `.env` or any `VITE_*` variable.

---

## 3. Supabase Cloud & Edge Function Environment Secrets
Configure these inside **Supabase Dashboard -> Project Settings -> Edge Functions -> Secrets** (never in client code):
- `SUPABASE_URL` (auto-injected by Supabase)
- `SUPABASE_ANON_KEY` (auto-injected)
- `SUPABASE_SERVICE_ROLE_KEY` (auto-injected)
- `FIREBASE_SERVICE_ACCOUNT` (or `FIREBASE_SERVICE_ACCOUNT_JSON`): Full Firebase Admin SDK service account JSON for project `xoffice-app` (powers FCM HTTP v1 in `send-push-notification`).
- `XOFFICE_STRICT_JWT`: Recommended `"true"` once all active `employees` rows are linked to GoTrue (`auth_user_id` or `google_auth_user_id`) and hybrid fallback login is retired.

---

## 4. Android Signing Configuration (`android/keystore.properties`)
Place an untracked `android/keystore.properties` (gitignored via `.gitignore`) referencing the release keystore (`android/app/xoffice-upload-key.jks`):
```properties
storeFile=xoffice-upload-key.jks
keyAlias=xoffice-upload
storePassword=<redacted>
keyPassword=<redacted>
```
Place `google-services.json` (downloaded from Firebase Console for `xoffice-app` / `com.xpool.xoffice` with Debug + Upload + Play App Signing SHA-1/SHA-256 certificates registered) at `android/app/google-services.json`. `.gitignore` excludes both `.jks`, `keystore.properties`, and `google-services.json`.

---

## 5. Common Developer Commands
```bash
# Install dependencies
npm install

# Run ESLint check
npm run lint

# Run local dev server (http://localhost:5173)
npm run dev

# Build optimized production bundle (dist/)
npm run build

# Sync dist/ and Capacitor config into android/
npx cap sync android
```
