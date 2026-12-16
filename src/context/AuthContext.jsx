import { useContext, useState, useEffect, useCallback, useRef } from 'react';
import { getSharedContext } from './contextRegistry';
import { supabase } from '../lib/supabase';
import { isNetworkPaused, logUnexpectedError, logUnexpectedWarn, onNetworkRecovered } from '../utils/networkGuard';
import { parsePermissionsFromRecord, extractCleanPhone } from '../services/permissionService';
import {
    EMPLOYEE_SAFE_COLUMNS,
    getPreferredEmployeeSelectColumns,
    isMissingEmployeeColumnError,
    markExtendedEmployeeColumnsUnavailable,
} from '../services/employeeDirectoryService';
import { clearAllCache } from '../utils/queryCache';
import { ensurePushDeviceSynced, initPushNotifications, unregisterPushNotifications } from '../services/pushNotificationService';
import { syncEmployeeGeofence, unregisterEmployeeGeofence } from '../services/geofenceService';
import {
    isGoogleAuthSession,
    signOutGoogleNative,
    startGoogleSignIn,
    verifyAndLinkGoogleEmployee,
} from '../services/googleAuthService';

const DEFAULT_AUTH_CONTEXT = {
    user: null,
    loading: true,
    authError: '',
    clearAuthError: () => {},
    login: async () => ({ success: false, error: 'Authentication initializing' }),
    loginWithGoogle: async () => ({ success: false, error: 'Authentication initializing' }),
    logout: async () => {},
    updateUser: () => {},
};

const AuthContext = getSharedContext('AuthContext', DEFAULT_AUTH_CONTEXT);

export const AuthProvider = ({ children }) => {
    const [user, setUser] = useState(null);
    const [loading, setLoading] = useState(true);
    const [authError, setAuthError] = useState('');
    const lastProfileSyncAtRef = useRef(0);
    const profileSyncPromiseRef = useRef(null);

    const clearAuthError = useCallback(() => setAuthError(''), []);

    const buildUserProfile = useCallback((emp) => {
        const perms = parsePermissionsFromRecord(emp);
        const dbCleanPhone = extractCleanPhone(emp.phone || emp.phone_number);
        const storedLocalPhone = extractCleanPhone(localStorage.getItem(`user_profile_phone_${emp.id}`));
        const userPhone = dbCleanPhone || storedLocalPhone || '';
        if (userPhone && emp.id) {
            localStorage.setItem(`user_profile_phone_${emp.id}`, userPhone);
        }
        return {
            id: emp.id,
            employee_id: emp.employee_id,
            name: emp.name,
            job_role: emp.job_role,
            role: emp.role,
            email: emp.email,
            avatar_url: emp.avatar_url,
            phone: userPhone,
            phone_number: userPhone,
            raw_phone: emp.phone || emp.phone_number || '',
            address: emp.address || emp.office_location,
            office_location: emp.office_location || emp.address,
            skills: emp.skills,
            dashboard_access: perms.dashboard_access,
            wfh_enabled: perms.wfh_enabled,
        };
    }, []);

    const activateAuthenticatedEmployee = useCallback(
        (emp) => {
            const userData = buildUserProfile(emp);
            setAuthError('');
            setUser(userData);
            localStorage.setItem('employee_user', JSON.stringify(userData));
            initPushNotifications(userData);
            syncEmployeeGeofence(userData).catch((geoErr) =>
                console.warn('Geofence login sync note:', geoErr)
            );
            return userData;
        },
        [buildUserProfile]
    );

    // Fetch fresh user profile & permissions from Supabase (safe columns, offline-aware & deduplicated)
    const refreshUserProfile = useCallback(async (currentParsed, { force = false } = {}) => {
        if (!currentParsed?.id && !currentParsed?.employee_id) return;
        if (isNetworkPaused()) return;
        const nowTs = Date.now();
        if (!force && nowTs - lastProfileSyncAtRef.current < 25000) return;
        if (profileSyncPromiseRef.current) return profileSyncPromiseRef.current;

        const runSync = (async () => {
            try {
                lastProfileSyncAtRef.current = Date.now();
                const buildQuery = (cols) => (
                    currentParsed.id
                        ? supabase.from('employees').select(cols).eq('id', currentParsed.id).maybeSingle()
                        : supabase.from('employees').select(cols).ilike('employee_id', currentParsed.employee_id).maybeSingle()
                );

                const preferredCols = getPreferredEmployeeSelectColumns();
                let { data, error } = await buildQuery(preferredCols);
                if (error && preferredCols !== EMPLOYEE_SAFE_COLUMNS && isMissingEmployeeColumnError(error)) {
                    markExtendedEmployeeColumnsUnavailable();
                    const fallback = await buildQuery(EMPLOYEE_SAFE_COLUMNS);
                    data = fallback.data;
                    error = fallback.error;
                }
                if (data && !error) {
                    const perms = parsePermissionsFromRecord(data);
                    const dbCleanPhone = extractCleanPhone(data.phone || data.phone_number);
                    const storedLocalPhone = extractCleanPhone(localStorage.getItem(`user_profile_phone_${data.id}`));
                    const userPhone = dbCleanPhone || storedLocalPhone || extractCleanPhone(currentParsed.phone) || '';

                    if (userPhone && data.id) {
                        localStorage.setItem(`user_profile_phone_${data.id}`, userPhone);
                    }

                    const updated = {
                        ...currentParsed,
                        ...data,
                        phone: userPhone,
                        phone_number: userPhone,
                        raw_phone: data.phone || data.phone_number || currentParsed.raw_phone || '',
                        dashboard_access: perms.dashboard_access,
                        wfh_enabled: perms.wfh_enabled
                    };
                    const prevStr = JSON.stringify(currentParsed);
                    const newStr = JSON.stringify(updated);
                    if (prevStr !== newStr) {
                        setUser(updated);
                        localStorage.setItem('employee_user', newStr);
                    }
                    ensurePushDeviceSynced(updated).catch(() => {});
                }
            } catch (err) {
                logUnexpectedWarn('Background user sync note:', err);
            } finally {
                profileSyncPromiseRef.current = null;
            }
        })();

        profileSyncPromiseRef.current = runSync;
        return runSync;
    }, []);

    useEffect(() => {
        let authSubscription = null;

        const resolveSessionEmployee = async (sessionUser) => {
            if (!sessionUser?.id) return null;

            if (isGoogleAuthSession(sessionUser)) {
                return await verifyAndLinkGoogleEmployee(sessionUser);
            }

            // Standard password / deterministic auth_user_id lookup (also supports google_auth_user_id)
            let { data: emp, error: empErr } = await supabase
                .from('employees')
                .select('*')
                .eq('auth_user_id', sessionUser.id)
                .maybeSingle();

            if (!emp && !empErr) {
                const googleMatch = await supabase
                    .from('employees')
                    .select('*')
                    .eq('google_auth_user_id', sessionUser.id)
                    .maybeSingle();
                emp = googleMatch.data;
                empErr = googleMatch.error;
            }

            if (empErr) throw empErr;
            return emp || null;
        };

        const initUser = async () => {
            try {
                // Surface any OAuth URL error cleanly if Google/Supabase returned ?error_description=... or #error_description=...
                if (typeof window !== 'undefined') {
                    const searchParams = new URLSearchParams(window.location.search);
                    const hashRaw = window.location.hash ? window.location.hash.replace(/^#/, '') : '';
                    const hashParams = new URLSearchParams(hashRaw);
                    const urlErr =
                        searchParams.get('error_description') ||
                        searchParams.get('error') ||
                        hashParams.get('error_description') ||
                        hashParams.get('error');
                    if (urlErr) {
                        setAuthError(String(urlErr).replace(/\+/g, ' '));
                        window.history.replaceState({}, document.title, window.location.pathname);
                    }
                }

                const { data: { session } } = await supabase.auth.getSession();
                const storedUser = localStorage.getItem('employee_user');
                let parsedUser = storedUser ? JSON.parse(storedUser) : null;

                if (session?.user) {
                    if (!isNetworkPaused() || !parsedUser?.id) {
                        try {
                            const emp = await resolveSessionEmployee(session.user);
                            if (emp) {
                                parsedUser = activateAuthenticatedEmployee(emp);
                                setLoading(false);
                                return;
                            }
                        } catch (syncErr) {
                            logUnexpectedWarn('Session employee verification note:', syncErr);
                            if (!parsedUser?.id) {
                                setAuthError(syncErr?.message || 'Access denied for this Google account.');
                                clearAllCache();
                                setUser(null);
                                localStorage.removeItem('employee_user');
                                setLoading(false);
                                return;
                            }
                        }
                    }
                }

                if (parsedUser) {
                    setUser(parsedUser);
                    initPushNotifications(parsedUser);
                    if (!isNetworkPaused()) {
                        syncEmployeeGeofence(parsedUser).catch((geoErr) =>
                            logUnexpectedWarn('Geofence startup sync note:', geoErr)
                        );
                        await refreshUserProfile(parsedUser, { force: true });
                    }
                }
            } catch (err) {
                logUnexpectedError('Auth init error:', err);
            } finally {
                setLoading(false);
            }
        };

        initUser();

        // Listen for Supabase Auth state changes (Google OAuth redirect completion, token refresh, sign out)
        // Defer async Supabase DB/Auth operations outside GoTrue's synchronous callback lock
        try {
            const { data } = supabase.auth.onAuthStateChange((event, session) => {
                if (event === 'SIGNED_OUT') {
                    setUser(null);
                    localStorage.removeItem('employee_user');
                } else if (event === 'SIGNED_IN' && session?.user) {
                    setTimeout(async () => {
                        if (isGoogleAuthSession(session.user)) {
                            try {
                                const emp = await verifyAndLinkGoogleEmployee(session.user);
                                if (emp) {
                                    activateAuthenticatedEmployee(emp);
                                }
                            } catch (verifyErr) {
                                setAuthError(verifyErr?.message || 'Google email is not authorized for Xoffice.');
                                clearAllCache();
                                setUser(null);
                                localStorage.removeItem('employee_user');
                            }
                        } else {
                            const stored = localStorage.getItem('employee_user');
                            if (stored) {
                                try {
                                    refreshUserProfile(JSON.parse(stored));
                                } catch {
                                    // ignore
                                }
                            }
                        }
                    }, 0);
                }
            });
            authSubscription = data?.subscription;
        } catch (subErr) {
            console.warn('Auth listener registration note:', subErr);
        }

        const handleFocus = () => {
            if (typeof document !== 'undefined' && document.hidden) return;
            if (isNetworkPaused()) return;
            const stored = localStorage.getItem('employee_user');
            if (stored) {
                try {
                    refreshUserProfile(JSON.parse(stored));
                } catch {
                    // ignore
                }
            }
        };

        const handleRecoveredSync = () => {
            const stored = localStorage.getItem('employee_user');
            if (!stored) return;
            try {
                refreshUserProfile(JSON.parse(stored), { force: true });
            } catch {
                // ignore
            }
        };

        window.addEventListener('focus', handleFocus);
        document.addEventListener('visibilitychange', handleFocus);
        const unsubRecover = onNetworkRecovered(handleRecoveredSync);
        const pollInterval = setInterval(handleFocus, 60000);

        return () => {
            window.removeEventListener('focus', handleFocus);
            document.removeEventListener('visibilitychange', handleFocus);
            unsubRecover();
            clearInterval(pollInterval);
            if (authSubscription) authSubscription.unsubscribe();
        };
    }, [activateAuthenticatedEmployee, refreshUserProfile]);

    const login = async (employeeId, password) => {
        try {
            setAuthError('');
            console.log('🔍 Initiating login verification for Employee ID:', employeeId);
            const cleanEmployeeId = String(employeeId || '').trim();
            if (!cleanEmployeeId || !password) {
                return { success: false, error: 'Invalid Data' };
            }

            let { data: emp, error: empError } = await supabase
                .from('employees')
                .select('*')
                .eq('employee_id', cleanEmployeeId)
                .maybeSingle();

            if (!emp && !empError) {
                const { data: upperEmp } = await supabase
                    .from('employees')
                    .select('*')
                    .eq('employee_id', cleanEmployeeId.toUpperCase())
                    .maybeSingle();
                emp = upperEmp;
            }

            if (empError || !emp) {
                if (empError) console.error('❌ Login lookup error:', empError.message);
                return { success: false, error: 'Invalid Data' };
            }

            let verifiedViaGoTrue = false;
            if (emp.auth_user_id) {
                const sanitizedId = (emp.employee_id || cleanEmployeeId)
                    .toLowerCase()
                    .replace(/@/g, '.at.')
                    .replace(/[^a-zA-Z0-9._-]/g, '_');
                const deterministicEmail = `${sanitizedId}@xoffice.internal`;
                const targetEmail = emp.auth_email || deterministicEmail;
                const { data: authData, error: authErrorResponse } = await supabase.auth.signInWithPassword({
                    email: targetEmail,
                    password
                });
                if (authData?.user && !authErrorResponse) {
                    verifiedViaGoTrue = true;
                }
            }

            if (!verifiedViaGoTrue) {
                if (emp.password !== password) {
                    return { success: false, error: 'Invalid Data' };
                }
            }

            const userData = activateAuthenticatedEmployee(emp);
            console.log('✅ Login verified successfully:', userData.name);
            return { success: true, user: userData };
        } catch (err) {
            console.error('❌ Login Error:', err?.message || err);
            return { success: false, error: 'Invalid Data' };
        }
    };

    const loginWithGoogle = async () => {
        try {
            setAuthError('');
            const res = await startGoogleSignIn();
            if (res?.mode === 'native' && res?.employee) {
                const userData = activateAuthenticatedEmployee(res.employee);
                return { success: true, mode: 'native', user: userData };
            }
            return { success: true, mode: 'oauth_redirect' };
        } catch (err) {
            const msg = err?.message || 'Google Sign-In failed.';
            setAuthError(msg);
            return { success: false, error: msg };
        }
    };

    const logout = async () => {
        try {
            await unregisterPushNotifications(user);
            unregisterEmployeeGeofence();
            await signOutGoogleNative();
            await supabase.auth.signOut();
        } catch (signOutErr) {
            console.warn('Sign out note:', signOutErr);
        }
        clearAllCache();
        setAuthError('');
        setUser(null);
        localStorage.removeItem('employee_user');
    };

    const updateUser = (updatedFields) => {
        setUser(prev => {
            const updatedUser = { ...prev, ...updatedFields };
            localStorage.setItem('employee_user', JSON.stringify(updatedUser));
            return updatedUser;
        });
    };

    return (
        <AuthContext.Provider
            value={{
                user,
                login,
                loginWithGoogle,
                authError,
                clearAuthError,
                logout,
                updateUser,
                loading,
            }}
        >
            {children}
        </AuthContext.Provider>
    );
};

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext) ?? DEFAULT_AUTH_CONTEXT;
