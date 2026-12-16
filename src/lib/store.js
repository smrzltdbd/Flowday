import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addDays, calcMetrics, clearGeneratedMonth, DEFAULT_WORK_RHYTHM, generateMonthSchedule, generateRoutine,
  generateRoutineForDate, isValidDateString, localDateTimeFromParts, materializeHealth,
  normalizeOfficeWakeUp, normalizeWorkRhythm, normalizeWorkweekOffDays, seedDemo, stripTaskEnd, todayStr,
  timeToMin, toDateStr, uid,
} from './engine.js';
import { deleteAlertAudio, loadPersistedState, persistState, readLegacyState, STATE_KEY, STATE_RECORD, deleteRecord } from './persistence.js';
import { normalizeRestoredState, persistAndSyncState } from './deviceBackup.js';
import { ensureFlowdayLocalFolder } from './localFolder.js';
import { acknowledgeTaskConfirmations, listPendingTaskConfirmations } from './backgroundNotifications.js';
import { applyTaskConfirmation, expireUncompletedTasks, toggleTaskCompletion } from './taskCompletion.js';
import { DEFAULT_ACCENT_THEME, normalizeAccentTheme } from './theme.js';

const KEY = STATE_KEY;

const emptyState = () => ({
  profile: null,
  metrics: null,
  routine: [],
  tasks: [],
  waterLog: {},
  missedItems: [],
  missedDismissed: false,
  expiredHealthDates: [],
  streak: { count: 0, lastDate: null },
  settings: {
    accentTheme: DEFAULT_ACCENT_THEME,
    demo: false, notifications: false, autoBackup: false, permissionsPromptDismissed: false,
    officeWakeUp: { enabled: false, time: '06:30', daysCustomized: false },
    workRhythm: { ...DEFAULT_WORK_RHYTHM, checklistItems: [...DEFAULT_WORK_RHYTHM.checklistItems], anchorRingtones: { ...DEFAULT_WORK_RHYTHM.anchorRingtones }, lateFinishAdjustments: {} },
    wakeRingtone: 'morning-bell', taskRingtone: 'soft-glass-chime', customAudio: null,
    taskAlerts: true, audioAlerts: true, vibration: true, calendarSyncEnabled: false,
  },
});

function hasRoutineHealth(tasks, date, expiredHealthDates = []) {
  return (tasks || []).some((task) => task.date === date && (
    task.id?.startsWith(`h-${date}-`) || (task.generatedBy === 'auto-month' && task.kind === 'health' && task.generatedType === 'routine')
  )) || (Array.isArray(expiredHealthDates) && expiredHealthDates.includes(date));
}

function routineForDate(profile, metrics, date, routine, officeWakeUp, workRhythm) {
  return generateRoutineForDate(profile, metrics, date, 0, routine, officeWakeUp, workRhythm);
}

function normalizeStoredState(saved) {
  const state = {
    ...emptyState(),
    ...(saved || {}),
    profile: saved?.profile ? { ...saved.profile, weekendDays: normalizeWorkweekOffDays(saved.profile.weekendDays) } : null,
    settings: { ...emptyState().settings, ...(saved?.settings || {}) },
    waterLog: saved?.waterLog || {},
    tasks: Array.isArray(saved?.tasks)
      ? saved.tasks.filter((task) => task && typeof task === 'object' && !Array.isArray(task)).map(stripTaskEnd)
      : [],
    routine: Array.isArray(saved?.routine) ? saved.routine : [],
    missedItems: Array.isArray(saved?.missedItems)
      ? saved.missedItems.filter((item) => item && typeof item === 'object' && isValidDateString(item.date)).map(stripTaskEnd)
      : [],

    missedDismissed: saved?.missedDismissed === true,
    expiredHealthDates: Array.isArray(saved?.expiredHealthDates) ? [...new Set(saved.expiredHealthDates.filter(isValidDateString))] : [],
  };
  state.settings.accentTheme = normalizeAccentTheme(state.settings.accentTheme);
  state.settings.officeWakeUp = normalizeOfficeWakeUp(state.settings.officeWakeUp, state.profile?.weekendDays);
  state.settings.workRhythm = normalizeWorkRhythm(state.settings.workRhythm);
  if (!['soft-glass-chime', 'obsidian-pulse', 'morning-bell', 'gentle-marimba', 'device-audio'].includes(state.settings.wakeRingtone)) state.settings.wakeRingtone = 'morning-bell';
  if (!['soft-glass-chime', 'obsidian-pulse', 'morning-bell', 'gentle-marimba', 'device-audio'].includes(state.settings.taskRingtone)) state.settings.taskRingtone = 'soft-glass-chime';
  if (state.settings.customAudio?.id !== 'device-audio') state.settings.customAudio = null;
  if (!state.settings.customAudio && state.settings.wakeRingtone === 'device-audio') state.settings.wakeRingtone = 'morning-bell';
  if (!state.settings.customAudio && state.settings.taskRingtone === 'device-audio') state.settings.taskRingtone = 'soft-glass-chime';
  state.settings.taskAlerts = state.settings.taskAlerts !== false;
  state.settings.audioAlerts = state.settings.audioAlerts !== false;
  state.settings.calendarSyncEnabled = state.settings.calendarSyncEnabled === true;
  state.settings.vibration = state.settings.vibration !== false;
  const today = todayStr();
  if (state.profile?.onboarded && state.routine.length && !hasRoutineHealth(state.tasks, today, state.expiredHealthDates)) {
    state.tasks = materializeHealth(state.tasks, today, routineForDate(state.profile, state.metrics, today, state.routine, state.settings.officeWakeUp, state.settings.workRhythm));
  }
  return expireUncompletedTasks(state);
}

function load() {
  try { return normalizeStoredState(readLegacyState()); } catch { return emptyState(); }
}

function storageStatusFromResult(result) {
  const error = result.nativeError || result.native?.localBackupError || result.folderError;
  const folderNotice = result.folder.needsPermission
    ? 'Backup folder permission is needed. Tap Sync now or reconnect the folder.'
    : result.folder.needsFolder
      ? 'Choose a backup folder to enable file sync.'
      : '';
  // Android's private Flowday folder and IndexedDB/localStorage are independent of
  // any legacy shared Documents access, so that fallback is not a local-save error.
  const path = result.native?.synced
    ? result.native.externalPath || result.native.path
    : result.native?.localPath || result.localFolder?.path || result.folder.path || (result.folder.needsPermission
      ? `${result.folder.folderName || 'LifeRoutine_Data'} · permission needed`
      : result.folder.needsFolder
        ? 'Choose a backup folder to enable file sync'
        : 'IndexedDB · this device');
  const phase = error || folderNotice
    ? 'warning'
    : result.native.synced || result.folder.synced
      ? 'synced'
      : result.native.localFolderSaved || result.local.indexedDbSaved || result.local.localStorageSaved
        ? 'saved'
        : 'warning';
  const notice = folderNotice || (result.native?.localBackupError
    ? `The private Flowday backup could not be written; the local data store remains available. ${error?.message || ''}`.trim()
    : error?.message || '');
  return { phase, path, error: notice, syncedAt: result.native.syncedAt || result.folder.syncedAt || result.syncedAt, local: result.local, localFolder: result.localFolder, native: result.native, folder: result.folder };
}

function rebuildHealth(state, profile, metrics, routine, officeWakeUp = state.settings?.officeWakeUp, workRhythm = state.settings?.workRhythm) {
  const normalizedWorkRhythm = normalizeWorkRhythm(workRhythm);
  const settings = { ...state.settings, officeWakeUp, workRhythm: normalizedWorkRhythm };
  const isRoutineTask = (task) => task.kind === 'health' && task.date && task.id?.startsWith(`h-${task.date}-`);
  const oldHealth = state.tasks.filter(isRoutineTask);
  const dates = new Set([todayStr(), ...oldHealth.map((task) => task.date)]);
  const generatedMonths = new Set(state.tasks
    .filter((task) => task.generatedBy === 'auto-month' && task.generatedMonth)
    .map((task) => task.generatedMonth));
  let tasks = state.tasks.filter((task) => !isRoutineTask(task));

  for (const date of dates) {
    tasks = materializeHealth(tasks, date, routineForDate(profile, metrics, date, routine, officeWakeUp, normalizedWorkRhythm));
    const oldDone = oldHealth.filter((task) => task.date === date && task.done).sort((a, b) => timeToMin(a.start) - timeToMin(b.start));
    const newHealth = tasks.filter((task) => task.date === date && task.kind === 'health' && !task.generatedMonth).sort((a, b) => timeToMin(a.start) - timeToMin(b.start));
    const used = new Set();
    for (const next of newHealth) {
      let match = -1, best = Infinity;
      oldDone.forEach((old, index) => {
        if (used.has(index) || old.title !== next.title) return;
        const delta = Math.abs(timeToMin(old.start) - timeToMin(next.start));
        if (delta < best) { best = delta; match = index; }
      });
      if (match >= 0 && best <= 180) {
        used.add(match);
        const index = tasks.findIndex((task) => task.id === next.id);
        if (index >= 0) tasks[index] = { ...tasks[index], done: true };
      }
    }
  }

  for (const month of generatedMonths) tasks = generateMonthSchedule(tasks, profile, metrics, routine, month, officeWakeUp, normalizedWorkRhythm);
  return expireUncompletedTasks({ ...state, profile, metrics, routine, tasks, settings });
}

export function useAppState() {
  const [state, setState] = useState(load);
  const [selectedDate, setSelectedDateState] = useState(todayStr());
  const [isHydrated, setIsHydrated] = useState(false);
  const [storageStatus, setStorageStatus] = useState({ phase: 'loading', syncedAt: null, path: '' });
  const currentDayRef = useRef(todayStr());
  const stateRef = useRef(state);
  const backgroundReconcileQueueRef = useRef(Promise.resolve());

  const reconcileBackgroundTaskCompletions = useCallback((completions) => {
    const operation = backgroundReconcileQueueRef.current.catch(() => {}).then(async () => {
      const current = stateRef.current;
      let next = current;
      const eventIds = [];
      for (const completion of (Array.isArray(completions) ? completions : [])) {
        const eventId = String(completion?.eventId || '').trim();
        if (!eventId) continue;
        eventIds.push(eventId);
        next = applyTaskConfirmation(next, completion);
      }
      if (!eventIds.length) return { processed: 0, acknowledged: 0, retry: false };

      if (next !== current) {
        const saved = await persistState(next);
        if (!saved.localStorageSaved && !saved.indexedDbSaved) {
          // Keep the native receipt. The action will be retried the next time
          // FlowDay opens, rather than acknowledging a completion not yet saved.
          return { processed: eventIds.length, acknowledged: 0, retry: true, error: 'The completed task could not be saved locally yet.' };
        }
        stateRef.current = next;
        setState(next);
      }

      const acknowledged = await acknowledgeTaskConfirmations(eventIds);
      return {
        processed: eventIds.length,
        acknowledged: acknowledged.acknowledged || 0,
        retry: !!acknowledged.error,
        error: acknowledged.error || '',
      };
    });
    backgroundReconcileQueueRef.current = operation.catch(() => {});
    return operation;
  }, []);

  const pullPendingTaskConfirmations = useCallback(async () => {
    const result = await listPendingTaskConfirmations();
    if (result.error) console.warn('FlowDay could not read notification confirmations:', result.error);
    if (result.confirmations?.length) {
      const reconciled = await reconcileBackgroundTaskCompletions(result.confirmations);
      if (reconciled.error) console.warn('FlowDay notification confirmation:', reconciled.error);
      return reconciled;
    }
    return { processed: 0, acknowledged: 0, retry: false };
  }, [reconcileBackgroundTaskCompletions]);

  const selectDate = useCallback((date) => {
    const selected = isValidDateString(date) ? date : todayStr();
    setSelectedDateState(selected);
    setState((current) => {
      if (!current.profile?.onboarded || !current.routine?.length || hasRoutineHealth(current.tasks, selected, current.expiredHealthDates)) return current;
      return { ...current, tasks: materializeHealth(current.tasks, selected, routineForDate(current.profile, current.metrics, selected, current.routine, current.settings?.officeWakeUp, current.settings?.workRhythm)) };
    });
  }, []);

  useEffect(() => {
    void ensureFlowdayLocalFolder();
  }, []);

  useEffect(() => {
    let active = true;
    loadPersistedState().then(async ({ state: saved }) => {
      if (!active) return;
      const loaded = normalizeStoredState(saved || stateRef.current);
      stateRef.current = loaded;
      setState(loaded);
      try {
        // Do this before exposing the hydrated UI or rebuilding alarms. A task
        // confirmed in Android's notification shade is saved first, then its
        // durable native receipt is acknowledged.
        await pullPendingTaskConfirmations();
      } catch (error) {
        console.warn('FlowDay could not reconcile notification confirmations:', error);
      }
      if (active) setIsHydrated(true);
    }).catch(async (error) => {
      console.warn('FlowDay could not finish loading saved state:', error);
      if (active) {
        try { await pullPendingTaskConfirmations(); } catch { /* keep the native receipt for another launch */ }
        if (active) setIsHydrated(true);
      }
    });
    return () => { active = false; };
  }, [pullPendingTaskConfirmations]);

  useEffect(() => { stateRef.current = state; }, [state]);

  useEffect(() => {
    if (!isHydrated) return undefined;
    const resume = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        void pullPendingTaskConfirmations();
      }
    };
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [isHydrated, pullPendingTaskConfirmations]);
  useEffect(() => {
    if (!isHydrated) return undefined;
    let active = true;
    persistAndSyncState(state).then((result) => {
      if (!active) return;
      setStorageStatus(storageStatusFromResult(result));
    }).catch((error) => {
      if (active) setStorageStatus({ phase: 'warning', path: 'This device', error: error?.message || 'Local save failed', syncedAt: null });
    });
    return () => { active = false; };
  }, [state, isHydrated]);

  // Move unfinished start-only tasks to Missed Items ten minutes after their
  // device-local start. Clock/time-zone changes trigger an immediate re-check.
  useEffect(() => {
    if (!isHydrated) return undefined;
    const prune = () => setState((current) => expireUncompletedTasks(current, new Date()));
    prune();
    const timer = window.setInterval(prune, 30_000);
    window.addEventListener('focus', prune);
    window.addEventListener('flowday:clock-change', prune);
    document.addEventListener('visibilitychange', prune);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', prune);
      window.removeEventListener('flowday:clock-change', prune);
      document.removeEventListener('visibilitychange', prune);
    };
  }, [isHydrated]);

  // Refresh tomorrow's recurring habits at local midnight, or when a suspended tab returns.
  useEffect(() => {
    if (!isHydrated || !state.profile?.onboarded || !state.routine?.length) return undefined;
    const ensureToday = () => {
      const date = todayStr();
      const previousDate = currentDayRef.current;
      if (previousDate !== date) {
        currentDayRef.current = date;
        setSelectedDateState((current) => current === previousDate ? date : current);
      }
      setState((s) => {
        if (!s.profile?.onboarded || !s.routine?.length) return s;
        if (hasRoutineHealth(s.tasks, date, s.expiredHealthDates)) return s;
        return { ...s, tasks: materializeHealth(s.tasks, date, routineForDate(s.profile, s.metrics, date, s.routine, s.settings?.officeWakeUp, s.settings?.workRhythm)) };
      });
    };
    const timer = window.setInterval(ensureToday, 60_000);
    window.addEventListener('focus', ensureToday);
    window.addEventListener('flowday:clock-change', ensureToday);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', ensureToday);
      window.removeEventListener('flowday:clock-change', ensureToday);
    };
  }, [isHydrated, state.profile?.onboarded, state.routine]);

  const completeOnboarding = (profile, officeWakeUpConfig) => {
    const nextProfile = { ...profile, weekendDays: normalizeWorkweekOffDays(profile.weekendDays) };
    const metrics = calcMetrics(nextProfile);
    const routine = generateRoutine(nextProfile, metrics);
    const officeWakeUp = normalizeOfficeWakeUp(officeWakeUpConfig, nextProfile.weekendDays);
    const today = todayStr();
    const workRhythm = normalizeWorkRhythm(state.settings?.workRhythm);
    const tasks = materializeHealth([], today, routineForDate(nextProfile, metrics, today, routine, officeWakeUp, workRhythm));
    setState((s) => ({ ...s, profile: nextProfile, metrics, routine, tasks, settings: { ...s.settings, officeWakeUp, workRhythm } }));
    setSelectedDateState(today);
  };

  const updateProfile = (profilePatch) => setState((s) => {
    const profile = {
      ...(s.profile || {}), ...(profilePatch || {}),
      weekendDays: normalizeWorkweekOffDays(profilePatch?.weekendDays ?? s.profile?.weekendDays),
    };
    const metrics = calcMetrics(profile);
    const routine = generateRoutine(profile, metrics);
    const settings = {
      ...s.settings,
      officeWakeUp: normalizeOfficeWakeUp(s.settings?.officeWakeUp, profile.weekendDays),
      workRhythm: normalizeWorkRhythm(s.settings?.workRhythm),
    };
    return rebuildHealth({ ...s, settings }, profile, metrics, routine, settings.officeWakeUp, settings.workRhythm);
  });

  const rebalance = () => {
    const s = stateRef.current;
    if (!s.profile) return;
    const variant = Math.floor(Math.random() * 7) + 1;
    const routine = generateRoutine(s.profile, s.metrics, variant);
    setState((prev) => rebuildHealth(prev, prev.profile, prev.metrics, routine));
  };

  const addTask = (data) => {
    const task = stripTaskEnd({ id: uid(), kind: 'task', done: false, priority: 'medium', category: 'Personal', taskRingtone: 'default', createdAt: Date.now(), ...data });
    setState((s) => ({ ...s, tasks: [...s.tasks, task] }));
    return task;
  };

  const updateTask = (id, patch) => setState((s) => {
    const current = s.tasks.find((t) => t.id === id);
    const safePatch = { ...(patch || {}) };
    delete safePatch.end;
    let tasks = s.tasks.map((t) => (t.id === id ? stripTaskEnd({ ...t, ...safePatch }) : t));
    let routine = s.routine;
    if (current?.kind === 'health' && ['title', 'detail', 'start', 'icon'].some((key) => key in safePatch)) {
      const nextStart = safePatch.start || current.start;
      routine = s.routine.map((item) => item.title === current.title && item.time === current.start
        ? { ...item, title: safePatch.title ?? item.title, detail: safePatch.detail ?? item.detail, icon: safePatch.icon ?? item.icon, time: nextStart }
        : item);
      tasks = tasks.map((task) => task.kind === 'health' && task.id !== id && task.title === current.title && task.start === current.start
        ? stripTaskEnd({ ...task, title: safePatch.title ?? task.title, detail: safePatch.detail ?? task.detail, icon: safePatch.icon ?? task.icon, start: nextStart })
        : task);
    }
    return { ...s, tasks, routine };
  });

  const updatePriorities = (changes) => {
    const priorityById = new Map((Array.isArray(changes) ? changes : [])
      .filter((change) => change && change.id !== undefined && change.id !== null)
      .map((change) => [change.id, change.priority]));
    if (!priorityById.size) return;
    setState((s) => {
      let changed = false;
      const tasks = s.tasks.map((task) => {
        if (!task || !priorityById.has(task.id)) return task;
        const priority = priorityById.get(task.id);
        if (task.priority === priority) return task;
        changed = true;
        const next = { ...task };
        if (priority === undefined) delete next.priority;
        else next.priority = priority;
        return next;
      });
      return changed ? { ...s, tasks } : s;
    });
  };

  const deleteTask = (id) => setState((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }));

  const toggleDone = (id) => setState((s) => toggleTaskCompletion(s, id));

  const snoozeTask = (id, mins) => {
    setState((s) => ({
      ...s,
      tasks: s.tasks.map((task) => {
        if (task.id !== id) return task;
        const currentStart = localDateTimeFromParts(task.date, task.start);
        const now = new Date();
        const anchor = currentStart && currentStart.getTime() > now.getTime() ? currentStart : now;
        const shifted = new Date(anchor.getTime() + Math.max(1, Number(mins) || 1) * 60_000);
        return stripTaskEnd({
          ...task,
          start: `${String(shifted.getHours()).padStart(2, '0')}:${String(shifted.getMinutes()).padStart(2, '0')}`,
          date: toDateStr(shifted),
          reminder: 'at',
        });
      }),
    }));
  };

  const rollOver = () => {
    const today = todayStr();
    const tomorrow = addDays(today, 1);
    setState((s) => {
      const tasks = s.tasks.map((task) => {
        // Habits recur from tomorrow's baseline; only roll personal/work tasks forward.
        if (task.kind !== 'health' && !task.done && task.date <= today) return { ...task, date: tomorrow };
        return task;
      });
      return { ...s, tasks: materializeHealth(tasks, tomorrow, routineForDate(s.profile, s.metrics, tomorrow, s.routine, s.settings?.officeWakeUp, s.settings?.workRhythm)) };
    });
    setSelectedDateState(tomorrow);
  };

  const addWater = (amount = 250) => {
    const date = todayStr();
    setState((s) => ({ ...s, waterLog: { ...s.waterLog, [date]: Math.max(0, (s.waterLog?.[date] || 0) + amount) } }));
  };

  const updateSettings = useCallback((patch) => setState((s) => {
    const settings = { ...s.settings, ...patch };
    if (Object.prototype.hasOwnProperty.call(patch || {}, 'accentTheme')) {
      settings.accentTheme = normalizeAccentTheme(patch.accentTheme);
    }
    const hasWakeUpdate = Object.prototype.hasOwnProperty.call(patch || {}, 'officeWakeUp');
    const hasWorkRhythmUpdate = Object.prototype.hasOwnProperty.call(patch || {}, 'workRhythm');
    if (hasWakeUpdate) settings.officeWakeUp = normalizeOfficeWakeUp(patch.officeWakeUp, s.profile?.weekendDays);
    if (hasWorkRhythmUpdate) {
      const incoming = patch.workRhythm || {};
      settings.workRhythm = normalizeWorkRhythm({
        ...s.settings?.workRhythm,
        ...incoming,
        anchorRingtones: { ...s.settings?.workRhythm?.anchorRingtones, ...incoming.anchorRingtones },
        lateFinishAdjustments: incoming.lateFinishAdjustments ?? s.settings?.workRhythm?.lateFinishAdjustments,
        checklistItems: incoming.checklistItems ?? s.settings?.workRhythm?.checklistItems,
      });
    }
    if (hasWakeUpdate || hasWorkRhythmUpdate) {
      return rebuildHealth({ ...s, settings }, s.profile, s.metrics, s.routine, settings.officeWakeUp, settings.workRhythm);
    }
    return { ...s, settings };
  }), []);

  const dismissMissed = () => setState((s) => {
    if (!s.missedItems?.length || s.missedDismissed) return s;
    return { ...s, missedDismissed: true };
  });

  const clearMissed = () => setState((s) => {
    if (!s.missedItems?.length) return s;
    return { ...s, missedItems: [], missedDismissed: false };
  });

  const generateMonth = (month) => setState((s) => ({
    ...s, tasks: generateMonthSchedule(s.tasks, s.profile, s.metrics, s.routine, month, s.settings?.officeWakeUp, s.settings?.workRhythm),
  }));

  const clearMonth = (month) => setState((s) => {
    const restoreDates = new Set(s.tasks
      .filter((task) => task.generatedBy === 'auto-month' && task.generatedMonth === month && task.generatedSource === 'routine')
      .map((task) => task.date));
    let tasks = clearGeneratedMonth(s.tasks, month);
    for (const date of restoreDates) {
      if (!tasks.some((task) => task.date === date && task.id?.startsWith(`h-${date}-`))) {
        tasks = materializeHealth(tasks, date, routineForDate(s.profile, s.metrics, date, s.routine, s.settings?.officeWakeUp, s.settings?.workRhythm));
      }
    }
    return { ...s, tasks };
  });

  const restoreState = (backup) => {
    const restored = normalizeStoredState(normalizeRestoredState(backup));
    setState(restored);
    setSelectedDateState(todayStr());
    return restored;
  };

  const syncNow = async () => {
    setStorageStatus((current) => ({ ...current, phase: 'saving', error: null }));
    try {
      const result = await persistAndSyncState(stateRef.current, { requestFolderPermission: true });
      const status = storageStatusFromResult(result);
      setStorageStatus(status);
      return status;
    } catch (error) {
      const status = { phase: 'warning', path: 'This device', error: error?.message || 'Sync failed', syncedAt: null };
      setStorageStatus(status);
      throw error;
    }
  };

  const setDemo = (on) => {
    if (on) {
      const seeded = seedDemo();
      const demo = { ...seeded, settings: { ...emptyState().settings, ...seeded.settings }, waterLog: { [todayStr()]: 750 } };
      setState(demo);
      setSelectedDateState(todayStr());
    } else {
      setState(emptyState());
      setSelectedDateState(todayStr());
    }
  };

  const resetAll = () => {
    try { localStorage.removeItem(KEY); } catch { /* best effort */ }
    deleteRecord(STATE_RECORD).catch(() => {});
    deleteAlertAudio();
    setState(emptyState());
    setSelectedDateState(todayStr());
  };

  return {
    state, selectedDate, setSelectedDate: selectDate, isHydrated, storageStatus,
    completeOnboarding, updateProfile, rebalance,
    addTask, updateTask, updatePriorities, deleteTask, toggleDone, snoozeTask, rollOver,
    addWater, updateSettings, dismissMissed, clearMissed, generateMonth, clearMonth, restoreState, syncNow, setDemo, resetAll,
  };
}
