# Xoffice — Firebase & Notifications Architecture

## 1. Firebase Project Configuration
- **Firebase Project:** `xoffice-app` (Project Number `194457579788`)
- **Android Application:** `com.xpool.xoffice` (`android/app/google-services.json`, Gradle plugin `com.google.gms:google-services:4.4.4`, `firebase-messaging:25.0.1` via `@capacitor/push-notifications@8.1.2`)
- **Registered SHA Certificates:** Both debug keystore SHA-1 and upload keystore `xoffice-upload-key.jks` SHA-1 are mapped in `google-services.json` alongside Android & Web OAuth clients.

---

## 2. Notification Delivery Channels & Code Paths

1. **In-App Persistent Notifications (`src/services/notificationService.js`):**
   - Inserts into `public.notifications` and broadcasts live updates over Supabase Realtime to subscribed active clients.
   - Supports: All Employees & Admins, Team-Wise (shared or separate per-team drafts), Particular Employees & Admins, and Admins Only.
   - *(Note: Scheduled / Future-dated Notification Campaigns are not implemented.)*
2. **Remote Android Push (`src/services/pushNotificationService.js` + `send-push-notification`):**
   - Requests `POST_NOTIFICATIONS` on Android 13+ via `PushNotifications.requestPermissions()`.
   - Registers device FCM token into `public.user_devices` (`platform: 'android'`).
   - Background/killed push taps wake `MainActivity` (`FCM_PLUGIN_ACTIVITY`) -> `NotificationDeepLinkPlugin.java` -> `NotificationNavigator.jsx` -> navigates cleanly to target route (`/chat`, `/attendance`, `/notifications`, `/leaves`, `/expenses`, etc.).
3. **Foreground & Geofence Local Notifications (`localNotificationService.js`, `GeofenceBackendDispatcher.java`):**
   - Uses notification channel `xoffice_channel` (`IMPORTANCE_HIGH`, amber accent `#F59E0B`).
   - Uses dedicated monochrome vector icon `res/drawable/ic_stat_notification.xml` configured in `AndroidManifest.xml`, `capacitor.config.json` (`LocalNotifications.smallIcon`), and `GeofenceBackendDispatcher.java`.
   - Web fallback uses browser `Notification` API with `/LOGOOFFICE.png`.
   - `SCHEDULE_EXACT_ALARM` permission from `@capacitor/local-notifications` is stripped via `tools:node="remove"` in `AndroidManifest.xml` for Android 14+ / Google Play compliance.
