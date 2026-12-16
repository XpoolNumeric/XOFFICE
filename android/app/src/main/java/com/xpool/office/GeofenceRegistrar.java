package com.xpool.office;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.os.Build;
import android.util.Log;

import androidx.core.content.ContextCompat;

import com.google.android.gms.location.Geofence;
import com.google.android.gms.location.GeofencingClient;
import com.google.android.gms.location.GeofencingRequest;
import com.google.android.gms.location.LocationServices;

import java.util.Collections;

/**
 * Shared native GeofencingClient registrar invoked both by Capacitor UI setup
 * and by GeofenceBootReceiver after device restart.
 */
public final class GeofenceRegistrar {

    private static final String TAG = "XofficeGeofenceReg";
    private static final int GEOFENCE_REQ_CODE = 7402;

    public interface RegistrationCallback {
        void onResult(boolean success, String state, String errorMessage);
    }

    private GeofenceRegistrar() {}

    public static PendingIntent getGeofencePendingIntent(Context context) {
        Intent intent = new Intent(context.getApplicationContext(), GeofenceBroadcastReceiver.class);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            flags |= PendingIntent.FLAG_MUTABLE;
        }
        return PendingIntent.getBroadcast(context.getApplicationContext(), GEOFENCE_REQ_CODE, intent, flags);
    }

    public static boolean hasFineLocation(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_FINE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean hasCoarseLocation(Context context) {
        return ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_COARSE_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean hasBackgroundLocation(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) {
            return hasFineLocation(context);
        }
        return ContextCompat.checkSelfPermission(context, Manifest.permission.ACCESS_BACKGROUND_LOCATION)
                == PackageManager.PERMISSION_GRANTED;
    }

    public static boolean isLocationEnabled(Context context) {
        try {
            LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) return false;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return lm.isLocationEnabled();
            }
            return lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
                    || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Exception e) {
            return false;
        }
    }

    @SuppressLint("MissingPermission")
    public static void registerFromStore(Context context, RegistrationCallback callback) {
        Context appContext = context.getApplicationContext();
        GeofencingClient client = LocationServices.getGeofencingClient(appContext);

        if (!GeofenceStore.isEnabled(appContext) || GeofenceStore.getEmployeeId(appContext) == null) {
            client.removeGeofences(getGeofencePendingIntent(appContext));
            GeofenceStore.setRegistrationStatus(appContext, "DISABLED", null);
            if (callback != null) callback.onResult(true, "DISABLED", null);
            return;
        }

        if (!hasFineLocation(appContext)) {
            String err = "Precise location permission is required for campus geofencing.";
            GeofenceStore.setRegistrationStatus(appContext, "PERMISSION_DENIED", err);
            if (callback != null) callback.onResult(false, "PERMISSION_DENIED", err);
            return;
        }

        if (!isLocationEnabled(appContext)) {
            String err = "Device GPS / Location services are turned off.";
            GeofenceStore.setRegistrationStatus(appContext, "LOCATION_DISABLED", err);
            if (callback != null) callback.onResult(false, "LOCATION_DISABLED", err);
            return;
        }

        double lat = GeofenceStore.getLatitude(appContext);
        double lng = GeofenceStore.getLongitude(appContext);
        int radius = Math.max(20, Math.min(5000, GeofenceStore.getRadiusMeters(appContext)));
        String geofenceId = GeofenceStore.getGeofenceId(appContext);

        int transitionTypes = GeofenceStore.isMonitorExit(appContext)
                ? (Geofence.GEOFENCE_TRANSITION_ENTER | Geofence.GEOFENCE_TRANSITION_EXIT)
                : Geofence.GEOFENCE_TRANSITION_ENTER;

        Geofence geofence = new Geofence.Builder()
                .setRequestId(geofenceId != null ? geofenceId : "xoffice_campus_geofence")
                .setCircularRegion(lat, lng, (float) radius)
                .setExpirationDuration(Geofence.NEVER_EXPIRE)
                .setNotificationResponsiveness(5000)
                .setTransitionTypes(transitionTypes)
                .build();

        GeofencingRequest request = new GeofencingRequest.Builder()
                .setInitialTrigger(GeofencingRequest.INITIAL_TRIGGER_ENTER)
                .addGeofence(geofence)
                .build();

        PendingIntent pi = getGeofencePendingIntent(appContext);

        // Replace any stale geofence with updated coordinates/radius
        client.removeGeofences(pi).addOnCompleteListener(removeTask -> {
            client.addGeofences(request, pi)
                    .addOnSuccessListener(unused -> {
                        Log.i(TAG, "Campus geofence registered at " + lat + "," + lng + " r=" + radius + "m");
                        GeofenceStore.setRegistrationStatus(appContext, "REGISTERED", null);
                        if (callback != null) callback.onResult(true, "REGISTERED", null);
                    })
                    .addOnFailureListener(e -> {
                        String msg = e.getMessage() != null ? e.getMessage() : "Geofence registration failed.";
                        Log.w(TAG, "Geofence add failed: " + msg);
                        GeofenceStore.setRegistrationStatus(appContext, "ERROR", msg);
                        if (callback != null) callback.onResult(false, "ERROR", msg);
                    });
        });
    }

    public static void unregister(Context context, RegistrationCallback callback) {
        Context appContext = context.getApplicationContext();
        GeofencingClient client = LocationServices.getGeofencingClient(appContext);
        client.removeGeofences(getGeofencePendingIntent(appContext))
                .addOnCompleteListener(task -> {
                    GeofenceStore.setRegistrationStatus(appContext, "UNREGISTERED", null);
                    if (callback != null) callback.onResult(true, "UNREGISTERED", null);
                });
    }
}
