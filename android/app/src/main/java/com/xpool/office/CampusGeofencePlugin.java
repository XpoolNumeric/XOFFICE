package com.xpool.office;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.google.android.gms.location.CurrentLocationRequest;
import com.google.android.gms.location.FusedLocationProviderClient;
import com.google.android.gms.location.Granularity;
import com.google.android.gms.location.LocationCallback;
import com.google.android.gms.location.LocationRequest;
import com.google.android.gms.location.LocationResult;
import com.google.android.gms.location.LocationServices;
import com.google.android.gms.location.Priority;
import com.google.android.gms.tasks.CancellationTokenSource;

import org.json.JSONObject;

import java.util.concurrent.Executors;

@CapacitorPlugin(
        name = "CampusGeofence",
        permissions = {
                @Permission(
                        strings = {
                                Manifest.permission.ACCESS_FINE_LOCATION,
                                Manifest.permission.ACCESS_COARSE_LOCATION
                        },
                        alias = CampusGeofencePlugin.ALIAS_LOCATION
                ),
                @Permission(
                        strings = { Manifest.permission.ACCESS_BACKGROUND_LOCATION },
                        alias = CampusGeofencePlugin.ALIAS_BACKGROUND
                )
        }
)
public class CampusGeofencePlugin extends Plugin {

    static final String ALIAS_LOCATION = "location";
    static final String ALIAS_BACKGROUND = "backgroundLocation";

    private static CampusGeofencePlugin activeInstance = null;

    @Override
    public void load() {
        super.load();
        activeInstance = this;
    }

    public static void notifyEventProcessed(JSONObject serverResult) {
        if (activeInstance == null || serverResult == null) return;
        try {
            JSObject jsObj = JSObject.fromJSONObject(serverResult);
            activeInstance.notifyListeners("geofenceEventProcessed", jsObj, true);
        } catch (Exception ignored) {
            // Safe notification ignore
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void requestForegroundPermissions(PluginCall call) {
        if (GeofenceRegistrar.hasFineLocation(getContext())) {
            call.resolve(buildStatusObject());
            return;
        }
        requestPermissionForAlias(ALIAS_LOCATION, call, "locationPermissionCallback");
    }

    @PluginMethod
    public void requestBackgroundPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || GeofenceRegistrar.hasBackgroundLocation(getContext())) {
            call.resolve(buildStatusObject());
            return;
        }

        if (!GeofenceRegistrar.hasFineLocation(getContext())) {
            call.reject("Grant foreground precise location permission first.");
            return;
        }

        // Android 11+ (R) often navigates straight to App Info -> Permissions -> Location ("Allow all the time")
        requestPermissionForAlias(ALIAS_BACKGROUND, call, "backgroundPermissionCallback");
    }

    @PermissionCallback
    private void locationPermissionCallback(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    @PermissionCallback
    private void backgroundPermissionCallback(PluginCall call) {
        call.resolve(buildStatusObject());
    }

    @PluginMethod
    public void configureAndRegister(PluginCall call) {
        String employeeId = call.getString("employeeId");
        String employeeCode = call.getString("employeeCode", "");
        String accessToken = call.getString("accessToken", "");
        String supabaseUrl = call.getString("supabaseUrl");
        String supabaseAnonKey = call.getString("supabaseAnonKey");
        String geofenceId = call.getString("geofenceId", "xoffice_campus_geofence");
        String campusName = call.getString("campusName", "Main Campus");
        Double latitude = call.getDouble("latitude");
        Double longitude = call.getDouble("longitude");
        Integer radiusMeters = call.getInt("radiusMeters", 100);
        Boolean isEnabled = call.getBoolean("isEnabled", false);
        Boolean monitorExit = call.getBoolean("monitorExit", true);

        if (employeeId == null || supabaseUrl == null || supabaseAnonKey == null) {
            call.reject("Missing authenticated employee or Supabase endpoint details.");
            return;
        }
        if (latitude == null || longitude == null) {
            call.reject("Campus latitude and longitude are required.");
            return;
        }

        GeofenceStore.saveConfig(
                getContext(),
                employeeId,
                employeeCode,
                accessToken,
                supabaseUrl,
                supabaseAnonKey,
                geofenceId,
                campusName,
                latitude,
                longitude,
                radiusMeters != null ? radiusMeters : 100,
                Boolean.TRUE.equals(isEnabled)
        );
        GeofenceStore.setMonitorExit(getContext(), Boolean.TRUE.equals(monitorExit));

        GeofenceRegistrar.registerFromStore(getContext(), (success, state, errorMsg) -> {
            JSObject res = buildStatusObject();
            res.put("registered", success && "REGISTERED".equals(state));
            if (errorMsg != null) res.put("error", errorMsg);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void unregisterGeofence(PluginCall call) {
        boolean clearSession = Boolean.TRUE.equals(call.getBoolean("clearSession", false));
        if (clearSession) {
            GeofenceStore.clearUserSession(getContext());
        }
        GeofenceRegistrar.unregister(getContext(), (success, state, errorMsg) -> {
            call.resolve(buildStatusObject());
        });
    }

    @SuppressLint("MissingPermission")
    @PluginMethod
    public void getCurrentPosition(PluginCall call) {
        if (!GeofenceRegistrar.hasFineLocation(getContext())) {
            // Require precise location so approximate cell/Wi-Fi fallback does not point to a different area
            requestPermissionForAlias(ALIAS_LOCATION, call, "getCurrentPositionAfterPermission");
            return;
        }
        fetchPositionInternal(call);
    }

    @PermissionCallback
    private void getCurrentPositionAfterPermission(PluginCall call) {
        if (!GeofenceRegistrar.hasFineLocation(getContext())) {
            if (GeofenceRegistrar.hasCoarseLocation(getContext())) {
                call.reject("Only Approximate location was granted. Enable 'Precise' location in App Settings for exact GPS.");
            } else {
                call.reject("Location permission denied. Please allow Precise location access in App Settings.");
            }
            return;
        }
        fetchPositionInternal(call);
    }

    @SuppressLint("MissingPermission")
    private void fetchPositionInternal(PluginCall call) {
        if (!GeofenceRegistrar.isLocationEnabled(getContext())) {
            call.reject("Device Location/GPS is turned off. Please enable GPS in phone settings.");
            return;
        }

        FusedLocationProviderClient client = LocationServices.getFusedLocationProviderClient(getActivity());
        CancellationTokenSource cts = new CancellationTokenSource();

        // Force fresh live GPS fix (maxUpdateAgeMillis = 0) — never return stale cached coordinates
        CurrentLocationRequest currentReq = new CurrentLocationRequest.Builder()
                .setPriority(Priority.PRIORITY_HIGH_ACCURACY)
                .setGranularity(Granularity.GRANULARITY_FINE)
                .setMaxUpdateAgeMillis(0)
                .setDurationMillis(12000)
                .build();

        client.getCurrentLocation(currentReq, cts.getToken())
                .addOnSuccessListener(location -> {
                    if (location != null && !isMockLocation(location) && (!location.hasAccuracy() || location.getAccuracy() <= 80f)) {
                        call.resolve(locationToJS(location));
                        return;
                    }
                    // Actively sample fresh high-accuracy GPS updates up to 10s instead of stale cache
                    requestFreshAccurateFix(client, call, location);
                })
                .addOnFailureListener(e -> requestFreshAccurateFix(client, call, null));
    }

    @SuppressLint("MissingPermission")
    private void requestFreshAccurateFix(FusedLocationProviderClient client, PluginCall call, Location initialCandidate) {
        LocationRequest locReq = new LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 1000)
                .setMinUpdateIntervalMillis(500)
                .setGranularity(Granularity.GRANULARITY_FINE)
                .setMaxUpdates(5)
                .build();

        final Location[] bestLocation = { (initialCandidate != null && !isMockLocation(initialCandidate)) ? initialCandidate : null };
        final boolean[] resolved = { false };
        final Handler timeoutHandler = new Handler(Looper.getMainLooper());

        final LocationCallback callback = new LocationCallback() {
            @Override
            public void onLocationResult(@NonNull LocationResult result) {
                if (resolved[0]) return;
                for (Location loc : result.getLocations()) {
                    if (loc == null || isMockLocation(loc)) continue;
                    if (bestLocation[0] == null || (loc.hasAccuracy() && (!bestLocation[0].hasAccuracy() || loc.getAccuracy() < bestLocation[0].getAccuracy()))) {
                        bestLocation[0] = loc;
                    }
                    if (loc.hasAccuracy() && loc.getAccuracy() <= 40f) {
                        resolved[0] = true;
                        timeoutHandler.removeCallbacksAndMessages(null);
                        client.removeLocationUpdates(this);
                        call.resolve(locationToJS(loc));
                        return;
                    }
                }
            }
        };

        timeoutHandler.postDelayed(() -> {
            if (resolved[0]) return;
            resolved[0] = true;
            client.removeLocationUpdates(callback);
            if (bestLocation[0] != null) {
                call.resolve(locationToJS(bestLocation[0]));
            } else {
                call.reject("Unable to acquire live GPS signal. Step near a window or outdoors and retry.");
            }
        }, 10000);

        client.requestLocationUpdates(locReq, callback, Looper.getMainLooper())
                .addOnFailureListener(err -> {
                    if (resolved[0]) return;
                    resolved[0] = true;
                    timeoutHandler.removeCallbacksAndMessages(null);
                    if (bestLocation[0] != null) {
                        call.resolve(locationToJS(bestLocation[0]));
                    } else {
                        call.reject(err.getMessage() != null ? err.getMessage() : "Failed to acquire live GPS fix.");
                    }
                });
    }

    private boolean isMockLocation(Location location) {
        if (location == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            return location.isMock();
        }
        return location.isFromMockProvider();
    }

    @PluginMethod
    public void flushPendingEvents(PluginCall call) {
        Executors.newSingleThreadExecutor().execute(() -> {
            int flushed = GeofenceBackendDispatcher.flushPendingEvents(getContext());
            JSObject res = buildStatusObject();
            res.put("flushedCount", flushed);
            call.resolve(res);
        });
    }

    @PluginMethod
    public void openLocationSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent intent = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        intent.setData(Uri.fromParts("package", getContext().getPackageName(), null));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
        call.resolve();
    }

    private JSObject locationToJS(android.location.Location loc) {
        JSObject obj = new JSObject();
        obj.put("latitude", loc.getLatitude());
        obj.put("longitude", loc.getLongitude());
        obj.put("accuracy", loc.hasAccuracy() ? loc.getAccuracy() : null);
        obj.put("timestamp", loc.getTime());
        return obj;
    }

    private JSObject buildStatusObject() {
        JSObject obj = new JSObject();
        boolean fine = GeofenceRegistrar.hasFineLocation(getContext());
        boolean coarse = GeofenceRegistrar.hasCoarseLocation(getContext());
        boolean bg = GeofenceRegistrar.hasBackgroundLocation(getContext());
        boolean gpsOn = GeofenceRegistrar.isLocationEnabled(getContext());
        boolean notifGranted = Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
                ContextCompat.checkSelfPermission(getContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;

        obj.put("platform", "android");
        obj.put("sdkInt", Build.VERSION.SDK_INT);
        obj.put("fineLocationGranted", fine);
        obj.put("coarseLocationGranted", coarse);
        obj.put("backgroundLocationGranted", bg);
        obj.put("notificationsGranted", notifGranted);
        obj.put("locationServicesEnabled", gpsOn);
        obj.put("registrationState", GeofenceStore.getRegistrationState(getContext()));
        obj.put("registrationError", GeofenceStore.getRegistrationError(getContext()));
        obj.put("lastEventStatus", GeofenceStore.getLastEventStatus(getContext()));
        obj.put("lastEventTime", GeofenceStore.getLastEventTime(getContext()));
        obj.put("pendingQueueCount", GeofenceStore.getPendingEventsCount(getContext()));
        obj.put("campusName", GeofenceStore.getCampusName(getContext()));
        obj.put("radiusMeters", GeofenceStore.getRadiusMeters(getContext()));
        obj.put("isEnabled", GeofenceStore.isEnabled(getContext()));
        return obj;
    }
}
