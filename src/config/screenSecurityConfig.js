/**
 * Centralized Screen Capture & Screen Recording Protection Configuration for Xoffice.
 *
 * Active protected categories (per project policy):
 *   - Office Chat (/chat)
 *   - Expenses (/expenses, /admin/expenses)
 *   - Admin Console (/admin and all /admin/* routes)
 *   - Reports (/history, /admin/reports, /admin/export, /admin/result/:id)
 *   - Employee Profile (/profile)
 *
 * All route paths match existing React Router definitions in src/App.jsx.
 * Unlisted routes (such as /login, /, /tasks, /attendance, /leaves, /notifications)
 * clear FLAG_SECURE when navigated to so protection is never left enabled accidentally.
 */

export const PROTECTED_ROUTE_RULES = [
    {
        id: 'chat',
        category: 'Chat',
        label: 'Office Chat',
        matchType: 'exact',
        path: '/chat',
    },
    {
        id: 'expenses',
        category: 'Expenses',
        label: 'Expenses',
        matchType: 'exact',
        path: '/expenses',
    },
    {
        id: 'profile',
        category: 'Profile',
        label: 'Employee Profile & Skills',
        matchType: 'prefix',
        path: '/profile',
    },
    {
        id: 'employee-points-history',
        category: 'Profile',
        label: 'Discipline Points History',
        matchType: 'exact',
        path: '/points-history',
    },
    {
        id: 'employee-reports',
        category: 'Reports',
        label: 'My Attendance Reports',
        matchType: 'exact',
        path: '/history',
    },
    {
        id: 'admin-reports',
        category: 'Reports',
        label: 'All Reports',
        matchType: 'prefix',
        path: '/admin/reports',
    },
    {
        id: 'admin-export',
        category: 'Reports',
        label: 'Export Reports',
        matchType: 'prefix',
        path: '/admin/export',
    },
    {
        id: 'admin-employee-report',
        category: 'Reports',
        label: 'Employee Performance Report',
        matchType: 'prefix',
        path: '/admin/result',
    },
    {
        id: 'admin-expenses',
        category: 'Expenses',
        label: 'Expense Manager',
        matchType: 'prefix',
        path: '/admin/expenses',
    },
    {
        id: 'admin-console',
        category: 'Admin',
        label: 'Admin Console',
        matchType: 'prefix',
        path: '/admin',
    },
];

/**
 * Platform capability documentation (truthful support matrix — no web fallback).
 */
export const PLATFORM_SCREEN_SECURITY_NOTES = {
    android: {
        supported: true,
        mechanism: 'WindowManager.LayoutParams.FLAG_SECURE + Android 14 ScreenCaptureCallback + Android 15 WindowManager.addScreenRecordingCallback',
        limitations: 'Requires Android 14+ (API 34) for post-attempt screenshot callback and Android 15+ (API 35) for OS screen-recording state callback; FLAG_SECURE blocks captures across Android API 24+.',
    },
    ios: {
        supported: false,
        mechanism: 'Not currently configured in this repository (android-only Capacitor workspace).',
        limitations: 'iOS does not offer a universal pre-capture FLAG_SECURE equivalent for arbitrary WKWebView content; iOS only supports UIScreen.isCapturedDidChangeNotification (active recording/mirroring overlay) and post-capture UIApplication.userDidTakeScreenshotNotification.',
    },
    web: {
        supported: false,
        mechanism: 'Intentionally disabled (native mobile app only policy).',
        limitations: 'Web browsers cannot prevent OS-level screenshots or external screen recording.',
    },
};

/**
 * Normalizes a router pathname by trimming trailing slashes (except root '/').
 */
export function normalizeRoutePath(pathname) {
    if (!pathname || typeof pathname !== 'string') return '/';
    const trimmed = pathname.trim();
    if (trimmed.length > 1) {
        return trimmed.replace(/\/+$/, '');
    }
    return trimmed || '/';
}

/**
 * Returns the matching protection policy rule for the given route, or null if unprotected.
 */
export function getProtectedRouteRule(pathname) {
    const normalized = normalizeRoutePath(pathname);

    for (const rule of PROTECTED_ROUTE_RULES) {
        if (rule.matchType === 'exact' && normalized === rule.path) {
            return rule;
        }
        if (
            rule.matchType === 'prefix' &&
            (normalized === rule.path || normalized.startsWith(`${rule.path}/`))
        ) {
            return rule;
        }
    }

    return null;
}

/**
 * Convenience boolean check for route protection status.
 */
export function isRouteProtected(pathname) {
    return getProtectedRouteRule(pathname) !== null;
}
