import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeOfficeAnchors, calcMetrics, clearGeneratedMonth, defaultOfficeDays, DEFAULT_DEPARTURE_CHECKLIST,
  DEFAULT_WEEKEND_DAYS, formatDuration, generateMonthSchedule, generateRoutine, generateRoutineForDate,
  generateWeekendRoutine, getWorkdaysPerWeek, hasGeneratedMonth, isWeekendDate, monthDateStrings,
  normalizeOfficeWakeUp, normalizeWeekendDays, normalizeWorkRhythm, normalizeWorkweekOffDays, officeWakeUpApplies,
  offDaysForWorkdayCount, summarizeMonthSchedule, WEEKEND_PRESETS,
} from '../src/lib/engine.js';

const profile = (weekendDays = DEFAULT_WEEKEND_DAYS) => ({
  age: 34, sex: 'female', heightCm: 166, weightKg: 64, goal: 'desk', weekendDays, onboarded: true,
});

function interval(task) {
  const start = Number(task.start.slice(0, 2)) * 60 + Number(task.start.slice(3));
  return { start, end: Math.min(1440, start + 30) };
}

test('weekend selections normalize, identify presets and follow the chosen weekday set', () => {
  assert.deepEqual(normalizeWeekendDays(undefined), [0, 6]);
  assert.deepEqual(normalizeWeekendDays([6, 5, 5, -1, 8]), [5, 6]);
  assert.equal(WEEKEND_PRESETS.find((preset) => preset.id === 'fri-sat').days.join(','), '5,6');
  assert.equal(isWeekendDate('2026-12-18', profile([5, 6])), true); // Friday
  assert.equal(isWeekendDate('2026-12-19', profile([5, 6])), true); // Saturday
  assert.equal(isWeekendDate('2026-12-20', profile([5, 6])), false); // Sunday
  assert.equal(isWeekendDate('2026-12-20', profile([0, 6])), true);
});

test('weekend routine is later, flexible and restorative rather than desk-focused', () => {
  const person = profile([6, 0]);
  const metrics = calcMetrics(person);
  const workRoutine = generateRoutine(person, metrics);
  const weekendRoutine = generateWeekendRoutine(person, metrics);
  const workWake = workRoutine.find((item) => item.title === 'Wake up + daylight');
  const weekendWake = weekendRoutine.find((item) => item.title === 'Slow morning + daylight');
  assert.ok(Number(weekendWake.time.slice(0, 2)) * 60 + Number(weekendWake.time.slice(3)) > Number(workWake.time.slice(0, 2)) * 60 + Number(workWake.time.slice(3)));
  assert.ok(weekendRoutine.some((item) => item.title === 'Active recovery'));
  assert.ok(weekendRoutine.some((item) => item.title === 'Outdoor walk'));
  assert.ok(weekendRoutine.some((item) => item.title === 'Personal recharge'));
  assert.ok(weekendRoutine.some((item) => item.title === 'Flexible breakfast'));
  assert.ok(weekendRoutine.some((item) => item.title === 'Flexible lunch'));
  assert.ok(!weekendRoutine.some((item) => item.title === 'Desk stretch break'));
});

test('office wake-up defaults to workdays and normalizes selected days and time', () => {
  assert.deepEqual(defaultOfficeDays([5, 6]), [0, 1, 2, 3, 4]);
  assert.deepEqual(defaultOfficeDays([0, 6]), [1, 2, 3, 4, 5]);
  const defaultWake = normalizeOfficeWakeUp({ enabled: true, time: '02:20' }, [5, 6]);
  assert.equal(defaultWake.time, '03:00');
  assert.equal(defaultWake.daysCustomized, false);
  assert.deepEqual(defaultWake.days, [0, 1, 2, 3, 4]);
  const customWake = normalizeOfficeWakeUp({ enabled: true, time: '12:15', daysCustomized: true, days: [6, 1, 1, 8] }, [5, 6]);
  assert.equal(customWake.time, '11:00');
  assert.deepEqual(customWake.days, [1, 6]);
  assert.equal(officeWakeUpApplies(defaultWake, '2026-12-14', [5, 6]), true); // Monday
  assert.equal(officeWakeUpApplies(defaultWake, '2026-12-19', [5, 6]), false); // Saturday
  assert.equal(officeWakeUpApplies(customWake, '2026-12-19', [5, 6]), true);
});

test('office wake-up aligns the routine only on selected dates, including explicitly selected weekends', () => {
  const person = profile([0, 6]);
  const metrics = calcMetrics(person);
  const baseline = generateRoutine(person, metrics);
  const weekdayWake = { enabled: true, time: '06:00', daysCustomized: false };
  const monday = generateRoutineForDate(person, metrics, '2026-12-14', 0, baseline, weekdayWake);
  assert.equal(monday.find((item) => item.title === 'Wake up + daylight').time, '06:00');
  assert.equal(monday.find((item) => item.title === 'Breakfast').time, '06:30');
  const sundayBaseline = generateRoutineForDate(person, metrics, '2026-12-20', 0, baseline, weekdayWake);
  assert.equal(sundayBaseline.find((item) => item.title === 'Slow morning + daylight').time, '08:00');
  const weekendWake = { enabled: true, time: '06:15', daysCustomized: true, days: [0] };
  const sundayWake = generateRoutineForDate(person, metrics, '2026-12-20', 0, baseline, weekendWake);
  assert.equal(sundayWake.find((item) => item.title === 'Slow morning + daylight').time, '06:15');
  assert.equal(sundayWake.find((item) => item.title === 'Flexible breakfast').time, '06:30');
});

test('month generation aligns generated routine wake items and still clears only generated records', () => {
  const month = '2026-12';
  const person = profile([0, 6]);
  const metrics = calcMetrics(person);
  const routine = generateRoutine(person, metrics);
  const custom = { id: 'custom-december', title: 'Custom appointment', date: '2026-12-14', start: '15:00', kind: 'task', done: false };
  const officeWakeUp = { enabled: true, time: '10:00', daysCustomized: false };
  const generated = generateMonthSchedule([custom], person, metrics, routine, month, officeWakeUp);
  const wake = generated.find((task) => task.generatedType === 'routine' && task.date === '2026-12-14' && task.title === 'Wake up + daylight');
  assert.equal(wake?.start, '10:00');
  const focusBlocks = generated.filter((task) => task.date === '2026-12-14' && task.title === 'Focused work block');
  assert.ok(focusBlocks.length > 0);
  assert.ok(focusBlocks.every((task) => task.start >= '10:00'));
  assert.ok(generated.every((task) => !Object.hasOwn(task, 'end')));
  const cleared = clearGeneratedMonth(generated, month);
  assert.deepEqual(cleared, [custom]);
});

test('month generation covers every date and adds check-ins, weekly review and weekend reset', () => {
  const month = '2028-02';
  const days = monthDateStrings(month);
  assert.equal(days.length, 29);
  const person = profile([0, 6]);
  const metrics = calcMetrics(person);
  const routine = generateRoutine(person, metrics);
  const generated = generateMonthSchedule([], person, metrics, routine, month);
  assert.equal(new Set(generated.map((task) => task.date)).size, 29);
  assert.ok(generated.every((task) => task.generatedBy === 'auto-month' && task.generatedMonth === month));
  assert.ok(generated.some((task) => task.date === '2028-02-01' && task.title === 'Health + weight check-in'));
  assert.ok(generated.some((task) => task.date === '2028-02-15' && task.title === 'Health + weight check-in'));
  assert.ok(generated.some((task) => task.title === 'Weekly review & planning'));
  assert.ok(generated.some((task) => task.date === '2028-02-05' && task.title === 'Weekend reset'));
  assert.ok(generated.some((task) => task.kind === 'task' && task.title === 'Focused work block'));
  assert.equal(hasGeneratedMonth(generated, month), true);

  const fridaySaturdayProfile = profile([5, 6]);
  const friSatSchedule = generateMonthSchedule([], fridaySaturdayProfile, calcMetrics(fridaySaturdayProfile), generateRoutine(fridaySaturdayProfile, calcMetrics(fridaySaturdayProfile)), '2026-02');
  assert.ok(friSatSchedule.some((task) => task.date === '2026-02-05' && task.title === 'Weekly review & planning'));
  assert.ok(friSatSchedule.some((task) => task.date === '2026-02-07' && task.title === 'Weekend reset'));
});

test('regenerate is idempotent, preserves custom tasks and generated items avoid custom conflicts', () => {
  const month = '2026-02';
  const person = profile([5, 6]);
  const metrics = calcMetrics(person);
  const routine = generateRoutine(person, metrics);
  const custom = [
    { id: 'meeting-a', title: 'Client meeting', date: '2026-02-02', start: '09:00', kind: 'task', done: false },
    { id: 'weekly-a', title: 'Weekly review & planning', date: '2026-02-05', start: '16:00', kind: 'task', done: false },
    { id: 'personal-b', title: 'Family lunch', date: '2026-02-07', start: '12:00', kind: 'task', done: true },
    { id: 'walk-b', title: 'Outdoor walk', date: '2026-02-07', start: '10:00', kind: 'task', done: false },
  ];

  const generated = generateMonthSchedule(custom, person, metrics, routine, month);
  const regenerated = generateMonthSchedule(generated, person, metrics, routine, month);
  assert.equal(regenerated.filter((task) => task.id === 'meeting-a').length, 1);
  assert.equal(regenerated.filter((task) => task.id === 'personal-b').length, 1);
  assert.equal(regenerated.find((task) => task.id === 'personal-b').done, true);
  assert.equal(regenerated.filter((task) => task.date === '2026-02-05' && task.title === 'Weekly review & planning').length, 1);
  assert.equal(regenerated.filter((task) => task.date === '2026-02-07' && task.title === 'Outdoor walk').length, 1);
  assert.equal(regenerated.filter((task) => task.generatedBy === 'auto-month').length, generated.filter((task) => task.generatedBy === 'auto-month').length);
  assert.ok(regenerated.every((task) => !Object.hasOwn(task, 'end')));

  const monthItems = regenerated.filter((task) => task.generatedBy === 'auto-month');
  for (const generatedTask of monthItems) {
    const generatedStart = Number(generatedTask.start.slice(0, 2)) * 60 + Number(generatedTask.start.slice(3));
    for (const customTask of custom.filter((task) => task.date === generatedTask.date)) {
      const other = interval(customTask);
      assert.ok(generatedStart < other.start || generatedStart >= other.end, `${generatedTask.title} collides with ${customTask.title}'s start slot`);
    }
    for (const otherTask of monthItems.filter((task) => task.date === generatedTask.date && task.id !== generatedTask.id)) {
      assert.notEqual(generatedTask.start, otherTask.start, `${generatedTask.title} shares a start with ${otherTask.title}`);
    }
  }

  const cleared = clearGeneratedMonth(regenerated, month);
  assert.equal(hasGeneratedMonth(cleared, month), false);
  assert.deepEqual(cleared, custom);
});

test('1–7 workday count and selected off-days stay synchronized', () => {
  assert.deepEqual(offDaysForWorkdayCount([0, 6], 5), [0, 6]);
  assert.deepEqual(offDaysForWorkdayCount([0, 6], 7), []);
  assert.equal(offDaysForWorkdayCount([0, 6], 4).length, 3);
  assert.ok(offDaysForWorkdayCount([0, 6], 4).includes(0));
  assert.equal(getWorkdaysPerWeek(offDaysForWorkdayCount([], 1)), 1);
  assert.equal(normalizeWorkweekOffDays([0, 1, 2, 3, 4, 5, 6]).length, 6);
  assert.equal(getWorkdaysPerWeek([0, 1, 2, 3, 4, 5, 6]), 1);
  for (let count = 1; count <= 7; count += 1) {
    const offDays = offDaysForWorkdayCount([5, 6], count);
    assert.equal(getWorkdaysPerWeek(offDays), count);
    assert.ok(offDays.length <= 6);
  }
});

test('work rhythm normalizes anchors, estimates commute/span and reports non-blocking order warnings', () => {
  const rhythm = normalizeWorkRhythm({ enabled: true, leaveTime: '08:00', officeStartTime: '09:00', workFinishTime: '17:30' });
  const analysis = analyzeOfficeAnchors(rhythm, { enabled: false }, [0, 6]);
  assert.equal(analysis.commuteMinutes, 60);
  assert.equal(analysis.workSpanMinutes, 510);
  assert.equal(analysis.valid, true);
  assert.deepEqual(analysis.warnings, []);
  assert.equal(rhythm.departureBuffer, 10);
  assert.equal(rhythm.focusBreaksEnabled, true);
  assert.deepEqual(rhythm.checklistItems, DEFAULT_DEPARTURE_CHECKLIST);

  const invalid = normalizeWorkRhythm({ enabled: true, leaveTime: '09:30', officeStartTime: '09:00', workFinishTime: '08:30', departureBuffer: 7 });
  const warnings = analyzeOfficeAnchors(invalid, { enabled: true, time: '10:00' }, [0, 6]);
  assert.equal(warnings.commuteMinutes, null);
  assert.equal(warnings.workSpanMinutes, null);
  assert.equal(warnings.valid, false);
  assert.equal(warnings.warnings.length, 3);
  assert.equal(invalid.departureBuffer, 10);
  assert.equal(formatDuration(510), '8 hr 30 min');
  const person = profile([0, 6]);
  const metrics = calcMetrics(person);
  const generatedDespiteWarnings = generateMonthSchedule([], person, metrics, generateRoutine(person, metrics), '2026-12', null, invalid);
  assert.equal(hasGeneratedMonth(generatedDespiteWarnings, '2026-12'), true);
});

test('workday generation uses office anchors, focus breaks, selected sounds and lighter off-day blocks', () => {
  const month = '2026-12';
  const person = profile([0, 6]);
  const metrics = calcMetrics(person);
  const routine = generateRoutine(person, metrics);
  const baselineRoutine = JSON.stringify(routine);
  const workRhythm = normalizeWorkRhythm({
    enabled: true, leaveTime: '08:00', officeStartTime: '09:00', workFinishTime: '17:30',
    departureBuffer: 10, checklistEnabled: true, checklistItems: ['Keys', 'Wallet / ID', 'Water bottle'],
    anchorRingtones: { leave: 'obsidian-pulse', officeStart: 'morning-bell', workFinish: 'device-audio' },
  });
  const generated = generateMonthSchedule([], person, metrics, routine, month, null, workRhythm);
  assert.equal(JSON.stringify(routine), baselineRoutine);
  const monday = generated.filter((task) => task.date === '2026-12-14').sort((a, b) => a.start.localeCompare(b.start));
  const find = (title) => monday.find((task) => task.title === title);
  assert.equal(find('Leaving Soon · 10 min buffer')?.start, '07:50');
  assert.match(find('Leaving Soon · 10 min buffer')?.detail || '', /Keys · Wallet \/ ID · Water bottle/);
  assert.equal(find('Leaving Soon · 10 min buffer')?.reminder, 'at');
  assert.equal(find('Leaving Soon · 10 min buffer')?.taskRingtone, 'obsidian-pulse');
  assert.equal(find('Leave for Office')?.start, '08:00');
  assert.equal(find('Leave for Office')?.taskRingtone, 'obsidian-pulse');
  assert.equal(find('Office Start · set priorities')?.start, '09:00');
  assert.equal(find('Office Start · set priorities')?.taskRingtone, 'morning-bell');
  assert.equal(find('Workday wrap-up')?.start, '17:10');
  assert.equal(find('Work Finish')?.start, '17:30');
  assert.equal(find('Work Finish')?.taskRingtone, 'device-audio');
  assert.equal(find('Post-work recovery')?.start, '18:35');
  assert.ok(monday.some((task) => /focus block/.test(task.title)));
  assert.ok(monday.some((task) => task.title === 'Screen + movement break'));
  assert.ok(!monday.some((task) => task.title === 'Focused work block'));
  assert.ok(monday.some((task) => task.title === 'Dinner'));

  const sunday = generated.filter((task) => task.date === '2026-12-20');
  assert.ok(!sunday.some((task) => /Leave for Office|Office Start|Work Finish|focus block/.test(task.title)));
  assert.ok(sunday.some((task) => task.title === 'Light errands & personal tasks'));
  assert.ok(sunday.some((task) => task.title === 'Personal recharge'));
  assert.ok(generated.every((task) => task.generatedBy === 'auto-month'));
});

test('per-day overtime moves only that day’s finish and evening routines; regenerate and clear preserve custom items', () => {
  const month = '2026-12';
  const person = profile([0, 6]);
  const metrics = calcMetrics(person);
  const routine = generateRoutine(person, metrics);
  const baseRhythm = normalizeWorkRhythm({ enabled: true, leaveTime: '08:00', officeStartTime: '09:00', workFinishTime: '17:30' });
  const baseline = generateMonthSchedule([], person, metrics, routine, month, null, baseRhythm);
  const lateRhythm = normalizeWorkRhythm({
    ...baseRhythm,
    lateFinishAdjustments: { '2026-12-14': 30, '2026-12-15': 60 },
  });
  const custom = { id: 'custom-office-day', title: 'Custom client call', date: '2026-12-14', start: '12:30', kind: 'task', done: false };
  const regenerated = generateMonthSchedule([...baseline, custom], person, metrics, routine, month, null, lateRhythm);
  const get = (date, title) => regenerated.find((task) => task.date === date && task.title === title);
  const beforeDinner = baseline.find((task) => task.date === '2026-12-14' && task.title === 'Dinner');
  const afterDinner = get('2026-12-14', 'Dinner');
  assert.equal(get('2026-12-14', 'Work Finish')?.start, '18:00');
  assert.equal(get('2026-12-15', 'Work Finish')?.start, '18:30');
  assert.equal(get('2026-12-14', 'Post-work recovery')?.start, '19:05');
  assert.equal(get('2026-12-15', 'Post-work recovery')?.start, '19:35');
  assert.equal(timeToMinutes(afterDinner?.start) - timeToMinutes(beforeDinner?.start), 30);
  assert.equal(get('2026-12-14', 'Wind down')?.start, '23:00');
  assert.equal(get('2026-12-15', 'Wind down')?.start, '23:30');
  assert.equal(regenerated.filter((task) => task.id === custom.id).length, 1);
  assert.equal(regenerated.find((task) => task.id === custom.id)?.start, custom.start);
  assert.equal(get('2026-12-16', 'Dinner')?.start, baseline.find((task) => task.date === '2026-12-16' && task.title === 'Dinner')?.start);
  const cleared = clearGeneratedMonth(regenerated, month);
  assert.deepEqual(cleared, [custom]);

  function timeToMinutes(time) { return Number(time.slice(0, 2)) * 60 + Number(time.slice(3)); }
});

test('monthly summary reports work/off days, round-trip commute estimates and scheduled block totals', () => {
  const month = '2026-12';
  const person = profile([5, 6]);
  const metrics = calcMetrics(person);
  const routine = generateRoutine(person, metrics);
  const workRhythm = normalizeWorkRhythm({ enabled: true, leaveTime: '08:00', officeStartTime: '08:45', workFinishTime: '17:15' });
  const tasks = generateMonthSchedule([], person, metrics, routine, month, null, workRhythm);
  const summary = summarizeMonthSchedule(tasks, month, person, workRhythm);
  const dates = monthDateStrings(month);
  const workdayCount = dates.filter((date) => !isWeekendDate(date, person)).length;
  assert.equal(summary.workdays, workdayCount);
  assert.equal(summary.offDays, dates.length - workdayCount);
  assert.equal(summary.commuteOneWayMinutes, 45);
  assert.equal(summary.commuteMinutes, 90 * workdayCount);
  assert.equal(summary.scheduledBlockCount, tasks.filter((task) => task.date.startsWith(`${month}-`)).length);
  assert.equal(Object.hasOwn(summary, 'scheduledMinutes'), false);
  assert.equal(summarizeMonthSchedule(tasks, month, person, { enabled: false }).commuteMinutes, null);
});

