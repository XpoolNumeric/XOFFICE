import React, { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Legend,
  CartesianGrid,
} from 'recharts';
import { getWeeklyAttendanceSummary } from '../attendanceService';
import { isNetworkPaused, logUnexpectedWarn, onNetworkRecovered } from '../../../utils/networkGuard';
import { TrendingUp, CalendarDays } from 'lucide-react';

export default function WeeklyAttendanceChart() {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let isMounted = true;
    const loadWeekly = () => {
      if (isNetworkPaused()) {
        if (isMounted) setLoading(false);
        return;
      }
      getWeeklyAttendanceSummary()
        .then((res) => {
          if (isMounted) {
            setData(res || []);
            setLoading(false);
          }
        })
        .catch((err) => {
          logUnexpectedWarn('Weekly chart fetch error:', err);
          if (isMounted) setLoading(false);
        });
    };

    loadWeekly();
    const unsubRecover = onNetworkRecovered(() => {
      loadWeekly();
    });

    return () => {
      isMounted = false;
      unsubRecover();
    };
  }, []);

  return (
    <section className="weekly-chart-card">
      <div className="section-heading">
        <div className="flex items-center gap-2">
          <TrendingUp className="text-amber-500" size={18} />
          <div>
            <h3>Weekly Attendance Trends</h3>
            <p>7-day attendance distribution across team</p>
          </div>
        </div>

        <span className="week-range-badge">
          <CalendarDays size={12} /> Past 7 Days
        </span>
      </div>

      <div className="clean-chart-wrapper" style={{ width: '100%', height: 230 }}>
        {loading ? (
          <div className="chart-loading">Loading attendance analytics...</div>
        ) : data.length === 0 ? (
          <div className="chart-empty">No attendance records found this week.</div>
        ) : (
          <ResponsiveContainer width="100%" height={230} minWidth={0}>
            <BarChart
              data={data}
              margin={{ top: 8, right: 8, left: -24, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border)" />
              <XAxis
                dataKey="day"
                tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                allowDecimals={false}
                tick={{ fontSize: 11, fill: 'var(--muted-foreground)' }}
                axisLine={false}
                tickLine={false}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0f172a',
                  borderRadius: '12px',
                  border: 'none',
                  color: '#ffffff',
                  fontSize: '12px',
                  boxShadow: '0 4px 16px rgba(0,0,0,0.18)',
                }}
                labelStyle={{ fontWeight: 'bold', color: '#fbbf24' }}
              />
              <Legend
                verticalAlign="top"
                align="right"
                iconType="circle"
                wrapperStyle={{ paddingBottom: '8px', fontSize: '11px', fontWeight: 600 }}
              />
              <Bar dataKey="present" name="Present" fill="#10b981" radius={[6, 6, 0, 0]} maxBarSize={20} />
              <Bar dataKey="late" name="Late" fill="#f59e0b" radius={[6, 6, 0, 0]} maxBarSize={20} />
              <Bar dataKey="absent" name="Absent" fill="#fb7185" radius={[6, 6, 0, 0]} maxBarSize={20} />
            </BarChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}
