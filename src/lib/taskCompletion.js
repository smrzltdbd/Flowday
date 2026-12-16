import { addDays, todayStr } from './engine.js';

function findTask(tasks, taskId) {
  if (taskId === undefined || taskId === null) return null;
  return (Array.isArray(tasks) ? tasks : []).find((task) => String(task?.id) === String(taskId)) || null;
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
