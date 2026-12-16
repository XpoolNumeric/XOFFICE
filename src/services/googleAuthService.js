import { Capacitor, registerPlugin } from '@capacitor/core';
import { supabase } from '../lib/supabase';

const GoogleAuthPlugin = registerPlugin('GoogleAuth');

export const DEFAULT_GOOGLE_WEB_CLIENT_ID =
    '194457579788-fqdq2qamvkrglqo27p74trn24hk816j5.apps.googleusercontent.com';

export function getGoogleWebClientId() {
    const envId =
        typeof import.meta !== 'undefined' &&
        import.meta.env &&
        import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID
            ? String(import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID).trim()
            : '';
    return envId || DEFAULT_GOOGLE_WEB_CLIENT_ID;
}

export function normalizeEmail(email) {
    return String(email || '').trim().toLowerCase();
}

export function isValidEmailFormat(email) {
    const normalized = normalizeEmail(email);
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized);
}

/**
 * Parse comma-separated domain allowlist (e.g. "xpool.in,xpool.ai").
 * When empty, authorization relies strictly on Admin-registered `employees.email`.
 */
export function parseAllowedGoogleDomains(rawValue = null) {
    const raw =
        rawValue !== null
            ? rawValue
            : typeof import.meta !== 'undefined' && import.meta.env?.VITE_ALLOWED_GOOGLE_DOMAINS
              ? import.meta.env.VITE_ALLOWED_GOOGLE_DOMAINS
              : '';
    if (!raw) return [];
    return String(raw)
        .split(',')
        .map((d) => d.trim().toLowerCase().replace(/^@+/, ''))
        .filter(Boolean);
}

/**
 * Validate whether an email satisfies optional domain rules and matches
 * a registered employee record in `public.employees`.
 */
export function validateEmployeeGoogleEmail(email, employeeRecord = null, allowedDomains = null) {
    const normalizedEmail = normalizeEmail(email);
    if (!normalizedEmail || !isValidEmailFormat(normalizedEmail)) {
        return {
            valid: false,
            error: 'A verified Google email address is required to sign in.',
        };
    }

    const domainList = Array.isArray(allowedDomains)
        ? allowedDomains
        : parseAllowedGoogleDomains();

    if (domainList.length > 0) {
        const domain = normalizedEmail.split('@')[1] || '';
        if (!domainList.includes(domain)) {
            return {
                valid: false,
                error: `Access denied: Only authorized domain emails (${domainList.map((d) => `@${d}`).join(', ')}) are permitted.`,
            };
        }
    }

    if (!employeeRecord || !employeeRecord.id) {
        return {
            valid: false,
            error: `Access denied. ${normalizedEmail} is not registered as an Xoffice employee. Ask your Admin to add your email.`,
        };
    }

    const registeredEmail = normalizeEmail(employeeRecord.email);
    if (!registeredEmail || registeredEmail !== normalizedEmail) {
        return {
            valid: false,
            error: `Access denied. ${normalizedEmail} does not match an active employee email registered by Admin.`,
        };
    }

    return { valid: true, email: normalizedEmail, employee: employeeRecord };
}

/**
 * Determine whether a Supabase auth user session originated from Google OAuth.
 */
export function isGoogleAuthSession(sessionUser) {
    if (!sessionUser) return false;
    const provider = String(sessionUser.app_metadata?.provider || '').toLowerCase();
    if (provider === 'google') return true;
    const providers = Array.isArray(sessionUser.app_metadata?.providers)
        ? sessionUser.app_metadata.providers.map((p) => String(p).toLowerCase())
        : [];
    if (providers.includes('google')) return true;
    const identities = Array.isArray(sessionUser.identities) ? sessionUser.identities : [];
    return identities.some((id) => String(id?.provider || '').toLowerCase() === 'google');
}

export async function signOutGoogleNative() {
    if (!Capacitor.isNativePlatform()) return;
    try {
        await GoogleAuthPlugin.signOut();
    } catch {
        // Safe non-blocking cleanup on web or uninitialized state
    }
}

function isMissingGoogleVerifyRpc(err) {
    if (!err) return false;
    const msg = `${err.message || ''} ${err.details || ''} ${err.hint || ''}`.toLowerCase();
    return (
        err.code === 'PGRST202' ||
        err.code === '42883' ||
        msg.includes('rpc_verify_and_link_google_employee') && msg.includes('could not find')
    );
}

const inFlightGoogleVerifications = new Map();

/**
 * Verify that an authenticated Google session belongs to an employee email
 * registered by an Administrator in `public.employees`. Rejects & signs out
 * unauthorized emails immediately.
 */
export async function verifyAndLinkGoogleEmployee(sessionUser) {
    if (!sessionUser?.id) {
        throw new Error('Google session is invalid or expired.');
    }

    const lockKey = `${sessionUser.id}:${normalizeEmail(sessionUser.email)}`;
    if (inFlightGoogleVerifications.has(lockKey)) {
        return inFlightGoogleVerifications.get(lockKey);
    }

    const run = (async () => {
        const googleEmail = normalizeEmail(sessionUser.email);
        const domainCheck = parseAllowedGoogleDomains();
        if (domainCheck.length > 0) {
            const domain = googleEmail.split('@')[1] || '';
            if (!domainCheck.includes(domain)) {
                await signOutGoogleNative();
                await supabase.auth.signOut().catch(() => {});
                throw new Error(
                    `Access denied: Only authorized domain emails (${domainCheck.map((d) => `@${d}`).join(', ')}) are permitted.`
                );
            }
        }

        // 1. Primary server-authoritative RPC (Migration 019)
        const { data: rpcData, error: rpcError } = await supabase.rpc(
            'rpc_verify_and_link_google_employee'
        );

        if (!rpcError && rpcData?.authorized && rpcData?.employee) {
            return rpcData.employee;
        }

        if (rpcError && !isMissingGoogleVerifyRpc(rpcError)) {
            await signOutGoogleNative();
            await supabase.auth.signOut().catch(() => {});
            const rawMsg = String(rpcError.message || 'Access denied for this Google account.');
            throw new Error(rawMsg.replace(/^[A-Z_]+:\s*/, ''));
        }

        // 2. Graceful client-side fallback when SQL migration 019 is not yet applied
        if (!isValidEmailFormat(googleEmail)) {
            await signOutGoogleNative();
            await supabase.auth.signOut().catch(() => {});
            throw new Error('Verified Google email address is required.');
        }

        const { data: matchedEmp, error: empErr } = await supabase
            .from('employees')
            .select('*')
            .ilike('email', googleEmail)
            .limit(1)
            .maybeSingle();

        if (empErr) {
            await signOutGoogleNative();
            await supabase.auth.signOut().catch(() => {});
            throw new Error(empErr.message || 'Could not verify employee email record.');
        }

        const validation = validateEmployeeGoogleEmail(googleEmail, matchedEmp, domainCheck);
        if (!validation.valid) {
            await signOutGoogleNative();
            await supabase.auth.signOut().catch(() => {});
            throw new Error(validation.error);
        }

        // Link google_auth_user_id cleanly only if unassigned yet
        if (!matchedEmp.google_auth_user_id) {
            await supabase
                .from('employees')
                .update({
                    google_auth_user_id: sessionUser.id,
                    google_email: googleEmail,
                })
                .eq('id', matchedEmp.id);
        }

        return matchedEmp;
    })();

    inFlightGoogleVerifications.set(lockKey, run);
    try {
        return await run;
    } finally {
        inFlightGoogleVerifications.delete(lockKey);
    }
}

/**
 * Trigger Google Sign-In on Android Native (via Credential/GMS account chooser + Supabase ID token)
 * or on Web Browser (via Supabase Google OAuth PKCE redirect).
 */
export async function startGoogleSignIn() {
    const webClientId = getGoogleWebClientId();

    if (Capacitor.isNativePlatform()) {
        const nativeRes = await GoogleAuthPlugin.signIn({ webClientId });
        const idToken = nativeRes?.idToken;
        if (!idToken) {
            throw new Error('Google sign-in did not return an ID token.');
        }

        const { data, error } = await supabase.auth.signInWithIdToken({
            provider: 'google',
            token: idToken,
        });

        if (error) {
            await signOutGoogleNative();
            throw new Error(error.message || 'Supabase Google sign-in verification failed.');
        }

        if (!data?.session?.user) {
            await signOutGoogleNative();
            throw new Error('Could not establish authenticated session with Google.');
        }

        const employee = await verifyAndLinkGoogleEmployee(data.session.user);
        return { mode: 'native', employee, session: data.session };
    }

    // Web OAuth redirect flow
    const redirectTo = `${window.location.origin}/login`;
    const { data, error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
            redirectTo,
            queryParams: {
                access_type: 'offline',
                prompt: 'select_account',
            },
        },
    });

    if (error) {
        throw new Error(error.message || 'Unable to start Google Sign-In.');
    }

    return { mode: 'oauth_redirect', url: data?.url || null };
}
