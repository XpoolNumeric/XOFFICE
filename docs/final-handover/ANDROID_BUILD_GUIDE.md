# Xoffice — Android Build & Play Store Release Guide

## 1. Android Project Identifiers & SDK Spec
- **Application ID (`android/app/build.gradle:15`, `capacitor.config.json:2`):** `com.xpool.xoffice`
- **Gradle / Java Namespace (`android/app/build.gradle:12`):** `com.xpool.office`
- **Version:** `versionCode 2`, `versionName "1.1"`
- **SDK Targets (`android/variables.gradle`):** `minSdkVersion 24` (Android 7.0), `compileSdkVersion 36`, `targetSdkVersion 36`
- **Build Toolchain:** AGP `8.13.0`, Gradle Wrapper `8.14.3`, OpenJDK `17.0.20.1` (`android/build.gradle` configures subprojects for Java/Kotlin 17).
- **Custom Native Plugins (`MainActivity.java`):** `NativeFileOpenerPlugin`, `NotificationDeepLinkPlugin`, `CampusGeofencePlugin`, `ScreenSecurityPlugin`, `GoogleAuthPlugin`, `SoftKeyboardPlugin`.

---

## 2. Hardening & Play Store Compliance Applied
1. **Notification Icons:** Created monochrome white vector silhouette `res/drawable/ic_stat_notification.xml`, configured as FCM default (`AndroidManifest.xml`), Capacitor `LocalNotifications.smallIcon` (`capacitor.config.json`), and Geofence dispatcher (`GeofenceBackendDispatcher.java`).
2. **Exact Alarm Permission Removed:** Added `<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" tools:node="remove" />` in `AndroidManifest.xml`, preventing Google Play policy rejection on Android 14+ (`targetSdk 36`).
3. **Background Location Prominent Disclosure:** Added a Play Store compliant modal in `GpsGeofenceStatusCard.jsx` before calling `requestBackgroundLocationPermission()`.
4. **Manifest Transport & Backup:** Enforced `android:allowBackup="false"` and `android:usesCleartextTraffic="false"`.
5. **OAuth Custom Scheme Deep Links:** Wired `@capacitor/app` `appUrlOpen` and `getLaunchUrl()` handling for `com.xpool.xoffice://auth-callback` in `NotificationNavigator.jsx`.
6. **401 Handling & Instrumented Test Package:** `GeofenceBackendDispatcher.java` detects HTTP `401` (`AUTH_EXPIRED`) rather than misreporting success, and `ExampleInstrumentedTest.java` now asserts `com.xpool.xoffice`.

---

## 3. Production Build Steps

```powershell
# 1. Build production Vite assets (dist/)
npm run build

# 2. Sync web assets & plugin manifests into android/
npx cap sync android

# 3. Build signed Release APK & Play Store App Bundle (.aab)
cd android
.\gradlew.bat assembleRelease bundleRelease
```

---

## 4. Verified Release Build Artifacts
Built cleanly with real upload keystore `android/app/xoffice-upload-key.jks` (`alias: xoffice-upload`, valid `2026-12-10` to `2054-04-27`, SHA-1 `2C:7B:DB:BD:E4:D1:37:8A:9B:25:04:CD:92:89:F0:2D:4B:14:5B:79`):
- **Signed Release APK:** `android/app/build/outputs/apk/release/app-release.apk` (`7,810,503` bytes)
- **Signed Release AAB:** `android/app/build/outputs/bundle/release/app-release.aab` (`7,497,102` bytes)
- **Merged Release Manifest Check:** Verified `SCHEDULE_EXACT_ALARM` absent, `android:debuggable` absent, `allowBackup="false"`, `usesCleartextTraffic="false"`, and `ic_stat_notification` active.
- *(Note: Root `Xoffice.apk` (`9,439,925` bytes) was left untouched and is an older debug APK; replace/distribute `app-release.apk` or upload `app-release.aab` to Google Play Console.)*

---

## 5. Pending Owner Play Console Steps
1. Upload `app-release.aab` to Google Play Console Internal Testing track.
2. Copy Play Console **App Signing SHA-1 & SHA-256** into Firebase Console (`xoffice-app`) -> download updated `google-services.json` -> rebuild `.aab` if distributing Play-resigned builds with Google Sign-In.
3. Submit Background Location (`ACCESS_BACKGROUND_LOCATION`) prominent disclosure declaration & demo video showing `GpsGeofenceStatusCard.jsx`.
4. Test physical Android 13/14/15 devices for FCM killed-state push delivery, camera scanning, background geofence transitions, and `FLAG_SECURE` screen restrictions (`adb` hardware tests currently `BLOCKED`).
