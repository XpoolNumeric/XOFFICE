import { supabase } from '../lib/supabase';
import { cachedFetch, invalidateCache } from './queryCache';
import {
    invalidateEmployeesDirectory,
    isMissingEmployeeColumnError,
    markSkillsColumnUnavailable,
} from '../services/employeeDirectoryService';

const LEGACY_MOCK_SKILLS = ['Python', 'Java', 'React', 'Flutter', 'Firebase', 'Supabase', 'AI / ML'];
const SKILLS_MESSAGE_TEAM = 'system_profile_skills';
const SKILLS_FALLBACK_CACHE_KEY = 'employee_skills_fallback_map';
const SKILLS_COL_SESSION_MISSING_KEY = 'xoffice_emp_skills_col_missing_session_v1';

// Clear the legacy poisoned permanent localStorage flag so upgraded builds retry employees.skills
try {
    if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('xoffice_emp_skills_col_missing');
    }
} catch {
    // ignore storage errors
}

export const isMockSkillsList = (list) => {
    if (!Array.isArray(list)) return false;
    return list.length === LEGACY_MOCK_SKILLS.length && list.every((item, i) => item === LEGACY_MOCK_SKILLS[i]);
};

export const normalizeSkillsArray = (raw) => {
    if (!raw) return [];
    let parsed = raw;
    if (typeof raw === 'string') {
        try {
            parsed = JSON.parse(raw);
        } catch {
            return [];
        }
    }
    if (!Array.isArray(parsed) || isMockSkillsList(parsed)) return [];

    const seen = new Map();
    parsed.forEach((item) => {
        const clean = String(item || '').trim();
        if (!clean) return;
        const lower = clean.toLowerCase();
        if (!seen.has(lower)) {
            seen.set(lower, clean);
        }
    });
    return Array.from(seen.values());
};

const isSkillsColSessionUnavailable = () => {
    try {
        return typeof sessionStorage !== 'undefined' && sessionStorage.getItem(SKILLS_COL_SESSION_MISSING_KEY) === '1';
    } catch {
        return false;
    }
};

const markSkillsColSessionUnavailable = () => {
    markSkillsColumnUnavailable();
    try {
        if (typeof sessionStorage !== 'undefined') {
            sessionStorage.setItem(SKILLS_COL_SESSION_MISSING_KEY, '1');
        }
    } catch {
        // ignore storage errors
    }
};

const readLocalSkills = (employeeId) => {
    if (!employeeId) return [];
    try {
        const local = localStorage.getItem(`user_profile_skills_${employeeId}`);
        if (!local) return [];
        const parsed = JSON.parse(local);
        if (Array.isArray(parsed) && isMockSkillsList(parsed)) {
            localStorage.removeItem(`user_profile_skills_${employeeId}`);
            return [];
        }
        return normalizeSkillsArray(parsed);
    } catch (e) {
        console.error('Error loading local skills:', e);
        return [];
    }
};

const writeLocalSkills = (employeeId, skills) => {
    if (!employeeId) return;
    try {
        localStorage.setItem(`user_profile_skills_${employeeId}`, JSON.stringify(skills));
    } catch (e) {
        console.warn('Unable to cache skills locally:', e);
    }
};

/**
 * Synchronous load: prioritizes remote DB `emp.skills` when present on the employee object,
 * falling back cleanly to device localStorage when viewing own profile before remote hydration.
 */
export const loadSkillsForEmployee = (emp) => {
    if (!emp?.id) return [];

    const hasRemoteColumn = emp.skills !== undefined && emp.skills !== null;
    const remoteSkills = hasRemoteColumn ? normalizeSkillsArray(emp.skills) : [];
    const localSkills = readLocalSkills(emp.id);

    if (remoteSkills.length > 0) {
        writeLocalSkills(emp.id, remoteSkills);
        return remoteSkills;
    }

    if (localSkills.length > 0) {
        return localSkills;
    }

    return [];
};

/**
 * Parse a remote `messages` fallback record (`team_name = 'system_profile_skills'`).
 */
const parseSkillsMessageContent = (content) => {
    if (!content || typeof content !== 'string') return null;
    try {
        const parsed = JSON.parse(content);
        if (!parsed || !parsed.targetEmployeeId || !Array.isArray(parsed.skills)) return null;
        return {
            targetEmployeeId: parsed.targetEmployeeId,
            skills: normalizeSkillsArray(parsed.skills),
            updatedAt: parsed.updatedAt || null,
        };
    } catch {
        return null;
    }
};

/**
 * Fetch the latest cross-device skills map (`{ [employeeId]: string[] }`) stored in `messages`
 * as a zero-migration fallback alongside `employees.skills`.
 */
export const fetchAllRemoteSkillsMap = async ({ forceRefresh = false } = {}) => {
    return cachedFetch(
        SKILLS_FALLBACK_CACHE_KEY,
        async () => {
            try {
                const { data, error } = await supabase
                    .from('messages')
                    .select('id, sender_id, content, created_at')
                    .eq('channel_type', 'team')
                    .eq('team_name', SKILLS_MESSAGE_TEAM)
                    .order('created_at', { ascending: false })
                    .limit(500);

                if (error) return {};

                const map = {};
                (data || []).forEach((row) => {
                    const parsed = parseSkillsMessageContent(row.content);
                    const empId = parsed?.targetEmployeeId || row.sender_id;
                    if (!empId || Object.prototype.hasOwnProperty.call(map, empId)) return;
                    map[empId] = {
                        skills: parsed ? parsed.skills : [],
                        createdAt: row.created_at || parsed?.updatedAt || '',
                    };
                });
                return map;
            } catch (err) {
                console.warn('Skills fallback map lookup warning:', err?.message || err);
                return {};
            }
        },
        { ttlMs: 20000, forceRefresh }
    );
};

/**
 * Resolve authoritative skills for a single employee from:
 * 1) `employees.skills` column (when populated on DB record)
 * 2) Latest `messages` sync payload (`system_profile_skills`)
 * 3) Device `localStorage` fallback (own device unsynced history)
 */
export const fetchRemoteSkillsForEmployee = async (
    employeeId,
    { emp = null, forceRefresh = false } = {}
) => {
    if (!employeeId) return [];

    const dbColumnSkills = emp && emp.skills !== undefined && emp.skills !== null
        ? normalizeSkillsArray(emp.skills)
        : null;

    try {
        const remoteMap = await fetchAllRemoteSkillsMap({ forceRefresh });
        const fallbackEntry = remoteMap?.[employeeId];

        if (dbColumnSkills !== null && dbColumnSkills.length > 0) {
            // If a newer sync message cleared or updated skills while employees.skills didn't update yet,
            // prefer the sync message only when column updates failed in this session; otherwise keep DB skills.
            if (isSkillsColSessionUnavailable() && fallbackEntry) {
                writeLocalSkills(employeeId, fallbackEntry.skills);
                return fallbackEntry.skills;
            }
            writeLocalSkills(employeeId, dbColumnSkills);
            return dbColumnSkills;
        }

        if (fallbackEntry) {
            writeLocalSkills(employeeId, fallbackEntry.skills);
            return fallbackEntry.skills;
        }
    } catch (err) {
        console.warn('Unable to resolve remote skills:', err?.message || err);
    }

    return emp ? loadSkillsForEmployee(emp) : readLocalSkills(employeeId);
};

/**
 * One-time silent sync helper: if an employee already saved skills in localStorage earlier
 * while the `employees.skills` column was blocked/unmigrated, push them cleanly to Supabase
 * so Admins immediately see them across devices.
 */
export const syncLocalSkillsIfNeeded = async (emp, actorEmployeeId = null) => {
    if (!emp?.id) return [];
    const localSkills = readLocalSkills(emp.id);
    if (localSkills.length === 0) return null;

    const dbSkills = normalizeSkillsArray(emp.skills);
    if (dbSkills.length > 0) return dbSkills;

    const remoteMap = await fetchAllRemoteSkillsMap({ forceRefresh: true });
    if (remoteMap?.[emp.id]) {
        return remoteMap[emp.id].skills;
    }

    await saveSkillsForEmployee({
        employeeId: emp.id,
        updatedSkills: localSkills,
        actorEmployeeId: actorEmployeeId || emp.id,
        isOwnProfile: false,
    });
    return localSkills;
};

export const saveSkillsForEmployee = async ({
    employeeId,
    updatedSkills,
    actorEmployeeId = null,
    isOwnProfile = true,
    updateUser = null,
    onRemoteSync = null,
}) => {
    if (!employeeId) return [];
    const normalized = normalizeSkillsArray(updatedSkills);

    try {
        writeLocalSkills(employeeId, normalized);
        invalidateCache(SKILLS_FALLBACK_CACHE_KEY);
        invalidateEmployeesDirectory(employeeId);

        if (isOwnProfile && typeof updateUser === 'function') {
            updateUser({ skills: normalized });
        }
        if (typeof onRemoteSync === 'function') {
            onRemoteSync(normalized);
        }

        if (!isSkillsColSessionUnavailable()) {
            const { error: skillsErr } = await supabase
                .from('employees')
                .update({ skills: normalized })
                .eq('id', employeeId);

            if (skillsErr && isMissingEmployeeColumnError(skillsErr)) {
                markSkillsColSessionUnavailable();
            }
        }

        // Persist cross-device sync copy in `messages` (strictly RLS-safe: sender_id = current user)
        const effectiveSenderId = actorEmployeeId || employeeId;
        try {
            await supabase.from('messages').insert({
                channel_type: 'team',
                team_name: SKILLS_MESSAGE_TEAM,
                sender_id: effectiveSenderId,
                sender_name: 'profile_skills_sync',
                content: JSON.stringify({
                    targetEmployeeId: employeeId,
                    skills: normalized,
                    updatedAt: new Date().toISOString(),
                }),
            });
        } catch (msgErr) {
            console.warn('Skills backup sync skipped:', msgErr?.message || msgErr);
        }
    } catch (e) {
        console.warn('Skills update fallback handled:', e?.message || e);
    }

    return normalized;
};
