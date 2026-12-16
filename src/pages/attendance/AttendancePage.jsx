import React, { useEffect, useState, useCallback } from 'react';
import { Calendar, Clock3, ScanLine } from 'lucide-react';
import Layout from '../../components/Layout';
import { useAuth } from '../../context/AuthContext';
import { supabase } from '../../lib/supabase';
import './AttendancePage.css';

import ScannerPanel from './components/ScannerPanel';
import AttendanceKpis from './components/AttendanceKpis';
import ManualAttendance from './components/ManualAttendance';
import WeeklyAttendanceChart from './components/WeeklyAttendanceChart';
import RecentScans from './components/RecentScans';
import EmployeeAttendanceSummary from './components/EmployeeAttendanceSummary';
import GpsGeofenceStatusCard from './components/GpsGeofenceStatusCard';

import {
  getTodayAttendance,
  getAttendanceStats,
  processAttendanceScan,
} from './attendanceService';
import { soundSynth } from '../../utils/audioChime';
import { isNetworkPaused, logUnexpectedError, onNetworkRecovered } from '../../utils/networkGuard';

export default function AttendancePage({ user: propUser }) {
  const { user: authUser } = useAuth();
  const user = propUser || authUser;
  const isAdmin = user?.role === 'admin';

  const [scannerActive, setScannerActive] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [scanResult, setScanResult] = useState(null);
  const [stats, setStats] = useState(null);
  const [recentScans, setRecentScans] = useState([]);
  const [liveTime, setLiveTime] = useState(new Date());

  // Live ticking clock
  useEffect(() => {
    const timer = setInterval(() => setLiveTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const loadAttendance = useCallback(async () => {
    if (isNetworkPaused()) return;
    try {
      const [today, statistics] = await Promise.all([
        getTodayAttendance(user, isAdmin),
        isAdmin ? getAttendanceStats() : null,
      ]);

      setRecentScans(today || []);
      setStats(statistics);
    } catch (error) {
      logUnexpectedError('Attendance loading error:', error);
    }
  }, [user, isAdmin]);

  useEffect(() => {
    let active = true;
    const initTimer = setTimeout(() => {
      if (active) {
        loadAttendance();
      }
    }, 0);

    // Instant real-time synchronization for Admin & Employee portals
    const channel = supabase
      .channel('attendance-page-global-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'attendance' },
        () => {
          loadAttendance();
        }
      )
      .subscribe();

    const handleLocalUpdate = () => {
      loadAttendance();
    };
    window.addEventListener('attendance_updated', handleLocalUpdate);
    const unsubRecover = onNetworkRecovered(() => {
      if (active) loadAttendance();
    });

    return () => {
      active = false;
      clearTimeout(initTimer);
      supabase.removeChannel(channel);
      unsubRecover();
      window.removeEventListener('attendance_updated', handleLocalUpdate);
    };
  }, [loadAttendance]);

  // Instant optimistic KPI update from Manual Attendance save
  const handleInstantStatsUpdate = (newStats) => {
    setStats((prev) => ({
      ...prev,
      ...newStats,
    }));
  };

  const handleScan = async (employeeCode, attendanceType = 'office') => {
    if (!employeeCode) {
      await loadAttendance();
      return;
    }

    try {
      const result = await processAttendanceScan({
        employeeCode,
        scannerUser: user,
        attendanceType,
        scanMethod: attendanceType === 'wfh' ? 'wfh' : 'barcode',
      });

      setScanResult(result);

      if (result.success && (result.action === 'CHECKED_IN' || result.action === 'MARKED_PRESENT')) {
        setStats((prev) => {
          if (!prev) return prev;
          if (result.isResume) {
            return {
              ...prev,
              checkedIn: (prev.checkedIn || 0) + 1,
              checkedOut: Math.max(0, (prev.checkedOut || 0) - 1),
            };
          }
          const newPresent = (prev.present || 0) + 1;
          const newAbsent = Math.max(0, (prev.totalEmployees || 0) - newPresent);
          return {
            ...prev,
            present: newPresent,
            absent: newAbsent,
            checkedIn: (prev.checkedIn || 0) + 1,
          };
        });
      } else if (result.success && result.action === 'CHECKED_OUT') {
        setStats((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            checkedIn: Math.max(0, (prev.checkedIn || 0) - 1),
            checkedOut: (prev.checkedOut || 0) + 1,
          };
        });
      }

      if (soundEnabled) {
        if (result.action === 'CHECKED_OUT') {
          soundSynth.playCheckOutChime();
        } else if (result.action === 'ALREADY_COMPLETED') {
          soundSynth.playWarningChime();
        } else {
          soundSynth.playSuccessChime();
        }
      }

      await loadAttendance();

      // Auto-hide alert after 6 seconds
      setTimeout(() => {
        setScanResult((prev) => (prev === result ? null : prev));
      }, 6000);
    } catch (error) {
      if (soundEnabled) {
        soundSynth.playErrorChime();
      }

      setScanResult({
        success: false,
        message: error.message || 'Unable to process attendance.',
        employee: {
          name: 'Access Denied / Not Found',
          employee_id: employeeCode,
        },
      });
    }
  };

  const todayRecord = recentScans.find(
    (s) =>
      s.employee_id === user?.id ||
      (user?.employee_id && s.employee?.employee_id?.toLowerCase() === user.employee_id.toLowerCase()) ||
      (user?.barcode_value && s.employee?.barcode_value?.toLowerCase() === user.barcode_value.toLowerCase())
  );

  return (
    <Layout>
      <div className="attendance-page">
        <main className="attendance-content">
          {/* COMPACT HERO CARD WITH SEPARATED DATE & TIME BOXES */}
          <section className="attendance-info-card-compact">
            <div className="info-compact-left">
              <div className="compact-scanner-icon">
                <ScanLine size={18} />
              </div>
              <div>
                <h2>Attendance Scanner Hub</h2>
                <p>Real-time QR, Barcode &amp; manual authentication</p>
              </div>
            </div>

            <div className="scanner-datetime-boxes">
              <div className="scanner-mini-box date-box">
                <div className="clock-compact-icon">
                  <Calendar size={14} />
                </div>
                <div className="mini-box-text">
                  <small>DATE</small>
                  <strong>
                    {liveTime.toLocaleDateString([], {
                      weekday: 'short',
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                    })}
                  </strong>
                </div>
              </div>

              <div className="scanner-mini-box time-box">
                <div className="clock-compact-icon">
                  <Clock3 size={14} />
                </div>
                <div className="mini-box-text">
                  <small>TIME</small>
                  <strong>
                    {liveTime.toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </strong>
                </div>
              </div>
            </div>
          </section>

          {/* GPS CAMPUS GEOFENCING STATUS */}
          <GpsGeofenceStatusCard
            user={user}
            todayRecord={todayRecord}
            onAttendanceUpdated={loadAttendance}
          />

          {/* SCANNER CONTROL DESK */}
          <ScannerPanel
            active={scannerActive}
            onToggle={() => setScannerActive((v) => !v)}
            onScan={handleScan}
            soundEnabled={soundEnabled}
            setSoundEnabled={setSoundEnabled}
            user={user}
            isAdmin={isAdmin}
            scanResult={scanResult}
            onClearResult={() => setScanResult(null)}
            todayRecord={todayRecord}
          />

          {/* MANUAL ATTENDANCE (EXCEL-STYLE TABLE FOR EMPLOYEES & ADMINS) */}
          <ManualAttendance
            onSaved={loadAttendance}
            onInstantStatsUpdate={handleInstantStatsUpdate}
            user={user}
            isAdmin={isAdmin}
          />

          {/* ADMIN ONLY STATS, ANALYTICS & TODAY SCAN LOG */}
          {isAdmin && (
            <>
              <AttendanceKpis stats={stats} />
              <WeeklyAttendanceChart />
              <RecentScans scans={recentScans} />
            </>
          )}

          {/* EMPLOYEE ONLY SUMMARY */}
          {!isAdmin && (
            <EmployeeAttendanceSummary
              scans={recentScans}
              user={user}
              onPerformScan={handleScan}
            />
          )}
        </main>
      </div>
    </Layout>
  );
}
