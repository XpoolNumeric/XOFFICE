import { Capacitor, registerPlugin } from '@capacitor/core';

const ScreenSecurityNative = registerPlugin('ScreenSecurity');

function isAndroidNative() {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

/**
 * Applies or clears native screenshot/screen-recording protection for the current screen.
 * Never fakes confirmation: returns the actual verified state from native Android.
 */
export async function applyScreenProtection({ enabled, route = '/' }) {
    const platform = Capacitor.getPlatform();

    if (!Capacitor.isNativePlatform()) {
        return {
            supported: false,
            platform,
            applied: false,
            protected: false,
            isScreenRecording: false,
            reason: 'Native app protection applies only on mobile devices.',
        };
    }

    if (platform === 'ios') {
        return {
            supported: false,
            platform: 'ios',
            applied: false,
            protected: false,
            isScreenRecording: false,
            reason: 'iOS does not support universal pre-capture screenshot prevention in WKWebView.',
        };
    }

    if (!isAndroidNative()) {
        return {
            supported: false,
            platform,
            applied: false,
            protected: false,
            isScreenRecording: false,
            reason: `Native screen protection is not supported on platform "${platform}".`,
        };
    }

    try {
        const res = await ScreenSecurityNative.setProtected({
            enabled: Boolean(enabled),
            route: String(route || '/'),
        });

        return {
            supported: Boolean(res?.supported),
            platform: 'android',
            applied: Boolean(res?.applied),
            protected: Boolean(res?.protected),
            isScreenRecording: Boolean(res?.isScreenRecording),
            apiLevel: res?.apiLevel ?? null,
            screenshotAttemptCallbackSupported: Boolean(res?.screenshotAttemptCallbackSupported),
            screenRecordingCallbackSupported: Boolean(res?.screenRecordingCallbackSupported),
            reason: res?.reason || null,
        };
    } catch (err) {
        return {
            supported: false,
            platform: 'android',
            applied: false,
            protected: false,
            isScreenRecording: false,
            reason: err?.message || 'Native ScreenSecurity bridge call failed.',
        };
    }
}

/**
 * Reads the verified native window FLAG_SECURE and screen recording status.
 */
export async function getScreenSecurityStatus() {
    if (!isAndroidNative()) {
        return {
            supported: false,
            platform: Capacitor.getPlatform(),
            protected: false,
            isScreenRecording: false,
        };
    }

    try {
        const res = await ScreenSecurityNative.getStatus();
        return {
            supported: Boolean(res?.supported),
            platform: 'android',
            protected: Boolean(res?.protected),
            isScreenRecording: Boolean(res?.isScreenRecording),
            apiLevel: res?.apiLevel ?? null,
        };
    } catch {
        return {
            supported: false,
            platform: 'android',
            protected: false,
            isScreenRecording: false,
        };
    }
}

/**
 * Subscribes to native Android screenshot attempt & screen recording state events.
 * Returns an async cleanup function.
 */
export async function subscribeScreenSecurityEvents({
    onScreenshotAttempt,
    onRecordingStateChange,
}) {
    if (!isAndroidNative()) {
        return () => {};
    }

    const handles = [];

    try {
        if (typeof onScreenshotAttempt === 'function') {
            const h1 = await ScreenSecurityNative.addListener('screenshotAttempted', onScreenshotAttempt);
            handles.push(h1);
        }
        if (typeof onRecordingStateChange === 'function') {
            const h2 = await ScreenSecurityNative.addListener('screenRecordingStateChanged', onRecordingStateChange);
            handles.push(h2);
        }
    } catch {
        // Bridge unavailable; fail safely without crashing UI
    }

    return async () => {
        for (const handle of handles) {
            try {
                await handle.remove();
            } catch {
                // Ignore listener cleanup errors during unmount
            }
        }
    };
}
