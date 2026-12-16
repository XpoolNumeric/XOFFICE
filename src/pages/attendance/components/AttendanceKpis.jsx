import React from 'react';
import {
  Users,
  UserCheck,
  UserX,
  LogIn,
  LogOut,
  CalendarCheck,
  Home,
} from 'lucide-react';

export default function AttendanceKpis({ stats }) {
  const items = [
    {
      label: 'TOTAL EMPLOYEES',
      value: stats?.totalEmployees ?? 0,
      type: 'total',
      icon: Users,
    },
    {
      label: 'PRESENT',
      value: stats?.present ?? 0,
      type: 'present',
      icon: UserCheck,
    },
    {
      label: 'ABSENT',
      value: stats?.absent ?? 0,
      type: 'absent',
      icon: UserX,
    },
    {
      label: 'CHECKED IN',
      value: stats?.checkedIn ?? 0,
      type: 'checkin',
      icon: LogIn,
    },
    {
      label: 'CHECKED OUT',
      value: stats?.checkedOut ?? 0,
      type: 'checkout',
      icon: LogOut,
    },
  ];

  return (
    <section className="kpi-section">
      <div className="section-title-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <h3>Today's Attendance Overview</h3>
          <span className="live-pulse-badge">
            <span className="pulse-dot" /> LIVE
          </span>
        </div>

        {/* Additional Sub-metrics: On Leave & WFH */}
        <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
          <span style={{ fontSize: '11px', fontWeight: 700, padding: '3px 8px', borderRadius: '12px', background: '#dbeafe', color: '#1e40af', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <CalendarCheck size={12} /> {stats?.onLeave ?? 0} On Leave
          </span>
          <span style={{ fontSize: '11px', fontWeight: 700, padding: '3px 8px', borderRadius: '12px', background: '#ede9fe', color: '#6d28d9', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
            <Home size={12} /> {stats?.wfh ?? 0} WFH
          </span>
        </div>
      </div>

      <div className="kpi-grid-5">
        {items.map((item) => {
          const Icon = item.icon;
          return (
            <div key={item.label} className={`kpi-card-compact ${item.type}`}>
              <div className="kpi-compact-top">
                <span className="kpi-compact-label">{item.label}</span>
                <div className={`kpi-icon-pill ${item.type}`}>
                  <Icon size={15} />
                </div>
              </div>
              <div className="kpi-compact-value">{item.value}</div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
