import { memo, useEffect, useState } from 'react';

function formatDashboardParts(date) {
    let hours = date.getHours();
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const seconds = String(date.getSeconds()).padStart(2, '0');
    const ampm = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return {
        time: `${String(hours).padStart(2, '0')}:${minutes}:${seconds}`,
        ampm,
    };
}

/**
 * Isolated live clock component that keeps 1-second timer re-renders localized
 * to this small leaf node and pauses ticks when the document is hidden.
 */
function LiveClock({ variant = 'dashboard' }) {
    const [now, setNow] = useState(() => new Date());

    useEffect(() => {
        let timer = null;

        const startTicking = () => {
            if (timer) clearInterval(timer);
            if (typeof document !== 'undefined' && document.hidden) return;
            setNow(new Date());
            timer = setInterval(() => {
                if (typeof document === 'undefined' || !document.hidden) {
                    setNow(new Date());
                }
            }, 1000);
        };

        const handleVisibility = () => {
            if (document.hidden) {
                if (timer) {
                    clearInterval(timer);
                    timer = null;
                }
            } else {
                startTicking();
            }
        };

        startTicking();
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', handleVisibility);
        }

        return () => {
            if (timer) clearInterval(timer);
            if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', handleVisibility);
            }
        };
    }, []);

    if (variant === 'scanner') {
        return (
            <div className="hub-clock-details">
                <div className="hub-clock-time">
                    {now.toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                        hour12: true,
                    }).toLowerCase()}
                </div>
                <div className="hub-clock-date">
                    {now.toLocaleDateString('en-US', {
                        weekday: 'short',
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                    }).toUpperCase()}
                </div>
            </div>
        );
    }

    const parts = formatDashboardParts(now);
    return (
        <span className="clock-time">
            {parts.time}
            <span className="clock-ampm">{parts.ampm}</span>
        </span>
    );
}

export default memo(LiveClock);
