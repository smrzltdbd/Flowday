import { addDays, todayStr, isValidDateString, isValidTimeString } from './engine.js';

const MAX_MISSED_ITEMS = 100;
const MAX_EXPIRED_HEALTH_DATES = 730;

function findTask(tasks, taskId) {
  if (taskId === undefined || taskId === null) return null;
  return (Array.isArray(tasks) ? tasks : []).find((task) => String(task?.id) === String(taskId)) || null;
}

function taskEndAt(task) {
  if (!isValidDateString(task?.date) || !isValidTimeString(task?.start) || !isValidTimeString(task?.end)) return null;
  const start = new Date(`${task.date}T${task.start}:00`);
  const end = new Date(`${task.date}T${task.end}:00`);
  if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime())) return null;
  if (end.getTime() <= start.getTime()) end.setDate(end.getDate() + 1);
  return Number.isFinite(end.getTime()) ? end : null;
}

/**
 * Remove unfinished task occurrences after their scheduled end, while preserving
 * a durable missed-item summary and health-routine date tombstones. Completed
 * history is never removed by this cleanup.
 */
export function expireUncompletedTasks(state, now = new Date()) {
  if (!state || !Array.isArray(state.tasks)) return state;
  const nowDate = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  const nowMs = nowDate.getTime();
  if (!Number.isFinite(nowMs)) return state;

  const remaining = [];
  const expired = [];
  for (const task of state.tasks) {
    const end = task?.done ? null : taskEndAt(task);
    if (end && end.getTime() <= nowMs) expired.push(task);
    else remaining.push(task);
  }
  if (!expired.length) return state;

  const missedItems = Array.isArray(state.missedItems) ? state.missedItems.slice() : [];
  const seen = new Set(missedItems.map((item) => `${String(item?.taskId ?? item?.id ?? '')}:${item?.date || ''}`));
  const expiredHealthDates = new Set(Array.isArray(state.expiredHealthDates) ? state.expiredHealthDates.filter(isValidDateString) : []);
  const missedAt = nowDate.toISOString();

  for (const task of expired) {
    const taskId = String(task?.id ?? `${task?.date || ''}:${task?.start || ''}:${task?.title || 'item'}`);
    const dedupeKey = `${taskId}:${task.date || ''}`;
    if (!seen.has(dedupeKey)) {
      missedItems.push({
        id: `missed:${taskId}:${task.date || ''}`,
        taskId,
        title: String(task.title || 'Untitled item'),
        detail: String(task.detail || ''),
        date: task.date,
        start: task.start,
        end: task.end,
        kind: task.kind === 'health' ? 'health' : 'task',
        priority: String(task.priority || 'medium'),
        missedAt,
      });
      seen.add(dedupeKey);
    }
    if (task.kind === 'health' && isValidDateString(task.date)) expiredHealthDates.add(task.date);
  }

  return {
    ...state,
    tasks: remaining,
    missedItems: missedItems.slice(-MAX_MISSED_ITEMS),
    missedDismissed: false,
    expiredHealthDates: [...expiredHealthDates].slice(-MAX_EXPIRED_HEALTH_DATES),
  };
}

/**
 * Apply an explicit completion value. Unlike a toggle, this is safe to replay
 * when a native notification action is delivered more than once.
 */
export function setTaskCompletion(state, taskId, completed, { today = todayStr() } = {}) {
  const current = findTask(state?.tasks, taskId);
  const done = !!completed;
  if (!current || current.done === done) return state;

  const tasks = (state.tasks || []).map((task) => (
    String(task?.id) === String(taskId) ? { ...task, done } : task
  ));
  const todaysTasks = tasks.filter((task) => task.date === today);
  let waterLog = state.waterLog || {};

  if (current.kind === 'health' && current.title === 'Drink water') {
    const amount = Number.parseInt(current.detail, 10) || 250;
    const logged = waterLog[current.date] || 0;
    waterLog = {
      ...waterLog,
      [current.date]: Math.max(0, logged + (done ? amount : -amount)),
    };
  }

  let streak = state.streak || { count: 0, lastDate: null };
  if (
    done
    && current.date === today
    && todaysTasks.length > 0
    && todaysTasks.every((task) => task.done)
    && streak.lastDate !== today
  ) {
    const yesterday = addDays(today, -1);
    streak = {
      count: streak.lastDate === yesterday ? (streak.count || 0) + 1 : 1,
      lastDate: today,
    };
  }

  return { ...state, tasks, waterLog, streak };
}

export function toggleTaskCompletion(state, taskId, options = {}) {
  const current = findTask(state?.tasks, taskId);
  return current ? setTaskCompletion(state, taskId, !current.done, options) : state;
}

export function applyTaskConfirmation(state, completion, options = {}) {
  if (completion?.testOnly || completion?.taskId === undefined || completion?.taskId === null) return state;
  return setTaskCompletion(state, completion.taskId, true, options);
}
