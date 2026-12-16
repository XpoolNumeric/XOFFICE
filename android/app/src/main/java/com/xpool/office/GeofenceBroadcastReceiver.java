package com.xpool.office;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.location.Location;
import android.util.Log;

import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofenceStatusCodes;
import com.google.android.gms.location.GeofencingEvent;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Receives native Android Geofence ENTER and EXIT transitions in foreground,
 * background, or completely terminated app states without relying on WebView.
 */
public class GeofenceBroadcastReceiver extends BroadcastReceiver {

    private static final String TAG = "XofficeGeofenceRx";
    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor();

    @Override
    public void onReceive(Context context, Intent intent) {
        GeofencingEvent geofencingEvent = GeofencingEvent.fromIntent(intent);
        if (geofencingEvent == null) {
            return;
        }

        if (geofencingEvent.hasError()) {
            String errMsg = GeofenceStatusCodes.getStatusCodeString(geofencingEvent.getErrorCode());
            Log.w(TAG, "Geofencing error received: " + errMsg);
            GeofenceStore.setRegistrationStatus(context, "ERROR", errMsg);
            return;
        }

        int transition = geofencingEvent.getGeofenceTransition();
        String eventType;
        if (transition == Geofence.GEOFENCE_TRANSITION_ENTER) {
            eventType = "ENTRY";
        } else if (transition == Geofence.GEOFENCE_TRANSITION_EXIT) {
            eventType = "EXIT";
        } else if (transition == Geofence.GEOFENCE_TRANSITION_DWELL) {
            eventType = "DWELL";
        } else {
            return;
        }

        Location triggerLoc = geofencingEvent.getTriggeringLocation();
        Double lat = triggerLoc != null ? triggerLoc.getLatitude() : null;
        Double lng = triggerLoc != null ? triggerLoc.getLongitude() : null;
        Float accuracy = (triggerLoc != null && triggerLoc.hasAccuracy()) ? triggerLoc.getAccuracy() : null;

        long nowMs = System.currentTimeMillis();
        SimpleDateFormat isoFormat = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        isoFormat.setTimeZone(TimeZone.getTimeZone("UTC"));
        String timestampIso = isoFormat.format(new Date(nowMs));

        String employeeId = GeofenceStore.getEmployeeId(context);
        long bucket = nowMs / (2 * 60 * 1000L);
        String eventKey = (employeeId != null ? employeeId : "unknown") + "_" + eventType + "_" + bucket;

        final PendingResult pendingResult = goAsync();
        final Context appContext = context.getApplicationContext();

        EXECUTOR.execute(() -> {
            try {
                GeofenceBackendDispatcher.dispatchOrQueue(
                        appContext,
                        eventType,
                        eventKey,
                        lat,
                        lng,
                        accuracy,
                        timestampIso
                );
            } finally {
                pendingResult.finish();
            }
        });
    }
}
