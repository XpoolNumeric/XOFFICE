/**
 * Local-timezone calendar date helpers (avoids UTC midnight shift between 00:00 and 05:30 IST).
 */

/**
 * Parses a YYYY-MM-DD date string into a local Date at midnight, avoiding JS UTC-midnight parsing.
 */
export function parseLocalDate(dateInput = new Date()) {
  if (dateInput instanceof Date) {
    return new Date(dateInput.getTime());
  }
  if (typeof dateInput === 'string') {
    const trimmed = dateInput.trim();
    const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      const year = Number(match[1]);
      const month = Number(match[2]) - 1;
      const day = Number(match[3]);
      return new Date(year, month, day);
    }
  }
  const parsed = new Date(dateInput);
  return Number.isNaN(parsed.getTime()) ? new Date() : parsed;
}

/**
 * Returns local calendar date formatted as YYYY-MM-DD.
 */
export function formatLocalDate(dateInput = new Date()) {
  const d = parseLocalDate(dateInput);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Adds deltaDays in local calendar arithmetic and returns YYYY-MM-DD.
 */
export function addLocalDays(dateInput, deltaDays) {
  const d = parseLocalDate(dateInput);
  d.setDate(d.getDate() + deltaDays);
  return formatLocalDate(d);
}

/**
 * Converts separate local calendar date ('YYYY-MM-DD') & time ('HH:mm' or 'HH:mm:ss')
 * inputs into a local Date object cleanly without UTC parsing drift.
 */
export function buildScheduledLocalDate(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const dateMatch = String(dateStr).trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const timeMatch = String(timeStr).trim().match(/^(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!dateMatch || !timeMatch) return null;

  const year = Number(dateMatch[1]);
  const month = Number(dateMatch[2]) - 1;
  const day = Number(dateMatch[3]);
  const hour = Number(timeMatch[1]);
  const minute = Number(timeMatch[2]);
  const second = Number(timeMatch[3] || 0);

  const d = new Date(year, month, day, hour, minute, second, 0);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatScheduledCountdown(targetIso, nowMs = Date.now()) {
  const targetMs = new Date(targetIso).getTime();
  if (!Number.isFinite(targetMs)) return '';
  const diffMs = targetMs - nowMs;
  if (diffMs <= 0) return 'Sending now...';

  const totalSec = Math.ceil(diffMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;

  if (days > 0) return `In ${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `In ${hours}h ${String(mins).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s`;
  if (mins > 0) return `In ${mins}m ${String(secs).padStart(2, '0')}s`;
  return `In ${secs}s`;
}
