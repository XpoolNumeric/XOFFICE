import React, { useState, useEffect, useMemo, useCallback } from 'react';
import Layout from '../components/Layout';
import { formatLocalDate } from '../utils/dateUtils';
import { useAuth } from '../context/AuthContext';
import {
  Calendar,
  Clock,
  Plus,
  Search,
  Filter,
  CheckCircle2,
  Clock3,
  Mail,
  Send,
  User,
  AlertCircle,
  Tag,
  ArrowRight,
  ListTodo,
  Sparkles,
  Inbox,
  RefreshCw,
  ClipboardList,
  Hourglass,
  MoreHorizontal,
} from 'lucide-react';
import {
  fetchTasks,
  fetchStaffMembers,
  isUserAdminOrHr,
  updateTaskStatus,
} from '../services/taskService';
import { supabase } from '../lib/supabase';
import { isNetworkPaused, logUnexpectedError, onNetworkRecovered } from '../utils/networkGuard';
import TaskEmailComposerModal from '../components/tasks/TaskEmailComposerModal';
import TaskEmailReaderModal from '../components/tasks/TaskEmailReaderModal';
import './TasksPage.css';

export default function TasksPage() {
  const { user } = useAuth();
  const isAdminOrHr = isUserAdminOrHr(user);

  const [tasks, setTasks] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters
  const [statusFilter, setStatusFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [employeeFilter, setEmployeeFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Modals
  const [composerOpen, setComposerOpen] = useState(false);
  const [activeTask, setActiveTask] = useState(null);
  const [readerOpen, setReaderOpen] = useState(false);

  const loadData = useCallback(async (isInitial = false) => {
    if (isNetworkPaused()) {
      setLoading(false);
      setRefreshing(false);
      return;
    }
    try {
      if (isInitial || tasks.length === 0) {
        setLoading(true);
      }
      const [tasksData, staffData] = await Promise.all([
        fetchTasks({
          userId: user?.id,
          isAdminOrHr,
          filterDate: dateFilter || null,
          filterStatus: statusFilter,
          searchQuery,
          filterEmployeeId: employeeFilter,
        }),
        isAdminOrHr ? fetchStaffMembers() : Promise.resolve([]),
      ]);

      setTasks(tasksData || []);
      if (staffData && staffData.length) {
        setEmployees(staffData);
      }
    } catch (err) {
      logUnexpectedError('Error loading task scheduler data:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user?.id, isAdminOrHr, dateFilter, statusFilter, searchQuery, employeeFilter]);

  useEffect(() => {
    loadData(true);
  }, [loadData]);

  // Real-time subscription so new tasks and updates sync instantly
  useEffect(() => {
    const channel = supabase
      .channel('tasks_live_sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'daily_tasks' },
        () => {
          loadData(false);
        }
      )
      .subscribe();

    const unsubRecover = onNetworkRecovered(() => {
      loadData(false);
    });

    return () => {
      supabase.removeChannel(channel);
      unsubRecover();
    };
  }, [loadData]);

  const handleRefresh = () => {
    setRefreshing(true);
    loadData();
  };

  const handleTaskCreated = (newTask) => {
    setTasks((prev) => [newTask, ...prev]);
  };

  const handleTaskUpdated = (updatedTask) => {
    setTasks((prev) =>
      prev.map((t) => (t.id === updatedTask.id ? updatedTask : t))
    );
    if (activeTask?.id === updatedTask.id) {
      setActiveTask(updatedTask);
    }
  };

  const handleTaskDeleted = (deletedId) => {
    setTasks((prev) => prev.filter((t) => t.id !== deletedId));
    if (activeTask?.id === deletedId) {
      setActiveTask(null);
      setReaderOpen(false);
    }
  };

  const openTaskReader = (task) => {
    setActiveTask(task);
    setReaderOpen(true);
  };

  // Quick inline status toggle for employee
  const handleQuickStatus = async (e, task, nextStatus) => {
    e.stopPropagation();
    try {
      const updated = await updateTaskStatus(task.id, nextStatus);
      handleTaskUpdated(updated);
    } catch (err) {
      alert('Failed to update status: ' + err.message);
    }
  };

  // KPI Calculations
  const todayStr = formatLocalDate();
  const stats = useMemo(() => {
    const total = tasks.length;
    const todayCount = tasks.filter((t) => t.task_date === todayStr).length;
    const pending = tasks.filter((t) => t.status === 'pending').length;
    const inProgress = tasks.filter((t) => t.status === 'in_progress').length;
    const completed = tasks.filter((t) => t.status === 'completed').length;
    return { total, todayCount, pending, inProgress, completed };
  }, [tasks, todayStr]);

  // Dedicated Full-Page Task Composer
  if (composerOpen) {
    return (
      <Layout>
        <div className="tasks-page-container">
          <TaskEmailComposerModal
            fullPage={true}
            isOpen={true}
            onClose={() => setComposerOpen(false)}
            onTaskCreated={(newTask) => {
              handleTaskCreated(newTask);
              setComposerOpen(false);
            }}
            employees={employees}
            currentUser={user}
          />
        </div>
      </Layout>
    );
  }

  // Dedicated Full-Page Task Reader
  if (readerOpen && activeTask) {
    return (
      <Layout>
        <div className="tasks-page-container">
          <TaskEmailReaderModal
            fullPage={true}
            isOpen={true}
            onClose={() => {
              setReaderOpen(false);
              setActiveTask(null);
            }}
            task={activeTask}
            currentUser={user}
            isAdminOrHr={isAdminOrHr}
            onTaskUpdated={handleTaskUpdated}
            onTaskDeleted={handleTaskDeleted}
          />
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      <div className="tasks-page-container">
        {/* Top Header Card */}
        <section className="tasks-hero-banner">
          <div className="hero-text-box">
            <div className="hero-icon-pill">
              <ListTodo size={22} className="text-amber-500" />
            </div>
            <div>
              <div className="hero-title-row">
                <h1>Daily Task Scheduler</h1>
                <span className="hero-role-badge">
                  {isAdminOrHr ? 'Admin & HR Management Console' : 'My Daily Tasks Desk'}
                </span>
              </div>
            </div>
          </div>

          <div className="hero-actions-box">
            {isAdminOrHr && (
              <button
                type="button"
                className="btn-compose-task"
                onClick={() => setComposerOpen(true)}
              >
                <Send size={15} />
                <span>Schedule New Task</span>
              </button>
            )}
          </div>
        </section>

        {/* KPI Metrics Row - Matches Image 2 */}
        <section className="tasks-kpi-grid">
          <div className="task-kpi-card directives">
            <div className="kpi-card-header">
              <span className="kpi-label">DIRECTIVES</span>
              <div className="kpi-pill-badge brown">
                <ClipboardList size={15} />
              </div>
            </div>
            <div className="kpi-card-body">
              <span className="kpi-num">{stats.total}</span>
              <span className="kpi-subtext">Active Cycle</span>
            </div>
          </div>

          <div className="task-kpi-card completed">
            <div className="kpi-card-header">
              <span className="kpi-label text-emerald">COMPLETED</span>
              <div className="kpi-pill-badge green">
                <CheckCircle2 size={15} />
              </div>
            </div>
            <div className="kpi-card-body">
              <span className="kpi-num text-emerald">{stats.completed}</span>
              <span className="kpi-subtext text-emerald">
                {stats.total > 0 ? Math.round((stats.completed / stats.total) * 100) : 100}% Rate
              </span>
            </div>
          </div>

          <div className="task-kpi-card inprogress">
            <div className="kpi-card-header">
              <span className="kpi-label text-purple">IN PROGRESS</span>
              <div className="kpi-pill-badge purple">
                <MoreHorizontal size={15} />
              </div>
            </div>
            <div className="kpi-card-body">
              <span className="kpi-num">{stats.inProgress}</span>
              <span className="kpi-subtext">
                {stats.inProgress === 0 ? 'Cleared' : 'Active'}
              </span>
            </div>
          </div>

          <div className="task-kpi-card pending">
            <div className="kpi-card-header">
              <span className="kpi-label text-orange">PENDING</span>
              <div className="kpi-pill-badge orange">
                <Hourglass size={15} />
              </div>
            </div>
            <div className="kpi-card-body">
              <span className="kpi-num">{stats.pending}</span>
              <span className="kpi-subtext">
                {stats.pending === 0 ? 'Queue Dry' : 'Awaiting'}
              </span>
            </div>
          </div>
        </section>

        {/* Toolbar & Filter Bar */}
        <section className="tasks-toolbar-section">
          {/* Status Tab Pills */}
          <div className="status-tabs-pill-row">
            {[
              { id: 'all', label: 'All Tasks' },
              { id: 'pending', label: 'Pending' },
              { id: 'in_progress', label: 'In Progress' },
              { id: 'completed', label: 'Completed' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={`status-tab-btn ${statusFilter === tab.id ? 'active' : ''}`}
                onClick={() => setStatusFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="toolbar-controls-right">
            {/* Employee Filter (Admin & HR) */}
            {isAdminOrHr && employees.length > 0 && (
              <div className="tasks-employee-filter-box" title="Filter by assigned employee">
                <User size={13} className="text-slate-400" />
                <select
                  value={employeeFilter}
                  onChange={(e) => setEmployeeFilter(e.target.value)}
                  className="tasks-employee-select"
                >
                  <option value="all">All Employees ({employees.length})</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.name} ({emp.employee_id})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Search Input */}
            <div className="tasks-search-box">
              <Search size={14} className="text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search subject, directive or staff..."
              />
            </div>

            {/* Date Filter */}
            <div className="tasks-date-box">
              <Calendar size={13} className="text-slate-400" />
              <input
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                title="Filter by scheduled date"
              />
              {dateFilter && (
                <button
                  type="button"
                  className="clear-date-btn"
                  onClick={() => setDateFilter('')}
                  title="Clear date filter"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        </section>

        {/* Task List / Inbox Feed */}
        <section className="tasks-inbox-section">
          {loading ? (
            <div className="tasks-loading-state">
              <div className="spinner-border" />
              <p>Loading scheduled task directives...</p>
            </div>
          ) : tasks.length === 0 ? (
            <div className="tasks-empty-state">
              <div className="empty-icon-circle">
                <Mail size={32} />
              </div>
              <h3>No Task Directives Found</h3>
              <p>
                {isAdminOrHr
                  ? 'No tasks scheduled matching the current filters. Click "Schedule New Task" to dispatch a directive to an employee.'
                  : 'You have no scheduled tasks for this filter period. Check back later or notify your supervisor.'}
              </p>

              {isAdminOrHr && (
                <button
                  type="button"
                  className="btn-empty-compose"
                  onClick={() => setComposerOpen(true)}
                >
                  <Send size={15} />
                  <span>Compose First Task Directive</span>
                </button>
              )}
            </div>
          ) : (
            <div className="tasks-cards-stream">
              {tasks.map((task) => {
                const isOverdue =
                  task.status !== 'completed' &&
                  task.task_date < todayStr;

                return (
                  <article
                    key={task.id}
                    className={`task-inbox-card ${task.status} ${
                      isOverdue ? 'overdue' : ''
                    }`}
                    onClick={() => openTaskReader(task)}
                  >
                    {/* Top Row: Meta Badges */}
                    <div className="task-card-top-row">
                      <div className="card-top-left-badges">
                        <span className={`priority-tag ${task.priority}`}>
                          {task.priority === 'urgent' && '🔴'}
                          {task.priority === 'high' && '🟠'}
                          {task.priority === 'medium' && '🟡'}
                          {task.priority === 'low' && '🟢'}{' '}
                          {task.priority?.toUpperCase()}
                        </span>

                        <span className="department-badge">
                          <Tag size={11} /> {task.category || 'General'}
                        </span>

                        {isOverdue && (
                          <span className="overdue-tag">
                            <AlertCircle size={11} /> Overdue
                          </span>
                        )}
                      </div>

                      <div className="card-top-right-badges">
                        <span className="schedule-date-tag">
                          <Calendar size={11} />
                          {new Date(task.task_date).toLocaleDateString([], {
                            month: 'short',
                            day: 'numeric',
                          })}
                          {task.due_time && ` • ${task.due_time}`}
                        </span>

                        <span className={`status-pill-badge ${task.status}`}>
                          {task.status === 'completed' && (
                            <CheckCircle2 size={11} />
                          )}
                          {task.status === 'in_progress' && (
                            <Clock3 size={11} />
                          )}
                          {task.status === 'pending' && <Clock size={11} />}
                          {task.status?.replace('_', ' ')}
                        </span>
                      </div>
                    </div>

                    {/* Subject / Title */}
                    <h3 className="task-card-title">{task.title}</h3>

                    {/* Description Snippet */}
                    <p className="task-card-snippet">
                      {task.description.length > 130
                        ? task.description.slice(0, 130) + '...'
                        : task.description}
                    </p>

                    {/* Footer Row: People Involved & Action Trigger */}
                    <div className="task-card-footer">
                      <div className="task-parties">
                        {/* To */}
                        <div className="party-chip to">
                          <div className="party-avatar">
                            {task.assignee?.avatar_url ? (
                              <img src={task.assignee.avatar_url} alt="" />
                            ) : (
                              task.assignee?.name?.charAt(0) || 'U'
                            )}
                          </div>
                          <span>
                            To: <b>{task.assignee?.name || 'Staff'}</b>{' '}
                            <small>({task.assignee?.employee_id || ''})</small>
                          </span>
                        </div>

                        {/* From */}
                        <div className="party-chip from">
                          <small>From:</small>
                          <span>{task.creator?.name || 'Admin/HR'}</span>
                        </div>
                      </div>

                      {/* Quick Interactive Status Pill / Open Indicator */}
                      <div className="card-action-trigger">
                        {task.status === 'pending' && (
                          <button
                            type="button"
                            className="quick-status-btn start"
                            onClick={(e) =>
                              handleQuickStatus(e, task, 'in_progress')
                            }
                            title="Start Working"
                          >
                            Start &rarr;
                          </button>
                        )}
                        {task.status === 'in_progress' && (
                          <button
                            type="button"
                            className="quick-status-btn complete"
                            onClick={(e) =>
                              handleQuickStatus(e, task, 'completed')
                            }
                            title="Mark Completed"
                          >
                            ✓ Done
                          </button>
                        )}
                        <span className="view-memo-prompt">
                          Open Memo <ArrowRight size={13} />
                        </span>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </Layout>
  );
}
