import { supabase } from '../lib/supabase';
import { cachedFetch, invalidateCache } from '../utils/queryCache';

export const EMPLOYEE_DIRECTORY_CACHE_KEY = 'employees_directory_all';
export const EMPLOYEE_SAFE_COLUMNS =
    'id, employee_id, name, role, job_role, email, phone, avatar_url, created_at';
export const EMPLOYEE_SAFE_WITH_SKILLS_COLUMNS =
    'id, employee_id, name, role, job_role, email, phone, avatar_url, skills, created_at';
export const EMPLOYEE_EXTENDED_COLUMNS =
    'id, employee_id, name, role, job_role, email, phone, avatar_url, address, office_location, skills, created_at';

const EXT_COLS_UNAVAILABLE_KEY = 'xoffice_emp_ext_cols_unavailable_v1';
const SKILLS_COL_UNAVAILABLE_KEY = 'xoffice_emp_skills_col_unavailable_v1';

let extendedColumnsUnavailable = (() => {
    try {
        return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(EXT_COLS_UNAVAILABLE_KEY) === '1';
    } catch {
        return false;
    }
})();

let skillsColumnUnavailable = (() => {
    try {
        return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(SKILLS_COL_UNAVAILABLE_KEY) === '1';
    } catch {
        return false;
    }
})();

export function isMissingEmployeeColumnError(err) {
    if (!err) return false;
    const msg = `${err.message || ''} ${err.details || ''} ${err.hint || ''}`.toLowerCase();
    return err.code === '42703' || err.code === 'PGRST204' || msg.includes('does not exist') || msg.includes('schema cache');
}

export function getPreferredEmployeeSelectColumns() {
    if (!extendedColumnsUnavailable && !skillsColumnUnavailable) {
        return EMPLOYEE_EXTENDED_COLUMNS;
    }
    if (!skillsColumnUnavailable) {
        return EMPLOYEE_SAFE_WITH_SKILLS_COLUMNS;
    }
    return EMPLOYEE_SAFE_COLUMNS;
}

export function markExtendedEmployeeColumnsUnavailable() {
    extendedColumnsUnavailable = true;
    try {
        if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem(EXT_COLS_UNAVAILABLE_KEY, '1');
        }
    } catch {
        // ignore storage errors
    }
}

export function markSkillsColumnUnavailable() {
    skillsColumnUnavailable = true;
    try {
        if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem(SKILLS_COL_UNAVAILABLE_KEY, '1');
        }
    } catch {
        // ignore storage errors
    }
}

/**
 * Fetch the public employee roster with safe column projection (excludes password/hashes)
 * and 45s TTL caching + concurrent in-flight deduplication.
 */
export async function fetchEmployeesDirectory({ forceRefresh = false } = {}) {
    return cachedFetch(
        EMPLOYEE_DIRECTORY_CACHE_KEY,
        async () => {
            const cols = skillsColumnUnavailable
                ? EMPLOYEE_SAFE_COLUMNS
                : EMPLOYEE_SAFE_WITH_SKILLS_COLUMNS;

            const { data, error } = await supabase
                .from('employees')
                .select(cols)
                .order('name', { ascending: true });

            if (!error) return data || [];

            if (!skillsColumnUnavailable && isMissingEmployeeColumnError(error)) {
                markSkillsColumnUnavailable();
                const { data: fallbackData, error: fallbackError } = await supabase
                    .from('employees')
                    .select(EMPLOYEE_SAFE_COLUMNS)
                    .order('name', { ascending: true });

                if (fallbackError) throw fallbackError;
                return fallbackData || [];
            }

            throw error;
        },
        { ttlMs: 45000, forceRefresh }
    );
}

/**
 * Fetch a single employee profile record without sensitive credential fields,
 * falling back cleanly across optional profile & skills columns if absent.
 */
export async function fetchEmployeePublicProfile(employeeId, { forceRefresh = false } = {}) {
    if (!employeeId) return null;
    return cachedFetch(
        `employee_profile_${employeeId}`,
        async () => {
            const cols = getPreferredEmployeeSelectColumns();
            const { data, error } = await supabase
                .from('employees')
                .select(cols)
                .eq('id', employeeId)
                .maybeSingle();

            if (!error) return data || null;

            if (isMissingEmployeeColumnError(error)) {
                if (cols === EMPLOYEE_EXTENDED_COLUMNS) {
                    markExtendedEmployeeColumnsUnavailable();
                    const { data: skillsData, error: skillsErr } = await supabase
                        .from('employees')
                        .select(EMPLOYEE_SAFE_WITH_SKILLS_COLUMNS)
                        .eq('id', employeeId)
                        .maybeSingle();

                    if (!skillsErr) return skillsData || null;
                    if (!isMissingEmployeeColumnError(skillsErr)) throw skillsErr;
                }

                markSkillsColumnUnavailable();
                const { data: fallbackData, error: fallbackError } = await supabase
                    .from('employees')
                    .select(EMPLOYEE_SAFE_COLUMNS)
                    .eq('id', employeeId)
                    .maybeSingle();

                if (fallbackError) throw fallbackError;
                return fallbackData || null;
            }
            throw error;
        },
        { ttlMs: 30000, forceRefresh }
    );
}

/**
 * Invalidate cached employee directory and optional individual profile caches.
 */
export function invalidateEmployeesDirectory(employeeId = null) {
    invalidateCache(EMPLOYEE_DIRECTORY_CACHE_KEY);
    if (employeeId) {
        invalidateCache(`employee_profile_${employeeId}`);
    } else {
        invalidateCache('employee_profile_');
    }
}
