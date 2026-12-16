import { Sun, Moon } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import './ThemeSwitcher.css';

/**
 * Compact 1-tap theme toggle button (Light <-> Dark) for topbars & headers.
 */
export function ThemeToggleButton({ className = '', size = 16 }) {
    const { isDark, toggleTheme } = useTheme();
    const modeLabel = isDark ? 'Dark Mode' : 'Light Mode';
    const nextLabel = isDark ? 'Light Mode' : 'Dark Mode';

    return (
        <button
            type="button"
            onClick={toggleTheme}
            className={`theme-toggle-icon-btn ${isDark ? 'is-dark' : ''} ${className}`}
            title={`${modeLabel} — Tap to switch to ${nextLabel}`}
            aria-label={`Switch theme to ${nextLabel}`}
        >
            {isDark ? <Moon size={size} /> : <Sun size={size} />}
        </button>
    );
}

/**
 * 2-option segmented selector (Light / Dark) for Profile & Drawer settings.
 */
export function ThemeModeSegmented({ compact = false }) {
    const { themePreference, setThemePreference } = useTheme();

    const options = [
        { id: 'light', label: 'Light', icon: Sun },
        { id: 'dark', label: 'Dark', icon: Moon },
    ];

    return (
        <div
            className={`theme-segmented ${compact ? 'compact' : ''}`}
            role="radiogroup"
            aria-label="Application theme mode"
        >
            {options.map((opt) => {
                const Icon = opt.icon;
                const active = themePreference === opt.id;
                return (
                    <button
                        key={opt.id}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setThemePreference(opt.id)}
                        className={`theme-segment-btn ${active ? 'active' : ''}`}
                    >
                        <Icon size={compact ? 14 : 15} />
                        <span>{opt.label}</span>
                    </button>
                );
            })}
        </div>
    );
}
