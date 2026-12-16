import { Capacitor, registerPlugin } from '@capacitor/core';

const FlowdayBackgroundNotifications = registerPlugin('FlowdayBackgroundNotifications');

function isAndroidNative() {
  try {
    return typeof Capacitor?.isNativePlatform === 'function'
      && Capacitor.isNativePlatform()
      && typeof Capacitor.getPlatform === 'function'
      && Capacitor.getPlatform() === 'android';
  } catch { return false; }
}

function isBridgeAvailable() {
  try {
    return isAndroidNative()
      && typeof Capacitor?.isPluginAvailable === 'function'
      && Capacitor.isPluginAvailable('FlowdayBackgroundNotifications');
  } catch { return false; }
}

function localTriggerParts(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return { date: '', time: '' };
  const pad = (number) => String(number).padStart(2, '0');
  return {
    date: `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`,
    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
  };
}

export async function ensureAndroidNotificationChannels() {
  if (!isBridgeAvailable()) return { available: false };
  try {
    const result = await FlowdayBackgroundNotifications.ensureNotificationChannels();
    return { available: true, ...result };
  } catch (error) {
    return { available: true, error: error?.message || 'Android notification channels could not be prepared.' };
  }
}

export async function getAndroidReminderDiagnostics() {
  if (!isBridgeAvailable()) return { available: false };
  try {
    const result = await FlowdayBackgroundNotifications.getReminderDiagnostics();
    return { available: true, ...result };
  } catch (error) {
    return { available: true, error: error?.message || 'Android reminder queue could not be inspected.' };
  }
}

export async function syncAndroidTaskReminders(reminders = []) {
  if (!isBridgeAvailable()) return { available: false, scheduled: 0 };
  const notifications = (Array.isArray(reminders) ? reminders : [])
    .filter((item) => item?.schedule?.at)
    .map((item) => {
      const trigger = localTriggerParts(item.schedule.at);
      const reminderType = item.extra?.reminderType === 'wake' ? 'wake' : 'task';
      return {
        id: Number(item.id),
        type: reminderType,
        taskId: String(item.extra?.taskId || ''),
        eventId: String(item.extra?.flowDayEventKey || ''),
        taskDate: String(item.extra?.taskDate || ''),
        scheduledTime: String(item.extra?.scheduledTime || ''),
        reminderDate: String(item.extra?.reminderDate || trigger.date),
        reminderTime: String(item.extra?.reminderTime || trigger.time),
        title: String(item.title || 'FlowDay reminder'),
        body: String(item.body || ''),
        priority: String(item.extra?.priority || 'medium'),
        channelId: String(item.channelId || ''),
        at: item.schedule.at instanceof Date ? item.schedule.at.getTime() : new Date(item.schedule.at).getTime(),
      };
    })
    .filter((item) => Number.isInteger(item.id) && item.id > 0 && Number.isFinite(item.at)
      && (item.type === 'wake' || item.taskId.length > 0));

  try {
    const result = await FlowdayBackgroundNotifications.syncTaskReminders({ notifications });
    return { available: true, ...result };
  } catch (error) {
    return { available: true, error: error?.message || 'Android background reminder scheduling failed.', scheduled: 0 };
  }
}

export async function listPendingTaskConfirmations() {
  if (!isBridgeAvailable()) return { available: false, confirmations: [] };
  try {
    const result = await FlowdayBackgroundNotifications.getPendingTaskCompletions();
    return { available: true, confirmations: Array.isArray(result?.completions) ? result.completions : [] };
  } catch (error) {
    return { available: true, confirmations: [], error: error?.message || 'Could not read pending notification confirmations.' };
  }
}

export async function acknowledgeTaskConfirmations(eventIds = []) {
  if (!isBridgeAvailable()) return { available: false };
  const values = [...new Set((Array.isArray(eventIds) ? eventIds : []).map(String).filter(Boolean))];
  if (!values.length) return { available: true, acknowledged: 0 };
  try {
    await FlowdayBackgroundNotifications.acknowledgeTaskCompletions({ eventIds: values });
    return { available: true, acknowledged: values.length };
  } catch (error) {
    return { available: true, acknowledged: 0, error: error?.message || 'Could not acknowledge completed notification actions.' };
  }
}

export async function scheduleAndroidConfirmTest(options = {}) {
  if (!isBridgeAvailable()) return { available: false, status: 'fallback' };
  try {
    const result = await FlowdayBackgroundNotifications.scheduleTestTaskReminder({
      id: Number(options.id),
      taskId: String(options.taskId || `flowday-test-${Date.now()}`),
      taskDate: String(options.taskDate || ''),
      scheduledTime: String(options.scheduledTime || ''),
      title: String(options.title || 'FlowDay test task'),
      body: String(options.body || 'Priority High · lock-screen action test'),
      priority: String(options.priority || 'high'),
      channelId: String(options.channelId || ''),
      delayMs: Math.max(1000, Number(options.delayMs) || 5000),
    });
    return { available: true, ...result };
  } catch (error) {
    return { available: true, status: 'fallback', detail: error?.message || 'Could not schedule the Android confirm-action test.' };
  }
}

export async function startAndroidHighPriorityAlert(event = {}) {
  if (!isBridgeAvailable()) return { available: false, status: 'fallback' };
  try {
    const result = await FlowdayBackgroundNotifications.startHighPriorityAlert({
      id: Number(event.notificationId),
      eventId: String(event.key || event.eventId || ''),
      type: event.type === 'wake' ? 'wake' : 'task',
      taskId: String(event.taskId || ''),
      taskDate: String(event.date || event.taskDate || ''),
      scheduledTime: String(event.scheduledTime || ''),
      dueAt: Number(event.dueAt) || Date.now(),
      title: String(event.title || 'FlowDay high-priority reminder'),
      body: String(event.body || event.category || 'High-priority reminder'),
      priority: 'high',
      channelId: String(event.channelId || ''),
      testOnly: event.testOnly === true,
    });
    return { available: true, ...result };
  } catch (error) {
    return { available: true, status: 'fallback', detail: error?.message || 'Could not start the Android high-priority alert.' };
  }
}

export async function stopAndroidHighPriorityAlert(eventId = '') {
  if (!isBridgeAvailable()) return { available: false, stopped: false };
  try {
    const result = await FlowdayBackgroundNotifications.stopHighPriorityAlert({ eventId: String(eventId || '') });
    return { available: true, ...result };
  } catch (error) {
    return { available: true, stopped: false, error: error?.message || 'Could not stop the Android high-priority alert.' };
  }
}

export async function getAndroidHighPriorityAlertStatus() {
  if (!isBridgeAvailable()) return { available: false };
  return getAndroidReminderDiagnostics();
}
