// Centralized offline, DNS-failure & Realtime reconnect circuit breaker
// Prevents WebSocket & fetch retry loops from flooding Chrome DevTools / Android logs
// when offline, changing networks, or temporarily unable to reach Supabase.

const OFFLINE_BACKOFF_MS = [20000, 60000, 180000];
const MAX_AUTO_RECOVERY_PROBES = 3;
const NETWORK_RECOVERED_EVENT = 'xoffice:network-recovered';
const REALTIME_RECONNECT_DELAYS_MS = [5000, 15000, 30000, 60000, 120000];

const networkState = {
    consecutiveFailures: 0,
    lastFailureAt: 0,
    cooldownUntil: 0,
    loggedOutageNotice: false,
    onlineStabilizeTimer: null,
    recoveryTimer: null,
    realtimeClients: new Set(),
};

export function isBrowserOffline() {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
}

export function isNetworkError(err) {
    if (isBrowserOffline()) return true;
    if (!err) return false;
    const raw =
        typeof err === 'string'
            ? err
            : `${err.message || ''} ${err.details || ''} ${err.name || ''} ${err.statusText || ''}`;
    return /failed to fetch|networkerror|load failed|network request failed|err_name_not_resolved|err_network_changed|err_internet_disconnected|network unavailable|offline paused|the internet connection appears to be offline|websocket/i.test(
        raw
    );
}

export function logUnexpectedError(contextLabel, err) {
    if (isNetworkError(err)) return;
    console.error(contextLabel, err);
}

export function logUnexpectedWarn(contextLabel, err) {
    if (isNetworkError(err)) return;
    console.warn(contextLabel, err);
}

export function isNetworkPaused() {
    if (isBrowserOffline()) return true;
    return Date.now() < networkState.cooldownUntil;
}

export function getRealtimeReconnectDelay(tries) {
    const idx = Math.min(Math.max(0, (tries || 1) - 1), REALTIME_RECONNECT_DELAYS_MS.length - 1);
    return REALTIME_RECONNECT_DELAYS_MS[idx];
}

function pauseRegisteredRealtimeClients() {
    networkState.realtimeClients.forEach((rt) => {
        try {
            rt?.reconnectTimer?.reset?.();
            rt.channels?.forEach((ch) => {
                ch?.rejoinTimer?.reset?.();
            });
            rt._xofficePendingConnect = true;
        } catch {
            // ignore cleanup issues
        }
    });
}

function wakeRegisteredRealtimeClients() {
    if (isNetworkPaused()) return;
    networkState.realtimeClients.forEach((rt) => {
        try {
            if (!rt) return;
            const hasChannels = Array.isArray(rt.channels) && rt.channels.length > 0;
            if ((hasChannels || rt._xofficePendingConnect) && !rt.isConnected?.() && !rt.isConnecting?.()) {
                rt._xofficePendingConnect = false;
                rt.connect?.();
            }
        } catch {
            // ignore reconnect trigger errors
        }
    });
}

export function markNetworkFailure() {
    const now = Date.now();
    // Collapse simultaneous request failures from the same outage burst into one backoff step
    if (now < networkState.cooldownUntil && now - networkState.lastFailureAt < 5000) {
        pauseRegisteredRealtimeClients();
        return;
    }

    networkState.lastFailureAt = now;
    networkState.consecutiveFailures += 1;
    const idx = Math.min(networkState.consecutiveFailures - 1, OFFLINE_BACKOFF_MS.length - 1);
    const delayMs = OFFLINE_BACKOFF_MS[idx];
    networkState.cooldownUntil = now + delayMs;
    pauseRegisteredRealtimeClients();

    if (!networkState.loggedOutageNotice) {
        networkState.loggedOutageNotice = true;
        console.info('[Network] Offline or backend unreachable — background retries paused until connectivity resumes.');
    }

    // Schedule up to MAX_AUTO_RECOVERY_PROBES quiet retries when browser stays online;
    // after that, wait cleanly for browser 'online' event or explicit user action.
    if (
        typeof window !== 'undefined' &&
        !isBrowserOffline() &&
        !networkState.recoveryTimer &&
        networkState.consecutiveFailures <= MAX_AUTO_RECOVERY_PROBES
    ) {
        networkState.recoveryTimer = window.setTimeout(() => {
            networkState.recoveryTimer = null;
            if (!isBrowserOffline() && Date.now() >= networkState.cooldownUntil) {
                wakeRegisteredRealtimeClients();
                window.dispatchEvent(new CustomEvent(NETWORK_RECOVERED_EVENT));
            }
        }, delayMs + 250);
    }
}

export function markNetworkHealthy() {
    const wasPaused = networkState.consecutiveFailures > 0 || networkState.cooldownUntil > 0;
    networkState.consecutiveFailures = 0;
    networkState.lastFailureAt = 0;
    networkState.cooldownUntil = 0;
    networkState.loggedOutageNotice = false;
    if (networkState.recoveryTimer) {
        clearTimeout(networkState.recoveryTimer);
        networkState.recoveryTimer = null;
    }

    if (wasPaused) {
        wakeRegisteredRealtimeClients();
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent(NETWORK_RECOVERED_EVENT));
        }
    }
}

export function onNetworkRecovered(handler) {
    if (typeof window === 'undefined' || typeof handler !== 'function') return () => {};
    window.addEventListener(NETWORK_RECOVERED_EVENT, handler);
    return () => window.removeEventListener(NETWORK_RECOVERED_EVENT, handler);
}

/**
 * Guarded fetch transport passed to createClient(..., { global: { fetch } }).
 * Stops background GET / token-refresh loops from generating repeated net::ERR_NAME_NOT_RESOLVED errors
 * during offline outages while letting explicit interactive writes try when the browser claims online.
 */
export async function guardedSupabaseFetch(input, init = {}) {
    if (isBrowserOffline()) {
        markNetworkFailure();
        throw new TypeError('Failed to fetch (offline)');
    }

    const method = String(init?.method || (typeof input === 'object' && input?.method) || 'GET').toUpperCase();
    const urlStr = typeof input === 'string' ? input : input?.url || '';
    const isEdgeFunctionCall = urlStr.includes('/functions/v1/');
    const isInteractiveWrite = method !== 'GET' && method !== 'HEAD';
    const isInteractivePasswordAuth = urlStr.includes('/auth/v1/token') && !String(init?.body || '').includes('refresh_token');

    if (isNetworkPaused() && !isInteractiveWrite && !isInteractivePasswordAuth && !isEdgeFunctionCall) {
        throw new TypeError('Failed to fetch (offline paused)');
    }

    const nativeFetch = globalThis.fetch.bind(globalThis);
    try {
        const res = await nativeFetch(input, init);
        markNetworkHealthy();
        return res;
    } catch (err) {
        // An undeployed Edge Function fails CORS preflight (TypeError: Failed to fetch)
        // even when REST/Auth/Realtime are healthy; never pause global sync for it.
        if (isNetworkError(err) && (!isEdgeFunctionCall || isBrowserOffline())) {
            markNetworkFailure();
        }
        throw err;
    }
}

/**
 * Wraps Supabase RealtimeClient to avoid flooding Chrome console with repeated WebSocket failures
 * while offline or unreachable, while restoring subscriptions smoothly once online.
 */
export function bindRealtimeClientGuard(realtime) {
    if (!realtime || realtime._xofficeGuarded) return;
    realtime._xofficeGuarded = true;
    networkState.realtimeClients.add(realtime);

    const originalConnect = realtime.connect.bind(realtime);
    let handshakeOpened = false;

    realtime.connect = () => {
        if (
            realtime.isConnecting?.() ||
            realtime.isDisconnecting?.() ||
            (realtime.conn !== null && realtime.isConnected?.())
        ) {
            return;
        }
        if (isNetworkPaused()) {
            realtime._xofficePendingConnect = true;
            realtime.reconnectTimer?.reset?.();
            return;
        }
        handshakeOpened = false;
        realtime._xofficePendingConnect = false;
        return originalConnect();
    };

    try {
        realtime.stateChangeCallbacks?.open?.push(() => {
            handshakeOpened = true;
            markNetworkHealthy();
            // Immediately rejoin any channels that errored while offline
            realtime.channels?.forEach((ch) => {
                if (ch && !ch._isJoined?.() && !ch._isJoining?.() && !ch._isLeaving?.()) {
                    ch.rejoinTimer?.reset?.();
                    ch._rejoin?.();
                }
            });
        });
        realtime.stateChangeCallbacks?.error?.push(() => {
            if (!handshakeOpened) {
                markNetworkFailure();
            }
        });
        realtime.stateChangeCallbacks?.close?.push(() => {
            if (!handshakeOpened && !realtime._wasManualDisconnect) {
                markNetworkFailure();
            }
        });
    } catch {
        // ignore if internal callbacks shape changes
    }
}

// Global browser connectivity listeners (installed once per window lifecycle)
if (typeof window !== 'undefined' && !window.__xofficeNetworkGuardInstalled) {
    window.__xofficeNetworkGuardInstalled = true;

    window.addEventListener('offline', () => {
        if (networkState.onlineStabilizeTimer) {
            clearTimeout(networkState.onlineStabilizeTimer);
            networkState.onlineStabilizeTimer = null;
        }
        markNetworkFailure();
    });

    window.addEventListener('online', () => {
        // Wait 1200ms after online event so transient ERR_NETWORK_CHANGED settles before reconnecting
        if (networkState.onlineStabilizeTimer) {
            clearTimeout(networkState.onlineStabilizeTimer);
        }
        networkState.onlineStabilizeTimer = window.setTimeout(() => {
            networkState.onlineStabilizeTimer = null;
            if (!isBrowserOffline()) {
                networkState.consecutiveFailures = 0;
                networkState.cooldownUntil = 0;
                networkState.loggedOutageNotice = false;
                wakeRegisteredRealtimeClients();
                window.dispatchEvent(new CustomEvent(NETWORK_RECOVERED_EVENT));
            }
        }, 1200);
    });
}
