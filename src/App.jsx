import { useCallback, useEffect, useRef, useState } from 'react';
import Icon from './components/icons.jsx';
import Onboarding from './components/Onboarding.jsx';
import Today from './components/Today.jsx';
import Health from './components/Health.jsx';
import Schedule from './components/Schedule.jsx';
import Settings from './components/Settings.jsx';
import BrandLogo from './components/BrandLogo.jsx';
import { CalendarSheet, EveningSheet, TaskFormSheet } from './components/Sheets.jsx';
import { useAppState } from './lib/store.js';
import { buildFlowdayCalendarEntries, isFlowdayCalendarSyncAvailable, syncFlowdayToDeviceCalendar } from './lib/deviceCalendar.js';
import { readDeviceCapabilities } from './lib/deviceCapabilities.js';
import { fmtDateLong, fmtTime, normalizePriority, officeWakeUpApplies, todayStr } from './lib/engine.js';
import {
  getAndroidHighPriorityAlertStatus, startAndroidHighPriorityAlert, stopAndroidHighPriorityAlert,
} from './lib/backgroundNotifications.js';
import {
  DEFAULT_TASK_RINGTONE, DEFAULT_WAKE_RINGTONE, DEVICE_AUDIO_ID, startRingtone,
} from './lib/alertAudio.js';
import { loadAlertAudio } from './lib/persistence.js';
import {
  getTaskReminderTriggerTime, isAndroidNotificationRuntime, isNativeNotificationRuntime, notificationChannelId,
  notificationId, requestSystemNotificationPermission, scheduleSnoozeReminder,
  showSystemNotification, syncScheduledReminders,
} from './lib/notifications.js';

const NOTIFIED_REMINDER_STORAGE_KEY = 'flowday.notified-reminders.v1';

function readNotifiedReminderKeys() {
  try {
    if (typeof window === 'undefined') return new Set();
    const saved = JSON.parse(window.localStorage.getItem(NOTIFIED_REMINDER_STORAGE_KEY) || '[]');
    return new Set(Array.isArray(saved) ? saved.filter((key) => typeof key === 'string').slice(-500) : []);
  } catch { return new Set(); }
}

function persistNotifiedReminderKeys(keys) {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(NOTIFIED_REMINDER_STORAGE_KEY, JSON.stringify([...keys].slice(-500)));
  } catch { /* reminders still work for the current app session */ }
}

function BottomNav({ current, onNavigate, onAdd }) {
  return (
    <nav className="bottom-nav" aria-label="Main navigation">
      <button className={`nav-item ${current === 'today' ? 'active' : ''}`} onClick={() => onNavigate('today')}><Icon name="home" size={20} /><span>Today</span></button>
      <button className={`nav-item ${current === 'health' ? 'active' : ''}`} onClick={() => onNavigate('health')}><Icon name="heart" size={19} /><span>Health</span></button>
      <button className="nav-fab" onClick={onAdd} aria-label="Add a task"><Icon name="plus" size={25} strokeWidth={2.2} /></button>
      <button className={`nav-item ${current === 'calendar' ? 'active' : ''}`} onClick={() => onNavigate('calendar')}><Icon name="cal" size={19} /><span>Plan</span></button>
      <button className={`nav-item ${current === 'settings' ? 'active' : ''}`} onClick={() => onNavigate('settings')}><Icon name="gear" size={19} /><span>You</span></button>
    </nav>
  );
}

function Toast({ message, action, onDone }) {
  const [out, setOut] = useState(false);
  useEffect(() => {
    const fade = window.setTimeout(() => setOut(true), action ? 4200 : 2550);
    const close = window.setTimeout(onDone, action ? 4600 : 2900);
    return () => { window.clearTimeout(fade); window.clearTimeout(close); };
  }, [message, action, onDone]);
  return (
    <div className={`toast ${action ? 'toast-with-action' : ''} ${out ? 'out' : ''}`}>
      <span className="toast-mark"><Icon name={action ? 'check' : 'sparkles'} size={17} /></span>
      <span className="toast-message">{message}</span>
      {action && <button type="button" className="toast-action" onClick={() => { action.onClick?.(); onDone(); }}>{action.label || 'Undo'}</button>}
    </div>
  );
}

function CelebrationBanner({ event, onClose }) {
  if (!event) return null;
  return (
    <div className="celebration-banner glass" role="status" aria-live="polite">
      <span className="celebration-mark"><Icon name="sparkles" size={19} /></span>
      <div className="celebration-copy">
        <b>All done — congratulations!</b>
        <small>You completed all {event.count} scheduled {event.count === 1 ? 'item' : 'items'} for {fmtDateLong(event.date)}.</small>
      </div>
      <button type="button" className="celebration-dismiss" aria-label="Dismiss congratulations" onClick={onClose}><Icon name="x" size={17} /></button>
    </div>
  );
}

function RingingAlert({ event, onSnooze, onDismiss, onDone }) {
  if (!event) return null;
  const isWake = event.type === 'wake';
  return (
    <div className="ringing-backdrop">
      <section className="ringing-dialog glass" role="alertdialog" aria-modal="true" aria-labelledby="ringing-title" aria-describedby="ringing-detail">
        <span className="ringing-pulse"><Icon name="bell" size={22} /></span>
        <span className="ringing-kicker">{isWake ? 'HIGH-PRIORITY OFFICE WAKE-UP' : 'HIGH-PRIORITY REMINDER'}</span>
        <h2 id="ringing-title">{event.title}</h2>
        <div className="ringing-time"><Icon name="clock" size={16} /> {fmtTime(event.scheduledTime)}</div>
        <p id="ringing-detail" className="ringing-detail">{event.category}{event.detail ? ` · ${event.detail}` : ''}</p>
        <div className="ringing-actions">
          <button type="button" className="btn btn-ghost" onClick={onSnooze}><Icon name="clock" size={16} /> Snooze 5 min</button>
          <button type="button" className="ringing-dismiss" onClick={onDismiss}>Dismiss</button>
          <button type="button" className="btn btn-primary" onClick={onDone}><Icon name="check" size={16} /> Mark Done</button>
        </div>
        <p className="ringing-footnote">This high-priority alert stops automatically after 5 minutes. Sound and vibration follow your device settings.</p>
      </section>
    </div>
  );
}

export default function App() {
  const app = useAppState();
  const { state, selectedDate, setSelectedDate, isHydrated, updateSettings } = app;
  const [screen, setScreen] = useState('today');
  const [sheet, setSheet] = useState(null);
  const [toast, setToast] = useState('');
  const [toastAction, setToastAction] = useState(null);
  const [celebration, setCelebration] = useState(null);
  const toastId = useRef(null);
  const hideToast = useCallback(() => { setToast(''); setToastAction(null); }, []);
  const dismissCelebration = useCallback(() => setCelebration(null), []);
  const notified = useRef(null);
  if (notified.current === null) notified.current = readNotifiedReminderKeys();
  const markNotified = useCallback((key) => {
    notified.current.add(key);
    persistNotifiedReminderKeys(notified.current);
  }, []);
  const wakeSnoozeRef = useRef(null);
  const [ringAlerts, setRingAlerts] = useState([]);
  const activeAlert = ringAlerts[0] || null;
  const activeAlertKey = activeAlert?.key || '';
  const highPriorityChannelId = notificationChannelId(state.settings, 'high');
  const [currentTime, setCurrentTime] = useState(() => new Date());
  const calendarSyncMinute = Math.floor(currentTime.getTime() / 60_000) * 60_000;
  const [clockRevision, setClockRevision] = useState(0);
  const [deviceCapabilities, setDeviceCapabilities] = useState(() => readDeviceCapabilities());
  const reminderClockRevision = useRef(0);
  const calendarSyncSignature = useRef('');
  const calendarSyncRequest = useRef(0);

  const enqueueAlert = useCallback((event) => {
    setRingAlerts((current) => current.some((item) => item.key === event.key) ? current : [...current, event]);
  }, []);
  const removeRingAlert = useCallback((key) => {
    setRingAlerts((current) => current.filter((item) => item.key !== key));
  }, []);
  const celebrateAllDone = useCallback((date, count) => setCelebration({ date, count, id: Date.now() }), []);

  const showToast = useCallback((message, action = null) => {
    setToast('');
    setToastAction(null);
    window.clearTimeout(toastId.current);
    toastId.current = window.setTimeout(() => { setToast(message); setToastAction(action); }, 20);
  }, []);

  useEffect(() => {
    if (!celebration) return undefined;
    const timer = window.setTimeout(() => setCelebration(null), 5500);
    return () => window.clearTimeout(timer);
  }, [celebration]);

  useEffect(() => {
    const monotonicNow = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now());
    let lastWall = Date.now();
    let lastMonotonic = monotonicNow();
    let lastOffset = new Date().getTimezoneOffset();
    let lastDate = todayStr();
    const refreshClock = () => {
      const now = new Date();
      const monotonic = monotonicNow();
      const drift = now.getTime() - lastWall - (monotonic - lastMonotonic);
      const offset = now.getTimezoneOffset();
      const date = todayStr();
      const changed = Math.abs(drift) > 2000 || offset !== lastOffset || date !== lastDate;
      lastWall = now.getTime();
      lastMonotonic = monotonic;
      lastOffset = offset;
      lastDate = date;
      setCurrentTime(now);
      if (changed) {
        setClockRevision((revision) => revision + 1);
        window.dispatchEvent(new Event('flowday:clock-change'));
      }
    };
    const resume = () => {
      if (document.visibilityState === 'visible') refreshClock();
    };
    const timer = window.setInterval(refreshClock, 15_000);
    window.addEventListener('focus', resume);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', resume);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, []);

  useEffect(() => {
    const refreshCapabilities = () => setDeviceCapabilities(readDeviceCapabilities());
    const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    window.addEventListener('resize', refreshCapabilities);
    window.addEventListener('orientationchange', refreshCapabilities);
    window.addEventListener('pageshow', refreshCapabilities);
    motionQuery?.addEventListener?.('change', refreshCapabilities);
    document.addEventListener('visibilitychange', refreshCapabilities);
    return () => {
      window.removeEventListener('resize', refreshCapabilities);
      window.removeEventListener('orientationchange', refreshCapabilities);
      window.removeEventListener('pageshow', refreshCapabilities);
      motionQuery?.removeEventListener?.('change', refreshCapabilities);
      document.removeEventListener('visibilitychange', refreshCapabilities);
    };
  }, []);

  // Native notifications are registered with Android/iOS' OS scheduler. They keep
  // working when the WebView is backgrounded or closed; this does not hold a wake lock.
  useEffect(() => {
    if (!isHydrated) return undefined;
    const forceClockSync = clockRevision !== reminderClockRevision.current;
    reminderClockRevision.current = clockRevision;
    const sync = (force = false) => {
      void syncScheduledReminders(state, { force }).then((result) => {
        if (isNativeNotificationRuntime() && result.status === 'fallback' && result.detail) {
          console.warn('FlowDay background reminder scheduling:', result.detail);
        }
      }).catch((error) => {
        if (isNativeNotificationRuntime()) console.warn('FlowDay could not sync background reminders:', error);
      });
    };
    const resume = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') sync(true);
    };
    sync(forceClockSync);
    window.addEventListener('focus', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('focus', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [clockRevision, isHydrated, state]);

  useEffect(() => {
    if (!isHydrated || !state.settings?.calendarSyncEnabled || !isFlowdayCalendarSyncAvailable()) {
      calendarSyncRequest.current += 1;
      calendarSyncSignature.current = '';
      return undefined;
    }
    const calendarNow = new Date(calendarSyncMinute);
    const entries = buildFlowdayCalendarEntries(state.tasks, { now: calendarNow });
    const dayKey = `${calendarNow.getFullYear()}-${calendarNow.getMonth()}-${calendarNow.getDate()}-${calendarNow.getTimezoneOffset()}`;
    const signature = `${dayKey}:${JSON.stringify(entries.map((item) => [item.key, item.title, item.description, item.startAt, item.timeZone, item.priority]))}`;
    if (calendarSyncSignature.current === signature || calendarSyncSignature.current === `pending:${signature}`) return undefined;
    const requestId = ++calendarSyncRequest.current;
    calendarSyncSignature.current = `pending:${signature}`;
    void syncFlowdayToDeviceCalendar(state.tasks, { now: calendarNow }).then((result) => {
      if (calendarSyncRequest.current !== requestId) return;
      calendarSyncSignature.current = result.status === 'synced' && !result.partial ? signature : '';
      if (result.status !== 'synced') console.warn('FlowDay device-calendar sync:', result.detail || result.status);
    }).catch((error) => {
      if (calendarSyncRequest.current === requestId) calendarSyncSignature.current = '';
      console.warn('FlowDay device-calendar sync failed:', error);
    });
    return undefined;
  }, [calendarSyncMinute, clockRevision, isHydrated, state.settings?.calendarSyncEnabled, state.tasks]);

  // Local alarms run while FlowDay is open. Keep the in-app ring visible and also
  // post a native/browser system notification whenever the user has allowed it.
  useEffect(() => {
    if (!isHydrated) return undefined;
    const notifySystem = (event) => {
      if (!state.settings?.notifications || isNativeNotificationRuntime()) return;
      // Web Notifications are best-effort while the page remains alive. Native
      // platforms already received a future OS-scheduled reminder above.
      void showSystemNotification(event);
    };
    const check = () => {
      if (!state.profile?.onboarded) return;
      const now = Date.now();
      const today = todayStr();
      if (state.settings?.taskAlerts !== false) {
        (state.tasks || []).forEach((task) => {
          if (task.done) return;
          const priority = normalizePriority(task.priority);
          if (priority === 'low') return;
          const trigger = getTaskReminderTriggerTime(task);
          if (!trigger) return;
          const due = trigger.getTime();
          const grace = priority === 'high' ? 5 * 60_000 : 60_000;
          if (!Number.isFinite(due) || due > now || due <= now - grace) return;
          const key = `task:${task.id}:${task.date}:${task.start}`;
          if (notified.current.has(key)) return;
          markNotified(key);
          const category = task.category || (task.kind === 'health' ? 'Health routine' : task.generatedBy === 'auto-month' ? 'Planned task' : 'Personal task');
          const configuredTone = task.taskRingtone && task.taskRingtone !== 'default'
            ? task.taskRingtone
            : state.settings?.taskRingtone || DEFAULT_TASK_RINGTONE;
          const event = {
            key, type: 'task', taskId: task.id, date: task.date, title: task.title || 'Scheduled task',
            category, detail: task.detail || '', scheduledTime: task.start, dueAt: due,
            notificationId: notificationId(key), channelId: notificationChannelId(state.settings, priority),
            priority, ringtoneId: configuredTone, settings: state.settings,
            body: `${category} · ${fmtTime(task.start)}`,
          };
          if (priority === 'high') {
            enqueueAlert(event);
            notifySystem(event);
          } else {
            if (!state.settings?.notifications) showToast(`Reminder: ${event.title} · ${fmtTime(task.start)}`);
            notifySystem(event);
          }
        });
      }

      const wakeConfig = state.settings?.officeWakeUp;
      if (wakeConfig?.enabled && officeWakeUpApplies(wakeConfig, today, state.profile?.weekendDays)) {
        const wakeTime = wakeConfig.time || '06:30';
        const due = new Date(`${today}T${wakeTime}:00`).getTime();
        const wakeKey = `wake:${today}`;
        if (Number.isFinite(due) && due <= now && due > now - 5 * 60_000 && state.settings?.wakeUpLastFiredDate !== today && !notified.current.has(wakeKey)) {
          markNotified(wakeKey);
          updateSettings({ wakeUpLastFiredDate: today });
          const event = {
            key: wakeKey, type: 'wake', date: today, title: 'Time to wake up', category: 'Daily Office Wake-Up',
            scheduledTime: wakeTime, dueAt: due, priority: 'high',
            notificationId: notificationId(wakeKey), channelId: notificationChannelId(state.settings, 'high'),
            settings: state.settings, body: `Daily Office Wake-Up · ${fmtTime(wakeTime)}`,
            ringtoneId: state.settings?.wakeRingtone || DEFAULT_WAKE_RINGTONE,
          };
          enqueueAlert(event);
          notifySystem(event);
        }
      }

      const snoozedWake = wakeSnoozeRef.current;
      if (snoozedWake && snoozedWake.dueAt <= now) {
        wakeSnoozeRef.current = null;
        const eventKey = `${snoozedWake.event.key}:snooze:${snoozedWake.dueAt}`;
        const event = {
          ...snoozedWake.event, key: eventKey, dueAt: snoozedWake.dueAt,
          notificationId: notificationId(eventKey),
          channelId: notificationChannelId(state.settings, 'high'),
          settings: state.settings,
        };
        markNotified(event.key);
        enqueueAlert(event);
        notifySystem(event);
      }
    };
    const resumeCheck = () => check();
    check();
    const id = window.setInterval(check, 10_000);
    window.addEventListener('focus', resumeCheck);
    document.addEventListener('visibilitychange', resumeCheck);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', resumeCheck);
      document.removeEventListener('visibilitychange', resumeCheck);
    };
  }, [enqueueAlert, isHydrated, markNotified, showToast, state.profile?.onboarded, state.profile?.weekendDays, state.settings, state.tasks, updateSettings]);

  useEffect(() => {
    if (!activeAlert) return undefined;
    let cancelled = false;
    let player = null;
    const dueAt = Number(activeAlert.dueAt) || Date.now();
    const remaining = Math.max(0, dueAt + 5 * 60_000 - Date.now());
    const stopNative = () => {
      if (isAndroidNotificationRuntime()) void stopAndroidHighPriorityAlert(activeAlert.key);
    };
    const expireAlert = () => {
      player?.stop();
      stopNative();
      removeRingAlert(activeAlert.key);
      showToast('The high-priority alert timed out after 5 minutes.');
    };
    if (remaining <= 0) {
      expireAlert();
      return undefined;
    }
    const timeout = window.setTimeout(expireAlert, remaining);

    const play = async () => {
      if (isAndroidNotificationRuntime()) {
        const native = await startAndroidHighPriorityAlert({
          ...activeAlert,
          channelId: highPriorityChannelId,
        });
        if (cancelled) return;
        if (native.available && ['scheduled', 'active'].includes(native.status)) return;
      }

      let ringtoneId = activeAlert.ringtoneId || DEFAULT_TASK_RINGTONE;
      let customAudio = null;
      if (ringtoneId === DEVICE_AUDIO_ID && state.settings?.customAudio?.id === DEVICE_AUDIO_ID) {
        customAudio = await loadAlertAudio(state.settings.customAudio);
        if (!customAudio) ringtoneId = activeAlert.type === 'wake'
          ? (state.settings?.wakeRingtone === DEVICE_AUDIO_ID ? DEFAULT_WAKE_RINGTONE : state.settings?.wakeRingtone || DEFAULT_WAKE_RINGTONE)
          : (state.settings?.taskRingtone === DEVICE_AUDIO_ID ? DEFAULT_TASK_RINGTONE : state.settings?.taskRingtone || DEFAULT_TASK_RINGTONE);
      }
      if (cancelled) return;
      player = await startRingtone({
        ringtoneId, customAudio, repeat: true,
        audioEnabled: state.settings?.audioAlerts !== false,
        vibrate: state.settings?.vibration !== false,
      });
      if (cancelled) player.stop();
    };
    play().catch(() => { /* the in-app alert remains available without sound or vibration */ });
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      player?.stop();
    };
  }, [activeAlert, activeAlert?.key, activeAlert?.ringtoneId, activeAlert?.type, activeAlert?.dueAt, highPriorityChannelId, removeRingAlert, showToast, state.settings?.audioAlerts, state.settings?.customAudio, state.settings?.taskRingtone, state.settings?.vibration, state.settings?.wakeRingtone]);

  useEffect(() => {
    if (!activeAlertKey || !isAndroidNotificationRuntime()) return undefined;
    let active = true;
    const checkNativeState = async () => {
      const status = await getAndroidHighPriorityAlertStatus();
      if (!active || !status.available || typeof status.highPriorityAlertActive !== 'boolean') return;
      const nativeEventId = String(status.activeHighPriorityEventId || '');
      if (status.highPriorityAlertActive) {
        if (nativeEventId && nativeEventId !== activeAlertKey) removeRingAlert(activeAlertKey);
        return;
      }
      if (status.lastStoppedHighPriorityEventId === activeAlertKey) removeRingAlert(activeAlertKey);
    };
    const timer = window.setInterval(() => { void checkNativeState(); }, 1200);
    void checkNativeState();
    return () => { active = false; window.clearInterval(timer); };
  }, [activeAlertKey, removeRingAlert]);

  const toggleTaskWithCelebration = (taskId) => {
    const task = state.tasks.find((item) => String(item.id) === String(taskId));
    if (!task) return;
    const dayTasks = state.tasks.filter((item) => item.date === task.date);
    const completesDay = !task.done && dayTasks.length > 0
      && dayTasks.every((item) => item.done || String(item.id) === String(taskId));
    app.toggleDone(taskId);
    if (completesDay) celebrateAllDone(task.date, dayTasks.length);
  };

  const openAdd = (prefill = {}) => setSheet({ type: 'task', initial: null, prefill, date: prefill.date || selectedDate });
  const openEdit = (task) => setSheet({ type: 'task', initial: task, date: task.date });
  const openCalendar = () => setSheet({ type: 'calendar' });
  const openEvening = () => {
    const items = state.tasks.filter((t) => t.date === todayStr());
    setSheet({ type: 'evening', items });
  };

  const handleGenerateMonth = (month) => {
    app.generateMonth(month);
    showToast('Month schedule generated. Your custom plans are untouched.');
  };
  const handleClearMonth = (month) => {
    app.clearMonth(month);
    showToast('Generated month items cleared. Custom plans are still here.');
  };

  const handleSaveTask = (data) => {
    if (sheet?.initial) {
      app.updateTask(sheet.initial.id, data);
      showToast('Changes saved.');
    } else {
      app.addTask(data);
      showToast('Added to your day.');
    }
    setSheet(null);
  };
  const handleDeleteTask = (id) => { app.deleteTask(id); setSheet(null); showToast('Task removed.'); };
  const handleSnooze = (id, mins) => { app.snoozeTask(id, mins); setSheet(null); showToast(`Pushed back ${mins} minutes.`); };
  const doSnooze = (id, mins) => { app.snoozeTask(id, mins); showToast(`Pushed back ${mins} minutes.`); };
  const closeRingingAlert = () => {
    if (activeAlert) removeRingAlert(activeAlert.key);
  };
  const snoozeRingingAlert = () => {
    if (!activeAlert) return;
    if (isAndroidNotificationRuntime()) void stopAndroidHighPriorityAlert(activeAlert.key);
    if (activeAlert.type === 'wake') {
      wakeSnoozeRef.current = { event: activeAlert, dueAt: Date.now() + 5 * 60_000 };
      if (state.settings?.notifications) void scheduleSnoozeReminder(activeAlert, 5 * 60_000, state.settings);
    } else if (activeAlert.taskId) app.snoozeTask(activeAlert.taskId, 5);
    closeRingingAlert();
    showToast('Snoozed for 5 minutes.');
  };
  const dismissRingingAlert = () => {
    if (activeAlert && isAndroidNotificationRuntime()) void stopAndroidHighPriorityAlert(activeAlert.key);
    closeRingingAlert();
    showToast('Reminder dismissed.');
  };
  const completeRingingAlert = () => {
    if (activeAlert?.type === 'task' && activeAlert.taskId) toggleTaskWithCelebration(activeAlert.taskId);
    if (activeAlert && isAndroidNotificationRuntime()) void stopAndroidHighPriorityAlert(activeAlert.key);
    closeRingingAlert();
    showToast(activeAlert?.type === 'wake' ? 'Good morning. Wake-up marked done.' : 'Task marked done.');
  };
  const handleNotifications = async (enabled, { silent = false } = {}) => {
    if (!enabled) {
      app.updateSettings({ notifications: false });
      if (!silent) showToast('System notifications are off. In-app alerts stay available.');
      return false;
    }
    const granted = await requestSystemNotificationPermission();
    app.updateSettings({ notifications: granted });
    if (!silent) {
      if (granted) showToast('System reminders are on; in-app alerts stay active too.');
      else showToast('Permission was not granted. In-app reminders and local saving stay available.');
    }
    return granted;
  };

  const startDemo = () => { app.setDemo(true); setScreen('today'); showToast('A sample day is ready.'); };
  const hasProfile = !!state.profile?.onboarded;

  return (
    <div
      className="app-shell"
      data-theme={state.settings?.accentTheme || 'white'}
      data-performance={deviceCapabilities.performance}
      data-motion={deviceCapabilities.motion}
      data-device-size={deviceCapabilities.deviceSize}
      data-orientation={deviceCapabilities.orientation}
      style={{ '--flowday-blur': `${deviceCapabilities.blur}px`, '--flowday-blur-soft': `${deviceCapabilities.blurSoft}px` }}
    >
      {!isHydrated ? (
        <div className="boot-screen"><BrandLogo wordmark="FLOWDAY" /><b>Opening your day…</b><small>Checking this device’s saved routine.</small></div>
      ) : !hasProfile ? (
        <Onboarding onFinish={(profile, officeWakeUp) => { app.completeOnboarding(profile, officeWakeUp); setScreen('settings'); }} onDemo={startDemo} />
      ) : (
        <>
          {screen === 'today' && <Today state={state} selectedDate={selectedDate} setSelectedDate={setSelectedDate} onOpenCalendar={openCalendar} onAdd={openAdd} onEdit={openEdit} onToggle={toggleTaskWithCelebration} onSnooze={doSnooze} onPriorityChange={(id, priority) => app.updateTask(id, { priority })} onEvening={openEvening} onRebalance={app.rebalance} showToast={showToast} currentTime={currentTime} showPermissionsBanner={!state.settings?.permissionsPromptDismissed} onOpenPermissions={() => setScreen('settings')} onDismissPermissions={() => updateSettings({ permissionsPromptDismissed: true })} onDismissMissed={app.dismissMissed} onClearMissed={app.clearMissed} />}
          {screen === 'health' && <Health state={state} onAddWater={app.addWater} onRebalance={app.rebalance} onEdit={openEdit} onToggle={toggleTaskWithCelebration} onSnooze={doSnooze} onPriorityChange={(id, priority) => app.updateTask(id, { priority })} showToast={showToast} />}
          {screen === 'calendar' && <Schedule state={state} selectedDate={selectedDate} setSelectedDate={setSelectedDate} onOpenCalendar={openCalendar} onAdd={openAdd} onEdit={openEdit} onToggle={toggleTaskWithCelebration} onSnooze={doSnooze} onPriorityChange={(id, priority) => app.updateTask(id, { priority })} onUpdatePriorities={app.updatePriorities} showToast={showToast} onGenerateMonth={handleGenerateMonth} onClearMonth={handleClearMonth} onUpdateSettings={updateSettings} />}
          {screen === 'settings' && <Settings state={state} onDemoToggle={app.setDemo} onNotifications={handleNotifications} onEditProfile={app.updateProfile} onReset={app.resetAll} onExport={() => showToast('Backup downloaded.')} onRebalance={app.rebalance} showToast={showToast} storageStatus={app.storageStatus} onSyncNow={app.syncNow} onUpdateSettings={app.updateSettings} onRestoreData={app.restoreState} />} 
          <BottomNav current={screen} onNavigate={setScreen} onAdd={() => openAdd({ date: selectedDate })} />
        </>
      )}

      {sheet?.type === 'calendar' && <CalendarSheet selectedDate={selectedDate} tasks={state.tasks} profile={state.profile} metrics={state.metrics} routine={state.routine} officeWakeUp={state.settings?.officeWakeUp} workRhythm={state.settings?.workRhythm} onSelect={setSelectedDate} onClose={() => setSheet(null)} onGenerateMonth={handleGenerateMonth} onClearMonth={handleClearMonth} />}
      {sheet?.type === 'task' && <TaskFormSheet key={sheet.initial?.id || `new-${sheet.date}`} initial={sheet.initial} prefill={sheet.prefill} date={sheet.date} settings={state.settings} onClose={() => setSheet(null)} onSave={handleSaveTask} onDelete={sheet.initial ? handleDeleteTask : null} onSnooze={sheet.initial ? handleSnooze : null} />}
      {sheet?.type === 'evening' && <EveningSheet tasks={sheet.items || []} onClose={() => setSheet(null)} onRoll={app.rollOver} />}
      {!!toast && <Toast key={toast} message={toast} action={toastAction} onDone={hideToast} />}
      {celebration && <CelebrationBanner event={celebration} onClose={dismissCelebration} />}
      {activeAlert && <RingingAlert event={activeAlert} onSnooze={snoozeRingingAlert} onDismiss={dismissRingingAlert} onDone={completeRingingAlert} />}
    </div>
  );
}
