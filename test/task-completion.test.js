import test from 'node:test';
import assert from 'node:assert/strict';
import { applyTaskConfirmation, setTaskCompletion, toggleTaskCompletion } from '../src/lib/taskCompletion.js';

const today = '2026-12-14';

function stateWith(tasks, overrides = {}) {
  return {
    tasks,
    waterLog: {},
    streak: { count: 3, lastDate: '2026-12-13' },
    ...overrides,
  };
}

test('explicit task completion is idempotent when a notification action is replayed', () => {
  const state = stateWith([
    { id: 'task-1', title: 'Review plan', date: today, done: false },
  ]);
  const completed = setTaskCompletion(state, 'task-1', true, { today });
  const replayed = setTaskCompletion(completed, 'task-1', true, { today });

  assert.equal(completed.tasks[0].done, true);
  assert.equal(completed.streak.count, 4);
  assert.equal(completed.streak.lastDate, today);
  assert.strictEqual(replayed, completed);
});

test('confirming an already-completed task does not toggle it back or duplicate hydration', () => {
  const state = stateWith([
    { id: 'water-1', title: 'Drink water', kind: 'health', date: today, detail: '300 ml', done: true },
  ], { waterLog: { [today]: 300 } });

  const result = setTaskCompletion(state, 'water-1', true, { today });
  assert.strictEqual(result, state);
  assert.equal(result.tasks[0].done, true);
  assert.equal(result.waterLog[today], 300);
});

test('completion preserves water and streak side effects while manual toggles remain reversible', () => {
  const state = stateWith([
    { id: 'water-1', title: 'Drink water', kind: 'health', date: today, detail: '300 ml', done: false },
  ]);
  const completed = setTaskCompletion(state, 'water-1', true, { today });
  assert.equal(completed.waterLog[today], 300);
  assert.equal(completed.streak.count, 4);

  const undone = toggleTaskCompletion(completed, 'water-1', { today });
  assert.equal(undone.tasks[0].done, false);
  assert.equal(undone.waterLog[today], 0);
  // Existing streak semantics do not decrement a previously earned streak.
  assert.equal(undone.streak.count, 4);
});

test('unknown task IDs and test-only alert receipts never mutate real FlowDay state', () => {
  const state = stateWith([{ id: 'another-task', date: today, done: false }]);
  assert.strictEqual(setTaskCompletion(state, 'missing-task', true, { today }), state);
  assert.strictEqual(applyTaskConfirmation(state, {
    eventId: 'test-event', taskId: 'another-task', testOnly: true,
  }, { today }), state);
});
