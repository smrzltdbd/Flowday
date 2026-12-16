import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { addDays, fmtTime, isValidDateString, normalizePriority, officeWakeUpApplies, todayStr } from './engine.js';
import { scheduleAndroidConfirmTest, syncAndroidTaskReminders } from './backgroundNotifications.js';

export const REMINDER_CHANNEL_PREFIX = 'flowday_reminders';
const TEST_NOTIFICATION_ID = 2_147_000_001;
const TEST_CONFIRM_NOTIFICATION_ID = 2_147_000_002;
const MAX_IOS_REMINDERS = 60;
const MAX_ANDROID_REMINDERS = 256;
const REMINDER_HORIZON_DAYS = 30;
let scheduleQueue = Promise.resolve();
let lastScheduleSignature = '';

export const isNativeNotificationRuntime = () => {
  try { return typeof Capacitor?.isNativePlatform === 'function' && Capacitor.isNativePlatform(); } catch { return false; }
};

export const isAndroidNotificationRuntime = () => {
  try { return isNativeNotificationRuntime() && Capacitor.getPlatform() === 'android'; } catch { return false; }
};

function safePluginMethod(methodName) {
  try { return typeof LocalNotifications?.[methodName] === 'function'; } catch { return false; }
}

const mapPermission = (value) => value === 'granted' ? 'granted' : value === 'denied' ? 'denied' : 'needs-permission';

export async function readSystemNotificationPermission() {
  try {
    if (isNativeNotificationRuntime()) {
      if (!safePluginMethod('checkPermissions')) return { status: 'fallback', detail: 'The native notification bridge is unavailable; FlowDay in-app reminders remain available.' };
      const current = await LocalNotifications.checkPermissions();
      return { status: mapPermission(current?.display), detail: '' };
    }
    const notificationApi = globalThis.Notification;
    if (!notificationApi) return { status: 'fallback', detail: 'This browser does not expose notifications. In-app reminders work while FlowDay is open.' };
    return { status: mapPermission(notificationApi.permission), detail: '' };
  } catch {
    return { status: 'fallback', detail: 'Notification permission could not be checked; in-app reminders remain available.' };
  }
}

export function notificationChannelId(settings = {}) {
  const sound = settings.audioAlerts !== false;
  const vibration = settings.vibration !== false;
  return `${REMINDER_CHANNEL_PREFIX}_${sound ? 'sound' : 'quiet'}_${vibration ? 'vibrate' : 'still'}_v1`;
}

const channelVariants = [
  { sound: true, vibration: true, suffix: 'sound_vibrate', name: 'Sound and vibration' },
  { sound: true, vibration: false, suffix: 'sound_still', name: 'Sound only' },
  { sound: false, vibration: true, suffix: 'quiet_vibrate', name: 'Vibration only' },
  { sound: false, vibration: false, suffix: 'quiet_still', name: 'Quiet reminders' },
];

export async function ensureNotificationChannels() {
  if (!isAndroidNotificationRuntime() || !safePluginMethod('createChannel')) return false;
  const results = await Promise.all(channelVariants.map(async (variant) => {
    try {
      await LocalNotifications.createChannel({
        id: `${REMINDER_CHANNEL_PREFIX}_${variant.suffix}_v1`,
        name: `FlowDay · ${variant.name}`,
        description: `Scheduled FlowDay routine and health reminders (${variant.name.toLowerCase()}).`,
        importance: 4,
        visibility: 1,
        sound: variant.sound ? 'flowday_alert.wav' : 'flowday_silence.wav',
        vibration: variant.vibration,
      });
      return true;
    } catch { return false; }
  }));
  return results.some(Boolean);
}

export async function requestSystemNotificationPermission() {
  try {
    if (isNativeNotificationRuntime()) {
      if (!safePluginMethod('checkPermissions') || !safePluginMethod('requestPermissions')) return false;
      const current = await LocalNotifications.checkPermissions();
      if (current?.display === 'granted') {
        await ensureNotificationChannels();
        return true;
      }
      if (current?.display === 'denied') return false;
      const requested = await LocalNotifications.requestPermissions();
      const granted = requested?.display === 'granted';
      if (granted) await ensureNotificationChannels();
      return granted;
    }
    const notificationApi = globalThis.Notification;
    if (!notificationApi) return false;
    if (notificationApi.permission === 'granted') return true;
    if (notificationApi.permission === 'denied') return false;
    return (await notificationApi.requestPermission()) === 'granted';
  } catch { return false; }
}

export async function readExactAlarmPermission() {
  if (!isAndroidNotificationRuntime() || !safePluginMethod('checkExactNotificationSetting')) {
    return { status: 'fallback', detail: 'Exact-alarm access is only available on supported Android versions. Other devices use their available notification and in-app reminder support.' };
  }
  try {
    const result = await LocalNotifications.checkExactNotificationSetting();
    return result?.exact_alarm === 'granted'
      ? { status: 'granted', detail: 'Android can schedule exact FlowDay reminders. Delivery still follows device notification and battery settings.' }
      : { status: 'needs-permission', detail: 'Optional exact-alarm access is off. Android may delay reminders in Doze or battery-saving modes; open Alarms & reminders settings to improve timing.' };
  } catch {
    return { status: 'fallback', detail: 'This Android version or notification bridge does not expose exact-alarm status; FlowDay will use the available reminder fallback.' };
  }
}

export async function requestExactAlarmPermission() {
  if (!isAndroidNotificationRuntime() || !safePluginMethod('changeExactNotificationSetting')) {
    return { status: 'fallback', detail: 'Exact-alarm settings are not available in this runtime.' };
  }
  try {
    const result = await LocalNotifications.changeExactNotificationSetting();
    return result?.exact_alarm === 'granted'
      ? { status: 'granted', detail: 'Exact reminder timing is enabled.' }
      : { status: 'denied', detail: 'Exact-alarm access is still off. Open Android Settings → Apps → FlowDay → Alarms & reminders to enable it.' };
  } catch {
    return { status: 'denied', detail: 'Could not open exact-alarm settings. Android Settings → Apps → FlowDay → Alarms & reminders.' };
  }
}

function notificationId(key) {
  let hash = 2166136261;
  for (const character of String(key || 'flowday-alert')) {
    hash ^= character.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 2_000_000_000 + 1;
}

function priorityLabel(priority) {
  const value = String(priority || 'medium');
  return `${value.charAt(0).toUpperCase()}${value.slice(1)}`;
}

function parseReminderOffset(reminder) {
  if (reminder === 'at' || reminder === 0 || reminder === '0') return 0;
  if (reminder === 'none' || reminder == null) return null;
  const value = Number.parseInt(reminder, 10);
  return Number.isFinite(value) && value >= 0 && value <= 24 * 60 ? value : null;
}

function dueDateForTask(task) {
  if (!isValidDateString(task?.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(task?.start || ''))) return null;
  const due = new Date(`${task.date}T${task.start}:00`);
  if (!Number.isFinite(due.getTime())) return null;
  const offset = parseReminderOffset(task.reminder);
  if (offset == null) return null;
  due.setMinutes(due.getMinutes() - offset);
  return due;
}

export function buildReminderNotifications(state, {
  now = new Date(),
  horizonDays = REMINDER_HORIZON_DAYS,
  limit = isAndroidNotificationRuntime() ? MAX_ANDROID_REMINDERS : MAX_IOS_REMINDERS,
} = {}) {
  const settings = state?.settings || {};
  if (!settings.notifications || !state?.profile?.onboarded) return [];
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (!Number.isFinite(nowMs)) return [];
  const horizon = nowMs + Math.max(1, horizonDays) * 24 * 60 * 60 * 1000;
  const byKey = new Map();

  for (const task of settings.taskAlerts === false ? [] : (Array.isArray(state.tasks) ? state.tasks : [])) {
    if (!task || task.done) continue;
    const due = dueDateForTask(task);
    if (!due || due.getTime() <= nowMs + 1000 || due.getTime() > horizon) continue;
    const key = `task:${task.id}:${task.date}:${task.start}:${task.reminder}`;
    const category = task.category || (task.kind === 'health' ? 'Health routine' : 'Routine reminder');
    const priority = normalizePriority(task.priority);
    const notification = {
      id: notificationId(key),
      title: task.title || 'FlowDay reminder',
      body: `${category} · ${fmtTime(task.start)} · Priority ${priorityLabel(priority)}`,
      schedule: { at: due, allowWhileIdle: true },
      extra: { flowdayManaged: 'reminder', flowDayEventKey: key, taskId: String(task.id ?? ''), taskDate: task.date, scheduledTime: task.start, priority },
    };
    if (isAndroidNotificationRuntime()) notification.channelId = notificationChannelId(settings);
    byKey.set(key, notification);
  }

  const wake = settings.officeWakeUp;
  if (wake?.enabled) {
    const today = todayStr();
    for (let dayOffset = 0; dayOffset <= Math.max(1, horizonDays); dayOffset += 1) {
      const date = addDays(today, dayOffset);
      if (!officeWakeUpApplies(wake, date, state.profile?.weekendDays)) continue;
      const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(wake.time || '')) ? wake.time : '06:30';
      const due = new Date(`${date}T${time}:00`);
      if (!Number.isFinite(due.getTime()) || due.getTime() <= nowMs + 1000 || due.getTime() > horizon) continue;
      const key = `wake:${date}`;
      const notification = {
        id: notificationId(key),
        title: 'Daily Office Wake-Up',
        body: `Time to start your day · ${fmtTime(time)}`,
        schedule: { at: due, allowWhileIdle: true },
        extra: { flowdayManaged: 'reminder', flowDayEventKey: key, scheduledTime: time, reminderType: 'wake' },
      };
      if (isAndroidNotificationRuntime()) notification.channelId = notificationChannelId(settings);
      byKey.set(key, notification);
    }
  }

  return [...byKey.values()].sort((a, b) => a.schedule.at.getTime() - b.schedule.at.getTime()).slice(0, Math.max(1, limit));
}

async function cancelManagedGroup(group, keepIds = null) {
  if (!safePluginMethod('getPending') || !safePluginMethod('cancel')) return;
  try {
    const pending = await LocalNotifications.getPending();
    const keep = keepIds ? new Set(keepIds) : null;
    const ids = (pending?.notifications || [])
      .filter((notification) => notification.extra?.flowdayManaged === group && (!keep || !keep.has(notification.id)))
      .map((notification) => ({ id: notification.id }));
    if (ids.length) await LocalNotifications.cancel({ notifications: ids });
  } catch { /* permissions may have changed while FlowDay was backgrounded */ }
}

const cancelManagedReminderNotifications = (keepIds = null) => cancelManagedGroup('reminder', keepIds);
const cancelManagedSnoozeNotifications = () => cancelManagedGroup('snooze');

async function syncScheduledRemindersNow(state, { force = false } = {}) {
  if (!isNativeNotificationRuntime()) return { status: 'fallback', scheduled: 0, detail: 'Background scheduling is not available in a plain browser. Browser alerts require FlowDay to stay open.' };
  const hasEnabledReminderType = state?.settings?.taskAlerts !== false || !!state?.settings?.officeWakeUp?.enabled;
  const enabled = !!state?.settings?.notifications && hasEnabledReminderType && !!state?.profile?.onboarded;
  const permission = await readSystemNotificationPermission();
  if (!enabled || permission.status !== 'granted') {
    await cancelManagedReminderNotifications();
    await cancelManagedSnoozeNotifications();
    if (isAndroidNotificationRuntime()) await syncAndroidTaskReminders([]);
    lastScheduleSignature = '';
    return { status: enabled ? permission.status : 'disabled', scheduled: 0 };
  }

  await ensureNotificationChannels();
  const reminders = buildReminderNotifications(state);
  const signature = JSON.stringify(reminders.map((item) => [item.id, item.schedule.at.getTime(), item.channelId, item.title, item.body]));
  if (!force && signature === lastScheduleSignature) return { status: 'scheduled', scheduled: reminders.length, unchanged: true };

  const android = isAndroidNotificationRuntime();
  const taskReminders = android ? reminders.filter((item) => !!item.extra?.taskId) : [];
  let actionBridgeActive = false;
  let actionBridgeDetail = '';
  if (android) {
    const nativeResult = await syncAndroidTaskReminders(taskReminders);
    actionBridgeActive = nativeResult.available
      && !nativeResult.error
      && Number(nativeResult.scheduled) === taskReminders.length;
    if (!actionBridgeActive) {
      actionBridgeDetail = nativeResult.error
        ? `Android Confirm Task actions could not be scheduled (${nativeResult.error}); using standard task reminders instead.`
        : nativeResult.available
          ? `Android scheduled ${Number(nativeResult.scheduled) || 0} of ${taskReminders.length} task actions; using standard reminders instead.`
          : 'This Android wrapper does not include the FlowDay background-action receiver; standard reminders remain available.';
      if (nativeResult.available) await syncAndroidTaskReminders([]);
    }
  }

  // On Android, task alarms are created by FlowDay's BroadcastReceiver path so
  // the Confirm Task action never starts the WebView. Keep wake-up alerts and
  // non-Android notifications on Capacitor Local Notifications.
  const localReminders = actionBridgeActive
    ? reminders.filter((item) => !item.extra?.taskId)
    : reminders;
  try {
    await cancelManagedReminderNotifications(localReminders.map((item) => item.id));
    if (localReminders.length) {
      if (!safePluginMethod('schedule')) throw new Error('The native notification scheduler is unavailable.');
      await LocalNotifications.schedule({ notifications: localReminders });
    }
    lastScheduleSignature = signature;
    const scheduled = actionBridgeActive ? taskReminders.length + localReminders.length : localReminders.length;
    return {
      status: actionBridgeDetail ? 'fallback' : 'scheduled',
      scheduled,
      detail: actionBridgeDetail || undefined,
    };
  } catch (error) {
    lastScheduleSignature = '';
    const scheduled = actionBridgeActive ? taskReminders.length : 0;
    return {
      status: 'fallback',
      scheduled,
      detail: error?.message || 'Android could not schedule background reminders; in-app reminders remain available.',
    };
  }
}

export function syncScheduledReminders(state, options = {}) {
  const next = scheduleQueue.catch(() => {}).then(() => syncScheduledRemindersNow(state, options));
  scheduleQueue = next.catch(() => {});
  return next;
}

export async function scheduleSnoozeReminder(event, delayMs = 5 * 60_000, settings = {}) {
  if (!isNativeNotificationRuntime() || !safePluginMethod('schedule')) return { status: 'fallback' };
  const permission = await readSystemNotificationPermission();
  if (permission.status !== 'granted') return { status: permission.status };
  try {
    await ensureNotificationChannels();
    const key = `snooze:${event?.key || event?.taskId || Date.now()}:${Date.now()}`;
    const notification = {
      id: notificationId(key),
      title: event?.title || 'FlowDay reminder',
      body: `Snoozed reminder · ${fmtTime(event?.scheduledTime || '00:00')}`,
      schedule: { at: new Date(Date.now() + Math.max(1000, delayMs)), allowWhileIdle: true },
      extra: { flowdayManaged: 'snooze', flowDayEventKey: key, taskId: event?.taskId || '' },
    };
    if (isAndroidNotificationRuntime()) notification.channelId = notificationChannelId(settings);
    await LocalNotifications.schedule({ notifications: [notification] });
    return { status: 'scheduled' };
  } catch (error) {
    return { status: 'fallback', detail: error?.message || 'Could not schedule the snooze alert.' };
  }
}

export async function showSystemNotification(event) {
  const title = event?.type === 'wake' ? 'Daily Office Wake-Up' : event?.title || 'FlowDay reminder';
  const priority = event?.type === 'task' ? ` · Priority ${priorityLabel(event?.priority)}` : '';
  const body = `${event?.category || 'Reminder'} · scheduled for ${fmtTime(event?.scheduledTime || '00:00')}${priority}`;
  try {
    if (isNativeNotificationRuntime()) {
      const permission = await LocalNotifications.checkPermissions();
      if (permission.display !== 'granted') return false;
      await ensureNotificationChannels();
      const notification = {
        id: notificationId(event?.key), title, body,
        extra: { flowdayManaged: 'immediate', flowDayEventKey: String(event?.key || ''), taskId: event?.taskId || '' },
      };
      if (isAndroidNotificationRuntime()) notification.channelId = notificationChannelId(event?.settings || {});
      else notification.sound = 'default';
      await LocalNotifications.schedule({ notifications: [notification] });
      return true;
    }
    const notificationApi = globalThis.Notification;
    if (!notificationApi || notificationApi.permission !== 'granted') return false;
    new notificationApi(title, { body, icon: '/icon.svg', tag: String(event?.key || ''), requireInteraction: true });
    return true;
  } catch { return false; }
}

export async function scheduleTestAlert(settings = {}) {
  try {
    const granted = await requestSystemNotificationPermission();
    if (!granted) return { status: 'denied', detail: 'Notifications are not allowed. Enable them in FlowDay or your device settings first.' };

    if (isNativeNotificationRuntime()) {
      if (!safePluginMethod('schedule')) return { status: 'fallback', detail: 'The native notification scheduler is unavailable.' };
      await ensureNotificationChannels();
      try { await LocalNotifications.cancel({ notifications: [{ id: TEST_NOTIFICATION_ID }] }); } catch { /* no previous test */ }
      const notification = {
        id: TEST_NOTIFICATION_ID,
        title: 'FlowDay test alert',
        body: 'Your 5-second reminder test is working.',
        schedule: { at: new Date(Date.now() + 5000), allowWhileIdle: true },
        extra: { flowdayManaged: 'test' },
      };
      if (isAndroidNotificationRuntime()) notification.channelId = notificationChannelId(settings);
      else notification.sound = 'default';
      await LocalNotifications.schedule({ notifications: [notification] });
      const exact = isAndroidNotificationRuntime() ? await readExactAlarmPermission() : { status: 'granted' };
      return {
        status: 'scheduled',
        exact: exact.status === 'granted',
        detail: exact.status === 'granted' ? 'Test alert scheduled for 5 seconds from now.' : 'Test alert scheduled; Android may delay it until exact-alarm access is enabled.',
      };
    }

    const notificationApi = globalThis.Notification;
    if (!notificationApi) return { status: 'fallback', detail: 'This browser does not support system notifications.' };
    globalThis.setTimeout(() => {
      try { new notificationApi('FlowDay test alert', { body: 'Your 5-second reminder test is working.', icon: '/icon.svg', tag: 'flowday-test-alert' }); } catch { /* browser closed or permission changed */ }
    }, 5000);
    return { status: 'scheduled', exact: false, detail: 'Browser test alert scheduled for 5 seconds. Keep this tab open for it to appear.' };
  } catch (error) {
    return { status: 'fallback', detail: error?.message || 'Could not schedule the test alert.' };
  }
}

export async function scheduleTestConfirmAlert(settings = {}) {
  if (!isAndroidNotificationRuntime()) {
    const result = await scheduleTestAlert(settings);
    if (result.status !== 'scheduled') return result;
    const platformNote = isNativeNotificationRuntime()
      ? 'Background Confirm Task actions are Android-only on this device.'
      : 'Web browsers can show an informational alert only; the lock-screen Confirm Task action is available in the Android app.';
    return { ...result, detail: `${result.detail} ${platformNote}` };
  }

  try {
    const granted = await requestSystemNotificationPermission();
    if (!granted) return { status: 'denied', detail: 'Notifications are not allowed. Enable them in FlowDay or your device settings first.' };
    await ensureNotificationChannels();
    const testDate = new Date(Date.now() + 5000);
    const scheduledTime = `${String(testDate.getHours()).padStart(2, '0')}:${String(testDate.getMinutes()).padStart(2, '0')}`;
    const result = await scheduleAndroidConfirmTest({
      id: TEST_CONFIRM_NOTIFICATION_ID,
      taskId: '__flowday_confirm_test_only__',
      title: 'FlowDay confirm-action test',
      body: `Task time ${fmtTime(scheduledTime)} · Priority High · Test only`,
      scheduledTime,
      priority: 'high',
      channelId: notificationChannelId(settings),
      delayMs: 5000,
    });
    if (!result.available) {
      const fallback = await scheduleTestAlert(settings);
      return fallback.status === 'scheduled'
        ? { ...fallback, status: 'fallback', detail: `${fallback.detail} The Android wrapper must be rebuilt to test the background Confirm Task action.` }
        : fallback;
    }
    if (result.status !== 'scheduled') return result;
    const exact = await readExactAlarmPermission();
    return {
      ...result,
      status: 'scheduled',
      exact: exact.status === 'granted',
      detail: `${exact.status === 'granted' ? 'Test notification scheduled for about 5 seconds from now.' : 'Test notification scheduled; Android may delay it because exact-alarm access is off.'} Tap Confirm Task from the shade or lock screen; it records a test-only receipt and will not change a real task.`,
    };
  } catch (error) {
    return { status: 'fallback', detail: error?.message || 'Could not schedule the lock-screen confirmation test.' };
  }
}
