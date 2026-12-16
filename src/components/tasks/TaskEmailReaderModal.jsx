import React, { useState } from 'react';
import {
  X,
  Calendar,
  Clock,
  User,
  Shield,
  Tag,
  CheckCircle2,
  Clock3,
  PlayCircle,
  RotateCcw,
  Trash2,
  Mail,
  AlertTriangle,
  Building2,
  ArrowLeft,
} from 'lucide-react';
import { updateTaskStatus, deleteTask } from '../../services/taskService';

export default function TaskEmailReaderModal({
  isOpen,
  onClose,
  task,
  currentUser,
  isAdminOrHr,
  onTaskUpdated,
  onTaskDeleted,
  fullPage = true,
}) {
  const [loading, setLoading] = useState(false);
  const [notesInput, setNotesInput] = useState('');
  const [showNotesForm, setShowNotesForm] = useState(false);

  if (!isOpen || !task) return null;

  const handleStatusChange = async (nextStatus, notes = null) => {
    try {
      setLoading(true);
      const updated = await updateTaskStatus(task.id, nextStatus, notes);
      if (onTaskUpdated) onTaskUpdated(updated);
      setShowNotesForm(false);
    } catch (err) {
      console.error('Status update error:', err);
      alert('Failed to update status: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!window.confirm(`Are you sure you want to delete task "${task.title}"?`)) {
      return;
    }
    try {
      setLoading(true);
      await deleteTask(task.id);
      if (onTaskDeleted) onTaskDeleted(task.id);
      onClose();
    } catch (err) {
      console.error('Delete error:', err);
      alert('Failed to delete task: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const priorityColor =
    task.priority === 'urgent'
      ? '#ef4444'
      : task.priority === 'high'
      ? '#f97316'
      : task.priority === 'medium'
      ? '#f59e0b'
      : '#10b981';

  const memoBodyAndFooter = (
    <>
      {/* Email Header Memo Box */}
      <div className="reader-memo-header">
        {/* Subject Line */}
        <h2 className="reader-subject-heading">{task.title}</h2>

        <div className="memo-meta-grid">
          {/* From */}
          <div className="meta-pair">
            <span className="meta-k">From:</span>
            <div className="meta-v">
              <span className="font-bold text-slate-900">
                {task.creator?.name || 'Administrator / HR'}
              </span>
              <span className="meta-sub">
                ({task.creator?.job_role || 'Management Desk'})
              </span>
            </div>
          </div>

          {/* To */}
          <div className="meta-pair">
            <span className="meta-k">To:</span>
            <div className="meta-v">
              <span className="font-bold text-amber-700">
                {task.assignee?.name || 'Assigned Staff'}
              </span>
              <span className="meta-sub">
                [{task.assignee?.employee_id || 'ID'} &bull;{' '}
                {task.assignee?.job_role || 'Employee'}]
              </span>
            </div>
          </div>

          {/* Date & Time */}
          <div className="meta-pair">
            <span className="meta-k">Scheduled:</span>
            <div className="meta-v">
              <Calendar size={13} className="text-slate-400" />
              <span>
                {new Date(task.task_date).toLocaleDateString([], {
                  weekday: 'short',
                  year: 'numeric',
                  month: 'short',
                  day: 'numeric',
                })}
              </span>
              {task.due_time && (
                <span className="meta-time-tag">
                  <Clock size={11} /> By {task.due_time}
                </span>
              )}
            </div>
          </div>

          {/* Department */}
          <div className="meta-pair">
            <span className="meta-k">Department:</span>
            <div className="meta-v">
              <Tag size={13} className="text-slate-400" />
              <span className="department-tag-chip">{task.category || 'General'}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Email Memo Body */}
      <div className="reader-memo-body">
        <div className="memo-body-content">
          {task.description.split('\n').map((paragraph, idx) => (
            <p key={idx}>{paragraph}</p>
          ))}
        </div>

        {/* Completion Notes Section if completed */}
        {task.status === 'completed' && task.completion_notes && (
          <div className="memo-completion-box">
            <div className="completion-box-header">
              <CheckCircle2 size={16} className="text-emerald-500" />
              <strong>Employee Completion Notes</strong>
              {task.completed_at && (
                <small>
                  Submitted on{' '}
                  {new Date(task.completed_at).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </small>
              )}
            </div>
            <p className="completion-notes-text">{task.completion_notes}</p>
          </div>
        )}

        {/* Completion Notes Prompt Form */}
        {showNotesForm && (
          <div className="memo-notes-entry-form">
            <label>Add Completion Remarks / Deliverables Link:</label>
            <textarea
              value={notesInput}
              onChange={(e) => setNotesInput(e.target.value)}
              placeholder="e.g. Completed module deployed to testing; sign-off verified."
              rows={3}
            />
            <div className="notes-entry-actions">
              <button
                type="button"
                className="btn-cancel-notes"
                onClick={() => setShowNotesForm(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-submit-complete"
                onClick={() => handleStatusChange('completed', notesInput)}
                disabled={loading}
              >
                Confirm Completion
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Action Controls Footer */}
      <div className="reader-memo-footer">
        <div className="footer-left-status">
          <span className="footer-directive-stamp">
            <Building2 size={13} /> XPOOL Workspace Verified Directive
          </span>
        </div>

        <div className="footer-right-actions">
          {/* Delete button for Admin / HR */}
          {isAdminOrHr && (
            <button
              type="button"
              className="btn-memo-delete"
              onClick={handleDelete}
              disabled={loading}
              title="Delete this task directive"
            >
              <Trash2 size={14} />
              <span>Delete</span>
            </button>
          )}

          {/* Status Workflow Controls */}
          {task.status === 'pending' && (
            <>
              <button
                type="button"
                className="btn-memo-inprogress"
                onClick={() => handleStatusChange('in_progress')}
                disabled={loading}
              >
                <PlayCircle size={15} />
                <span>Start Task</span>
              </button>

              <button
                type="button"
                className="btn-memo-complete"
                onClick={() => setShowNotesForm(true)}
                disabled={loading}
              >
                <CheckCircle2 size={15} />
                <span>Complete</span>
              </button>
            </>
          )}

          {task.status === 'in_progress' && (
            <button
              type="button"
              className="btn-memo-complete"
              onClick={() => setShowNotesForm(true)}
              disabled={loading}
            >
              <CheckCircle2 size={15} />
              <span>Mark Completed</span>
            </button>
          )}

          {task.status === 'completed' && (
            <button
              type="button"
              className="btn-memo-reopen"
              onClick={() => handleStatusChange('in_progress')}
              disabled={loading}
            >
              <RotateCcw size={14} />
              <span>Reopen Task</span>
            </button>
          )}
        </div>
      </div>
    </>
  );

  if (fullPage) {
    return (
      <div className="task-dedicated-page">
        {/* Top Hero Banner matching app design */}
        <section className="tasks-hero-banner task-dedicated-hero">
          <div className="hero-text-box">
            <div className="hero-icon-pill">
              <Mail size={22} className="text-amber-500" />
            </div>
            <div>
              <div className="hero-title-row">
                <h1>Task Memo Directive</h1>
                <span
                  className={`reader-priority-badge ${task.priority}`}
                  style={{ borderColor: priorityColor }}
                >
                  {task.priority?.toUpperCase()} PRIORITY
                </span>
                <span className={`reader-status-pill ${task.status}`}>
                  {task.status === 'completed' && <CheckCircle2 size={13} />}
                  {task.status === 'in_progress' && <Clock3 size={13} />}
                  {task.status === 'pending' && <Clock size={13} />}
                  {task.status?.replace('_', ' ').toUpperCase()}
                </span>
              </div>
            </div>
          </div>

          <div className="hero-actions-box">
            <button
              type="button"
              className="btn-back-tasks"
              onClick={onClose}
              aria-label="Back to Tasks"
            >
              <ArrowLeft size={16} />
              <span>Back to Tasks</span>
            </button>
          </div>
        </section>

        {/* Dedicated Reader Card */}
        <div className="task-dedicated-card">
          {memoBodyAndFooter}
        </div>
      </div>
    );
  }

  return (
    <div className="task-modal-backdrop" onClick={onClose}>
      <div
        className="task-email-reader-sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="reader-top-bar">
          <div className="reader-top-left">
            <Mail size={16} className="text-amber-500" />
            <span className="reader-top-title">Official Task Memo</span>
            <span
              className={`reader-priority-badge ${task.priority}`}
              style={{ borderColor: priorityColor }}
            >
              {task.priority?.toUpperCase()} PRIORITY
            </span>
          </div>

          <div className="reader-top-right">
            <span className={`reader-status-pill ${task.status}`}>
              {task.status === 'completed' && <CheckCircle2 size={13} />}
              {task.status === 'in_progress' && <Clock3 size={13} />}
              {task.status === 'pending' && <Clock size={13} />}
              {task.status?.replace('_', ' ').toUpperCase()}
            </span>

            <button
              type="button"
              className="reader-close-btn"
              onClick={onClose}
              aria-label="Close memo"
            >
              <X size={17} />
            </button>
          </div>
        </div>
        {memoBodyAndFooter}
      </div>
    </div>
  );
}
