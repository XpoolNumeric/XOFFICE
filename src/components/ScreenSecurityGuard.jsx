import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { ShieldAlert, ShieldCheck, VideoOff, RefreshCw, AlertTriangle, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { getProtectedRouteRule } from '../config/screenSecurityConfig';
import {
    applyScreenProtection,
    getScreenSecurityStatus,
    subscribeScreenSecurityEvents,
} from '../services/screenSecurityService';
import './ScreenSecurityGuard.css';

/**
 * Headless + Overlay Security Guard mounted inside <BrowserRouter>.
 *
 * - Runs native screenshot/screen-recording restriction ONLY on native mobile app builds.
 * - Dynamically enforces Android FLAG_SECURE according to screenSecurityConfig.js.
 * - Never fakes protection status: displays a fallback warning if native confirmation fails.
 * - Shows a clear warning toast on Android 14+ screenshot attempts and a privacy shield
 *   overlay whenever Android 15+ screen recording or non-secure casting is active.
 */
const noop = () => {};

export default function ScreenSecurityGuard() {
    const location = useLocation();
    const { user } = useAuth() ?? {};
    const { warning = noop } = useToast() ?? {};

    const isNative = Capacitor.isNativePlatform();
    const activeRule = user ? getProtectedRouteRule(location.pathname) : null;
    const shouldProtect = Boolean(isNative && user && activeRule);

    const [nativeVerified, setNativeVerified] = useState(false);
    const [fallbackWarning, setFallbackWarning] = useState(null);
    const [dismissedFallbackPath, setDismissedFallbackPath] = useState(null);
    const [isRecordingActive, setIsRecordingActive] = useState(false);
    const [checkingStatus, setCheckingStatus] = useState(false);
    const [captureAlert, setCaptureAlert] = useState(null);

    // Keep latest route/policy context accessible to native event listeners
    const policyRef = useRef({
        shouldProtect: false,
        pathname: '/',
        label: '',
    });
    policyRef.current = {
        shouldProtect,
        pathname: location.pathname,
        label: activeRule?.label || 'Protected View',
    };

    // Show the informational "Protected Screen" security notice once per session
    const shownSessionNoticeRef = useRef(false);
    const captureAlertTimerRef = useRef(null);

    const userId = user?.id ?? null;

    // 1. Apply or clear native FLAG_SECURE immediately around route & auth transitions
    useLayoutEffect(() => {
        if (!isNative) {
            return;
        }

        let cancelled = false;
        const targetEnabled = Boolean(userId && activeRule);
        const routePath = location.pathname;
        const routeLabel = activeRule?.label || 'Protected Screen';

        const syncProtection = async () => {
            const res = await applyScreenProtection({
                enabled: targetEnabled,
                route: routePath,
            });

            if (cancelled) return;

            if (targetEnabled) {
                const confirmed = Boolean(res.supported && res.protected);
                setNativeVerified(confirmed);
                setIsRecordingActive(Boolean(res.isScreenRecording));

                if (confirmed) {
                    setFallbackWarning(null);
                    setDismissedFallbackPath(null);

                    if (!shownSessionNoticeRef.current) {
                        shownSessionNoticeRef.current = true;
                        warning(
                            `Screenshots and screen recordings are restricted on ${routeLabel} to protect corporate data.`,
                            'Protected Screen'
                        );
                    }
                } else {
                    const reasonText =
                        res.reason ||
                        'Native screen capture restriction is unavailable on this platform.';
                    setFallbackWarning(reasonText);
                    warning(
                        `Screen protection could not be verified on ${routeLabel}. Avoid capturing or sharing sensitive data.`,
                        'Security Notice'
                    );
                }
            } else {
                setNativeVerified(false);
                setFallbackWarning(null);
                setDismissedFallbackPath(null);
                setIsRecordingActive(false);
                setCaptureAlert(null);
            }
        };

        syncProtection();

        return () => {
            cancelled = true;
        };
    }, [isNative, userId, activeRule, location.pathname, warning]);

    // 2. Subscribe to native Android screenshot attempts, recording state, and app foregrounding
    useEffect(() => {
        if (!isNative) {
            return undefined;
        }

        let unsubscribeNative = () => {};
        let appStateHandle = null;
        let mounted = true;

        const setupListeners = async () => {
            unsubscribeNative = await subscribeScreenSecurityEvents({
                onScreenshotAttempt: () => {
                    if (!mounted || !policyRef.current.shouldProtect) return;
                    if (captureAlertTimerRef.current) {
                        clearTimeout(captureAlertTimerRef.current);
                    }
                    setCaptureAlert({
                        key: Date.now(),
                        label: policyRef.current.label,
                    });
                    captureAlertTimerRef.current = setTimeout(() => {
                        setCaptureAlert(null);
                    }, 3500);
                },
                onRecordingStateChange: (event) => {
                    if (!mounted) return;
                    const active = Boolean(event?.isRecording);
                    if (policyRef.current.shouldProtect) {
                        setIsRecordingActive(active);
                    } else {
                        setIsRecordingActive(false);
                    }
                },
            });

            try {
                appStateHandle = await CapacitorApp.addListener('appStateChange', async ({ isActive }) => {
                    if (!mounted || !isActive) return;

                    const { shouldProtect: protectNow, pathname } = policyRef.current;
                    const res = await applyScreenProtection({
                        enabled: protectNow,
                        route: pathname,
                    });

                    if (!mounted) return;

                    if (protectNow) {
                        const confirmed = Boolean(res.supported && res.protected);
                        setNativeVerified(confirmed);
                        setIsRecordingActive(Boolean(res.isScreenRecording));
                        if (!confirmed) {
                            setFallbackWarning(
                                res.reason || 'Native protection could not be re-verified after resume.'
                            );
                        } else {
                            setFallbackWarning(null);
                        }
                    } else {
                        setNativeVerified(false);
                        setIsRecordingActive(false);
                        setFallbackWarning(null);
                    }
                });
            } catch {
                // App plugin unavailable in this runtime
            }
        };

        setupListeners();

        return () => {
            mounted = false;
            if (captureAlertTimerRef.current) {
                clearTimeout(captureAlertTimerRef.current);
            }
            unsubscribeNative();
            if (appStateHandle && typeof appStateHandle.remove === 'function') {
                appStateHandle.remove().catch(() => {});
            }
        };
    }, [isNative]);

    // Reset session notice on logout so next login receives policy notice cleanly
    useEffect(() => {
        if (!user) {
            shownSessionNoticeRef.current = false;
        }
    }, [user]);

    const handleRecheckStatus = async () => {
        setCheckingStatus(true);
        try {
            const status = await getScreenSecurityStatus();
            if (policyRef.current.shouldProtect) {
                setIsRecordingActive(Boolean(status.isScreenRecording));
                setNativeVerified(Boolean(status.supported && status.protected));
            } else {
                setIsRecordingActive(false);
            }
        } finally {
            setCheckingStatus(false);
        }
    };

    if (!shouldProtect) {
        return null;
    }

    const showFallbackBanner =
        Boolean(fallbackWarning) && !nativeVerified && dismissedFallbackPath !== location.pathname;

    return (
        <>
            {/* Instant Zero-Delay Warning Pill when OS reports a screenshot attempt */}
            {captureAlert && (
                <div
                    key={captureAlert.key}
                    className="screen-security-capture-alert"
                    role="alert"
                    aria-live="assertive"
                >
                    <div className="screen-security-capture-icon">
                        <ShieldAlert size={18} />
                    </div>
                    <div className="screen-security-capture-text">
                        <strong>Screenshot Restricted</strong>
                        <span>
                            Capturing screenshots is blocked on {captureAlert.label} to protect corporate data.
                        </span>
                    </div>
                    <button
                        type="button"
                        className="screen-security-capture-close"
                        aria-label="Dismiss alert"
                        onClick={() => setCaptureAlert(null)}
                    >
                        <X size={15} />
                    </button>
                </div>
            )}

            {/* Truthful Fallback Warning if native protection could not be confirmed */}
            {showFallbackBanner && (
                <div className="screen-security-fallback-banner" role="alert">
                    <div className="screen-security-fallback-icon">
                        <AlertTriangle size={18} />
                    </div>
                    <div className="screen-security-fallback-text">
                        <strong>Screen Capture Protection Unverified</strong>
                        <span>{fallbackWarning}</span>
                    </div>
                    <button
                        type="button"
                        className="screen-security-fallback-close"
                        aria-label="Dismiss security notice"
                        onClick={() => setDismissedFallbackPath(location.pathname)}
                    >
                        <X size={16} />
                    </button>
                </div>
            )}

            {/* Full-screen privacy shield while screen recording or unsecure casting is active */}
            {isRecordingActive && (
                <div
                    className="screen-security-recording-overlay"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="screen-security-overlay-title"
                >
                    <div className="screen-security-overlay-card">
                        <div className="screen-security-overlay-badge">
                            <ShieldAlert size={14} />
                            <span>Xoffice Corporate Data Protection</span>
                        </div>

                        <div className="screen-security-overlay-icon">
                            <VideoOff size={32} />
                        </div>

                        <h2 id="screen-security-overlay-title" className="screen-security-overlay-title">
                            Screen Recording Restricted
                        </h2>

                        <p className="screen-security-overlay-desc">
                            Sensitive corporate information in <strong>{activeRule?.label}</strong> is hidden
                            while screen recording or external display casting is active.
                        </p>

                        <div className="screen-security-overlay-hint">
                            <ShieldCheck size={16} />
                            <span>
                                Stop your screen recorder or disconnect casting to restore access immediately.
                            </span>
                        </div>

                        <button
                            type="button"
                            className="screen-security-recheck-btn"
                            onClick={handleRecheckStatus}
                            disabled={checkingStatus}
                        >
                            <RefreshCw size={15} className={checkingStatus ? 'spin' : ''} />
                            <span>{checkingStatus ? 'Checking status...' : 'Re-check Screen Status'}</span>
                        </button>
                    </div>
                </div>
            )}
        </>
    );
}
