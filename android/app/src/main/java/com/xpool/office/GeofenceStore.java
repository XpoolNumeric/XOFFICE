package com.xpool.office;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Persists authenticated employee context, campus geofence coordinates,
 * registration diagnostics, and offline background event retry queue.
 */
public final class GeofenceStore {

    private static final String PREFS_NAME = "xoffice_geofence_prefs";

    private static final String KEY_EMPLOYEE_ID = "employee_id";
    private static final String KEY_EMPLOYEE_CODE = "employee_code";
    private static final String KEY_ACCESS_TOKEN = "access_token";
    private static final String KEY_SUPABASE_URL = "supabase_url";
    private static final String KEY_SUPABASE_ANON_KEY = "supabase_anon_key";

    private static final String KEY_GEOFENCE_ID = "geofence_id";
    private static final String KEY_CAMPUS_NAME = "campus_name";
    private static final String KEY_LATITUDE = "latitude";
    private static final String KEY_LONGITUDE = "longitude";
    private static final String KEY_RADIUS_METERS = "radius_meters";
    private static final String KEY_IS_ENABLED = "is_enabled";
    private static final String KEY_MONITOR_EXIT = "monitor_exit";

    private static final String KEY_REG_STATE = "reg_state";
    private static final String KEY_REG_ERROR = "reg_error";
    private static final String KEY_LAST_EVENT_STATUS = "last_event_status";
    private static final String KEY_LAST_EVENT_TIME = "last_event_time";
    private static final String KEY_PENDING_EVENTS = "pending_events_json";

    private GeofenceStore() {}

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    public static synchronized void saveConfig(
            Context context,
            String employeeId,
            String employeeCode,
            String accessToken,
            String supabaseUrl,
            String supabaseAnonKey,
            String geofenceId,
            String campusName,
            double latitude,
            double longitude,
            int radiusMeters,
            boolean isEnabled
    ) {
        prefs(context).edit()
                .putString(KEY_EMPLOYEE_ID, employeeId)
                .putString(KEY_EMPLOYEE_CODE, employeeCode)
                .putString(KEY_ACCESS_TOKEN, accessToken)
                .putString(KEY_SUPABASE_URL, supabaseUrl)
                .putString(KEY_SUPABASE_ANON_KEY, supabaseAnonKey)
                .putString(KEY_GEOFENCE_ID, geofenceId)
                .putString(KEY_CAMPUS_NAME, campusName)
                .putString(KEY_LATITUDE, String.valueOf(latitude))
                .putString(KEY_LONGITUDE, String.valueOf(longitude))
                .putInt(KEY_RADIUS_METERS, radiusMeters)
                .putBoolean(KEY_IS_ENABLED, isEnabled)
                .apply();
    }

    public static synchronized void clearUserSession(Context context) {
        prefs(context).edit()
                .remove(KEY_EMPLOYEE_ID)
                .remove(KEY_EMPLOYEE_CODE)
                .remove(KEY_ACCESS_TOKEN)
                .putString(KEY_REG_STATE, "UNREGISTERED")
                .remove(KEY_REG_ERROR)
                .apply();
    }

    public static synchronized void setRegistrationStatus(Context context, String state, String error) {
        prefs(context).edit()
                .putString(KEY_REG_STATE, state)
                .putString(KEY_REG_ERROR, error)
                .apply();
    }

    public static synchronized void setLastEventStatus(Context context, String status, String timestampIso) {
        prefs(context).edit()
                .putString(KEY_LAST_EVENT_STATUS, status)
                .putString(KEY_LAST_EVENT_TIME, timestampIso)
                .apply();
    }

    public static String getEmployeeId(Context context) {
        return prefs(context).getString(KEY_EMPLOYEE_ID, null);
    }

    public static String getEmployeeCode(Context context) {
        return prefs(context).getString(KEY_EMPLOYEE_CODE, null);
    }

    public static String getAccessToken(Context context) {
        return prefs(context).getString(KEY_ACCESS_TOKEN, null);
    }

    public static String getSupabaseUrl(Context context) {
        return prefs(context).getString(KEY_SUPABASE_URL, null);
    }

    public static String getSupabaseAnonKey(Context context) {
        return prefs(context).getString(KEY_SUPABASE_ANON_KEY, null);
    }

    public static String getGeofenceId(Context context) {
        return prefs(context).getString(KEY_GEOFENCE_ID, "xoffice_campus_geofence");
    }

    public static String getCampusName(Context context) {
        return prefs(context).getString(KEY_CAMPUS_NAME, "Campus");
    }

    public static double getLatitude(Context context) {
        try {
            return Double.parseDouble(prefs(context).getString(KEY_LATITUDE, "0"));
        } catch (Exception e) {
            return 0;
        }
    }

    public static double getLongitude(Context context) {
        try {
            return Double.parseDouble(prefs(context).getString(KEY_LONGITUDE, "0"));
        } catch (Exception e) {
            return 0;
        }
    }

    public static int getRadiusMeters(Context context) {
        return prefs(context).getInt(KEY_RADIUS_METERS, 100);
    }

    public static boolean isEnabled(Context context) {
        return prefs(context).getBoolean(KEY_IS_ENABLED, false);
    }

    public static synchronized void setMonitorExit(Context context, boolean monitorExit) {
        prefs(context).edit().putBoolean(KEY_MONITOR_EXIT, monitorExit).apply();
    }

    public static boolean isMonitorExit(Context context) {
        return prefs(context).getBoolean(KEY_MONITOR_EXIT, true);
    }

    public static String getRegistrationState(Context context) {
        return prefs(context).getString(KEY_REG_STATE, "UNREGISTERED");
    }

    public static String getRegistrationError(Context context) {
        return prefs(context).getString(KEY_REG_ERROR, null);
    }

    public static String getLastEventStatus(Context context) {
        return prefs(context).getString(KEY_LAST_EVENT_STATUS, null);
    }

    public static String getLastEventTime(Context context) {
        return prefs(context).getString(KEY_LAST_EVENT_TIME, null);
    }

    public static synchronized void enqueuePendingEvent(Context context, JSONObject payload) {
        try {
            String raw = prefs(context).getString(KEY_PENDING_EVENTS, "[]");
            JSONArray arr = new JSONArray(raw);
            String newKey = payload.optString("eventKey", "");
            for (int i = 0; i < arr.length(); i++) {
                if (newKey.equals(arr.getJSONObject(i).optString("eventKey", ""))) {
                    return;
                }
            }
            if (arr.length() >= 25) {
                JSONArray trimmed = new JSONArray();
                for (int i = 1; i < arr.length(); i++) {
                    trimmed.put(arr.get(i));
                }
                arr = trimmed;
            }
            arr.put(payload);
            prefs(context).edit().putString(KEY_PENDING_EVENTS, arr.toString()).apply();
        } catch (Exception ignored) {
            // Do not crash receiver on queue serialization error
        }
    }

    public static synchronized JSONArray getPendingEvents(Context context) {
        try {
            return new JSONArray(prefs(context).getString(KEY_PENDING_EVENTS, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    public static synchronized void savePendingEvents(Context context, JSONArray arr) {
        prefs(context).edit().putString(KEY_PENDING_EVENTS, arr.toString()).apply();
    }

    public static synchronized int getPendingEventsCount(Context context) {
        return getPendingEvents(context).length();
    }
}
