import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import Layout from '../components/Layout';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { fetchEmployeesDirectory } from '../services/employeeDirectoryService';
import {
  sendAdminBroadcastNotification,
  sendTeamSeparatedBroadcasts,
  NOTIFICATION_TYPES
} from '../services/notificationService';
import {
  fetchScheduledNotifications,
  createScheduledNotification,
  dispatchScheduledNotificationJob,
  cancelScheduledNotification,
  deleteScheduledNotification,
  buildScheduledLocalDate,
  formatScheduledCountdown,
  SCHEDULED_NOTIF_EVENT,
} from '../services/scheduledNotificationService';
import { formatLocalDate, addLocalDays } from '../utils/dateUtils';
import {
  buildDepartmentTeams,
  normalizeTeamName,
  resolveSelectedTeamRecipients
} from '../utils/teamUtils';
import {
  isNetworkPaused,
  logUnexpectedError,
  onNetworkRecovered
} from '../utils/networkGuard';
import {
  Users,
  UserCheck,
  Shield,
  Layers,
  Send,
  Search,
  Check,
  CheckSquare,
  AlertTriangle,
  X,
  Smartphone,
  Loader2,
  BellRing,
  Megaphone,
  ChevronDown,
  ChevronUp,
  CalendarClock,
  Calendar,
  Clock,
  Trash2,
  Ban,
  Play,
  RefreshCw,
  CheckCircle2
} from 'lucide-react';
import './AdminBroadcast.css';

export default function AdminBroadcast() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();
  const [searchParams] = useSearchParams();

  // Route security
  useEffect(() => {
    if (user && user.role !== 'admin') {
      navigate('/');
    }
  }, [user, navigate]);

  // Audience & Form States
  const [targetType, setTargetType] = useState('all'); // 'all' | 'team' | 'particular' | 'admins'
  const [employees, setEmployees] = useState([]);
  const [loadingEmployees, setLoadingEmployees] = useState(true);
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState(new Set());
  const [searchQuery, setSearchQuery] = useState('');

  // Team-Wise Selection & Per-Team Compose States
  const [selectedTeamIds, setSelectedTeamIds] = useState(new Set());
  const [teamSearchQuery, setTeamSearchQuery] = useState('');
  const [teamMessageMode, setTeamMessageMode] = useState('shared'); // 'shared' | 'separate'
  const [perTeamDrafts, setPerTeamDrafts] = useState({});
  const [expandedTeamId, setExpandedTeamId] = useState(null);

  // Form Fields
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [targetScreen, setTargetScreen] = useState('/notifications');
  const [priority, setPriority] = useState('high'); // 'high' | 'normal'

  // Submission & Schedule States
  const [submitting, setSubmitting] = useState(false);
  const [deliveryMode, setDeliveryMode] = useState('now'); // 'now' | 'scheduled'
  const [scheduleDate, setScheduleDate] = useState(() => formatLocalDate());
  const [scheduleTime, setScheduleTime] = useState(() => {
    const d = new Date(Date.now() + 15 * 60 * 1000);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  });
  const [scheduledJobs, setScheduledJobs] = useState([]);
  const [loadingSchedules, setLoadingSchedules] = useState(false);
  const [usingLocalScheduleFallback, setUsingLocalScheduleFallback] = useState(false);
  const [busyJobId, setBusyJobId] = useState(null);
  const [clockTickMs, setClockTickMs] = useState(() => Date.now());

  const loadScheduledJobs = async () => {
    try {
      setLoadingSchedules(true);
      const { jobs, usingLocalFallback } = await fetchScheduledNotifications(user);
      setScheduledJobs(jobs || []);
      setUsingLocalScheduleFallback(Boolean(usingLocalFallback));
    } catch (err) {
      logUnexpectedError('Failed to load scheduled notifications:', err);
    } finally {
      setLoadingSchedules(false);
    }
  };

  useEffect(() => {
    loadScheduledJobs();
    const handleSchedEvent = (ev) => {
      const detail = ev?.detail || {};
      if (detail.action === 'dispatched' && detail.title) {
        toast?.success?.(
          `Scheduled notification "${detail.title}" delivered to ${detail.recipientCount || 0} recipient(s).`,
          'Scheduled Push Dispatched'
        );
      }
      loadScheduledJobs();
    };
    window.addEventListener(SCHEDULED_NOTIF_EVENT, handleSchedEvent);
    return () => window.removeEventListener(SCHEDULED_NOTIF_EVENT, handleSchedEvent);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hasPendingSchedules = useMemo(
    () =>
      deliveryMode === 'scheduled' ||
      scheduledJobs.some((j) => j.status === 'scheduled' || j.status === 'processing'),
    [deliveryMode, scheduledJobs]
  );

  useEffect(() => {
    if (!hasPendingSchedules) return undefined;
    const timer = setInterval(() => {
      setClockTickMs(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, [hasPendingSchedules]);

  const scheduledDatePreview = useMemo(
    () => (deliveryMode === 'scheduled' ? buildScheduledLocalDate(scheduleDate, scheduleTime) : null),
    [deliveryMode, scheduleDate, scheduleTime]
  );

  const applySchedulePreset = (presetType) => {
    setDeliveryMode('scheduled');
    const now = new Date();
    let target = new Date(now);
    if (presetType === '5m') {
      target = new Date(now.getTime() + 5 * 60 * 1000);
    } else if (presetType === '15m') {
      target = new Date(now.getTime() + 15 * 60 * 1000);
    } else if (presetType === '1h') {
      target = new Date(now.getTime() + 60 * 60 * 1000);
    } else if (presetType === 'tomorrow9') {
      const tomorrowStr = addLocalDays(now, 1);
      setScheduleDate(tomorrowStr);
      setScheduleTime('09:00');
      return;
    }
    setScheduleDate(formatLocalDate(target));
    setScheduleTime(`${String(target.getHours()).padStart(2, '0')}:${String(target.getMinutes()).padStart(2, '0')}`);
  };

  // Fetch all employees and Admins for audience selection
  useEffect(() => {
    let isMounted = true;

    const loadAudienceData = async () => {
      if (isNetworkPaused()) {
        if (isMounted) setLoadingEmployees(false);
        return;
      }
      try {
        setLoadingEmployees(true);
        const empList = await fetchEmployeesDirectory();
        if (!isMounted) return;

        setEmployees(empList || []);

        // Pre-select employee/admin or team if passed in query param
        const preselectId = searchParams.get('employeeId');
        const preselectTeam = searchParams.get('team');
        if (preselectId && (empList || []).some(e => e.id === preselectId)) {
          setTargetType('particular');
          setSelectedEmployeeIds(new Set([preselectId]));
        } else if (preselectTeam) {
          const deptTeams = buildDepartmentTeams(empList || []);
          const normalizedQuery = normalizeTeamName(preselectTeam).toLowerCase();
          const match = deptTeams.find(
            (t) =>
              t.name.toLowerCase() === preselectTeam.trim().toLowerCase() ||
              t.name.toLowerCase() === normalizedQuery
          );
          if (match) {
            setTargetType('team');
            setSelectedTeamIds(new Set([match.id]));
          }
        }
      } catch (err) {
        logUnexpectedError('Failed to load employees:', err);
        if (isMounted && !isNetworkPaused()) {
          toast?.error?.('Failed to load employees list', 'Error');
        }
      } finally {
        if (isMounted) setLoadingEmployees(false);
      }
    };

    loadAudienceData();
    const unsubRecover = onNetworkRecovered(() => {
      loadAudienceData();
    });

    return () => {
      isMounted = false;
      unsubRecover();
    };
  }, [searchParams]);

  // Filtered employees and admins for "Particular" mode
  const filteredEmployees = useMemo(() => {
    if (!employees) return [];
    return employees.filter((emp) => {
      const q = searchQuery.toLowerCase().trim();
      if (!q) return true;
      return (
        emp.name?.toLowerCase().includes(q) ||
        emp.employee_id?.toLowerCase().includes(q) ||
        emp.job_role?.toLowerCase().includes(q) ||
        emp.role?.toLowerCase().includes(q)
      );
    });
  }, [employees, searchQuery]);

  // Build Role & Department Teams (without chat custom groups)
  const departmentTeams = useMemo(() => buildDepartmentTeams(employees), [employees]);
  const allTeams = departmentTeams;

  const filteredDepartmentTeams = useMemo(() => {
    const q = teamSearchQuery.toLowerCase().trim();
    if (!q) return departmentTeams;
    return departmentTeams.filter(
      (t) =>
        t.name.toLowerCase().includes(q) ||
        t.members.some((m) => m.name?.toLowerCase().includes(q) || m.employee_id?.toLowerCase().includes(q))
    );
  }, [departmentTeams, teamSearchQuery]);

  const teamResolution = useMemo(
    () => resolveSelectedTeamRecipients(allTeams, selectedTeamIds),
    [allTeams, selectedTeamIds]
  );

  const isSeparatePerTeamActive =
    targetType === 'team' && teamMessageMode === 'separate' && teamResolution.selectedTeams.length > 1;

  // Automatically revert to shared compose mode if fewer than 2 teams remain selected
  useEffect(() => {
    if (selectedTeamIds.size <= 1 && teamMessageMode === 'separate') {
      setTeamMessageMode('shared');
    }
  }, [selectedTeamIds.size, teamMessageMode]);

  // Helper counts
  const totalEmployeesCount = employees.length;
  const adminCount = useMemo(
    () => employees.filter((e) => String(e?.role || '').trim().toLowerCase() === 'admin').length,
    [employees]
  );

  // Active recipient count calculation
  const activeRecipientCount = useMemo(() => {
    if (targetType === 'all') return totalEmployeesCount;
    if (targetType === 'admins') return adminCount;
    if (targetType === 'team') return teamResolution.recipientIds.length;
    return selectedEmployeeIds.size;
  }, [targetType, totalEmployeesCount, adminCount, teamResolution.recipientIds.length, selectedEmployeeIds]);

  // Team selection helpers
  const toggleTeam = (team) => {
    if (!team || team.memberIds.length === 0) return;
    setSelectedTeamIds((prev) => {
      const next = new Set(prev);
      if (next.has(team.id)) {
        next.delete(team.id);
      } else {
        next.add(team.id);
      }
      return next;
    });
  };

  const selectAllVisibleTeams = () => {
    setSelectedTeamIds((prev) => {
      const next = new Set(prev);
      filteredDepartmentTeams.forEach((team) => {
        if (team.memberIds.length > 0) next.add(team.id);
      });
      return next;
    });
  };

  const clearSelectedTeams = () => {
    setSelectedTeamIds(new Set());
  };

  const updatePerTeamDraft = (teamId, field, value) => {
    setPerTeamDrafts((prev) => ({
      ...prev,
      [teamId]: {
        title: prev[teamId]?.title || '',
        message: prev[teamId]?.message || '',
        [field]: value,
      },
    }));
  };

  // Employee selection helpers
  const toggleEmployee = (empId) => {
    setSelectedEmployeeIds((prev) => {
      const next = new Set(prev);
      if (next.has(empId)) {
        next.delete(empId);
      } else {
        next.add(empId);
      }
      return next;
    });
  };

  const selectAllFiltered = () => {
    setSelectedEmployeeIds((prev) => {
      const next = new Set(prev);
      filteredEmployees.forEach((emp) => next.add(emp.id));
      return next;
    });
  };

  const deselectAll = () => {
    setSelectedEmployeeIds(new Set());
  };

  // Handle Form Submission - Dispatches directly without second-time permission popup
  const handleSubmit = (e) => {
    e.preventDefault();

    if (targetType === 'team' && teamResolution.selectedTeams.length === 0) {
      toast?.warning?.('Please select at least one team', 'No Teams Selected');
      return;
    }

    if (isSeparatePerTeamActive) {
      for (const team of teamResolution.selectedTeams) {
        const draft = perTeamDrafts[team.id] || {};
        if (!draft.title?.trim() || !draft.message?.trim()) {
          toast?.warning?.(
            `Please enter both title and message for the "${team.name}" team`,
            'Team Message Required'
          );
          return;
        }
      }
      executeBroadcast();
      return;
    }

    if (!title.trim()) {
      toast?.warning?.('Please provide an announcement title', 'Title Required');
      return;
    }
    if (!message.trim()) {
      toast?.warning?.('Please provide an announcement message', 'Message Required');
      return;
    }
    if (targetType === 'particular' && selectedEmployeeIds.size === 0) {
      toast?.warning?.('Please select at least one employee or admin recipient', 'No Recipients');
      return;
    }

    if (deliveryMode === 'scheduled') {
      const targetDt = buildScheduledLocalDate(scheduleDate, scheduleTime);
      if (!targetDt || targetDt.getTime() <= Date.now() + 3000) {
        toast?.warning?.(
          'Please pick a future date and time (at least a few seconds ahead).',
          'Valid Future Time Required'
        );
        return;
      }
      executeScheduleBroadcast(targetDt);
      return;
    }

    // Direct immediate send
    executeBroadcast();
  };

  const executeScheduleBroadcast = async (targetDt) => {
    try {
      setSubmitting(true);

      const perTeamPayload = isSeparatePerTeamActive
        ? teamResolution.selectedTeams.map((team) => ({
            teamName: team.name,
            targetEmployeeIds: team.memberIds,
            title: (perTeamDrafts[team.id]?.title || '').trim(),
            message: (perTeamDrafts[team.id]?.message || '').trim(),
          }))
        : [];

      const { job, usingLocalFallback } = await createScheduledNotification({
        senderAdmin: user,
        targetType,
        targetEmployeeIds:
          targetType === 'team'
            ? teamResolution.recipientIds
            : Array.from(selectedEmployeeIds),
        targetTeamNames: targetType === 'team' ? teamResolution.selectedTeamNames : [],
        teamMessageMode: isSeparatePerTeamActive ? 'separate' : 'shared',
        perTeamDrafts: perTeamPayload,
        title: isSeparatePerTeamActive
          ? `${teamResolution.selectedTeams.length} Team Scheduled Announcements`
          : title.trim(),
        message: isSeparatePerTeamActive
          ? perTeamPayload.map((d) => `${d.teamName}: ${d.title}`).join(' • ')
          : message.trim(),
        targetScreen: targetScreen || '/notifications',
        priority,
        category: NOTIFICATION_TYPES.ANNOUNCEMENT,
        scheduledDateObj: targetDt,
        recipientCountPreview: activeRecipientCount,
      });

      const formattedTime = targetDt.toLocaleString('en-IN', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      });

      if (usingLocalFallback) {
        toast?.info?.(
          `Scheduled for ${formattedTime} (local browser timer mode — run SQL migration 026 for background server cron).`,
          'Notification Scheduled'
        );
      } else {
        toast?.success?.(
          `Scheduled sharply for ${formattedTime} (${job.recipient_count || activeRecipientCount} recipients).`,
          'Notification Scheduled'
        );
      }

      // Reset form cleanly
      setTitle('');
      setMessage('');
      if (targetType === 'particular') {
        setSelectedEmployeeIds(new Set());
      } else if (targetType === 'team') {
        setSelectedTeamIds(new Set());
        setPerTeamDrafts({});
        setTeamMessageMode('shared');
      }
      await loadScheduledJobs();
    } catch (err) {
      console.error('Schedule notification error:', err);
      toast?.error?.(err.message || 'Unable to schedule notification', 'Schedule Failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTriggerScheduledNow = async (job) => {
    try {
      setBusyJobId(job.id);
      const res = await dispatchScheduledNotificationJob(job, user, { forceNow: true });
      if (res?.alreadyHandled) {
        toast?.info?.('This scheduled notification was already processed.', 'Already Processed');
      } else if (res?.success) {
        toast?.success?.('Notification dispatched immediately.', 'Sent Now');
      } else {
        toast?.error?.(res?.error || 'Dispatch failed', 'Error');
      }
      await loadScheduledJobs();
    } finally {
      setBusyJobId(null);
    }
  };

  const handleCancelScheduled = async (jobId) => {
    try {
      setBusyJobId(jobId);
      await cancelScheduledNotification(jobId, user);
      toast?.info?.('Scheduled notification cancelled.', 'Cancelled');
      await loadScheduledJobs();
    } catch (err) {
      toast?.error?.(err.message || 'Could not cancel schedule', 'Error');
    } finally {
      setBusyJobId(null);
    }
  };

  const handleDeleteScheduled = async (jobId) => {
    try {
      setBusyJobId(jobId);
      await deleteScheduledNotification(jobId, user);
      await loadScheduledJobs();
    } catch (err) {
      toast?.error?.(err.message || 'Could not delete item', 'Error');
    } finally {
      setBusyJobId(null);
    }
  };

  const executeBroadcast = async () => {
    try {
      setSubmitting(true);

      let result;
      if (isSeparatePerTeamActive) {
        const teamBroadcasts = teamResolution.selectedTeams.map((team) => ({
          teamName: team.name,
          targetEmployeeIds: team.memberIds,
          title: (perTeamDrafts[team.id]?.title || '').trim(),
          message: (perTeamDrafts[team.id]?.message || '').trim(),
        }));

        result = await sendTeamSeparatedBroadcasts({
          senderAdmin: user,
          teamBroadcasts,
          priority,
          targetScreen: targetScreen || '/notifications',
          category: NOTIFICATION_TYPES.ANNOUNCEMENT,
        });
      } else {
        const selectedRecipientRows =
          targetType === 'particular'
            ? employees.filter((emp) => selectedEmployeeIds.has(emp.id))
            : [];

        result = await sendAdminBroadcastNotification({
          senderAdmin: user,
          targetType,
          targetEmployeeIds:
            targetType === 'team'
              ? teamResolution.recipientIds
              : Array.from(selectedEmployeeIds),
          selectedRecipients: selectedRecipientRows,
          targetTeamNames:
            targetType === 'team' ? teamResolution.selectedTeamNames : [],
          title: title.trim(),
          message: message.trim(),
          priority,
          targetScreen: targetScreen || '/notifications',
          category: NOTIFICATION_TYPES.ANNOUNCEMENT,
        });
      }

      if (result.success) {
        const pushRes = result.pushResult;
        const successScopeLabel = isSeparatePerTeamActive
          ? `${result.teamCount} separate team notification(s) covering ${result.recipientCount} member(s)`
          : targetType === 'team'
            ? `${teamResolution.selectedTeamNames.join(', ')} team (${result.recipientCount} recipient(s))`
            : `${result.recipientCount} recipient(s)`;

        if (pushRes && pushRes.success === false && pushRes.error) {
          toast?.warning?.(
            `Saved to inbox for ${successScopeLabel}, but push dispatch reported: ${pushRes.error}`,
            'Partial Delivery'
          );
        } else if (pushRes && pushRes.success === false) {
          toast?.warning?.(
            `Saved to inbox for ${successScopeLabel}, but registered push tokens were invalid or unreachable.`,
            'Partial Delivery'
          );
        } else if (pushRes && typeof pushRes.sent === 'number' && pushRes.sent === 0) {
          toast?.info?.(
            `Saved to inbox for ${successScopeLabel} (0 active mobile push devices registered for recipient).`,
            'Announcement Saved'
          );
        } else if (pushRes && typeof pushRes.sent === 'number') {
          toast?.success?.(
            `Dispatched to ${successScopeLabel} (${pushRes.sent} active mobile device${pushRes.sent === 1 ? '' : 's'} notified).`,
            'Announcement Sent'
          );
        } else {
          toast?.success?.(
            `Announcement successfully dispatched to ${successScopeLabel}!`,
            'Announcement Sent'
          );
        }

        // Reset form cleanly
        setTitle('');
        setMessage('');
        if (targetType === 'particular') {
          setSelectedEmployeeIds(new Set());
        } else if (targetType === 'team') {
          setSelectedTeamIds(new Set());
          setPerTeamDrafts({});
          setTeamMessageMode('shared');
        }
      } else {
        toast?.error?.(result.error || 'Failed to dispatch announcement', 'Error');
      }
    } catch (err) {
      console.error('Announcement dispatch error:', err);
      toast?.error?.(err.message || 'An error occurred during push broadcast', 'Failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Layout>
      <div className="admin-broadcast-container">
        {/* HEADER BAR */}
        <header className="broadcast-header">
          <div className="broadcast-header-left">
            <div className="broadcast-title-symbol" aria-hidden="true">
              <Megaphone size={20} />
            </div>
            <h1 className="broadcast-main-title">Announcement Center</h1>
          </div>

          <div className="broadcast-header-stats">
            <div className="broadcast-stat-pill">
              <Smartphone size={15} />
              <span>
                <strong>{totalEmployeesCount}</strong> Total Registered
              </span>
            </div>
          </div>
        </header>

        {/* MAIN FOCUSED COMPOSE CONTAINER */}
        <div className="broadcast-content-wrap">
          <form onSubmit={handleSubmit} noValidate className="broadcast-form-card">
            {/* SECTION 1: TARGET AUDIENCE */}
            <div className="form-section">
              <div className="section-label-row">
                <span className="step-badge">1</span>
                <label className="section-title">Select Target Audience</label>
              </div>

              <div className="audience-cards-grid">
                {/* Option A: All Employees and Admins */}
                <div
                  className={`audience-card ${targetType === 'all' ? 'active' : ''}`}
                  onClick={() => setTargetType('all')}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setTargetType('all');
                    }
                  }}
                >
                  <div className="audience-card-icon audience-all">
                    <Users size={22} />
                  </div>
                  <div className="audience-card-info">
                    <div className="audience-card-title">All Employees and Admins</div>
                    <div className="audience-card-desc">
                      Broadcast to everyone across the company
                    </div>
                  </div>
                  <span className="audience-count-badge">{totalEmployeesCount} members</span>
                </div>

                {/* Option B: Team-Wise Notification */}
                <div
                  className={`audience-card ${targetType === 'team' ? 'active' : ''}`}
                  onClick={() => setTargetType('team')}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setTargetType('team');
                    }
                  }}
                >
                  <div className="audience-card-icon audience-team">
                    <Layers size={22} />
                  </div>
                  <div className="audience-card-info">
                    <div className="audience-card-title">Team-Wise</div>
                    <div className="audience-card-desc">
                      Send separate alerts to specific teams
                    </div>
                  </div>
                  <span className="audience-count-badge">
                    {selectedTeamIds.size > 0
                      ? `${selectedTeamIds.size} team(s) • ${teamResolution.recipientIds.length}`
                      : `${allTeams.length} teams`}
                  </span>
                </div>

                {/* Option C: Particular Employees and Admins */}
                <div
                  className={`audience-card ${targetType === 'particular' ? 'active' : ''}`}
                  onClick={() => setTargetType('particular')}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setTargetType('particular');
                    }
                  }}
                >
                  <div className="audience-card-icon audience-particular">
                    <UserCheck size={22} />
                  </div>
                  <div className="audience-card-info">
                    <div className="audience-card-title">Particular Employees and Admins</div>
                    <div className="audience-card-desc">
                      Choose one or multiple specific employees and admins
                    </div>
                  </div>
                  <span className="audience-count-badge">
                    {selectedEmployeeIds.size} selected
                  </span>
                </div>

                {/* Option D: Only Admins */}
                <div
                  className={`audience-card ${targetType === 'admins' ? 'active' : ''}`}
                  onClick={() => setTargetType('admins')}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setTargetType('admins');
                    }
                  }}
                >
                  <div className="audience-card-icon audience-admins">
                    <Shield size={22} />
                  </div>
                  <div className="audience-card-info">
                    <div className="audience-card-title">Only Admins</div>
                    <div className="audience-card-desc">
                      Private announcement restricted to administrators
                    </div>
                  </div>
                  <span className="audience-count-badge">{adminCount} admins</span>
                </div>
              </div>

              {/* TEAM-WISE PICKER ACCORDION (WHEN TEAM IS SELECTED) */}
              {targetType === 'team' && (
                <div className="particular-picker-box team-picker-box">
                  <div className="picker-toolbar">
                    <div className="picker-search-wrap">
                      <Search size={15} />
                      <input
                        type="text"
                        placeholder="Search teams or members..."
                        value={teamSearchQuery}
                        onChange={(e) => setTeamSearchQuery(e.target.value)}
                      />
                      {teamSearchQuery && (
                        <button
                          type="button"
                          className="clear-search-btn"
                          onClick={() => setTeamSearchQuery('')}
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>

                    <div className="picker-actions">
                      <button
                        type="button"
                        className="picker-action-btn"
                        onClick={selectAllVisibleTeams}
                      >
                        <CheckSquare size={14} />
                        <span>Select All</span>
                      </button>
                      {selectedTeamIds.size > 0 && (
                        <button
                          type="button"
                          className="picker-action-btn picker-action-clear"
                          onClick={clearSelectedTeams}
                        >
                          <span>Deselect ({selectedTeamIds.size})</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="team-picker-scroll">
                    {loadingEmployees ? (
                      <div className="picker-empty-state">Loading teams and members...</div>
                    ) : filteredDepartmentTeams.length === 0 ? (
                      <div className="picker-empty-state">No matching teams found</div>
                    ) : (
                      <div className="team-group-section">
                        <div className="team-group-heading">
                          <Layers size={13} />
                          <span>Role &amp; Department Teams ({filteredDepartmentTeams.length})</span>
                        </div>
                        <div className="team-cards-grid">
                          {filteredDepartmentTeams.map((team) => {
                            const isSelected = selectedTeamIds.has(team.id);
                            const isExpanded = expandedTeamId === team.id;
                            return (
                              <div
                                key={team.id}
                                className={`team-select-card ${isSelected ? 'selected' : ''}`}
                                onClick={() => toggleTeam(team)}
                              >
                                <div className="team-card-top">
                                  <div className="emp-checkbox">
                                    {isSelected ? (
                                      <div className="checked-box">
                                        <Check size={12} />
                                      </div>
                                    ) : (
                                      <div className="unchecked-box" />
                                    )}
                                  </div>
                                  <div className="team-card-meta">
                                    <span className="team-card-name">{team.name}</span>
                                    <span className="team-card-count">
                                      {team.members.length} {team.members.length === 1 ? 'member' : 'members'}
                                    </span>
                                  </div>
                                  <button
                                    type="button"
                                    className="team-expand-btn"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setExpandedTeamId(isExpanded ? null : team.id);
                                    }}
                                    title={isExpanded ? 'Hide members' : 'View members'}
                                    aria-label={isExpanded ? `Hide ${team.name} members` : `Show ${team.name} members`}
                                  >
                                    {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                  </button>
                                </div>
                                <div className="team-member-preview">
                                  {team.members.slice(0, 3).map((m) => m.name).join(', ')}
                                  {team.members.length > 3 ? ` +${team.members.length - 3} more` : ''}
                                </div>
                                {isExpanded && (
                                  <div className="team-members-chips" onClick={(e) => e.stopPropagation()}>
                                    {team.members.map((m) => (
                                      <span key={m.id} className="team-member-chip">
                                        {m.name} ({m.employee_id})
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* SELECTED TEAMS SUMMARY & SEPARATE PER-TEAM MODE TOGGLE */}
                  {teamResolution.selectedTeams.length > 0 && (
                    <div className="team-selection-summary">
                      <div className="team-summary-info">
                        <strong>Target:</strong>{' '}
                        <span>{teamResolution.selectedTeamNames.join(', ')}</span>
                        <span className="team-summary-count">
                          ({teamResolution.recipientIds.length} unique recipient{teamResolution.recipientIds.length === 1 ? '' : 's'})
                        </span>
                      </div>

                      {teamResolution.selectedTeams.length > 1 && (
                        <div className="team-dispatch-mode-toggle">
                          <button
                            type="button"
                            className={`team-mode-btn ${teamMessageMode === 'shared' ? 'active' : ''}`}
                            onClick={() => setTeamMessageMode('shared')}
                          >
                            One Message for Selected Teams
                          </button>
                          <button
                            type="button"
                            className={`team-mode-btn ${teamMessageMode === 'separate' ? 'active' : ''}`}
                            onClick={() => setTeamMessageMode('separate')}
                          >
                            Separate Message Per Team
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* EMPLOYEE PICKER ACCORDION (WHEN PARTICULAR IS SELECTED) */}
              {targetType === 'particular' && (
                <div className="particular-picker-box">
                  <div className="picker-toolbar">
                    <div className="picker-search-wrap">
                      <Search size={15} />
                      <input
                        type="text"
                        placeholder="Search employee or admin..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                      />
                      {searchQuery && (
                        <button
                          type="button"
                          className="clear-search-btn"
                          onClick={() => setSearchQuery('')}
                        >
                          <X size={14} />
                        </button>
                      )}
                    </div>

                    <div className="picker-actions">
                      <button
                        type="button"
                        className="picker-action-btn"
                        onClick={selectAllFiltered}
                      >
                        <CheckSquare size={14} />
                        <span>Select All</span>
                      </button>
                      {selectedEmployeeIds.size > 0 && (
                        <button
                          type="button"
                          className="picker-action-btn picker-action-clear"
                          onClick={deselectAll}
                        >
                          <span>Deselect ({selectedEmployeeIds.size})</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* EMPLOYEES AND ADMINS CHECKLIST */}
                  <div className="employees-checklist-scroll">
                    {loadingEmployees ? (
                      <div className="picker-empty-state">Loading employees and admins...</div>
                    ) : filteredEmployees.length === 0 ? (
                      <div className="picker-empty-state">No matching employees or admins found</div>
                    ) : (
                      filteredEmployees.map((emp) => {
                        const isSelected = selectedEmployeeIds.has(emp.id);
                        const isEmpAdmin = String(emp.role || '').trim().toLowerCase() === 'admin';
                        return (
                          <div
                            key={emp.id}
                            className={`employee-check-item ${isSelected ? 'selected' : ''}`}
                            onClick={() => toggleEmployee(emp.id)}
                          >
                            <div className="emp-checkbox">
                              {isSelected ? (
                                <div className="checked-box">
                                  <Check size={12} />
                                </div>
                              ) : (
                                <div className="unchecked-box" />
                              )}
                            </div>

                            <div className="emp-avatar-wrapper">
                              {emp.avatar_url ? (
                                <img
                                  src={emp.avatar_url}
                                  alt={emp.name}
                                  className="emp-avatar-img"
                                />
                              ) : (
                                <div className="emp-avatar-fallback">
                                  {emp.name?.[0]?.toUpperCase() || 'U'}
                                </div>
                              )}
                            </div>

                            <div className="emp-details-col">
                              <span className="emp-name">{emp.name}</span>
                              <span className="emp-meta">
                                {emp.employee_id} • {emp.job_role || (isEmpAdmin ? 'Administrator' : 'Staff')}
                              </span>
                            </div>

                            {isEmpAdmin && (
                              <span className="emp-admin-pill">Admin</span>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* SECTION 2: ANNOUNCEMENT DETAILS */}
            <div className="form-section">
              <div className="section-label-row">
                <span className="step-badge">2</span>
                <label className="section-title">Announcement Details</label>
              </div>

              {isSeparatePerTeamActive ? (
                <div className="separate-teams-composer-list">
                  {teamResolution.selectedTeams.map((team) => {
                    const draft = perTeamDrafts[team.id] || { title: '', message: '' };
                    return (
                      <div key={team.id} className="separate-team-compose-card">
                        <div className="separate-team-compose-header">
                          <div className="separate-team-badge">
                            <Layers size={14} />
                            <span>{team.name}</span>
                          </div>
                          <span className="separate-team-member-count">
                            {team.memberIds.length} {team.memberIds.length === 1 ? 'recipient' : 'recipients'}
                          </span>
                        </div>

                        <div className="input-group">
                          <div className="input-label-row">
                            <label>{team.name} — Announcement Title</label>
                            <span className={`char-count ${(draft.title || '').length >= 75 ? 'warn' : ''}`}>
                              {(draft.title || '').length}/80
                            </span>
                          </div>
                          <input
                            type="text"
                            className="broadcast-input"
                            placeholder={`e.g. [${team.name}] Team update / sprint sync at 4 PM`}
                            value={draft.title}
                            maxLength={80}
                            onChange={(e) => updatePerTeamDraft(team.id, 'title', e.target.value)}
                            required
                          />
                        </div>

                        <div className="input-group">
                          <div className="input-label-row">
                            <label>{team.name} — Message</label>
                            <span className={`char-count ${(draft.message || '').length >= 280 ? 'warn' : ''}`}>
                              {(draft.message || '').length}/300
                            </span>
                          </div>
                          <textarea
                            className="broadcast-textarea"
                            placeholder={`Enter separate notification message for the ${team.name} team...`}
                            value={draft.message}
                            maxLength={300}
                            rows={3}
                            onChange={(e) => updatePerTeamDraft(team.id, 'message', e.target.value)}
                            required
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <>
                  {/* TITLE INPUT */}
                  <div className="input-group">
                    <div className="input-label-row">
                      <label>
                        {targetType === 'team' && teamResolution.selectedTeamNames.length === 1
                          ? `Announcement Title (${teamResolution.selectedTeamNames[0]} Team)`
                          : 'Announcement Title'}
                      </label>
                      <span className={`char-count ${title.length >= 75 ? 'warn' : ''}`}>
                        {title.length}/80
                      </span>
                    </div>
                    <input
                      type="text"
                      className="broadcast-input"
                      placeholder="e.g. 📢 Important Office Townhall Meeting at 4:00 PM"
                      value={title}
                      maxLength={80}
                      onChange={(e) => setTitle(e.target.value)}
                      required
                    />
                  </div>

                  {/* MESSAGE TEXTAREA */}
                  <div className="input-group">
                    <div className="input-label-row">
                      <label>Announcement Message</label>
                      <span className={`char-count ${message.length >= 280 ? 'warn' : ''}`}>
                        {message.length}/300
                      </span>
                    </div>
                    <textarea
                      className="broadcast-textarea"
                      placeholder="Enter the announcement message that will pop up on recipients' mobile status bars and lockscreens..."
                      value={message}
                      maxLength={300}
                      rows={4}
                      onChange={(e) => setMessage(e.target.value)}
                      required
                    />
                  </div>
                </>
              )}

              {/* TARGET SCREEN & PRIORITY ROW */}
              <div className="form-two-cols">
                {/* TARGET SCREEN */}
                <div className="input-group">
                  <div className="input-label-row">
                    <label>When tapped, open screen:</label>
                  </div>
                  <select
                    className="broadcast-select"
                    value={targetScreen}
                    onChange={(e) => setTargetScreen(e.target.value)}
                  >
                    <option value="/notifications">🔔 Notifications Center (/notifications)</option>
                    <option value="/">📊 Dashboard (/)</option>
                    <option value="/chat">💬 Team Chat (/chat)</option>
                    <option value="/tasks">📋 Tasks Board (/tasks)</option>
                    <option value="/attendance">⏰ Attendance & Scanner (/attendance)</option>
                    <option value="/leaves">📅 Leave Requests (/leaves)</option>
                    <option value="/expenses">💰 Expense Manager (/expenses)</option>
                  </select>
                </div>

                {/* PRIORITY */}
                <div className="input-group">
                  <div className="input-label-row">
                    <label>Notification Priority:</label>
                  </div>
                  <div className="priority-toggle-row">
                    <button
                      type="button"
                      className={`priority-toggle-btn ${priority === 'high' ? 'active-high' : ''}`}
                      onClick={() => setPriority('high')}
                    >
                      <AlertTriangle size={14} />
                      <span>High (Heads-Up & Sound)</span>
                    </button>
                    <button
                      type="button"
                      className={`priority-toggle-btn ${priority === 'normal' ? 'active-normal' : ''}`}
                      onClick={() => setPriority('normal')}
                    >
                      <BellRing size={14} />
                      <span>Standard</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* SECTION 3: SCHEDULE DELIVERY (OPTIONAL EXACT DATE & TIME) */}
            <div className="form-section schedule-delivery-section">
              <div className="section-label-row">
                <span className="step-badge">3</span>
                <label className="section-title">Delivery Schedule</label>
              </div>

              <div className="schedule-mode-tabs">
                <button
                  type="button"
                  className={`schedule-mode-tab ${deliveryMode === 'now' ? 'active' : ''}`}
                  onClick={() => setDeliveryMode('now')}
                >
                  <Send size={15} />
                  <span>Send Immediately</span>
                </button>
                <button
                  type="button"
                  className={`schedule-mode-tab ${deliveryMode === 'scheduled' ? 'active' : ''}`}
                  onClick={() => setDeliveryMode('scheduled')}
                >
                  <CalendarClock size={15} />
                  <span>Schedule Date &amp; Time</span>
                </button>
              </div>

              {deliveryMode === 'scheduled' && (
                <div className="schedule-picker-panel">
                  <div className="schedule-quick-presets">
                    <span className="schedule-presets-label">Quick Presets:</span>
                    <button type="button" className="schedule-preset-chip" onClick={() => applySchedulePreset('5m')}>
                      +5 Mins
                    </button>
                    <button type="button" className="schedule-preset-chip" onClick={() => applySchedulePreset('15m')}>
                      +15 Mins
                    </button>
                    <button type="button" className="schedule-preset-chip" onClick={() => applySchedulePreset('1h')}>
                      +1 Hour
                    </button>
                    <button type="button" className="schedule-preset-chip" onClick={() => applySchedulePreset('tomorrow9')}>
                      Tomorrow 9:00 AM
                    </button>
                  </div>

                  <div className="form-two-cols">
                    <div className="input-group">
                      <div className="input-label-row">
                        <label htmlFor="schedule-date-input">Schedule Date</label>
                      </div>
                      <div className="schedule-input-wrap">
                        <Calendar size={15} className="schedule-input-icon" />
                        <input
                          id="schedule-date-input"
                          type="date"
                          className="broadcast-input schedule-input-with-icon"
                          min={formatLocalDate()}
                          value={scheduleDate}
                          onChange={(e) => setScheduleDate(e.target.value)}
                          required
                        />
                      </div>
                    </div>

                    <div className="input-group">
                      <div className="input-label-row">
                        <label htmlFor="schedule-time-input">Schedule Time (Exact :00s)</label>
                      </div>
                      <div className="schedule-input-wrap">
                        <Clock size={15} className="schedule-input-icon" />
                        <input
                          id="schedule-time-input"
                          type="time"
                          className="broadcast-input schedule-input-with-icon"
                          value={scheduleTime}
                          onChange={(e) => setScheduleTime(e.target.value)}
                          required
                        />
                      </div>
                    </div>
                  </div>

                  {scheduledDatePreview && (
                    <div
                      className={`schedule-preview-banner ${
                        scheduledDatePreview.getTime() <= clockTickMs + 3000 ? 'is-past' : ''
                      }`}
                    >
                      <CalendarClock size={16} />
                      <div className="schedule-preview-text">
                        <strong>
                          {scheduledDatePreview.getTime() <= clockTickMs + 3000
                            ? 'Selected date/time is in the past — please pick a future time.'
                            : `Sharp delivery: ${scheduledDatePreview.toLocaleString('en-IN', {
                                day: '2-digit',
                                month: 'short',
                                year: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: true,
                              })}`}
                        </strong>
                        {scheduledDatePreview.getTime() > clockTickMs + 3000 && (
                          <span className="schedule-countdown-pill">
                            {formatScheduledCountdown(scheduledDatePreview.toISOString(), clockTickMs)}
                          </span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* ACTION BUTTON */}
            <div className="broadcast-submit-box">
              <button
                type="submit"
                disabled={submitting || activeRecipientCount === 0}
                className={`broadcast-send-btn ${deliveryMode === 'scheduled' ? 'is-schedule-mode' : ''}`}
              >
                {submitting ? (
                  <Loader2 size={18} className="btn-spinner" />
                ) : deliveryMode === 'scheduled' ? (
                  <CalendarClock size={18} />
                ) : (
                  <Send size={18} />
                )}
                <span>
                  {submitting
                    ? deliveryMode === 'scheduled'
                      ? 'Scheduling Notification...'
                      : 'Sending Announcement...'
                    : deliveryMode === 'scheduled'
                      ? `Schedule Notification (${activeRecipientCount} Recipient${activeRecipientCount === 1 ? '' : 's'})`
                      : isSeparatePerTeamActive
                        ? `Send ${teamResolution.selectedTeams.length} Separate Team Notifications (${activeRecipientCount} Recipients)`
                        : `Send Announcement to ${activeRecipientCount} Recipient(s)`}
                </span>
              </button>
            </div>
          </form>

          {/* BOTTOM SECTION: SCHEDULED NOTIFICATIONS QUEUE & HISTORY */}
          <section className="scheduled-queue-card" aria-label="Scheduled Notifications">
            <div className="scheduled-queue-header">
              <div className="scheduled-queue-title-wrap">
                <div className="scheduled-queue-icon">
                  <CalendarClock size={18} />
                </div>
                <div>
                  <h2 className="scheduled-queue-title">Scheduled Notifications</h2>
                  <p className="scheduled-queue-sub">
                    Fires automatically at the exact scheduled date &amp; time
                  </p>
                </div>
              </div>

              <button
                type="button"
                className="scheduled-refresh-btn"
                onClick={loadScheduledJobs}
                disabled={loadingSchedules}
                title="Refresh scheduled notifications"
              >
                <RefreshCw size={14} className={loadingSchedules ? 'btn-spinner' : ''} />
                <span>Refresh</span>
              </button>
            </div>

            {usingLocalScheduleFallback && (
              <div className="scheduled-local-notice">
                Using device timer mode cleanly while DB migration <code>026_scheduled_notifications.sql</code> is pending in Supabase Cloud. Keep Xoffice open on an active Admin session for local delivery, or apply migration 026 + Edge Function for background cloud dispatch.
              </div>
            )}

            {loadingSchedules && scheduledJobs.length === 0 ? (
              <div className="scheduled-empty-state">Loading scheduled notifications...</div>
            ) : scheduledJobs.length === 0 ? (
              <div className="scheduled-empty-state">
                <CalendarClock size={26} />
                <span>No scheduled notifications yet. Pick &ldquo;Schedule Date &amp; Time&rdquo; above to queue one.</span>
              </div>
            ) : (
              <div className="scheduled-jobs-list">
                {scheduledJobs.map((job) => {
                  const isPending = job.status === 'scheduled';
                  const isBusy = busyJobId === job.id;
                  const targetDateLabel = job.scheduled_for
                    ? new Date(job.scheduled_for).toLocaleString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: true,
                      })
                    : '--';
                  const audienceLabel =
                    job.target_type === 'all'
                      ? 'All Employees & Admins'
                      : job.target_type === 'admins'
                        ? 'Only Admins'
                        : job.target_type === 'team'
                          ? `Team: ${(job.target_team_names || []).join(', ') || 'Selected Teams'}`
                          : `Particular (${job.recipient_count || (job.target_employee_ids || []).length})`;

                  return (
                    <div key={job.id} className={`scheduled-job-item status-${job.status}`}>
                      <div className="scheduled-job-top">
                        <div className="scheduled-job-badges">
                          <span className={`scheduled-status-pill pill-${job.status}`}>
                            {job.status === 'sent' && <CheckCircle2 size={12} />}
                            {job.status === 'scheduled' && <Clock size={12} />}
                            <span>{job.status.toUpperCase()}</span>
                          </span>
                          <span className="scheduled-audience-pill">{audienceLabel}</span>
                        </div>

                        <div className="scheduled-time-meta">
                          <Calendar size={13} />
                          <span>{targetDateLabel}</span>
                          {isPending && (
                            <span className="scheduled-live-countdown">
                              {formatScheduledCountdown(job.scheduled_for, clockTickMs)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="scheduled-job-body">
                        <h3 className="scheduled-job-title">{job.title || 'Announcement'}</h3>
                        <p className="scheduled-job-message">{job.message}</p>
                        {job.sent_at && (
                          <div className="scheduled-delivery-meta">
                            Delivered {new Date(job.sent_at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true })} • {job.recipient_count || 0} recipient(s) • {job.devices_notified || 0} mobile push(es)
                          </div>
                        )}
                        {job.error_message && job.status !== 'sent' && (
                          <div className="scheduled-error-meta">{job.error_message}</div>
                        )}
                      </div>

                      <div className="scheduled-job-actions">
                        {isPending && (
                          <>
                            <button
                              type="button"
                              className="sched-action-btn sched-btn-send"
                              disabled={isBusy}
                              onClick={() => handleTriggerScheduledNow(job)}
                            >
                              <Play size={13} />
                              <span>Send Now</span>
                            </button>
                            <button
                              type="button"
                              className="sched-action-btn sched-btn-cancel"
                              disabled={isBusy}
                              onClick={() => handleCancelScheduled(job.id)}
                            >
                              <Ban size={13} />
                              <span>Cancel</span>
                            </button>
                          </>
                        )}
                        {!isPending && (
                          <button
                            type="button"
                            className="sched-action-btn sched-btn-delete"
                            disabled={isBusy}
                            onClick={() => handleDeleteScheduled(job.id)}
                          >
                            <Trash2 size={13} />
                            <span>Remove</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>
    </Layout>
  );
}
