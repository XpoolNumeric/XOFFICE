import React from 'react';
import PerformanceProgress from './PerformanceProgress';

/**
 * Metric row component displaying:
 * - Metric label and status badge
 * - Progress bar
 * - Left target/threshold and Right current value
 */
export default function PerformanceMetric({
    title,
    badgeText,
    badgeVariant = 'amber',
    percentage = 0,
    progressVariant = 'amber',
    footerLeftText,
    footerRightText,
    footerRightHighlight = false
}) {
    return (
        <div className="perf-metric-block">
            <div className="perf-metric-header">
                <span className="perf-metric-title">{title}</span>
                {badgeText && (
                    <span className={`perf-badge-pill ${badgeVariant}`}>
                        {badgeText}
                    </span>
                )}
            </div>

            <PerformanceProgress
                percentage={percentage}
                variant={progressVariant}
            />

            <div className="perf-metric-footer">
                <span className="perf-footer-left">{footerLeftText}</span>
                <span className={`perf-footer-right ${footerRightHighlight ? 'highlight' : ''}`}>
                    {footerRightText}
                </span>
            </div>
        </div>
    );
}
