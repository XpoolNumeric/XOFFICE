import React, { useEffect, useState } from 'react';
import { Award, AlertCircle } from 'lucide-react';
import PerformanceMetric from './PerformanceMetric';
import PerformanceSkeleton from './PerformanceSkeleton';
import { getEmployeePerformance } from '../../services/performanceService';
import './PerformanceSummary.css';

/**
 * PerformanceSummary Component
 * 
 * Production-ready presentation card strictly computed from live Supabase attendance records.
 * Adheres to the enterprise architecture: Supabase -> Service -> Pure Calculations -> UI Display.
 */
export default function PerformanceSummary({
    employeeId,
    performance: propPerformance,
    period = 'quarter',
    title = 'Performance Summary',
    subtitle = 'Aggregated tracking across monthly shifts',
    targetDate,
    cycleBadge,
    refreshTrigger,
    className = ''
}) {
    const [performance, setPerformance] = useState(propPerformance || null);
    const [loading, setLoading] = useState(!propPerformance && !!employeeId);
    const [error, setError] = useState(null);

    useEffect(() => {
        if (propPerformance) {
            setPerformance(propPerformance);
            setLoading(false);
            return;
        }

        if (!employeeId) {
            setLoading(false);
            return;
        }

        let isMounted = true;

        async function fetchPerformance() {
            setLoading(true);
            setError(null);
            try {
                const data = await getEmployeePerformance(employeeId, { period, targetDate });
                if (isMounted) {
                    setPerformance(data);
                }
            } catch (err) {
                console.error('Error in PerformanceSummary while calculating metrics:', err);
                if (isMounted) {
                    setError('Unable to calculate performance metrics.');
                }
            } finally {
                if (isMounted) {
                    setLoading(false);
                }
            }
        }

        fetchPerformance();

        return () => {
            isMounted = false;
        };
    }, [employeeId, propPerformance, period, targetDate, refreshTrigger]);

    if (loading) {
        return <PerformanceSkeleton />;
    }

    if (error) {
        return (
            <div className={`perf-summary-card ${className}`}>
                <div className="perf-summary-header">
                    <div className="perf-header-left">
                        <div className="perf-icon-box">
                            <Award size={22} />
                        </div>
                        <div>
                            <h2 className="perf-summary-title">{title}</h2>
                            <p className="perf-summary-subtitle">{subtitle}</p>
                        </div>
                    </div>
                </div>
                <div className="perf-empty-state">
                    <AlertCircle className="mx-auto text-amber-500 mb-2" size={24} />
                    <p className="perf-empty-title">{error}</p>
                </div>
            </div>
        );
    }

    const periodPill = cycleBadge || performance?.periodLabel || 'Audit Cycle Q3';
    const hasData = performance?.hasData;

    return (
        <div className={`perf-summary-card ${className}`}>
            {/* 1. Header */}
            <div className="perf-summary-header">
                <div className="perf-header-left">
                    <div className="perf-icon-box">
                        <Award size={22} />
                    </div>
                    <div>
                        <h2 className="perf-summary-title">{title}</h2>
                        <p className="perf-summary-subtitle">{subtitle}</p>
                    </div>
                </div>
                <span className="perf-cycle-badge">{periodPill}</span>
            </div>

            {/* 2. Body: Metrics or Empty State */}
            {!hasData ? (
                <div className="perf-empty-state">
                    <p className="perf-empty-title">No attendance data</p>
                    <p className="perf-empty-desc">
                        Complete your first attendance cycle to generate this metric.
                    </p>
                </div>
            ) : (
                <>
                    {/* Metric 1: Attendance Consistency */}
                    <PerformanceMetric
                        title="Attendance Consistency"
                        badgeText={performance.consistency.statusText}
                        badgeVariant={performance.consistency.badgeClass}
                        percentage={performance.consistency.percentage}
                        progressVariant={performance.consistency.badgeClass}
                        footerLeftText={`Threshold: ${performance.consistency.threshold}% required`}
                        footerRightText={`Current: ${performance.consistency.percentage}%`}
                    />

                    {/* Metric 2: Avg. Daily Hours */}
                    <PerformanceMetric
                        title="Avg. Daily Hours"
                        badgeText={performance.dailyHours.statusText}
                        badgeVariant={performance.dailyHours.badgeClass}
                        percentage={performance.dailyHours.percentage}
                        progressVariant={performance.dailyHours.badgeClass}
                        footerLeftText={`Target: ${performance.dailyHours.targetHours.toFixed(1)} Hrs / day`}
                        footerRightText={`Current: ${performance.dailyHours.avgHoursFormatted} Hrs`}
                    />

                    {/* Metric 3: Punctuality Score */}
                    <PerformanceMetric
                        title="Punctuality Score"
                        badgeText={performance.punctuality.statusText}
                        badgeVariant={performance.punctuality.badgeClass}
                        percentage={performance.punctuality.score}
                        progressVariant={performance.punctuality.badgeClass}
                        footerLeftText={`Target: > ${performance.punctuality.targetScore}%`}
                        footerRightText={performance.punctuality.footerRight}
                        footerRightHighlight={performance.punctuality.isOptimal}
                    />
                </>
            )}
        </div>
    );
}
