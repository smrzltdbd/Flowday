import { Capacitor, registerPlugin } from '@capacitor/core';
import { isValidDateString, localDateTimeFromParts, normalizePriority, toDateStr } from './engine.js';

const FlowdayCalendar = registerPlugin('FlowdayCalendar');
export const CALENDAR_EVENT_DURATION_MS = 30 * 60 * 1000;
export const CALENDAR_SYNC_HORIZON_DAYS = 365;

function isAndroidNative() {
  try {
    return typeof Capacitor?.isNativePlatform === 'function'
      && Capacitor.isNativePlatform()
      && typeof Capacitor.getPlatform === 'function'
      && Capacitor.getPlatform() === 'android';
  } catch { return false; }
}

export function isFlowdayCalendarSyncAvailable() {
  try {
    return isAndroidNative()
      && typeof Capacitor?.isPluginAvailable === 'function'
      && Capacitor.isPluginAvailable('FlowdayCalendar');
  } catch { return false; }
}

function timeZoneName() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; }
  catch { return 'UTC'; }
}

export function buildFlowdayCalendarEntries(tasks, {
  now = new Date(),
  horizonDays = CALENDAR_SYNC_HORIZON_DAYS,
} = {}) {
  const current = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  if (!Number.isFinite(current.getTime())) return [];
  const horizon = new Date(current.getTime());
  horizon.setDate(horizon.getDate() + Math.max(1, Number(horizonDays) || CALENDAR_SYNC_HORIZON_DAYS));
  const zone = timeZoneName();
  return (Array.isArray(tasks) ? tasks : []).flatMap((task) => {
    if (!task || task.done || task.id == null || String(task.id).trim() === '' || !isValidDateString(task.date)) return [];
    const start = localDateTimeFromParts(task.date, task.start);
    if (!start || start.getTime() <= current.getTime() || start.getTime() > horizon.getTime()) return [];
    return [{
      key: `${String(task.id)}:${task.date}`,
      title: String(task.title || 'FlowDay item').trim().slice(0, 180) || 'FlowDay item',
      description: [task.category || (task.kind === 'health' ? 'Health routine' : 'FlowDay task'), task.detail || '']
        .filter(Boolean).join(' · ').slice(0, 800),
      date: task.date,
      start: task.start,
      startAt: start.getTime(),
      timeZone: zone,
      priority: normalizePriority(task.priority),
    }];
  }).sort((a, b) => a.startAt - b.startAt || a.key.localeCompare(b.key));
}

function escapeIcsText(value) {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function icsUtc(value) {
  return new Date(value).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function buildFlowdayCalendarIcs(tasks, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date(options.now || Date.now());
  const entries = buildFlowdayCalendarEntries(tasks, { ...options, now });
  const stamp = icsUtc(now.getTime());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//FlowDay//Device Calendar Export//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
  ];
  entries.forEach((entry) => {
    const uid = `${encodeURIComponent(entry.key)}@flowday.app`;
    lines.push(
      'BEGIN:VEVENT',
      `UID:${uid}`,
      `DTSTAMP:${stamp}`,
      `DTSTART:${icsUtc(entry.startAt)}`,
      `DTEND:${icsUtc(entry.startAt + CALENDAR_EVENT_DURATION_MS)}`,
      `SUMMARY:${escapeIcsText(entry.title)}`,
      `DESCRIPTION:${escapeIcsText(`${entry.description}\nScheduled in FlowDay; calendar event uses a 30-minute default length.`)}`,
      `X-FLOWDAY-PRIORITY:${entry.priority.toUpperCase()}`,
      'END:VEVENT',
    );
  });
  lines.push('END:VCALENDAR', '');
  return { ics: lines.join('\r\n'), count: entries.length };
}

export function downloadFlowdayCalendarIcs(tasks, options = {}) {
  const { ics, count } = buildFlowdayCalendarIcs(tasks, options);
  try {
    if (typeof Blob === 'undefined' || typeof document === 'undefined' || typeof URL?.createObjectURL !== 'function') {
      return { status: 'fallback', count, detail: 'This runtime cannot create a calendar file. FlowDay items remain saved locally.' };
    }
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `flowday-schedule-${toDateStr(new Date())}.ics`;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    return { status: 'downloaded', count, detail: `${count} upcoming FlowDay item${count === 1 ? '' : 's'} exported as an iCalendar file.` };
  } catch (error) {
    return { status: 'fallback', count, detail: error?.message || 'The calendar file could not be created in this runtime.' };
  }
}

function normalizeNativeStatus(result = {}) {
  const status = String(result.status || '').toLowerCase();
  if (status === 'granted' || status === 'synced') return { ...result, status: status === 'synced' ? 'granted' : status };
  if (status === 'denied') return { ...result, status: 'denied' };
  if (status === 'needs-permission' || status === 'prompt') return { ...result, status: 'needs-permission' };
  return { ...result, status: 'fallback' };
}

export async function readDeviceCalendarStatus() {
  if (!isAndroidNative()) {
    return {
      status: 'fallback', available: false,
      detail: 'Direct device-calendar sync is not available in this runtime. Download an .ics file to import FlowDay items into a calendar.',
    };
  }
  if (!isFlowdayCalendarSyncAvailable() || typeof FlowdayCalendar?.getCalendarStatus !== 'function') {
    return {
      status: 'fallback', available: false,
      detail: 'The Android calendar bridge is unavailable. FlowDay can export an .ics file as a permission-safe fallback.',
    };
  }
  try {
    const result = normalizeNativeStatus(await FlowdayCalendar.getCalendarStatus());
    if (result.status === 'granted' && result.writableCalendar === false) {
      return { ...result, status: 'fallback', detail: 'No writable device calendar is available. Download an .ics file to import your schedule.' };
    }
    if (result.status === 'granted') {
      return { ...result, detail: `${result.calendarName || 'A writable device calendar'} is ready for one-way FlowDay → calendar sync.` };
    }
    if (result.status === 'denied') {
      return { ...result, detail: 'Calendar access is blocked. FlowDay will not read or write calendar entries; download an .ics file to import items manually.' };
    }
    if (result.status === 'needs-permission') {
      return { ...result, detail: 'Calendar access is optional. FlowDay requests read/write access only when you enable sync; .ics export remains available if you decline.' };
    }
    return { ...result, detail: result.detail || 'Calendar provider support is unavailable. Download an .ics file to import FlowDay items.' };
  } catch (error) {
    return { status: 'fallback', available: false, detail: error?.message || 'Calendar status could not be checked. Use .ics export as a fallback.' };
  }
}

export async function requestDeviceCalendarPermission() {
  if (!isFlowdayCalendarSyncAvailable() || typeof FlowdayCalendar?.requestCalendarAccess !== 'function') {
    return { status: 'fallback', detail: 'Direct calendar permission requests are unavailable in this runtime. Use .ics export.' };
  }
  try {
    return normalizeNativeStatus(await FlowdayCalendar.requestCalendarAccess());
  } catch (error) {
    return { status: 'fallback', detail: error?.message || 'Calendar access could not be requested. Use .ics export instead.' };
  }
}

export async function syncFlowdayToDeviceCalendar(tasks, options = {}) {
  if (!isFlowdayCalendarSyncAvailable() || typeof FlowdayCalendar?.syncItems !== 'function') {
    return { status: 'fallback', synced: 0, detail: 'Direct device-calendar sync is unavailable. Export the schedule as an .ics file instead.' };
  }
  const items = buildFlowdayCalendarEntries(tasks, options);
  try {
    const result = normalizeNativeStatus(await FlowdayCalendar.syncItems({ items }));
    if (result.status === 'granted') {
      return {
        ...result,
        status: 'synced',
        synced: Number(result.synced) || 0,
        removed: Number(result.removed) || 0,
        detail: result.detail || `${Number(result.synced) || 0} upcoming FlowDay item${Number(result.synced) === 1 ? '' : 's'} synced to the device calendar.`,
      };
    }
    return result;
  } catch (error) {
    return { status: 'fallback', synced: 0, detail: error?.message || 'The device calendar could not be updated. Export an .ics file instead.' };
  }
}
