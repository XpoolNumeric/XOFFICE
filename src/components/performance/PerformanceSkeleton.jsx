import React from 'react';

/**
 * Skeleton placeholder while attendance calculations are computing.
 * Prevents displaying misleading 0% or 0.0 values.
 */
export default function PerformanceSkeleton() {
    return (
        <div className="perf-summary-card skeleton-card">
            <div className="perf-summary-header">
                <div className="perf-header-left">
                    <div className="perf-icon-box skeleton-box" />
                    <div>
                        <div className="skeleton-line skeleton-title" />
                        <div className="skeleton-line skeleton-subtitle" />
                    </div>
                </div>
                <div className="skeleton-badge" />
            </div>

            <div className="perf-skeleton-body">
                {[1, 2, 3].map(i => (
                    <div key={i} className="perf-metric-block">
                        <div className="perf-metric-header">
                            <div className="skeleton-line skeleton-metric-label" />
                            <div className="skeleton-badge-sm" />
                        </div>
                        <div className="skeleton-track" />
                        <div className="perf-metric-footer">
                            <div className="skeleton-line skeleton-footer-sm" />
                            <div className="skeleton-line skeleton-footer-sm" />
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
