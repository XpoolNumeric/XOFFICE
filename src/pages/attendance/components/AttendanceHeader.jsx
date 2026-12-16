import React from 'react';
import { RefreshCw, ArrowLeft, Shield, User } from 'lucide-react';
import { useNavigate } from 'react-router-dom';

export default function AttendanceHeader({ user, isAdmin, onRefresh, loading }) {
  const navigate = useNavigate();

  return (
    <header className="attendance-header">
      <div className="header-left">
        <button
          type="button"
          className="header-back-btn"
          onClick={() => navigate('/')}
          title="Back to Dashboard"
        >
          <ArrowLeft size={18} />
        </button>

        <div className="header-title-box">
          <h1>Attendance Scanner</h1>
          <button
            type="button"
            className={`header-refresh-btn ${loading ? 'spinning' : ''}`}
            onClick={onRefresh}
            title="Refresh"
            disabled={loading}
          >
            <RefreshCw size={13} />
          </button>
        </div>
      </div>

      <div className="header-right">
      </div>
    </header>
  );
}
