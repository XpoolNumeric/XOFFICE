package com.xpool.office;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.view.Display;
import android.view.Window;
import android.view.WindowManager;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.function.Consumer;

/**
 * Native Android Screen Capture & Recording Security Plugin for Xoffice.
 * Enforces WindowManager.LayoutParams.FLAG_SECURE on protected routes and
 * reports Android 14+ screenshot attempts and Android 15+ screen recording states.
 */
@CapacitorPlugin(name = "ScreenSecurity")
public class ScreenSecurityPlugin extends Plugin {

    private volatile boolean desiredProtected = false;
    private volatile String currentRoute = "";
    private volatile boolean isRecordingFromOsCallback = false;
    private volatile boolean isUnsecurePresentationActive = false;

    private Object screenCaptureCallback = null;
    private Consumer<Integer> screenRecordingCallback = null;
    private DisplayManager displayManager = null;
    private DisplayManager.DisplayListener displayListener = null;

    @Override
    public void load() {
        super.load();
        Context ctx = getContext();
        if (ctx != null) {
            displayManager = (DisplayManager) ctx.getSystemService(Context.DISPLAY_SERVICE);
        }
    }

    @PluginMethod
    public void setProtected(PluginCall call) {
        final boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        final String route = call.getString("route", "");

        desiredProtected = enabled;
        currentRoute = route != null ? route : "";

        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            JSObject result = new JSObject();
            result.put("supported", false);
            result.put("applied", false);
            result.put("protected", false);
            result.put("reason", "Activity unavailable");
            call.resolve(result);
            return;
        }

        activity.runOnUiThread(() -> {
            if (activity.isFinishing() || activity.isDestroyed()) {
                JSObject result = new JSObject();
                result.put("supported", false);
                result.put("applied", false);
                result.put("protected", false);
                result.put("reason", "Activity closing");
                call.resolve(result);
                return;
            }

            boolean actualProtected = applyWindowFlagSecure(activity, enabled);
            JSObject result = buildStatusPayload(activity, actualProtected);
            result.put("applied", actualProtected == enabled);
            call.resolve(result);
        });
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            JSObject result = new JSObject();
            result.put("supported", false);
            result.put("protected", false);
            result.put("desiredProtected", desiredProtected);
            result.put("isScreenRecording", false);
            call.resolve(result);
            return;
        }

        activity.runOnUiThread(() -> {
            boolean actualProtected = isWindowFlagSecureActive(activity);
            call.resolve(buildStatusPayload(activity, actualProtected));
        });
    }

    @Override
    protected void handleOnStart() {
        super.handleOnStart();
        Activity activity = getActivity();
        if (activity != null && !activity.isFinishing() && !activity.isDestroyed()) {
            activity.runOnUiThread(() -> applyWindowFlagSecure(activity, desiredProtected));
            registerScreenCaptureDetection(activity);
            registerScreenRecordingDetection(activity);
            registerDisplayDetection();
        }
    }

    @Override
    protected void handleOnResume() {
        super.handleOnResume();
        Activity activity = getActivity();
        if (activity != null && !activity.isFinishing() && !activity.isDestroyed()) {
            activity.runOnUiThread(() -> applyWindowFlagSecure(activity, desiredProtected));
            refreshExternalDisplayState();
        }
    }

    @Override
    protected void handleOnStop() {
        // Note: Intentionally keep FLAG_SECURE applied across onPause/onStop when
        // desiredProtected is true so Android Recents / task-switcher snapshots hide sensitive UI.
        Activity activity = getActivity();
        if (activity != null) {
            unregisterScreenCaptureDetection(activity);
            unregisterScreenRecordingDetection(activity);
        }
        unregisterDisplayDetection();
        super.handleOnStop();
    }

    @Override
    protected void handleOnDestroy() {
        Activity activity = getActivity();
        if (activity != null) {
            unregisterScreenCaptureDetection(activity);
            unregisterScreenRecordingDetection(activity);
        }
        unregisterDisplayDetection();
        super.handleOnDestroy();
    }

    private boolean applyWindowFlagSecure(@NonNull Activity activity, boolean enabled) {
        Window window = activity.getWindow();
        if (window == null) {
            return false;
        }
        if (enabled) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        } else {
            window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
        }
        return isWindowFlagSecureActive(activity);
    }

    private boolean isWindowFlagSecureActive(@NonNull Activity activity) {
        Window window = activity.getWindow();
        if (window == null || window.getAttributes() == null) {
            return false;
        }
        return (window.getAttributes().flags & WindowManager.LayoutParams.FLAG_SECURE) != 0;
    }

    private JSObject buildStatusPayload(@NonNull Activity activity, boolean actualProtected) {
        JSObject payload = new JSObject();
        payload.put("supported", true);
        payload.put("platform", "android");
        payload.put("protected", actualProtected);
        payload.put("desiredProtected", desiredProtected);
        payload.put("isScreenRecording", isRecordingFromOsCallback || isUnsecurePresentationActive);
        payload.put("apiLevel", Build.VERSION.SDK_INT);
        payload.put("screenshotAttemptCallbackSupported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE);
        payload.put("screenRecordingCallbackSupported", Build.VERSION.SDK_INT >= Build.VERSION_CODES.VANILLA_ICE_CREAM);
        return payload;
    }

    private void registerScreenCaptureDetection(@NonNull Activity activity) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE || screenCaptureCallback != null) {
            return;
        }
        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.DETECT_SCREEN_CAPTURE)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }

        try {
            Activity.ScreenCaptureCallback callback = () -> {
                if (!desiredProtected) {
                    return;
                }
                JSObject data = new JSObject();
                data.put("route", currentRoute);
                data.put("protected", isWindowFlagSecureActive(activity));
                data.put("timestamp", System.currentTimeMillis());
                notifyListeners("screenshotAttempted", data);
            };
            activity.registerScreenCaptureCallback(activity.getMainExecutor(), callback);
            screenCaptureCallback = callback;
        } catch (Throwable ignored) {
            screenCaptureCallback = null;
        }
    }

    private void unregisterScreenCaptureDetection(@NonNull Activity activity) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE || screenCaptureCallback == null) {
            return;
        }
        try {
            activity.unregisterScreenCaptureCallback((Activity.ScreenCaptureCallback) screenCaptureCallback);
        } catch (Throwable ignored) {
            // Safe cleanup if activity is tearing down
        } finally {
            screenCaptureCallback = null;
        }
    }

    private void registerScreenRecordingDetection(@NonNull Activity activity) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM || screenRecordingCallback != null) {
            return;
        }
        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.DETECT_SCREEN_RECORDING)
                != PackageManager.PERMISSION_GRANTED) {
            return;
        }

        try {
            WindowManager windowManager = activity.getWindowManager();
            if (windowManager == null) {
                return;
            }
            Consumer<Integer> callback = state -> {
                boolean active = state != null && state == WindowManager.SCREEN_RECORDING_STATE_VISIBLE;
                if (isRecordingFromOsCallback != active) {
                    isRecordingFromOsCallback = active;
                    emitRecordingStateChanged();
                }
            };
            int initialState = windowManager.addScreenRecordingCallback(activity.getMainExecutor(), callback);
            screenRecordingCallback = callback;
            boolean initialActive = initialState == WindowManager.SCREEN_RECORDING_STATE_VISIBLE;
            if (isRecordingFromOsCallback != initialActive) {
                isRecordingFromOsCallback = initialActive;
                emitRecordingStateChanged();
            }
        } catch (Throwable ignored) {
            screenRecordingCallback = null;
        }
    }

    private void unregisterScreenRecordingDetection(@NonNull Activity activity) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.VANILLA_ICE_CREAM || screenRecordingCallback == null) {
            return;
        }
        try {
            WindowManager windowManager = activity.getWindowManager();
            if (windowManager != null) {
                windowManager.removeScreenRecordingCallback(screenRecordingCallback);
            }
        } catch (Throwable ignored) {
            // Safe cleanup
        } finally {
            screenRecordingCallback = null;
        }
    }

    private void registerDisplayDetection() {
        if (displayManager == null || displayListener != null) {
            return;
        }
        displayListener = new DisplayManager.DisplayListener() {
            @Override
            public void onDisplayAdded(int displayId) {
                refreshExternalDisplayState();
            }

            @Override
            public void onDisplayRemoved(int displayId) {
                refreshExternalDisplayState();
            }

            @Override
            public void onDisplayChanged(int displayId) {
                refreshExternalDisplayState();
            }
        };
        try {
            displayManager.registerDisplayListener(displayListener, null);
            refreshExternalDisplayState();
        } catch (Throwable ignored) {
            displayListener = null;
        }
    }

    private void unregisterDisplayDetection() {
        if (displayManager != null && displayListener != null) {
            try {
                displayManager.unregisterDisplayListener(displayListener);
            } catch (Throwable ignored) {
                // Safe cleanup
            } finally {
                displayListener = null;
            }
        }
    }

    private void refreshExternalDisplayState() {
        if (displayManager == null) {
            return;
        }
        boolean foundUnsecurePresentation = false;
        try {
            Display[] displays = displayManager.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION);
            if (displays != null) {
                for (Display display : displays) {
                    if (display != null && display.getDisplayId() != Display.DEFAULT_DISPLAY) {
                        boolean isSecure = (display.getFlags() & Display.FLAG_SECURE) != 0;
                        if (!isSecure) {
                            foundUnsecurePresentation = true;
                            break;
                        }
                    }
                }
            }
        } catch (Throwable ignored) {
            foundUnsecurePresentation = false;
        }

        if (isUnsecurePresentationActive != foundUnsecurePresentation) {
            isUnsecurePresentationActive = foundUnsecurePresentation;
            emitRecordingStateChanged();
        }
    }

    private void emitRecordingStateChanged() {
        JSObject data = new JSObject();
        data.put("isRecording", isRecordingFromOsCallback || isUnsecurePresentationActive);
        data.put("osRecordingActive", isRecordingFromOsCallback);
        data.put("unsecurePresentationActive", isUnsecurePresentationActive);
        data.put("route", currentRoute);
        data.put("timestamp", System.currentTimeMillis());
        notifyListeners("screenRecordingStateChanged", data);
    }
}
