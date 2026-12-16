import React, { useState, useMemo } from 'react';
import {
  Clock,
  Search,
  CheckCircle,
  LogIn,
  LogOut,
  QrCode,
  Barcode,
  Layers,
  Sparkles,
} from 'lucide-react';

export default function RecentScans({ scans = [] }) {
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('all'); // 'all', 'checkedIn', 'checkedOut'

  const filteredScans = useMemo(() => {
    return scans.filter((item) => {
      const emp = item.employee || {};
      const empName = emp.name || item.employee_name || 'Staff';
      const empId = emp.employee_id || item.employee_id || '';

      const matchesSearch =
        !search.trim() ||
        empName.toLowerCase().includes(search.toLowerCase()) ||
        empId.toLowerCase().includes(search.toLowerCase());

      const isCheckedIn = !!(item.check_in || item.check_in_time);
      const isCheckedOut = !!(item.check_out || item.check_out_time);

      if (filterType === 'checkedIn') {
        return matchesSearch && isCheckedIn && !isCheckedOut;
      }
      if (filterType === 'checkedOut') {
        return matchesSearch && isCheckedOut;
      }
      return matchesSearch;
    });
  }, [scans, search, filterType]);

  return (
    <section className="recent-scans-card">
      <div className="section-heading recent-scans-heading">
        <Clock className="text-amber-500 shrink-0" size={20} />
        <div className="recent-scans-title-wrap">
          <h3>Today's Recent Scans</h3>
          <p>Real-time log of authentication check-ins and check-outs</p>
        </div>
      </div>

      {/* Filter toolbar */}
      <div className="scans-filter-row">
        <div className="scans-search">
          <Search size={14} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search recent scans..."
          />
        </div>

        <div className="filter-pill-group">
          <button
            className={`pill-btn ${filterType === 'all' ? 'active' : ''}`}
            onClick={() => setFilterType('all')}
          >
            All ({scans.length})
          </button>
          <button
            className={`pill-btn ${filterType === 'checkedIn' ? 'active' : ''}`}
            onClick={() => setFilterType('checkedIn')}
          >
            Active In
          </button>
          <button
            className={`pill-btn ${filterType === 'checkedOut' ? 'active' : ''}`}
            onClick={() => setFilterType('checkedOut')}
          >
            Checked Out
          </button>
        </div>
      </div>

      {/* Scans List */}
      <div className="scans-list-wrapper">
        {filteredScans.length === 0 ? (
          <div className="no-scans-message">
            <Sparkles size={24} className="text-amber-400 mb-2" />
            <p>No recent scans match the current filter.</p>
          </div>
        ) : (
          <div className="scans-feed">
            {filteredScans.map((scan) => {
              const emp = scan.employee || {};
              const inTime = scan.check_in || scan.check_in_time;
              const outTime = scan.check_out || scan.check_out_time;
              const isOut = !!outTime;

              return (
                <div key={scan.id} className="scan-item-card">
                  <div className="scan-left">
                    <div className="scan-avatar">
                      {emp.avatar_url ? (
                        <img src={emp.avatar_url} alt={emp.name} />
                      ) : (
                        emp.name?.charAt(0)?.toUpperCase() || 'U'
                      )}
                    </div>
                    <div className="scan-details">
                      <div className="scan-name-row">
                        <strong>{emp.name || 'Staff Member'}</strong>
                        <code className="scan-id-tag">
                          {emp.employee_id || scan.employee_id}
                        </code>
                      </div>
                      <div className="scan-subtext">
                        <span>{emp.job_role || 'Employee'}</span>
                        <span className="dot-sep">•</span>
                        <span className="scan-method-tag">
                          {scan.scan_method?.includes('qr') ? (
                            <QrCode size={11} />
                          ) : (
                            <Barcode size={11} />
                          )}
                          {scan.scan_method || 'barcode'}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="scan-right">
                    <div className="scan-times">
                      {inTime && (
                        <div className="time-badge in">
                          <LogIn size={11} />
                          <span>
                            IN:{' '}
                            {new Date(inTime).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      )}
                      {outTime && (
                        <div className="time-badge out">
                          <LogOut size={11} />
                          <span>
                            OUT:{' '}
                            {new Date(outTime).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="scan-status-wrap">
                      <span
                        className={`scan-action-badge ${
                          isOut ? 'checkout' : 'checkin'
                        }`}
                      >
                        {isOut ? 'CHECK-OUT' : 'CHECK-IN'}
                      </span>
                      {(Array.isArray(scan.work_sessions) && scan.work_sessions.length > 1) && (
                        <small className="hours-badge" style={{ marginLeft: 4 }}>
                          {scan.work_sessions.length} sessions
                        </small>
                      )}
                      {scan.total_hours > 0 && (
                        <small className="hours-badge">
                          {scan.total_hours} hrs
                        </small>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
}
