import test from 'node:test';
import assert from 'node:assert/strict';
import { addDays, fmtTime } from '../src/lib/engine.js';
import {
  buildReminderNotifications, getTaskReminderTriggerTime, notificationChannelId,
  parseReminderOffset, scheduleTestConfirmAlert,
} from '../src/lib/notifications.js';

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
    { id: 'low', title: 'Low priority stays silent', date: '2026-12-14', start: '11:00', reminder: 'at', priority: 'low' },
    { id: 'outside', title: 'Outside horizon', date: '2027-01-14', start: '10:00', reminder: 'at' },
  ];

  const scheduled = buildReminderNotifications(baseState(tasks), { now, horizonDays: 30 });
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].title, 'Future check-in');
  assert.equal(scheduled[0].schedule.at.getTime(), new Date('2026-12-14T10:00:00').getTime());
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

test('priority, not a legacy reminder offset or none value, determines task alert eligibility', () => {
  const now = new Date(2026, 11, 14, 8, 0, 0);
  const state = baseState([
    { id: 'legacy-offset', title: 'Offset item', date: '2026-12-14', start: '09:00', reminder: '30', priority: 'medium' },
    { id: 'legacy-none', title: 'Legacy none item', date: '2026-12-14', start: '10:00', reminder: 'none', priority: 'high' },
    { id: 'silent', title: 'Low priority item', date: '2026-12-14', start: '11:00', reminder: 'at', priority: 'low' },
  ]);
  const scheduled = buildReminderNotifications(state, { now });
  assert.deepEqual(scheduled.map((item) => item.extra.taskId), ['legacy-offset', 'legacy-none']);
  assert.deepEqual(scheduled.map((item) => item.schedule.at.getHours()), [9, 10]);
  assert.deepEqual(scheduled.map((item) => item.schedule.at.getMinutes()), [0, 0]);
});

test('legacy reminder offsets remain parseable but notification triggers stay at the local start', () => {
  assert.equal(parseReminderOffset('at'), 0);
  assert.equal(parseReminderOffset('10'), 10);
  assert.equal(parseReminderOffset(1440), 1440);
  assert.equal(parseReminderOffset('10 minutes'), null);
  assert.equal(parseReminderOffset('none'), null);

  const trigger = getTaskReminderTriggerTime({
    id: 'midnight-task', date: '2026-12-15', start: '00:05', reminder: '10',
  });
  assert.ok(trigger instanceof Date);
  assert.equal(trigger.getDate(), 15);
  assert.equal(trigger.getHours(), 0);
  assert.equal(trigger.getMinutes(), 5);
});

test('daily office reminders use the supplied local date and preserve 24-hour wall time', () => {
  const state = baseState([], {
    taskAlerts: false,
    officeWakeUp: { enabled: true, time: '06:30', daysCustomized: true, days: [1, 2, 3, 4, 5] },
  });
  const now = new Date(2027, 0, 4, 0, 0, 0); // Monday, independent of the computer's current day.
  const scheduled = buildReminderNotifications(state, { now, horizonDays: 5, limit: 20 });

  assert.equal(scheduled.length, 5);
  assert.deepEqual(scheduled.map((item) => item.extra.taskDate), [
    '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08',
  ]);
  assert.ok(scheduled.every((item) => item.schedule.at.getHours() === 6 && item.schedule.at.getMinutes() === 30));
  assert.equal(new Set(scheduled.map((item) => item.id)).size, scheduled.length);
});

test('monthly generated task occurrences are scheduled as local one-time instances', () => {
  const state = baseState([{
    id: 'gm-2028-02-29-checkin', title: 'Leap-day check-in', kind: 'task',
    generatedBy: 'auto-month', generatedMonth: '2028-02', date: '2028-02-29',
    start: '09:15', reminder: 'at', priority: 'high',
  }]);
  const now = new Date(2028, 1, 1, 8, 0, 0);
  const scheduled = buildReminderNotifications(state, { now, horizonDays: 30 });

  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].extra.taskId, 'gm-2028-02-29-checkin');
  assert.equal(scheduled[0].schedule.at.getFullYear(), 2028);
  assert.equal(scheduled[0].schedule.at.getMonth(), 1);
  assert.equal(scheduled[0].schedule.at.getDate(), 29);
  assert.equal(scheduled[0].schedule.at.getHours(), 9);
  assert.equal(scheduled[0].schedule.at.getMinutes(), 15);
});

test('past and malformed local start times are excluded while a near-future midnight start stays queued', () => {
  const now = new Date(2026, 11, 14, 23, 54, 0);
  const tasks = [
    { id: 'midnight', title: 'Midnight task', date: '2026-12-15', start: '00:05', reminder: '10' },
    { id: 'past', title: 'Past task', date: '2026-12-14', start: '23:40', reminder: 'at' },
    { id: 'malformed', title: 'Bad local time', date: '2026-12-15', start: '25:70', reminder: '10' },
  ];
  const scheduled = buildReminderNotifications(baseState(tasks), { now });
  assert.deepEqual(scheduled.map((item) => item.extra.taskId), ['midnight']);
  assert.equal(scheduled[0].schedule.at.getDate(), 15);
  assert.equal(scheduled[0].schedule.at.getHours(), 0);
  assert.equal(scheduled[0].schedule.at.getMinutes(), 5);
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
  assert.equal(notificationChannelId({ audioAlerts: true, vibration: true }, 'high'), 'flowday_high_sound_vibrate_v1');
  assert.equal(notificationChannelId({ audioAlerts: false, vibration: false }, 'high'), 'flowday_high_quiet_still_v1');
});

test('low-priority items never enter the notification queue; medium and high remain one-shot candidates', () => {
  const now = new Date(2026, 11, 14, 8, 0, 0);
  const tasks = [
    { id: 'low', title: 'Optional reading', date: '2026-12-14', start: '10:00', reminder: 'at', priority: 'low' },
    { id: 'medium', title: 'Routine task', date: '2026-12-14', start: '11:00', reminder: 'at', priority: 'medium' },
    { id: 'high', title: 'Urgent call', date: '2026-12-14', start: '12:00', reminder: 'at', priority: 'high' },
  ];
  const scheduled = buildReminderNotifications(baseState(tasks), { now });
  assert.deepEqual(scheduled.map((item) => item.extra.taskId), ['medium', 'high']);
  assert.deepEqual(scheduled.map((item) => item.extra.priority), ['medium', 'high']);
  assert.ok(scheduled.every((item) => item.schedule.at instanceof Date));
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
