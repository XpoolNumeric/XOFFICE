/**
 * Capacitor Native Bridge Initialization
 * Handles StatusBar, SplashScreen, and Android Back Button
 */

export async function initCapacitor() {
    // Only run inside a Capacitor native shell
    if (!window.Capacitor?.isNativePlatform()) {
        console.log('[Capacitor] Running in browser — skipping native init.');
        return;
    }

    try {
        // Status Bar Configuration (Matches active light/dark theme immediately on boot)
        const { StatusBar, Style } = await import('@capacitor/status-bar');
        const isDark = document.documentElement.classList.contains('dark');
        try {
            await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light });
        } catch {
            // StatusBar style unavailable
        }
        try {
            await StatusBar.setBackgroundColor({ color: isDark ? '#000000' : '#FEFBF3' });
        } catch {
            // StatusBar background color unavailable
        }
        try {
            await StatusBar.setOverlaysWebView({ overlay: false });
        } catch {
            // StatusBar overlay setting unavailable
        }
        console.log('[Capacitor] StatusBar configured.');
    } catch (e) {
        console.warn('[Capacitor] StatusBar plugin not available:', e);
    }

    try {
        // Splash Screen — hide after React has mounted
        const { SplashScreen } = await import('@capacitor/splash-screen');
        await SplashScreen.hide({ fadeOutDuration: 300 });
        console.log('[Capacitor] SplashScreen hidden.');
    } catch (e) {
        console.warn('[Capacitor] SplashScreen plugin not available:', e);
    }

    try {
        // Android Back Button Handler
        const { App } = await import('@capacitor/app');
        App.addListener('backButton', ({ canGoBack }) => {
            if (canGoBack) {
                window.history.back();
            } else {
                // If at root, minimize app instead of closing
                App.minimizeApp();
            }
        });
        console.log('[Capacitor] BackButton handler registered.');
    } catch (e) {
        console.warn('[Capacitor] App plugin not available:', e);
    }
}
