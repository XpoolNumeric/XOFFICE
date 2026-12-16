package com.xpool.office;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.TimeZone;

/**
 * Dispatches geofence ENTRY/EXIT payloads directly to the Supabase "gps-attendance"
 * Edge Function without requiring WebView or React to be running.
 */
public final class GeofenceBackendDispatcher {

    private static final String TAG = "XofficeGeofenceDispatch";

    private GeofenceBackendDispatcher() {}

    public static void dispatchOrQueue(
            Context context,
            String eventType,
            String eventKey,
            Double latitude,
            Double longitude,
            Float accuracy,
            String eventTimestampIso
    ) {
        String employeeId = GeofenceStore.getEmployeeId(context);
        String employeeCode = GeofenceStore.getEmployeeCode(context);
        String supabaseUrl = GeofenceStore.getSupabaseUrl(context);
        String anonKey = GeofenceStore.getSupabaseAnonKey(context);

        if (employeeId == null || supabaseUrl == null || anonKey == null) {
            GeofenceStore.setLastEventStatus(context, "MISSING_AUTH_CONTEXT", eventTimestampIso);
            return;
        }

        try {
            JSONObject payload = new JSONObject();
            payload.put("action", "process_geofence_event");
            payload.put("employeeId", employeeId);
            payload.put("employeeCode", employeeCode);
            payload.put("eventType", eventType);
            payload.put("eventKey", eventKey);
            if (latitude != null) payload.put("latitude", latitude);
            if (longitude != null) payload.put("longitude", longitude);
            if (accuracy != null) payload.put("accuracy", accuracy.doubleValue());
            payload.put("eventTimestamp", eventTimestampIso);
            // Offset in JS getTimezoneOffset() sign convention (IST = -330)
            int tzOffsetMinutes = -(TimeZone.getDefault().getOffset(System.currentTimeMillis()) / 60000);
            payload.put("tzOffsetMinutes", tzOffsetMinutes);
            payload.put("triggerSource", "android_geofence_receiver");

            // First try flushing any older queued offline events
            flushPendingEvents(context);

            JSONObject response = postToEdgeFunction(context, payload);
            if (response == null) {
                GeofenceStore.enqueuePendingEvent(context, payload);
                GeofenceStore.setLastEventStatus(context, "QUEUED_OFFLINE", eventTimestampIso);
                return;
            }

            String status = response.optString("status", response.optBoolean("success", true) ? "PROCESSED" : "AUTH_OR_REQUEST_ERROR");
            if (response.has("_httpCode") && response.optInt("_httpCode") == 401) {
                Log.w(TAG, "Geofence Edge Function returned HTTP 401 (expired session token); status marked AUTH_EXPIRED.");
                GeofenceStore.setLastEventStatus(context, "AUTH_EXPIRED", eventTimestampIso);
                return;
            }
            GeofenceStore.setLastEventStatus(context, status, eventTimestampIso);
            CampusGeofencePlugin.notifyEventProcessed(response);

            if ("CHECKED_IN".equals(status)) {
                showLocalFeedbackNotification(
                        context,
                        "GPS Attendance Check-In",
                        "Checked in automatically at " + GeofenceStore.getCampusName(context) + ".",
                        "/attendance"
                );
            } else if ("CHECKED_OUT".equals(status)) {
                showLocalFeedbackNotification(
                        context,
                        "GPS Attendance Check-Out",
                        "Checked out automatically upon exiting " + GeofenceStore.getCampusName(context) + ".",
                        "/attendance"
                );
            }
        } catch (Exception e) {
            Log.w(TAG, "Dispatch error: " + e.getMessage());
            GeofenceStore.setLastEventStatus(context, "DISPATCH_ERROR", eventTimestampIso);
        }
    }

    public static synchronized int flushPendingEvents(Context context) {
        JSONArray queue = GeofenceStore.getPendingEvents(context);
        if (queue.length() == 0) return 0;

        JSONArray remaining = new JSONArray();
        int flushed = 0;

        for (int i = 0; i < queue.length(); i++) {
            JSONObject item = queue.optJSONObject(i);
            if (item == null) continue;
            JSONObject res = postToEdgeFunction(context, item);
            if (res == null) {
                remaining.put(item);
            } else {
                flushed++;
                GeofenceStore.setLastEventStatus(context, res.optString("status", "PROCESSED"), item.optString("eventTimestamp", ""));
                CampusGeofencePlugin.notifyEventProcessed(res);
            }
        }

        GeofenceStore.savePendingEvents(context, remaining);
        return flushed;
    }

    private static JSONObject postToEdgeFunction(Context context, JSONObject payload) {
        String supabaseUrl = GeofenceStore.getSupabaseUrl(context);
        String anonKey = GeofenceStore.getSupabaseAnonKey(context);
        String accessToken = GeofenceStore.getAccessToken(context);

        if (supabaseUrl == null || anonKey == null) return null;

        HttpURLConnection conn = null;
        try {
            String endpoint = supabaseUrl.replaceAll("/+$", "") + "/functions/v1/gps-attendance";
            URL url = new URL(endpoint);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(12000);
            conn.setReadTimeout(15000);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("apikey", anonKey);
            conn.setRequestProperty("Authorization", "Bearer " + ((accessToken != null && !accessToken.isEmpty()) ? accessToken : anonKey));

            byte[] bytes = payload.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(bytes);
            }

            int code = conn.getResponseCode();
            if (code >= 500) {
                return null; // Transient server error -> keep queued for retry
            }

            BufferedReader reader = new BufferedReader(new InputStreamReader(
                    code >= 400 ? conn.getErrorStream() : conn.getInputStream(),
                    StandardCharsets.UTF_8
            ));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = reader.readLine()) != null) {
                sb.append(line);
            }
            reader.close();

            String bodyStr = sb.toString().trim();
            JSONObject resultJson = bodyStr.startsWith("{") ? new JSONObject(bodyStr) : new JSONObject();
            resultJson.put("_httpCode", code);
            if (code == 401 && !resultJson.has("status")) {
                resultJson.put("status", "AUTH_EXPIRED");
            }
            return resultJson;
        } catch (Exception e) {
            Log.w(TAG, "HTTP call failed (likely offline): " + e.getMessage());
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static void showLocalFeedbackNotification(Context context, String title, String message, String screen) {
        try {
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;

            Intent launchIntent = new Intent(context, MainActivity.class);
            launchIntent.setAction("FCM_PLUGIN_ACTIVITY");
            launchIntent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            launchIntent.putExtra("screen", screen);
            launchIntent.putExtra("source", "GPS_AUTO");

            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pi = PendingIntent.getActivity(context, (int) (System.currentTimeMillis() & 0xFFFF), launchIntent, flags);

            NotificationCompat.Builder builder = new NotificationCompat.Builder(context, "xoffice_channel")
                    .setSmallIcon(R.drawable.ic_stat_notification)
                    .setColor(0xFFF59E0B)
                    .setContentTitle(title)
                    .setContentText(message)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setAutoCancel(true)
                    .setContentIntent(pi);

            nm.notify((int) (System.currentTimeMillis() % 100000), builder.build());
        } catch (Exception ignored) {
            // Safe notification fallback
        }
    }
}
