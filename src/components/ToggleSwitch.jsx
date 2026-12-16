import React from 'react';
import './ToggleSwitch.css';

/**
 * Modern notification-style ON/OFF Toggle Switch
 * Provides smooth sliding animation with high contrast active state.
 */
export default function ToggleSwitch({
    checked = false,
    onChange,
    disabled = false,
    showLabels = true,
    onLabel = 'ON',
    offLabel = 'OFF',
    size = 'md', // 'sm' | 'md' | 'lg'
    colorScheme = 'amber', // 'amber' | 'emerald' | 'blue'
    ariaLabel = 'Toggle permission'
}) {
    const handleToggle = (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (disabled || !onChange) return;
        onChange(!checked);
    };

    const handleKeyDown = (e) => {
        if (disabled) return;
        if (e.key === ' ' || e.key === 'Enter') {
            e.preventDefault();
            onChange && onChange(!checked);
        }
    };

    return (
        <div className={`toggle-switch-wrapper size-${size} ${disabled ? 'disabled' : ''}`}>
            <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-label={ariaLabel}
                disabled={disabled}
                onClick={handleToggle}
                onKeyDown={handleKeyDown}
                className={`toggle-switch-track color-${colorScheme} ${checked ? 'is-active' : 'is-inactive'}`}
            >
                <span className="toggle-switch-thumb">
                    {/* Inner glowing dot or check/dot indicator */}
                    <span className="toggle-thumb-inner" />
                </span>
            </button>

            {showLabels && (
                <span className={`toggle-status-label ${checked ? 'label-active' : 'label-inactive'}`}>
                    {checked ? onLabel : offLabel}
                </span>
            )}
        </div>
    );
}
