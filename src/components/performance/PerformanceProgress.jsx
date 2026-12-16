import React from 'react';

/**
 * Reusable Progress Bar for Performance Metrics
 * Caps visual fill between 0% and 100% to prevent overflow.
 */
export default function PerformanceProgress({ percentage = 0, variant = 'green' }) {
    const cappedPercentage = Math.min(100, Math.max(0, Number(percentage) || 0));

    return (
        <div className="perf-progress-track">
            <div
                className={`perf-progress-bar ${variant}`}
                style={{ width: `${cappedPercentage}%` }}
                role="progressbar"
                aria-valuenow={cappedPercentage}
                aria-valuemin={0}
                aria-valuemax={100}
            />
        </div>
    );
}
