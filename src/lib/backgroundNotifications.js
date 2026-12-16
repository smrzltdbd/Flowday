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

export async function syncAndroidTaskReminders(reminders = []) {
  if (!isBridgeAvailable()) return { available: false, scheduled: 0 };
  const notifications = (Array.isArray(reminders) ? reminders : [])
    .filter((item) => item?.extra?.taskId && item?.schedule?.at)
    .map((item) => ({
      id: Number(item.id),
      taskId: String(item.extra.taskId),
      taskDate: String(item.extra.taskDate || ''),
      scheduledTime: String(item.extra.scheduledTime || ''),
      title: String(item.title || 'FlowDay reminder'),
      body: String(item.body || ''),
      priority: String(item.extra.priority || 'medium'),
      channelId: String(item.channelId || ''),
      at: item.schedule.at instanceof Date ? item.schedule.at.getTime() : new Date(item.schedule.at).getTime(),
    }))
    .filter((item) => Number.isInteger(item.id) && Number.isFinite(item.at));

  try {
    const result = await FlowdayBackgroundNotifications.syncTaskReminders({ notifications });
    return { available: true, ...result };
  } catch (error) {
    return { available: true, error: error?.message || 'Android task reminder scheduling failed.', scheduled: 0 };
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
