import { supabase } from '../lib/supabase';
import { isNetworkPaused, logUnexpectedWarn, onNetworkRecovered } from '../utils/networkGuard';

const PERMISSIONS_STORAGE_KEY = 'xoffice_employee_permissions';
export const PERMISSIONS_CHANGE_EVENT = 'xoffice-permissions-changed';

// Cross-tab Instant Broadcast Channel
let broadcastChannel = null;
if (typeof window !== 'undefined' && 'BroadcastChannel' in window) {
    try {
        broadcastChannel = new BroadcastChannel('xoffice_permissions_channel');
    } catch (e) {
        console.warn('BroadcastChannel not supported');
    }
}

/**
 * Read the permissions cache from localStorage
 * Returns an object keyed by employee UUID or employee_id string:
 * {
 *   [id]: { dashboard_access: boolean, wfh_enabled: boolean, updated_at: string }
 * }
 */
export function getStoredPermissions() {
    try {
        const raw = localStorage.getItem(PERMISSIONS_STORAGE_KEY);
        return raw ? JSON.parse(raw) : {};
    } catch (err) {
        console.warn('Failed to parse stored permissions:', err);
        return {};
    }
}

/**
 * Save updated permissions cache to localStorage
 */
function saveStoredPermissions(perms) {
    try {
        localStorage.setItem(PERMISSIONS_STORAGE_KEY, JSON.stringify(perms));
    } catch (err) {
        console.warn('Failed to write permissions to localStorage:', err);
    }
}

export function extractCleanPhone(val) {
    if (!val || typeof val !== 'string') return '';
    const parts = val.split('|PERMS:');
    const p = parts[0].trim();
    if (p.startsWith('PERMS:')) return '';
    if (p === '+91 93608 16213' || p === '+919360816213') return '';
    return p;
}

export function parsePermissionsFromRecord(employee) {
    if (!employee) return { dashboard_access: false, wfh_enabled: false };

    let dashboard_access = null;
    let wfh_enabled = null;

    if (typeof employee.dashboard_access === 'boolean') {
        dashboard_access = employee.dashboard_access;
    }
    if (typeof employee.wfh_enabled === 'boolean') {
        wfh_enabled = employee.wfh_enabled;
    }

    // Check phone column for encoded permissions fallback (e.g. 'PERMS:{"d":1,"w":1}')
    if (employee.phone && typeof employee.phone === 'string' && employee.phone.includes('PERMS:')) {
        try {
            const idx = employee.phone.indexOf('PERMS:');
            const jsonStr = employee.phone.slice(idx + 6).trim();
            const parsed = JSON.parse(jsonStr);
            if (typeof parsed.d !== 'undefined') {
                const phoneD = Boolean(parsed.d);
                // Phone fallback takes effect if column is not explicitly true
                if (dashboard_access !== true) {
                    dashboard_access = phoneD;
                }
            }
            if (typeof parsed.w !== 'undefined') {
                const phoneW = Boolean(parsed.w);
                if (wfh_enabled !== true) {
                    wfh_enabled = phoneW;
                }
            }
        } catch (e) {
            console.warn('Failed parsing permissions from phone fallback:', e);
        }
    }

    return { 
        dashboard_access: dashboard_access === true, 
        wfh_enabled: wfh_enabled === true 
    };
}

export function encodePermissionsToPhone(existingPhone, perms) {
    let cleanPhone = '';
    if (existingPhone && typeof existingPhone === 'string') {
        const parts = existingPhone.split('|PERMS:');
        cleanPhone = parts[0].trim();
        if (cleanPhone.startsWith('PERMS:')) cleanPhone = '';
    }
    const permTag = `PERMS:${JSON.stringify({ d: perms.dashboard_access ? 1 : 0, w: perms.wfh_enabled ? 1 : 0 })}`;
    return cleanPhone ? `${cleanPhone}|${permTag}` : permTag;
}

/**
 * Fetch fresh permissions directly from Supabase for a given user.
 * Syncs the local cache and fires permission change events.
 */
export async function syncPermissionsFromSupabase(userId) {
    if (!userId || isNetworkPaused()) return null;
    try {
        const { data, error } = await supabase
            .from('employees')
            .select('*')
            .eq('id', userId)
            .maybeSingle();

        if (error || !data) return null;

        const perms = parsePermissionsFromRecord(data);
        const store = getStoredPermissions();
        const updated = {
            dashboard_access: perms.dashboard_access,
            wfh_enabled: perms.wfh_enabled,
            updated_at: new Date().toISOString()
        };
        store[data.id] = updated;
        if (data.employee_id) store[data.employee_id] = updated;
        saveStoredPermissions(store);

        // Also sync active user in localStorage if matching
        try {
            const storedUser = localStorage.getItem('employee_user');
            if (storedUser) {
                const current = JSON.parse(storedUser);
                if (current.id === data.id || current.employee_id === data.employee_id) {
                    const refreshed = {
                        ...current,
                        phone: data.phone,
                        avatar_url: data.avatar_url || current.avatar_url,
                        dashboard_access: perms.dashboard_access,
                        wfh_enabled: perms.wfh_enabled
                    };
                    localStorage.setItem('employee_user', JSON.stringify(refreshed));
                }
            }
        } catch (e) {
            // ignore
        }

        window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGE_EVENT, {
            detail: { employeeId: data.id, permissions: updated }
        }));

        return perms;
    } catch (err) {
        logUnexpectedWarn('syncPermissionsFromSupabase error:', err);
        return null;
    }
}

/**
 * Helper to check if a user has Admin or HR privileges
 */
export function isUserAdminOrHr(user) {
    if (!user) return false;
    const role = (user?.role || '').toLowerCase();
    const jobRole = (user?.job_role || '').toLowerCase();
    return role === 'admin' || role === 'hr' || jobRole.includes('hr') || jobRole.includes('human resource') || jobRole.includes('admin');
}

/**
 * Get permission flags for a given employee
 * Admin and HR users are ALWAYS granted full permissions.
 */
export function getEmployeePermissions(employee, fallbackId = null) {
    if (!employee && !fallbackId) {
        return { wfh_enabled: false };
    }

    if (isUserAdminOrHr(employee)) {
        return { wfh_enabled: true };
    }

    const empId = employee?.id || fallbackId;
    const empCode = employee?.employee_id;
    const store = getStoredPermissions();

    // 1. Direct record or phone fallback
    const parsed = parsePermissionsFromRecord(employee);

    // 2. Local/cached store lookup
    const cached = (empId && store[empId]) || (empCode && store[empCode]) || {};

    const wfh_enabled = typeof parsed?.wfh_enabled === 'boolean'
        ? parsed.wfh_enabled
        : (typeof cached.wfh_enabled === 'boolean' ? cached.wfh_enabled : false);

    return { wfh_enabled };
}

/**
 * Check if the user has permission to see and access the Dashboard.
 * Dashboard page is visible to ALL authenticated employees in the application.
 */
export function hasDashboardAccess(user) {
    return Boolean(user && user.id);
}

/**
 * Check if the user has permission for Work From Home.
 * Admin and HR users ALWAYS have full access.
 */
export function hasWfhAccess(user) {
    if (!user) return false;
    if (isUserAdminOrHr(user)) return true;
    const { wfh_enabled } = getEmployeePermissions(user);
    return Boolean(wfh_enabled);
}

/**
 * Check if user is allowed to access and use the Dashboard Attendance Timer.
 * Allowed only for: Admin, HR, and employees with Work From Home permission enabled.
 */
export function hasTimerAccess(user) {
    if (!user) return false;
    if (isUserAdminOrHr(user)) return true;
    return hasWfhAccess(user);
}

/**
 * Update permission for a specific employee.
 * Updates local store, broadcasts to all open tabs INSTANTLY,
 * updates user session if matching, and persists to Supabase.
 */
export async function updateEmployeePermission(employeeId, newValues, employeeRecord = null) {
    if (!employeeId) return { success: false, error: 'Missing employeeId' };

    const store = getStoredPermissions();
    const existing = store[employeeId] || (employeeRecord ? getEmployeePermissions(employeeRecord) : { dashboard_access: false, wfh_enabled: false });

    const updated = {
        ...existing,
        ...newValues,
        updated_at: new Date().toISOString()
    };

    store[employeeId] = updated;
    if (employeeRecord?.employee_id) {
        store[employeeRecord.employee_id] = updated;
    }
    saveStoredPermissions(store);

    // Update active user in localStorage if the target is currently logged in
    try {
        const storedUser = localStorage.getItem('employee_user');
        if (storedUser) {
            const parsed = JSON.parse(storedUser);
            if (parsed.id === employeeId || parsed.employee_id === employeeId || parsed.employee_id === employeeRecord?.employee_id) {
                const refreshedUser = {
                    ...parsed,
                    dashboard_access: updated.dashboard_access,
                    wfh_enabled: updated.wfh_enabled
                };
                localStorage.setItem('employee_user', JSON.stringify(refreshedUser));
            }
        }
    } catch (e) {
        console.warn('Failed to sync current employee_user cache:', e);
    }

    // 1. Broadcast to current window
    window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGE_EVENT, {
        detail: {
            employeeId,
            employeeRecord,
            permissions: updated
        }
    }));

    // 2. Broadcast across tabs instantly via BroadcastChannel
    try {
        broadcastChannel?.postMessage({
            type: 'PERMISSIONS_UPDATE',
            employeeId,
            employeeRecord,
            permissions: updated
        });
    } catch (bcErr) {
        console.warn('Broadcast channel postMessage error:', bcErr);
    }

    // 3. Persist into Supabase `employees` table:
    // Try dedicated columns first, and always update phone fallback so it works across all devices
    try {
        const encodedPhone = encodePermissionsToPhone(employeeRecord?.phone, updated);
        
        // Attempt update with dedicated columns if schema is migrated
        const fullPayload = {
            phone: encodedPhone
        };
        if (typeof newValues.dashboard_access === 'boolean') fullPayload.dashboard_access = updated.dashboard_access;
        if (typeof newValues.wfh_enabled === 'boolean') fullPayload.wfh_enabled = updated.wfh_enabled;

        const { error: fullErr } = await supabase
            .from('employees')
            .update(fullPayload)
            .eq('id', employeeId);

        if (fullErr) {
            // Fallback: update only phone column which is guaranteed to exist
            await supabase
                .from('employees')
                .update({ phone: encodedPhone })
                .eq('id', employeeId);
        }
    } catch (err) {
        console.info('Supabase update non-blocking note:', err);
    }

    return { success: true, permissions: updated };
}

/**
 * Hook or helper to subscribe to permission updates in real time
 */
export function subscribeToPermissionChanges(callback) {
    const handleCustom = (e) => {
        callback(e.detail);
    };

    const handleStorage = (e) => {
        if (e.key === PERMISSIONS_STORAGE_KEY) {
            callback({ permissions: getStoredPermissions() });
        }
    };

    const handleBroadcast = (e) => {
        if (e.data && e.data.type === 'PERMISSIONS_UPDATE') {
            const store = getStoredPermissions();
            if (e.data.employeeId && e.data.permissions) {
                store[e.data.employeeId] = e.data.permissions;
                saveStoredPermissions(store);
            }
            callback(e.data);
        }
    };

    window.addEventListener(PERMISSIONS_CHANGE_EVENT, handleCustom);
    window.addEventListener('storage', handleStorage);
    if (broadcastChannel) {
        broadcastChannel.addEventListener('message', handleBroadcast);
    }
    ensurePermissionRealtimeSubscribed();

    return () => {
        window.removeEventListener(PERMISSIONS_CHANGE_EVENT, handleCustom);
        window.removeEventListener('storage', handleStorage);
        if (broadcastChannel) {
            broadcastChannel.removeEventListener('message', handleBroadcast);
        }
    };
}

let permissionRealtimeChannel = null;

function ensurePermissionRealtimeSubscribed() {
    if (typeof window === 'undefined' || permissionRealtimeChannel) return;
    if (isNetworkPaused()) return;
    try {
        if (!localStorage.getItem('employee_user')) return;
    } catch {
        return;
    }

    try {
        permissionRealtimeChannel = supabase
            .channel('xoffice-realtime-permissions')
            .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'employees' }, (payload) => {
                if (payload.new) {
                    const emp = payload.new;
                    const parsed = parsePermissionsFromRecord(emp);
                    const store = getStoredPermissions();
                    const existing = store[emp.id] || {};
                    const updated = {
                        dashboard_access: typeof parsed?.dashboard_access === 'boolean' ? parsed.dashboard_access : existing.dashboard_access,
                        wfh_enabled: typeof parsed?.wfh_enabled === 'boolean' ? parsed.wfh_enabled : existing.wfh_enabled,
                        updated_at: new Date().toISOString()
                    };
                    store[emp.id] = updated;
                    if (emp.employee_id) store[emp.employee_id] = updated;
                    saveStoredPermissions(store);

                    // Sync current logged in user if this is them
                    try {
                        const storedUser = localStorage.getItem('employee_user');
                        if (storedUser) {
                            const current = JSON.parse(storedUser);
                            if (current.id === emp.id || current.employee_id === emp.employee_id) {
                                localStorage.setItem('employee_user', JSON.stringify({
                                    ...current,
                                    phone: emp.phone,
                                    dashboard_access: updated.dashboard_access,
                                    wfh_enabled: updated.wfh_enabled
                                }));
                            }
                        }
                    } catch (e) {
                        // ignore
                    }

                    window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGE_EVENT, {
                        detail: { employeeId: emp.id, permissions: updated }
                    }));
                }
            })
            .subscribe();
    } catch (err) {
        logUnexpectedWarn('Realtime channel subscription error:', err);
    }
}

if (typeof window !== 'undefined') {
    onNetworkRecovered(() => {
        ensurePermissionRealtimeSubscribed();
    });
}
