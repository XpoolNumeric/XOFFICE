package com.xpool.office;

import android.app.Activity;
import android.content.Intent;

import androidx.activity.result.ActivityResult;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.gms.auth.api.signin.GoogleSignIn;
import com.google.android.gms.auth.api.signin.GoogleSignInAccount;
import com.google.android.gms.auth.api.signin.GoogleSignInClient;
import com.google.android.gms.auth.api.signin.GoogleSignInOptions;
import com.google.android.gms.auth.api.signin.GoogleSignInStatusCodes;
import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.common.api.CommonStatusCodes;
import com.google.android.gms.tasks.Task;

@CapacitorPlugin(name = "GoogleAuth")
public class GoogleAuthPlugin extends Plugin {

    private String resolveWebClientId(PluginCall call) {
        String passed = call != null ? call.getString("webClientId") : null;
        if (passed != null && !passed.trim().isEmpty()) {
            return passed.trim();
        }
        try {
            int resId = getContext().getResources().getIdentifier(
                "default_web_client_id",
                "string",
                getContext().getPackageName()
            );
            if (resId != 0) {
                String fromRes = getContext().getString(resId);
                if (fromRes != null && !fromRes.trim().isEmpty()) {
                    return fromRes.trim();
                }
            }
        } catch (Exception ignored) {
            // Fall through if resource lookup fails
        }
        return "";
    }

    @PluginMethod
    public void signIn(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable for Google Sign-In.", "ACTIVITY_UNAVAILABLE");
            return;
        }

        String webClientId = resolveWebClientId(call);
        if (webClientId.isEmpty()) {
            call.reject(
                "Google Web Client ID is missing. Update google-services.json and rebuild.",
                "MISSING_CLIENT_ID"
            );
            return;
        }

        GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)
            .requestIdToken(webClientId)
            .requestEmail()
            .requestProfile()
            .build();

        GoogleSignInClient client = GoogleSignIn.getClient(activity, gso);
        // Clear cached selection so account chooser opens cleanly when switching accounts
        client.signOut().addOnCompleteListener(activity, signOutTask -> {
            Intent signInIntent = client.getSignInIntent();
            startActivityForResult(call, signInIntent, "handleSignInResult");
        });
    }

    @ActivityCallback
    private void handleSignInResult(PluginCall call, ActivityResult result) {
        if (call == null) {
            return;
        }

        Intent data = result != null ? result.getData() : null;
        if (result == null || (result.getResultCode() == Activity.RESULT_CANCELED && data == null)) {
            call.reject("Google sign-in was cancelled.", "SIGN_IN_CANCELLED");
            return;
        }

        Task<GoogleSignInAccount> task = GoogleSignIn.getSignedInAccountFromIntent(data);
        try {
            GoogleSignInAccount account = task.getResult(ApiException.class);
            if (account == null) {
                call.reject("No Google account was returned.", "NO_ACCOUNT");
                return;
            }
            String idToken = account.getIdToken();
            if (idToken == null || idToken.trim().isEmpty()) {
                call.reject(
                    "Google ID token was empty. Verify Web Client ID & SHA fingerprints in Firebase.",
                    "MISSING_ID_TOKEN"
                );
                return;
            }

            JSObject res = new JSObject();
            res.put("idToken", idToken);
            res.put("email", account.getEmail() != null ? account.getEmail() : "");
            res.put("name", account.getDisplayName() != null ? account.getDisplayName() : "");
            res.put("photoUrl", account.getPhotoUrl() != null ? account.getPhotoUrl().toString() : "");
            call.resolve(res);
        } catch (ApiException e) {
            int code = e.getStatusCode();
            if (code == GoogleSignInStatusCodes.SIGN_IN_CANCELLED || code == CommonStatusCodes.CANCELED) {
                call.reject("Google sign-in was cancelled.", "SIGN_IN_CANCELLED");
            } else if (code == CommonStatusCodes.NETWORK_ERROR) {
                call.reject("Network error during Google Sign-In. Please check your internet connection.", "NETWORK_ERROR");
            } else if (code == CommonStatusCodes.DEVELOPER_ERROR) {
                call.reject(
                    "Google Sign-In SHA/Client configuration mismatch (Code 10). Check Firebase SHA fingerprints.",
                    "DEVELOPER_ERROR"
                );
            } else {
                call.reject("Google Sign-In failed (" + code + "): " + e.getMessage(), "GOOGLE_SIGN_IN_ERROR");
            }
        }
    }

    @PluginMethod
    public void signOut(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            JSObject res = new JSObject();
            res.put("signedOut", true);
            call.resolve(res);
            return;
        }
        GoogleSignInOptions gso = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN).build();
        GoogleSignInClient client = GoogleSignIn.getClient(activity, gso);
        client.signOut().addOnCompleteListener(activity, task -> {
            JSObject res = new JSObject();
            res.put("signedOut", true);
            call.resolve(res);
        });
    }
}
