import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFlowdayCalendarEntries, buildFlowdayCalendarIcs, readDeviceCalendarStatus,
  requestDeviceCalendarPermission, syncFlowdayToDeviceCalendar,
} from '../src/lib/deviceCalendar.js';
import { localDateTimeFromParts } from '../src/lib/engine.js';

const now = new Date(2026, 11, 14, 9, 0, 0);

test('calendar export includes valid upcoming start-only items and excludes invalid, done, past and distant items', () => {
  const tasks = [
    { id: 'future', title: 'Doctor, check-in', date: '2026-12-14', start: '10:00', end: '11:30', detail: 'Bring notes', priority: 'high' },
    { id: 'done', title: 'Completed item', date: '2026-12-14', start: '10:15', done: true },
    { id: 'past', title: 'Already started', date: '2026-12-14', start: '08:00' },
    { id: 'bad-date', title: 'Invalid date', date: '2026-02-30', start: '10:00' },
    { id: 'bad-time', title: 'Invalid time', date: '2026-12-14', start: '25:00' },
    { id: 'outside', title: 'Beyond horizon', date: '2027-12-15', start: '10:00' },
    { id: '', title: 'Missing ID', date: '2026-12-14', start: '11:00' },
  ];
  const entries = buildFlowdayCalendarEntries(tasks, { now });
  assert.equal(entries.length, 1);
  assert.equal(entries[0].key, 'future:2026-12-14');
  assert.equal(entries[0].title, 'Doctor, check-in');
  assert.equal(entries[0].startAt, localDateTimeFromParts('2026-12-14', '10:00').getTime());
  assert.equal(entries[0].priority, 'high');
  assert.equal(typeof entries[0].timeZone, 'string');
  assert.equal(Object.hasOwn(entries[0], 'end'), false);
});

test('iCalendar fallback emits escaped start-time events with the documented default 30-minute length', () => {
  const task = {
    id: 'file:1', title: 'Planning, review; next steps', detail: 'First line\nSecond line',
    category: 'Work', date: '2026-12-14', start: '10:00', priority: 'normal',
  };
  const { ics, count } = buildFlowdayCalendarIcs([task], { now });
  const entry = buildFlowdayCalendarEntries([task], { now })[0];
  const icsTime = (milliseconds) => new Date(milliseconds).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
  assert.equal(count, 1);
  assert.ok(ics.includes('BEGIN:VEVENT'));
  assert.ok(ics.includes(`DTSTART:${icsTime(entry.startAt)}`));
  assert.ok(ics.includes(`DTEND:${icsTime(entry.startAt + 30 * 60_000)}`));
  assert.ok(ics.includes('SUMMARY:Planning\\, review\\; next steps'));
  assert.ok(ics.includes('DESCRIPTION:Work · First line\\nSecond line'));
  assert.ok(ics.includes('X-FLOWDAY-PRIORITY:MEDIUM'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
});

test('non-Android runtimes retain the manual .ics fallback without requesting calendar permission', async () => {
  assert.equal((await readDeviceCalendarStatus()).status, 'fallback');
  assert.equal((await requestDeviceCalendarPermission()).status, 'fallback');
  assert.equal((await syncFlowdayToDeviceCalendar([], { now })).status, 'fallback');
});
