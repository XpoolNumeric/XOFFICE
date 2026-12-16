package com.xpool.office;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

@CapacitorPlugin(name = "NotificationDeepLink")
public class NotificationDeepLinkPlugin extends Plugin {

    private static final String HANDLED_FLAG = "_xoffice_deeplink_handled";
    private static JSObject pendingPayload = null;
    private static NotificationDeepLinkPlugin activeInstance = null;

    @Override
    public void load() {
        super.load();
        activeInstance = this;

        // Also inspect launch intent if load() runs before or alongside captureIntent
        if (getActivity() != null && getActivity().getIntent() != null) {
            captureIntent(getActivity().getIntent());
        }
    }

    /**
     * Extracts deep link routing data from incoming FCM or LocalNotification intents.
     * Ensures background, killed (cold start), and foreground taps always preserve target screen.
     */
    public static synchronized void captureIntent(Intent intent) {
        if (intent == null) {
            return;
        }
        if (intent.getBooleanExtra(HANDLED_FLAG, false)) {
            return;
        }

        Bundle extras = intent.getExtras();
        if (extras == null || extras.isEmpty()) {
            return;
        }

        String screen = null;
        String channelId = null;
        JSObject extraObj = new JSObject();

        // 1. Check @capacitor/local-notifications payload ("LocalNotficationObject")
        String localNotifStr = extras.getString("LocalNotficationObject");
        if (localNotifStr != null && !localNotifStr.trim().isEmpty()) {
            try {
                JSONObject localObj = new JSONObject(localNotifStr);
                JSONObject localExtra = localObj.optJSONObject("extra");
                if (localExtra == null) {
                    localExtra = localObj.optJSONObject("data");
                }
                if (localExtra != null) {
                    extraObj = JSObject.fromJSONObject(localExtra);
                    screen = firstNonEmpty(
                        localExtra.optString("screen", ""),
                        localExtra.optString("targetScreen", "")
                    );
                    channelId = firstNonEmpty(
                        localExtra.optString("channelId", ""),
                        localExtra.optString("channel_id", "")
                    );
                }
                if ((screen == null || screen.isEmpty()) && localObj.has("screen")) {
                    screen = localObj.optString("screen", "");
                }
            } catch (Exception ignored) {
                // Continue checking flat bundle extras
            }
        }

        // 2. Check flat FCM Intent extras (set by Firebase Messaging on background/killed tap)
        for (String key : extras.keySet()) {
            Object val = extras.get(key);
            if (val != null && !key.equals("LocalNotficationObject") && !key.equals(HANDLED_FLAG)) {
                extraObj.put(key, val);
            }
        }

        if (screen == null || screen.isEmpty()) {
            screen = firstNonEmpty(
                extras.getString("screen"),
                extras.getString("targetScreen")
            );
        }

        // Support nested JSON string inside "data" extra if present
        if ((screen == null || screen.isEmpty()) && extras.containsKey("data")) {
            try {
                Object rawData = extras.get("data");
                if (rawData instanceof String) {
                    JSONObject nested = new JSONObject((String) rawData);
                    screen = firstNonEmpty(
                        nested.optString("screen", ""),
                        nested.optString("targetScreen", "")
                    );
                    if (channelId == null || channelId.isEmpty()) {
                        channelId = firstNonEmpty(
                            nested.optString("channelId", ""),
                            nested.optString("channel_id", "")
                        );
                    }
                }
            } catch (Exception ignored) {
                // Ignore malformed JSON
            }
        }

        if (channelId == null || channelId.isEmpty()) {
            channelId = firstNonEmpty(
                extras.getString("channelId"),
                extras.getString("channel_id")
            );
        }

        boolean isNotificationLaunch =
            (screen != null && !screen.isEmpty()) ||
            (channelId != null && !channelId.isEmpty()) ||
            extras.containsKey("google.message_id") ||
            (localNotifStr != null && !localNotifStr.isEmpty());

        if (!isNotificationLaunch) {
            return;
        }

        if (screen == null || screen.isEmpty()) {
            screen = (channelId != null && !channelId.isEmpty()) ? "/chat" : "/notifications";
        }

        intent.putExtra(HANDLED_FLAG, true);

        JSObject payload = new JSObject();
        payload.put("hasLink", true);
        payload.put("screen", screen);
        payload.put("extra", extraObj);

        pendingPayload = payload;

        if (activeInstance != null) {
            activeInstance.notifyListeners("deepLinkReceived", payload, true);
        }
    }

    @PluginMethod
    public void consumePendingDeepLink(PluginCall call) {
        JSObject result;
        synchronized (NotificationDeepLinkPlugin.class) {
            result = pendingPayload;
            pendingPayload = null;
        }
        if (result != null) {
            call.resolve(result);
        } else {
            JSObject empty = new JSObject();
            empty.put("hasLink", false);
            call.resolve(empty);
        }
    }

    private static String firstNonEmpty(String a, String b) {
        if (a != null && !a.trim().isEmpty() && !"null".equals(a.trim())) {
            return a.trim();
        }
        if (b != null && !b.trim().isEmpty() && !"null".equals(b.trim())) {
            return b.trim();
        }
        return null;
    }
}
