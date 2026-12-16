import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { getSharedContext } from './contextRegistry';

const THEME_STORAGE_KEY = 'xoffice_theme';
const VALID_THEMES = ['light', 'dark'];

const THEME_COLORS = {
    light: {
        background: '#FEFBF3',
        statusBar: '#FEFBF3',
    },
    dark: {
        background: '#000000',
        statusBar: '#000000',
    },
};

const ThemeContext = getSharedContext('ThemeContext', {
    themePreference: 'light',
    resolvedTheme: 'light',
    isDark: false,
    setThemePreference: () => {},
    toggleTheme: () => {},
    cycleTheme: () => {},
});

function readStoredPreference() {
    try {
        const stored = localStorage.getItem(THEME_STORAGE_KEY);
        if (stored && VALID_THEMES.includes(stored)) {
            return stored;
        }
        // Clean up any legacy system preference value
        if (stored && !VALID_THEMES.includes(stored)) {
            localStorage.setItem(THEME_STORAGE_KEY, 'light');
        }
    } catch {
        // Storage unavailable
    }
    return 'light';
}

function applyDocumentTheme(isDark) {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const resolved = isDark ? 'dark' : 'light';

    root.classList.toggle('dark', isDark);
    root.setAttribute('data-theme', resolved);
    root.style.colorScheme = resolved;

    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
        metaTheme.setAttribute('content', THEME_COLORS[resolved].statusBar);
    }
}

async function syncNativeStatusBar(isDark) {
    if (!Capacitor.isNativePlatform()) return;
    try {
        const { StatusBar, Style } = await import('@capacitor/status-bar');
        const resolved = isDark ? 'dark' : 'light';
        await StatusBar.setStyle({
            // Capacitor Style.Dark = dark background with white icons; Style.Light = light background with dark icons
            style: isDark ? Style.Dark : Style.Light,
        }).catch(() => {});
        await StatusBar.setBackgroundColor({
            color: THEME_COLORS[resolved].statusBar,
        }).catch(() => {});
    } catch {
        // StatusBar plugin unavailable
    }
}

export function ThemeProvider({ children }) {
    const [themePreference, setThemePreferenceState] = useState(readStoredPreference);

    const isDark = themePreference === 'dark';
    const resolvedTheme = isDark ? 'dark' : 'light';

    // Apply CSS root class, color-scheme, meta theme-color, and native Android status bar
    useEffect(() => {
        applyDocumentTheme(isDark);
        syncNativeStatusBar(isDark);
    }, [isDark]);

    const setThemePreference = useCallback((nextTheme) => {
        const normalized = nextTheme === 'dark' ? 'dark' : 'light';
        setThemePreferenceState(normalized);
        try {
            localStorage.setItem(THEME_STORAGE_KEY, normalized);
        } catch {
            // Ignore storage failures
        }
    }, []);

    const toggleTheme = useCallback(() => {
        setThemePreferenceState((prev) => {
            const next = prev === 'dark' ? 'light' : 'dark';
            try {
                localStorage.setItem(THEME_STORAGE_KEY, next);
            } catch {
                // Ignore storage failures
            }
            return next;
        });
    }, []);

    const value = useMemo(
        () => ({
            themePreference,
            resolvedTheme,
            isDark,
            setThemePreference,
            toggleTheme,
            cycleTheme: toggleTheme,
        }),
        [themePreference, resolvedTheme, isDark, setThemePreference, toggleTheme]
    );

    return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useTheme() {
    return useContext(ThemeContext);
}
