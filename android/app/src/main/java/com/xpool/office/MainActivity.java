package com.xpool.office;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(NativeFileOpenerPlugin.class);
        registerPlugin(NotificationDeepLinkPlugin.class);
        registerPlugin(CampusGeofencePlugin.class);
        registerPlugin(ScreenSecurityPlugin.class);
        registerPlugin(GoogleAuthPlugin.class);
        registerPlugin(SoftKeyboardPlugin.class);
        super.onCreate(savedInstanceState);
        createNotificationChannel();
        NotificationDeepLinkPlugin.captureIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        setIntent(intent);
        super.onNewIntent(intent);
        NotificationDeepLinkPlugin.captureIntent(intent);
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            String channelId = "xoffice_channel";
            CharSequence name = "Xoffice Updates";
            String description = "Company tasks, leaves, chat messages, and attendance alerts";
            int importance = NotificationManager.IMPORTANCE_HIGH;
            NotificationChannel channel = new NotificationChannel(channelId, name, importance);
            channel.setDescription(description);
            channel.enableLights(true);
            channel.setLightColor(Color.parseColor("#F59E0B"));
            channel.enableVibration(true);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);

            NotificationManager notificationManager = getSystemService(NotificationManager.class);
            if (notificationManager != null) {
                notificationManager.createNotificationChannel(channel);
            }
        }
    }
}
