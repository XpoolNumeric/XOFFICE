import { parseMessageContent } from '../services/chat/chatService';

const toTitleCase = (str) =>
    str
        .trim()
        .replace(/\s+/g, ' ')
        .replace(/\b\w/g, (ch) => ch.toUpperCase());

/**
 * Normalize an employee's job_role into a clean canonical team name.
 * Check R&D before generic development keywords so "Research & Development"
 * (and common case/spelling variations) stay in R&D rather than Developer.
 */
export function normalizeTeamName(jobRole) {
    const raw = (jobRole || '').trim().replace(/\s+/g, ' ');
    if (!raw) return 'General Staff';

    const lower = raw.toLowerCase();

    if (/r\s*&\s*d|re?a?search.*dev|r\s+and\s+d/.test(lower)) {
        return 'R&D';
    }
    if (/developer|software\s*eng|full\s*stack|front[\s-]*end|back[\s-]*end|flutter|mobile\s*app/.test(lower)) {
        return 'Developer';
    }
    if (/ui\s*\/?\s*ux|design/.test(lower)) {
        return 'UI/UX';
    }
    if (/marketing/.test(lower)) {
        return 'Marketing';
    }
    if (/operational|operations|\bea\b/.test(lower)) {
        return 'Operations';
    }
    if (/support/.test(lower)) {
        return 'Customer Support';
    }
    if (/advisor|mentor/.test(lower)) {
        return 'Mentor';
    }
    if (/founder|ceo|director|leadership/.test(lower)) {
        return 'Founder & CEO';
    }

    return toTitleCase(raw);
}

/**
 * Group employees into department/role teams using canonical team names.
 */
export function buildDepartmentTeams(employees = []) {
    const map = new Map();

    (employees || []).forEach((emp) => {
        if (!emp?.id) return;
        const name = normalizeTeamName(emp.job_role);
        const key = name.toLowerCase();
        if (!map.has(key)) {
            map.set(key, {
                id: `dept:${key}`,
                key,
                name,
                source: 'department',
                members: [],
                memberIds: [],
            });
        }
        const entry = map.get(key);
        entry.members.push(emp);
        entry.memberIds.push(emp.id);
    });

    return Array.from(map.values()).sort((a, b) => {
        if (b.members.length !== a.members.length) {
            return b.members.length - a.members.length;
        }
        return a.name.localeCompare(b.name);
    });
}

/**
 * Resolve custom Chat groups from system_groups metadata messages into teams.
 */
export function buildCustomChatTeams(systemGroupMessages = [], employees = []) {
    const loaded = [];

    (systemGroupMessages || []).forEach((item) => {
        const parsed = parseMessageContent(item?.content);
        if (parsed?.is_group_meta && parsed?.group) {
            if (Array.isArray(parsed.group.members)) {
                parsed.group.members = parsed.group.members.filter(
                    (id) => typeof id === 'string' && id.trim().length > 0
                );
            }
            if (parsed.is_deleted) {
                const idx = loaded.findIndex((g) => g.id === parsed.group.id);
                if (idx > -1) loaded.splice(idx, 1);
            } else {
                const idx = loaded.findIndex((g) => g.id === parsed.group.id);
                if (idx > -1) loaded[idx] = parsed.group;
                else loaded.push(parsed.group);
            }
        }
    });

    return loaded.map((grp) => {
        const memberSet = new Set((grp.members || []).map(String));
        const matchedMembers = (employees || []).filter(
            (emp) =>
                (emp.id && memberSet.has(String(emp.id))) ||
                (emp.employee_id && memberSet.has(String(emp.employee_id)))
        );

        return {
            id: `group:${grp.id}`,
            rawGroupId: grp.id,
            name: grp.name || 'Custom Team',
            icon: grp.icon || '👥',
            source: 'chat_group',
            members: matchedMembers,
            memberIds: matchedMembers.map((m) => m.id),
        };
    });
}

/**
 * Deduplicate members across multiple selected teams so no employee receives duplicate pushes.
 */
export function resolveSelectedTeamRecipients(allTeams = [], selectedTeamIds = new Set()) {
    const selectedSet = selectedTeamIds instanceof Set ? selectedTeamIds : new Set(selectedTeamIds || []);
    const selectedTeams = (allTeams || []).filter((t) => selectedSet.has(t.id));

    const employeeMap = new Map();
    selectedTeams.forEach((team) => {
        (team.members || []).forEach((emp) => {
            if (emp?.id && !employeeMap.has(emp.id)) {
                employeeMap.set(emp.id, emp);
            }
        });
    });

    const recipientEmployees = Array.from(employeeMap.values());
    return {
        selectedTeams,
        selectedTeamNames: selectedTeams.map((t) => t.name),
        recipientEmployees,
        recipientIds: recipientEmployees.map((e) => e.id),
    };
}
