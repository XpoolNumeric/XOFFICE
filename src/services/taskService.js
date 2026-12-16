import { supabase } from '../lib/supabase';
import { createNotification, NOTIFICATION_TYPES } from './notificationService';
import { isNetworkPaused, logUnexpectedError } from '../utils/networkGuard';
import { formatLocalDate } from '../utils/dateUtils';

/**
 * Fetch all employees for task assignment (To field)
 */
export async function fetchStaffMembers() {
  if (isNetworkPaused()) return [];
  try {
    const { data, error } = await supabase
      .from('employees')
      .select('id, employee_id, name, job_role, email, avatar_url, role')
      .order('name');

    if (error) throw error;
    return data || [];
  } catch (err) {
    logUnexpectedError('Error fetching staff members:', err);
    return [];
  }
}

/**
 * Fetch tasks with optional filters
 */
export async function fetchTasks({
  userId,
  isAdminOrHr = false,
  filterDate = null,
  filterStatus = 'all',
  searchQuery = '',
  filterEmployeeId = 'all',
}) {
  try {
    let query = supabase
      .from('daily_tasks')
      .select(`
        *,
        assignee:employees!daily_tasks_assigned_to_fkey(id, name, employee_id, job_role, avatar_url, email),
        creator:employees!daily_tasks_assigned_by_fkey(id, name, employee_id, job_role, avatar_url, email)
      `)
      .order('task_date', { ascending: false })
      .order('created_at', { ascending: false });

    // Regular employees see ONLY tasks assigned to them (particular person)
    if (!isAdminOrHr && userId) {
      query = query.eq('assigned_to', userId);
    } else if (isAdminOrHr && filterEmployeeId && filterEmployeeId !== 'all') {
      // Admin/HR filtering by a specific employee
      query = query.eq('assigned_to', filterEmployeeId);
    }

    if (filterDate) {
      query = query.eq('task_date', filterDate);
    }

    if (filterStatus && filterStatus !== 'all') {
      query = query.eq('status', filterStatus);
    }

    let data, error;
    try {
      const res = await query;
      data = res.data;
      error = res.error;
    } catch (e) {
      error = e;
    }

    if (error) {
      console.warn('Daily tasks join query issue, falling back to flat query:', error);
      let fallbackQuery = supabase
        .from('daily_tasks')
        .select('*')
        .order('task_date', { ascending: false })
        .order('created_at', { ascending: false });

      if (!isAdminOrHr && userId) {
        fallbackQuery = fallbackQuery.eq('assigned_to', userId);
      } else if (isAdminOrHr && filterEmployeeId && filterEmployeeId !== 'all') {
        fallbackQuery = fallbackQuery.eq('assigned_to', filterEmployeeId);
      }
      if (filterDate) fallbackQuery = fallbackQuery.eq('task_date', filterDate);
      if (filterStatus && filterStatus !== 'all') fallbackQuery = fallbackQuery.eq('status', filterStatus);

      const fallbackRes = await fallbackQuery;
      if (fallbackRes.data) {
        const staff = await fetchStaffMembers();
        const staffMap = {};
        staff.forEach(s => { staffMap[s.id] = s; });
        data = fallbackRes.data.map(t => ({
          ...t,
          assignee: staffMap[t.assigned_to] || null,
          creator: staffMap[t.assigned_by] || null
        }));
        error = null;
      }
    }

    if (error) throw error;

    let results = data || [];

    // Local search filter (title, description, employee name/id)
    if (searchQuery && searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      results = results.filter((task) => {
        const titleMatch = (task.title || '').toLowerCase().includes(q);
        const descMatch = (task.description || '').toLowerCase().includes(q);
        const empNameMatch = (task.assignee?.name || '').toLowerCase().includes(q);
        const empIdMatch = (task.assignee?.employee_id || '').toLowerCase().includes(q);
        return titleMatch || descMatch || empNameMatch || empIdMatch;
      });
    }

    return results;
  } catch (err) {
    logUnexpectedError('Error fetching daily tasks:', err);
    return [];
  }
}

/**
 * Create a new task directive (Email format)
 */
export async function createTask({
  assigned_to,
  assigned_by,
  title,
  description,
  category = 'General',
  priority = 'medium',
  task_date,
  due_time = '18:00',
}) {
  if (!assigned_to) throw new Error('Please select an employee recipient (To).');
  if (!title || !title.trim()) throw new Error('Please enter a task subject / title.');
  if (!description || !description.trim()) throw new Error('Please enter task instructions / body.');

  const payload = {
    assigned_to,
    assigned_by: assigned_by || null,
    title: title.trim(),
    description: description.trim(),
    category: category || 'General',
    priority: priority || 'medium',
    task_date: task_date || formatLocalDate(),
    due_time: due_time || '18:00',
    status: 'pending',
  };

  const { data, error } = await supabase
    .from('daily_tasks')
    .insert([payload])
    .select(`
      *,
      assignee:employees!daily_tasks_assigned_to_fkey(id, name, employee_id, job_role, avatar_url, email),
      creator:employees!daily_tasks_assigned_by_fkey(id, name, employee_id, job_role, avatar_url, email)
    `)
    .single();

  if (error) {
    console.error('Failed to create daily task:', error);
    if (error.message?.includes('daily_tasks') && error.message?.includes('schema cache')) {
      throw new Error(
        "Database table 'daily_tasks' is missing! Please run MASTER_TASKS_MIGRATION.sql in your Supabase SQL Editor to activate Daily Tasks."
      );
    }
    throw error;
  }

  // Trigger push notification to assignee
  if (data && data.assigned_to) {
    createNotification({
      recipientUserId: data.assigned_to,
      senderUserId: data.assigned_by,
      type: NOTIFICATION_TYPES.TASK,
      title: 'New Task Assigned',
      message: `You have been assigned a new task: "${data.title}" by ${data.creator?.name || 'Management'}.`,
      data: { screen: '/tasks', taskId: data.id }
    }).catch(e => console.warn('Task notif error:', e));
  }

  return data;
}

/**
 * Update task status (Pending -> In Progress -> Completed)
 */
export async function updateTaskStatus(taskId, status, notes = null) {
  if (!taskId) throw new Error('Task ID is required.');

  const updateData = {
    status,
    updated_at: new Date().toISOString(),
  };

  if (status === 'completed') {
    updateData.completed_at = new Date().toISOString();
  } else {
    updateData.completed_at = null;
  }

  if (notes !== null) {
    updateData.completion_notes = notes;
  }

  const { data, error } = await supabase
    .from('daily_tasks')
    .update(updateData)
    .eq('id', taskId)
    .select(`
      *,
      assignee:employees!daily_tasks_assigned_to_fkey(id, name, employee_id, job_role, avatar_url, email),
      creator:employees!daily_tasks_assigned_by_fkey(id, name, employee_id, job_role, avatar_url, email)
    `)
    .single();

  if (error) {
    console.error('Failed to update task status:', error);
    throw error;
  }

  // Trigger notification if completed or updated
  if (data) {
    if (status === 'completed' && data.assigned_by) {
      createNotification({
        recipientUserId: data.assigned_by,
        senderUserId: data.assigned_to,
        type: NOTIFICATION_TYPES.TASK,
        title: 'Task Completed',
        message: `${data.assignee?.name || 'Assignee'} completed task: "${data.title}".`,
        data: { screen: '/tasks', taskId: data.id }
      }).catch(e => console.warn('Task completed notif error:', e));
    }
  }

  return data;
}

/**
 * Full task update
 */
export async function updateTask(taskId, updates) {
  if (!taskId) throw new Error('Task ID is required.');

  const { data, error } = await supabase
    .from('daily_tasks')
    .update({ ...updates, updated_at: new Date().toISOString() })
    .eq('id', taskId)
    .select(`
      *,
      assignee:employees!daily_tasks_assigned_to_fkey(id, name, employee_id, job_role, avatar_url, email),
      creator:employees!daily_tasks_assigned_by_fkey(id, name, employee_id, job_role, avatar_url, email)
    `)
    .single();

  if (error) {
    console.error('Failed to update task:', error);
    throw error;
  }

  return data;
}

/**
 * Delete a scheduled task
 */
export async function deleteTask(taskId) {
  if (!taskId) throw new Error('Task ID is required.');

  const { error } = await supabase
    .from('daily_tasks')
    .delete()
    .eq('id', taskId);

  if (error) {
    console.error('Failed to delete task:', error);
    throw error;
  }

  return true;
}

/**
 * Helper to check if current user is Admin or HR
 */
export function isUserAdminOrHr(user) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const roleStr = (user.job_role || '').toLowerCase();
  return (
    roleStr.includes('hr') ||
    roleStr.includes('human resource') ||
    roleStr.includes('manager') ||
    roleStr.includes('ceo') ||
    roleStr.includes('cto')
  );
}
