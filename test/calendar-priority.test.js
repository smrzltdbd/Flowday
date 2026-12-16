import test from 'node:test';
import assert from 'node:assert/strict';
import {
  autoPriorityForTask, calcMetrics, compareTaskStart, fmtTime, generateMonthSchedule, generateRoutine,
  isTaskStartInPast, isValidDateString, isValidTimeString, localDateTimeFromParts, materializeHealth,
  nextPriority, normalizePriority, summarizeMonthSchedule, tasksForDate,
} from '../src/lib/engine.js';

const profile = { age: 34, sex: 'female', heightCm: 166, weightKg: 64, goal: 'desk', weekendDays: [0, 6], onboarded: true };

test('calendar date and time helpers tolerate empty or malformed saved task values', () => {
  assert.equal(isValidDateString('2026-12-14'), true);
  assert.equal(isValidDateString('2028-02-29'), true);
  assert.equal(isValidDateString('2026-02-29'), false);
  assert.equal(isValidDateString('2026-13-01'), false);
  assert.equal(isValidDateString(null), false);
  assert.equal(isValidTimeString('23:59'), true);
  assert.equal(isValidTimeString('25:70'), false);
  assert.equal(fmtTime(undefined), '—');

  const mixed = [
    { id: 'morning', date: '2026-12-14', start: '09:00', end: '10:00' },
    { id: 'bad-date', date: '2026-02-30', start: '10:00', end: '11:00' },
    { id: 'bad-month', date: '2026-13-01', start: '08:00', end: '09:00' },
    { id: 'bad-time', date: '2026-12-14', start: 'not-a-time', end: '11:00' },
    null,
  ];
  assert.deepEqual(tasksForDate(mixed, '2026-12-14').sort(compareTaskStart).map((task) => task.id), ['morning', 'bad-time']);
  assert.deepEqual(tasksForDate(mixed, '2026-02-30'), []);
  assert.equal(tasksForDate(mixed, null).length, 0);

  const summary = summarizeMonthSchedule(mixed, '2026-12', profile);
  assert.equal(summary.scheduledBlockCount, 2);
  assert.equal(Object.hasOwn(summary, 'scheduledMinutes'), false);

  const metrics = calcMetrics(profile);
  const routine = generateRoutine(profile, metrics);
  const generated = generateMonthSchedule([
    null,
    { id: 'bad-date', title: 'Old malformed record', date: 'not-a-date', start: 'x', end: 'y', kind: 'task' },
    { id: 'bad-time', title: 'Custom item with a broken time', date: '2026-12-14', start: '25:70', end: 'noon', kind: 'task' },
  ], profile, metrics, routine, '2026-12');
  assert.ok(generated.some((task) => task.id === 'bad-date'));
  assert.ok(generated.some((task) => task.id === 'bad-time'));
  assert.ok(generated.some((task) => task.generatedBy === 'auto-month' && task.date === '2026-12-14'));
  assert.ok(generated.every((task) => !Object.hasOwn(task, 'end')));
});

test('local start validation rejects malformed, past and device-normalized date-time values', () => {
  const now = new Date(2026, 11, 14, 9, 30, 0);
  assert.ok(localDateTimeFromParts('2026-12-14', '09:31') instanceof Date);
  assert.equal(localDateTimeFromParts('2026-02-30', '09:31'), null);
  assert.equal(localDateTimeFromParts('2026-12-14', '25:00'), null);
  assert.equal(isTaskStartInPast('2026-12-14', '09:31', now), false);
  assert.equal(isTaskStartInPast('2026-12-14', '09:30', now), true);
  assert.equal(isTaskStartInPast('2026-12-14', 'invalid', now), true);
  assert.equal(isTaskStartInPast('2026-02-30', '09:31', now), true);
});

test('routine health items materialize on selected historical dates and ignore invalid dates', () => {
  const metrics = calcMetrics(profile);
  const routine = generateRoutine(profile, metrics);
  const selectedDate = '2025-05-01';
  const tasks = materializeHealth([], selectedDate, routine);
  assert.ok(tasks.length > 0);
  assert.ok(tasks.every((task) => task.date === selectedDate && task.kind === 'health' && task.priority === 'medium'));
  assert.deepEqual(materializeHealth([], '2026-02-30', routine), []);
});

test('priority cycles through Low, Medium and High and maps legacy Normal to Medium', () => {
  assert.equal(normalizePriority('normal'), 'medium');
  assert.equal(normalizePriority('unexpected'), 'medium');
  assert.equal(nextPriority('low'), 'medium');
  assert.equal(nextPriority('medium'), 'high');
  assert.equal(nextPriority('high'), 'low');
  assert.equal(nextPriority('normal'), 'high');
});

test('auto-priority uses urgency and category while keeping routine items moderate and optional items low', () => {
  const now = new Date('2026-12-14T09:00:00');
  assert.equal(autoPriorityForTask({ id: 'clinic', title: 'Checkup', category: 'Health', date: '2026-12-20' }, now), 'high');
  assert.equal(autoPriorityForTask({ id: 'invoice', title: 'Send invoice deadline', category: 'Work', date: '2026-12-20' }, now), 'high');
  assert.equal(autoPriorityForTask({ id: 'h-2026-12-14-08:00-0', title: 'Drink water', kind: 'health', date: '2026-12-14', start: '09:15' }, now), 'medium');
  assert.equal(autoPriorityForTask({ id: 'routine', title: 'Review a daily item', category: 'Daily routine', date: '2026-12-14', start: '09:15' }, now), 'medium');
  assert.equal(autoPriorityForTask({ id: 'optional', title: 'Maybe try pottery', category: 'Optional', date: '2026-12-20' }, now), 'low');
  assert.equal(autoPriorityForTask({ id: 'soon', title: 'Send a work update', category: 'Work', date: '2026-12-14', start: '10:00' }, now), 'high');
  assert.equal(autoPriorityForTask({ id: 'later', title: 'Plan next week', category: 'Work', date: '2026-12-17', start: '14:00' }, now), 'medium');
});
