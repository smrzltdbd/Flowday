import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { addDays, fmtTime, isValidDateString, normalizePriority, officeWakeUpApplies, toDateStr } from './engine.js';
import {
  ensureAndroidNotificationChannels, getAndroidReminderDiagnostics,
  scheduleAndroidConfirmTest, syncAndroidTaskReminders,
} from './backgroundNotifications.js';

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

export function notificationChannelId(settings = {}, priority = 'medium') {
  const sound = settings.audioAlerts !== false;
  const vibration = settings.vibration !== false;
  const prefix = normalizePriority(priority) === 'high' ? 'flowday_high' : REMINDER_CHANNEL_PREFIX;
  return `${prefix}_${sound ? 'sound' : 'quiet'}_${vibration ? 'vibrate' : 'still'}_v1`;
}

const channelVariants = [
  { sound: true, vibration: true, suffix: 'sound_vibrate', name: 'Sound and vibration' },
  { sound: true, vibration: false, suffix: 'sound_still', name: 'Sound only' },
  { sound: false, vibration: true, suffix: 'quiet_vibrate', name: 'Vibration only' },
  { sound: false, vibration: false, suffix: 'quiet_still', name: 'Quiet reminders' },
];
const allChannelVariants = [
  ...channelVariants.map((variant) => ({ ...variant, prefix: REMINDER_CHANNEL_PREFIX })),
  ...channelVariants.map((variant) => ({ ...variant, prefix: 'flowday_high', name: `High priority · ${variant.name.toLowerCase()}` })),
];

export async function ensureNotificationChannels() {
  if (!isAndroidNotificationRuntime()) return false;

  // The app-owned Android bridge validates the packaged WAV before creating a
  // channel and chooses a safe system-sound/silent fallback if an asset is bad.
  const nativeChannels = await ensureAndroidNotificationChannels();
  if (nativeChannels.available && !nativeChannels.error) return true;

  // Older installed wrappers may not yet expose the validator. Keep the
  // Capacitor channel setup as a compatibility fallback.
  if (!safePluginMethod('createChannel')) return false;
  const results = await Promise.all(allChannelVariants.map(async (variant) => {
    try {
      await LocalNotifications.createChannel({
        id: `${variant.prefix}_${variant.suffix}_v1`,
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

export function notificationId(key) {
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

export function parseReminderOffset(reminder) {
  if (reminder === 'at' || reminder === 0 || reminder === '0') return 0;
  if (reminder === 'none' || reminder == null || reminder === '') return null;
  if (typeof reminder === 'number') {
    return Number.isInteger(reminder) && reminder >= 0 && reminder <= 24 * 60 ? reminder : null;
  }
  if (typeof reminder !== 'string' || !/^\d{1,4}$/.test(reminder)) return null;
  const value = Number(reminder);
  return Number.isInteger(value) && value >= 0 && value <= 24 * 60 ? value : null;
}

export function getTaskReminderTriggerTime(task) {
  if (!isValidDateString(task?.date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(String(task?.start || ''))) return null;
  const offset = parseReminderOffset(task.reminder);
  if (offset == null) return null;
  const due = new Date(`${task.date}T${task.start}:00`);
  if (!Number.isFinite(due.getTime())) return null;
  due.setMinutes(due.getMinutes() - offset);
  return Number.isFinite(due.getTime()) ? due : null;
}

function localTimeString(date) {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function buildReminderNotifications(state, {
  now = new Date(),
  horizonDays = REMINDER_HORIZON_DAYS,
  limit = isAndroidNotificationRuntime() ? MAX_ANDROID_REMINDERS : MAX_IOS_REMINDERS,
} = {}) {
  const settings = state?.settings || {};
  if (!settings.notifications || !state?.profile?.onboarded) return [];
  const nowDate = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  const nowMs = nowDate.getTime();
  if (!Number.isFinite(nowMs)) return [];

  const horizonDayCount = Number.isFinite(Number(horizonDays))
    ? Math.max(1, Math.floor(Number(horizonDays)))
    : REMINDER_HORIZON_DAYS;
  const limitCount = Number.isFinite(Number(limit)) ? Math.max(1, Math.floor(Number(limit))) : MAX_IOS_REMINDERS;
  // Use local calendar arithmetic rather than 24-hour milliseconds so a DST
  // boundary does not trim or extend the intended wall-clock horizon.
  const horizon = new Date(nowMs);
  horizon.setDate(horizon.getDate() + horizonDayCount);
  const horizonMs = horizon.getTime();
  const byKey = new Map();

  for (const task of settings.taskAlerts === false ? [] : (Array.isArray(state.tasks) ? state.tasks : [])) {
    if (!task || task.done || task.id == null || String(task.id).trim() === '') continue;
    const priority = normalizePriority(task.priority);
    if (priority === 'low') continue;
    const offset = parseReminderOffset(task.reminder);
    const due = getTaskReminderTriggerTime(task);
    if (!due || due.getTime() <= nowMs + 1000 || due.getTime() > horizonMs) continue;
    const key = `task:${task.id}:${task.date}:${task.start}:${offset}`;
    const category = task.category || (task.kind === 'health' ? 'Health routine' : 'Routine reminder');
    const notification = {
      id: notificationId(key),
      title: task.title || 'FlowDay reminder',
      body: `${category} · ${fmtTime(task.start)} · Priority ${priorityLabel(priority)}`,
      schedule: { at: due, allowWhileIdle: true },
      extra: {
        flowdayManaged: 'reminder', flowDayEventKey: key, taskId: String(task.id),
        taskDate: task.date, scheduledTime: task.start, reminderDate: toDateStr(due),
        reminderTime: localTimeString(due), priority,
      },
    };
    if (isAndroidNotificationRuntime()) notification.channelId = notificationChannelId(settings, priority);
    byKey.set(key, notification);
  }

  const wake = settings.officeWakeUp;
  if (wake?.enabled) {
    const startDate = toDateStr(nowDate);
    for (let dayOffset = 0; dayOffset <= horizonDayCount; dayOffset += 1) {
      const date = addDays(startDate, dayOffset);
      if (!officeWakeUpApplies(wake, date, state.profile?.weekendDays)) continue;
      const time = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(wake.time || '')) ? wake.time : '06:30';
      const due = new Date(`${date}T${time}:00`);
      if (!Number.isFinite(due.getTime()) || due.getTime() <= nowMs + 1000 || due.getTime() > horizonMs) continue;
      const key = `wake:${date}`;
      const notification = {
        id: notificationId(key),
        title: 'Daily Office Wake-Up',
        body: `Time to start your day · ${fmtTime(time)}`,
        schedule: { at: due, allowWhileIdle: true },
        extra: {
          flowdayManaged: 'reminder', flowDayEventKey: key, taskDate: date,
          scheduledTime: time, reminderDate: date, reminderTime: time, reminderType: 'wake', priority: 'high',
        },
      };
      if (isAndroidNotificationRuntime()) notification.channelId = notificationChannelId(settings, 'high');
      byKey.set(key, notification);
    }
  }

  const sorted = [...byKey.values()]
    .sort((a, b) => a.schedule.at.getTime() - b.schedule.at.getTime()
      || String(a.extra?.flowDayEventKey || '').localeCompare(String(b.extra?.flowDayEventKey || '')))
    .slice(0, limitCount);
  const usedIds = new Set();
  return sorted.map((notification) => {
    let id = notification.id;
    while (usedIds.has(id)) id = id >= 2_000_000_000 ? 1 : id + 1;
    usedIds.add(id);
    return id === notification.id ? notification : { ...notification, id };
  });
}

export async function readReminderQueueStatus(state) {
  if (!isNativeNotificationRuntime()) {
    const expected = buildReminderNotifications(state).length;
    return {
      status: 'fallback', scheduledCount: 0, expectedCount: expected,
      detail: expected
        ? `${expected} upcoming reminder${expected === 1 ? '' : 's'} are monitored in-app; browsers do not keep a background notification queue, so FlowDay must remain open.`
        : 'No upcoming reminder occurrences are currently within the scheduling window. Browser alerts require FlowDay to remain open.',
    };
  }

  if (isAndroidNotificationRuntime()) {
    const native = await getAndroidReminderDiagnostics();
    if (native.available && !native.error) {
      return {
        status: 'scheduled',
        scheduledCount: Number(native.scheduledCount) || 0,
        nextAt: Number(native.nextAt) || null,
        alertSoundValid: native.alertSoundValid !== false,
        silenceSoundValid: native.silenceSoundValid !== false,
      };
    }
  }

  if (!safePluginMethod('getPending')) {
    return { status: 'fallback', scheduledCount: 0, detail: 'The native pending-reminder queue could not be inspected.' };
  }
  try {
    const pending = await LocalNotifications.getPending();
    const reminders = (pending?.notifications || [])
      .filter((item) => item.extra?.flowdayManaged === 'reminder');
    const triggerTimes = reminders.map((item) => new Date(item.schedule?.at || 0).getTime())
      .filter((time) => Number.isFinite(time) && time > 0);
    return {
      status: 'scheduled', scheduledCount: reminders.length,
      nextAt: triggerTimes.length ? Math.min(...triggerTimes) : null,
    };
  } catch {
    return { status: 'fallback', scheduledCount: 0, detail: 'The native pending-reminder queue could not be inspected.' };
  }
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
  let nativeBridgeActive = false;
  let nativeBridgeDetail = '';
  if (android) {
    // Route every managed occurrence (task, habit/routine, and daily wake-up)
    // through the app-owned receiver. It survives reboot/time-zone changes and
    // can expose one consistent queue to diagnostics.
    const nativeResult = await syncAndroidTaskReminders(reminders);
    nativeBridgeActive = nativeResult.available
      && !nativeResult.error
      && Number(nativeResult.scheduled) === reminders.length;
    if (!nativeBridgeActive) {
      nativeBridgeDetail = nativeResult.error
        ? `Android background scheduling failed (${nativeResult.error}); using the Capacitor notification scheduler instead.`
        : nativeResult.available
          ? `Android scheduled ${Number(nativeResult.scheduled) || 0} of ${reminders.length} reminders; using the Capacitor scheduler instead.`
          : 'This Android wrapper does not include FlowDay background scheduling; using the Capacitor scheduler instead.';
      if (nativeResult.available) await syncAndroidTaskReminders([]);
    }
  }

  try {
    if (nativeBridgeActive) {
      // Remove any older Capacitor-managed reminders left by a prior app build;
      // native Android alarms are now the single source for these occurrences.
      await cancelManagedReminderNotifications();
      lastScheduleSignature = signature;
      return { status: 'scheduled', scheduled: reminders.length };
    }

    await cancelManagedReminderNotifications(reminders.map((item) => item.id));
    if (reminders.length) {
      if (!safePluginMethod('schedule')) throw new Error('The native notification scheduler is unavailable.');
      await LocalNotifications.schedule({ notifications: reminders });
    }
    lastScheduleSignature = signature;
    return {
      status: nativeBridgeDetail ? 'fallback' : 'scheduled',
      scheduled: reminders.length,
      detail: nativeBridgeDetail || undefined,
    };
  } catch (error) {
    lastScheduleSignature = '';
    return {
      status: 'fallback',
      scheduled: nativeBridgeActive ? reminders.length : 0,
      detail: error?.message || 'The device could not schedule background reminders; in-app reminders remain available.',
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
    if (isAndroidNotificationRuntime()) notification.channelId = notificationChannelId(settings, event?.priority || 'medium');
    await LocalNotifications.schedule({ notifications: [notification] });
    return { status: 'scheduled' };
  } catch (error) {
    return { status: 'fallback', detail: error?.message || 'Could not schedule the snooze alert.' };
  }
}

export async function showSystemNotification(event) {
  const eventPriority = event?.type === 'wake' ? 'high' : normalizePriority(event?.priority);
  if (event?.type === 'task' && eventPriority === 'low') return false;
  const title = event?.type === 'wake' ? 'Daily Office Wake-Up' : event?.title || 'FlowDay reminder';
  const priority = event?.type === 'task' ? ` · Priority ${priorityLabel(eventPriority)}` : '';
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
      if (isAndroidNotificationRuntime()) notification.channelId = notificationChannelId(event?.settings || {}, eventPriority);
      else notification.sound = 'default';
      await LocalNotifications.schedule({ notifications: [notification] });
      return true;
    }
    const notificationApi = globalThis.Notification;
    if (!notificationApi || notificationApi.permission !== 'granted') return false;
    new notificationApi(title, { body, icon: '/icon-192.png', tag: String(event?.key || ''), requireInteraction: true });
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
      const channelDiagnostics = isAndroidNotificationRuntime() ? await getAndroidReminderDiagnostics() : null;
      const soundNote = settings.audioAlerts !== false && channelDiagnostics?.available && channelDiagnostics.alertSoundValid === false
        ? ' The FlowDay alert WAV could not be validated; Android will use its system notification sound fallback.'
        : '';
      return {
        status: 'scheduled',
        exact: exact.status === 'granted',
        detail: `${exact.status === 'granted' ? 'Test alert scheduled for 5 seconds from now.' : 'Test alert scheduled; Android may delay it until exact-alarm access is enabled.'}${soundNote}`,
      };
    }

    const notificationApi = globalThis.Notification;
    if (!notificationApi) return { status: 'fallback', detail: 'This browser does not support system notifications.' };
    globalThis.setTimeout(() => {
      try { new notificationApi('FlowDay test alert', { body: 'Your 5-second reminder test is working.', icon: '/icon-192.png', tag: 'flowday-test-alert' }); } catch { /* browser closed or permission changed */ }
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
      channelId: notificationChannelId(settings, 'high'),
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
