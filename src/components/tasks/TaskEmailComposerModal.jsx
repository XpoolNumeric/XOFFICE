import React, { useState, useEffect } from 'react';
import {
  X,
  Send,
  Calendar,
  Clock,
  Tag,
  AlertCircle,
  FileText,
  User,
  Sparkles,
  Paperclip,
  ArrowLeft,
} from 'lucide-react';
import { createTask } from '../../services/taskService';
import { formatLocalDate } from '../../utils/dateUtils';

const EMAIL_TEMPLATES = [
  {
    name: '🎯 Daily Objective',
    subject: 'Daily Deliverables & Task Roadmap',
    body: `Dear Team Member,

Please focus on the following primary objectives for today:
1. Complete core feature implementation as scheduled
2. Conduct code review & self-testing
3. Provide end-of-day progress status update

Expected deliverable completion by end of shift. Reach out if any blockers arise.`,
  },
  {
    name: '🚨 Urgent Priority',
    subject: 'URGENT: Critical Bugfix / Sprint Task Required',
    body: `Dear Team Member,

This task requires your immediate focused attention:
- Issue: [Describe priority item here]
- Action Required: Investigate, resolve, and deploy fix
- Target Verification: Complete within today's working hours

Please acknowledge receipt and keep the team posted on progress.`,
  },
  {
    name: '📋 Review & QA',
    subject: 'Quality Assurance & Task Verification Memo',
    body: `Dear Team Member,

Please review and verify the following components:
1. Cross-check completed modules
2. Document edge cases and validation results
3. Submit sign-off summary report`,
  },
];

const CATEGORIES = [
  'Development',
  'Design & UI',
  'Quality Assurance',
  'Marketing & Growth',
  'Operations & EA',
  'Human Resources',
  'Research & Dev',
  'General',
];

export default function TaskEmailComposerModal({
  isOpen,
  onClose,
  onTaskCreated,
  employees = [],
  currentUser,
  fullPage = true,
}) {
  const [assignedTo, setAssignedTo] = useState('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('Development');
  const [priority, setPriority] = useState('medium');
  const [taskDate, setTaskDate] = useState(() => formatLocalDate());
  const [dueTime, setDueTime] = useState('18:00');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (isOpen) {
      setErrorMsg('');
      if (employees.length > 0 && !assignedTo) {
        setAssignedTo(employees[0].id);
      }
    }
  }, [isOpen, employees, assignedTo]);

  if (!isOpen) return null;

  const handleApplyTemplate = (tmpl) => {
    setSubject(tmpl.subject);
    setDescription(tmpl.body);
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg('');

    if (!assignedTo) {
      setErrorMsg('Please select an employee recipient.');
      return;
    }
    if (!subject.trim()) {
      setErrorMsg('Please enter a task subject / title.');
      return;
    }
    if (!description.trim()) {
      setErrorMsg('Please enter task instructions / body.');
      return;
    }

    try {
      setSending(true);
      const newTask = await createTask({
        assigned_to: assignedTo,
        assigned_by: currentUser?.id,
        title: subject,
        description,
        category,
        priority,
        task_date: taskDate,
        due_time: dueTime,
      });

      if (onTaskCreated) {
        onTaskCreated(newTask);
      }
      onClose();
    } catch (err) {
      console.error('Task dispatch error:', err);
      setErrorMsg(err.message || 'Failed to dispatch task directive.');
    } finally {
      setSending(false);
    }
  };

  const selectedEmployee = employees.find((e) => e.id === assignedTo);

  const formFields = (
    <>
      {errorMsg && (
        <div className="composer-error-alert">
          <AlertCircle size={15} />
          <span>{errorMsg}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="email-composer-form">
        {/* Header Metadata Fields (Styled like Email Headers) */}
        <div className="email-meta-fields">
          {/* From */}
          <div className="email-meta-row">
            <label className="meta-label">From:</label>
            <div className="meta-from-badge">
              <span className="from-name">
                {currentUser?.name || 'Administrator'}
              </span>
              <span className="from-tag">
                {currentUser?.role === 'admin'
                  ? 'Admin Desk'
                  : currentUser?.job_role || 'HR Desk'}
              </span>
              <code className="from-email">
                {currentUser?.email || 'admin@xpool.workspace'}
              </code>
            </div>
          </div>

          {/* To (Employee Recipient) */}
          <div className="email-meta-row">
            <label className="meta-label" htmlFor="task-to-select">
              To:
            </label>
            <div className="meta-select-wrapper">
              <select
                id="task-to-select"
                value={assignedTo}
                onChange={(e) => setAssignedTo(e.target.value)}
                className="email-to-select"
                required
              >
                <option value="">Select Employee Recipient...</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.name} ({emp.employee_id}) — {emp.job_role || 'Staff'}
                  </option>
                ))}
              </select>

              {selectedEmployee && (
                <div className="selected-emp-chip">
                  <User size={12} />
                  <span>{selectedEmployee.name}</span>
                  <small>({selectedEmployee.employee_id})</small>
                </div>
              )}
            </div>
          </div>

          {/* Subject */}
          <div className="email-meta-row">
            <label className="meta-label" htmlFor="task-subject">
              Subject:
            </label>
            <input
              id="task-subject"
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Implement Frontend Attendance Scanner & QA"
              className="email-subject-input"
              required
            />
          </div>

          {/* Scheduling & Priority Config Bar */}
          <div className="email-config-grid">
            {/* Scheduled Date */}
            <div className="config-item">
              <label>
                <Calendar size={13} /> Scheduled Date
              </label>
              <input
                type="date"
                value={taskDate}
                onChange={(e) => setTaskDate(e.target.value)}
                className="config-input"
                required
              />
            </div>

            {/* Due Time */}
            <div className="config-item">
              <label>
                <Clock size={13} /> Target Deadline
              </label>
              <input
                type="time"
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className="config-input"
              />
            </div>

            {/* Category */}
            <div className="config-item">
              <label>
                <Tag size={13} /> Department / Tag
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="config-select"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            {/* Priority Radio Pills */}
            <div className="config-item priority-span">
              <label>Priority Level</label>
              <div className="priority-pill-group">
                {['low', 'medium', 'high', 'urgent'].map((p) => (
                  <button
                    key={p}
                    type="button"
                    className={`priority-pill ${p} ${
                      priority === p ? 'active' : ''
                    }`}
                    onClick={() => setPriority(p)}
                  >
                    {p === 'urgent' && '🔴'}
                    {p === 'high' && '🟠'}
                    {p === 'medium' && '🟡'}
                    {p === 'low' && '🟢'}{' '}
                    {p.charAt(0).toUpperCase() + p.slice(1)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Quick Templates Bar */}
          <div className="quick-templates-bar">
            <span className="templates-label">
              <Sparkles size={13} /> Quick Templates:
            </span>
            <div className="templates-pills">
              {EMAIL_TEMPLATES.map((tmpl) => (
                <button
                  key={tmpl.name}
                  type="button"
                  className="template-pill-btn"
                  onClick={() => handleApplyTemplate(tmpl)}
                >
                  {tmpl.name}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Email Body / Directive Textarea */}
        <div className="email-body-wrapper">
          <textarea
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Write task directives, expected deliverables, and checklist items here..."
            rows={8}
            className="email-body-textarea"
            required
          />
        </div>

        {/* Email Footer Actions */}
        <div className="email-composer-footer">
          <div className="footer-left-info">
            <span className="memo-stamp">
              <Paperclip size={13} /> Official XPOOL Workspace Memo
            </span>
          </div>

          <div className="footer-right-buttons">
            <button
              type="button"
              className="btn-composer-cancel"
              onClick={onClose}
              disabled={sending}
            >
              Discard
            </button>

            <button
              type="submit"
              className="btn-composer-send"
              disabled={sending}
            >
              <Send size={15} />
              <span>
                {sending ? 'Dispatching...' : 'Schedule & Send Directive'}
              </span>
            </button>
          </div>
        </div>
      </form>
    </>
  );

  if (fullPage) {
    return (
      <div className="task-dedicated-page">
        {/* Dedicated Top Navigation */}
        <div className="task-dedicated-top-nav">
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

        {/* Dedicated Form Card */}
        <div className="task-dedicated-card">
          {formFields}
        </div>
      </div>
    );
  }

  return (
    <div className="task-modal-backdrop" onClick={onClose}>
      <div
        className="task-email-composer-sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
      >
        <div className="email-composer-header">
          <div className="email-header-left">
            <div className="email-window-dots">
              <span className="dot red" />
              <span className="dot yellow" />
              <span className="dot green" />
            </div>
            <div className="email-title-text">
              <FileText size={16} className="text-amber-500" />
              <h3>Dispatch Task Directive</h3>
            </div>
          </div>

          <button
            type="button"
            className="composer-close-btn"
            onClick={onClose}
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>
        {formFields}
      </div>
    </div>
  );
}
