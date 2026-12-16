import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor, registerPlugin } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { supabase } from '../lib/supabase';
import { useAuth } from '../context/AuthContext';
import { setGlobalNavigator, navigateToScreen } from '../services/pushNotificationService';
import {
    startScheduledNotificationWatcher,
    syncAndArmScheduledNotifications,
} from '../services/scheduledNotificationService';

const NotificationDeepLink = registerPlugin('NotificationDeepLink');

/**
 * Headless component mounted inside <BrowserRouter>
 * Connects React Router's navigate() with native push notifications and deep links.
 */
export default function NotificationNavigator() {
    const navigate = useNavigate();
    const { user } = useAuth();
    const userRef = useRef(user);

    useEffect(() => {
        userRef.current = user;
        syncAndArmScheduledNotifications(user).catch(() => {});
    }, [user]);

    useEffect(() => {
        const stopScheduler = startScheduledNotificationWatcher(() => userRef.current);
        return () => stopScheduler();
    }, []);

    useEffect(() => {
        // 1. Register global navigator for pushNotificationService & localNotificationService
        setGlobalNavigator((path, extraData) => {
            console.log('[NotificationNavigator] Executing navigation to:', path, extraData);
            if (!path) return;
            navigate(path, { state: extraData });
        });

        // 2. Check for any pending notification click navigation stored during cold app boot
        const checkPending = () => {
            try {
                const pendingNav = localStorage.getItem('xoffice_pending_nav') || sessionStorage.getItem('xoffice_pending_nav');
                if (pendingNav) {
                    localStorage.removeItem('xoffice_pending_nav');
                    sessionStorage.removeItem('xoffice_pending_nav');
                    const parsed = JSON.parse(pendingNav);
                    if (parsed?.screen && Date.now() - (parsed.time || 0) < 180000) {
                        console.log('[NotificationNavigator] Consuming pending nav to:', parsed.screen);
                        setTimeout(() => {
                            navigate(parsed.screen, { state: parsed.extraData });
                        }, 50);
                    }
                }
            } catch (e) {
                console.warn('[NotificationNavigator] Error checking pending nav:', e);
            }
        };

        checkPending();

        // 3. Native Android deep-link bridge (handles killed, background, and foreground intent taps)
        let deepLinkListenerHandle = null;
        let appUrlListenerHandle = null;

        const handleIncomingAppUrl = async (incomingUrl) => {
            if (!incomingUrl || typeof incomingUrl !== 'string') return;
            try {
                const parsedUrl = new URL(incomingUrl);
                if (parsedUrl.protocol === 'com.xpool.xoffice:') {
                    // Handle OAuth PKCE or implicit tokens from custom scheme redirect
                    const code = parsedUrl.searchParams.get('code');
                    if (code) {
                        await supabase.auth.exchangeCodeForSession(code).catch((err) => {
                            console.warn('[NotificationNavigator] OAuth code exchange note:', err);
                        });
                        navigate('/login', { replace: true });
                        return;
                    }
                    const hashParams = new URLSearchParams(String(parsedUrl.hash || '').replace(/^#/, ''));
                    const accessToken = hashParams.get('access_token');
                    const refreshToken = hashParams.get('refresh_token');
                    if (accessToken && refreshToken) {
                        await supabase.auth.setSession({
                            access_token: accessToken,
                            refresh_token: refreshToken,
                        }).catch((err) => {
                            console.warn('[NotificationNavigator] OAuth token session note:', err);
                        });
                        navigate('/login', { replace: true });
                        return;
                    }
                    if (parsedUrl.host === 'auth-callback') {
                        navigate('/login', { replace: true });
                        return;
                    }
                    const targetScreen = parsedUrl.searchParams.get('screen') || (parsedUrl.pathname && parsedUrl.pathname !== '/' ? parsedUrl.pathname : null);
                    if (targetScreen) {
                        navigateToScreen(targetScreen, {});
                    }
                }
            } catch (urlErr) {
                console.warn('[NotificationNavigator] Incoming URL parse note:', urlErr);
            }
        };

        const consumeNativeDeepLink = async () => {
            if (!Capacitor.isNativePlatform() || Capacitor.getPlatform() !== 'android') return;
            try {
                const res = await NotificationDeepLink.consumePendingDeepLink();
                if (res?.hasLink && res.screen) {
                    console.log('[NotificationNavigator] Consumed native deep link:', res.screen);
                    navigateToScreen(res.screen, res.extra || {});
                }
            } catch (err) {
                console.warn('[NotificationNavigator] Native deep-link consume note:', err);
            }
        };

        if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android') {
            consumeNativeDeepLink();
            CapacitorApp.getLaunchUrl()
                .then((launchRes) => {
                    if (launchRes?.url) handleIncomingAppUrl(launchRes.url);
                })
                .catch(() => {});
            CapacitorApp.addListener('appUrlOpen', (event) => {
                if (event?.url) handleIncomingAppUrl(event.url);
            })
                .then((handle) => {
                    appUrlListenerHandle = handle;
                })
                .catch((err) => {
                    console.warn('[NotificationNavigator] appUrlOpen listener note:', err);
                });
            NotificationDeepLink.addListener('deepLinkReceived', (payload) => {
                if (payload?.screen) {
                    console.log('[NotificationNavigator] Native deepLinkReceived:', payload.screen);
                    navigateToScreen(payload.screen, payload.extra || {});
                }
            })
                .then((handle) => {
                    deepLinkListenerHandle = handle;
                })
                .catch((err) => {
                    console.warn('[NotificationNavigator] Native listener attach note:', err);
                });
        }

        // 4. Listen for decoupled window navigation events
        const handleCustomNav = (event) => {
            const { screen, extraData } = event.detail || {};
            if (screen) {
                console.log('[NotificationNavigator] Window nav event triggered:', screen);
                navigate(screen, { state: extraData });
            }
        };

        const handleVisibilityResume = () => {
            if (document.visibilityState === 'visible') {
                consumeNativeDeepLink();
            }
        };

        window.addEventListener('xoffice:navigate', handleCustomNav);
        document.addEventListener('visibilitychange', handleVisibilityResume);
        return () => {
            window.removeEventListener('xoffice:navigate', handleCustomNav);
            document.removeEventListener('visibilitychange', handleVisibilityResume);
            if (deepLinkListenerHandle?.remove) {
                deepLinkListenerHandle.remove();
            }
            if (appUrlListenerHandle?.remove) {
                appUrlListenerHandle.remove();
            }
        };
    }, [navigate]);

    return null;
}
