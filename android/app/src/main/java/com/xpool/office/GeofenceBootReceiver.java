package com.xpool.office;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

/**
 * Re-registers the campus geofence automatically after device reboot or app update
 * when an employee session and enabled geofence configuration are stored.
 */
public class GeofenceBootReceiver extends BroadcastReceiver {

    private static final String TAG = "XofficeGeofenceBoot";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || intent.getAction() == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            Log.i(TAG, "Restoring campus geofence after system event: " + action);
            GeofenceRegistrar.registerFromStore(context.getApplicationContext(), (success, state, err) ->
                    Log.i(TAG, "Boot re-registration status=" + state + " err=" + err)
            );
        }
    }
}
