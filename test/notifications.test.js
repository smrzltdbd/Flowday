import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, fmtTime } from '../src/lib/engine.js';
import { buildReminderNotifications, notificationChannelId, scheduleTestConfirmAlert } from '../src/lib/notifications.js';

const baseState = (tasks = [], settings = {}) => ({
  profile: { onboarded: true, weekendDays: [0, 6] },
  tasks,
  settings: { notifications: true, taskAlerts: true, officeWakeUp: { enabled: false }, ...settings },
});

test('native reminder candidates include only future, enabled and in-horizon task alerts', () => {
  const now = new Date('2026-12-14T09:00:00');
  const tasks = [
    { id: 'future', title: 'Future check-in', category: 'Health', date: '2026-12-14', start: '10:00', reminder: '10', priority: 'high' },
    { id: 'done', title: 'Already done', date: '2026-12-14', start: '10:15', reminder: 'at', done: true },
    { id: 'past', title: 'Past alert', date: '2026-12-14', start: '08:00', reminder: 'at' },
    { id: 'none', title: 'No alert', date: '2026-12-14', start: '11:00', reminder: 'none' },
    { id: 'outside', title: 'Outside horizon', date: '2027-01-14', start: '10:00', reminder: 'at' },
  ];

  const scheduled = buildReminderNotifications(baseState(tasks), { now, horizonDays: 30 });
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].title, 'Future check-in');
  assert.equal(scheduled[0].schedule.at.getTime(), new Date('2026-12-14T09:50:00').getTime());
  assert.equal(scheduled[0].extra.flowdayManaged, 'reminder');
  assert.equal(scheduled[0].title, 'Future check-in');
  assert.equal(scheduled[0].body.includes(fmtTime('10:00')), true);
  assert.equal(scheduled[0].body.includes('Priority High'), true);
  assert.equal(scheduled[0].extra.taskId, 'future');
  assert.equal(scheduled[0].extra.taskDate, '2026-12-14');
  assert.equal(scheduled[0].extra.scheduledTime, '10:00');
  assert.equal(scheduled[0].extra.priority, 'high');
  assert.equal(scheduled[0].channelId, undefined); // Android channel IDs are added only in the Android runtime.
});

test('reminders stay disabled until notifications and an onboarded profile are enabled', () => {
  const now = new Date('2026-12-14T09:00:00');
  const task = { id: 'future', title: 'Future check-in', date: '2026-12-14', start: '10:00', reminder: 'at' };
  assert.deepEqual(buildReminderNotifications(baseState([task], { notifications: false }), { now }), []);
  assert.deepEqual(buildReminderNotifications({ ...baseState([task]), profile: { onboarded: false } }, { now }), []);
  assert.deepEqual(buildReminderNotifications(baseState([task], { taskAlerts: false }), { now }), []);
});

test('reminder candidate count respects the requested scheduling cap and channel variants are stable', () => {
  const now = new Date('2026-12-14T09:00:00');
  const tasks = Array.from({ length: 70 }, (_, index) => ({
    id: `future-${index}`,
    title: `Reminder ${index}`,
    date: addDays('2026-12-14', Math.floor(index / 3)),
    start: '10:00',
    reminder: 'at',
  }));
  const scheduled = buildReminderNotifications(baseState(tasks), { now, horizonDays: 30, limit: 10 });
  assert.equal(scheduled.length, 10);
  assert.equal(notificationChannelId({ audioAlerts: true, vibration: true }), 'flowday_reminders_sound_vibrate_v1');
  assert.equal(notificationChannelId({ audioAlerts: false, vibration: true }), 'flowday_reminders_quiet_vibrate_v1');
  assert.equal(notificationChannelId({ audioAlerts: false, vibration: false }), 'flowday_reminders_quiet_still_v1');
});

test('browser Confirm Task test falls back to a tab-open informational alert, without a background action', async () => {
  const notificationDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'Notification');
  const timeoutDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'setTimeout');
  const shown = [];
  let scheduledTimer = null;
  class FakeNotification {
    static permission = 'granted';
    constructor(title, options) { shown.push({ title, options }); }
  }
  globalThis.Notification = FakeNotification;
  globalThis.setTimeout = (callback, delay) => {
    scheduledTimer = { callback, delay };
    return 1;
  };

  try {
    const result = await scheduleTestConfirmAlert();
    assert.equal(result.status, 'scheduled');
    assert.equal(scheduledTimer.delay, 5000);
    assert.match(result.detail, /Web browsers can show an informational alert only/);
    assert.match(result.detail, /Android app/);
    scheduledTimer.callback();
    assert.equal(shown.length, 1);
    assert.equal(shown[0].title, 'FlowDay test alert');
  } finally {
    if (notificationDescriptor) Object.defineProperty(globalThis, 'Notification', notificationDescriptor);
    else delete globalThis.Notification;
    if (timeoutDescriptor) Object.defineProperty(globalThis, 'setTimeout', timeoutDescriptor);
    else delete globalThis.setTimeout;
  }
});
