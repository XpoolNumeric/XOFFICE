package com.xpool.office;

import android.content.Context;
import android.view.View;
import android.view.inputmethod.InputMethodManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "SoftKeyboard")
public class SoftKeyboardPlugin extends Plugin {

    @PluginMethod
    public void openKeyboard(PluginCall call) {
        if (getActivity() == null || getBridge() == null || getBridge().getWebView() == null) {
            call.resolve(new JSObject().put("opened", false));
            return;
        }

        getActivity().runOnUiThread(() -> {
            try {
                View webView = getBridge().getWebView();
                webView.requestFocus();
                InputMethodManager imm = (InputMethodManager) getActivity().getSystemService(Context.INPUT_METHOD_SERVICE);
                if (imm != null) {
                    imm.showSoftInput(webView, InputMethodManager.SHOW_IMPLICIT);
                }
                call.resolve(new JSObject().put("opened", true));
            } catch (Exception e) {
                call.resolve(new JSObject().put("opened", false));
            }
        });
    }
}
