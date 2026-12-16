import { useCallback, useEffect, useState } from 'react';
import Icon from './icons.jsx';
import {
  connectHealthData, openHealthDataSettings, syncHealthData,
} from '../lib/healthConnect.js';
import { openAndroidAppSettings } from '../lib/nativeSettings.js';
import { requestExactAlarmPermission } from '../lib/notifications.js';
import {
  downloadFlowdayCalendarIcs, requestDeviceCalendarPermission, syncFlowdayToDeviceCalendar,
} from '../lib/deviceCalendar.js';
import {
  detectFlowdayRuntime, readPermissionStatuses, requestFileAccessPermission,
} from '../lib/permissionStatus.js';

const STATUS_LABEL = {
  granted: 'Granted',
  'needs-permission': 'Needs Permission',
  denied: 'Denied · Open Settings',
  fallback: 'Browser-Only Fallback',
  checking: 'Checking…',
};

function StatusBadge({ status, runtime, labelOverride }) {
  const label = labelOverride || (status === 'fallback' && runtime?.isNative ? 'Local-Only Fallback' : STATUS_LABEL[status] || 'Checking…');
  return <span className={`permission-status permission-status-${status || 'checking'}`} role="status">{label}</span>;
}

function fallbackStatuses() {
  const runtime = detectFlowdayRuntime();
  return {
    runtime,
    notifications: { status: 'fallback', detail: 'Permission status could not be checked. In-app reminders remain available.' },
    localData: { status: 'fallback', detail: 'Permission status could not be checked; FlowDay keeps its in-memory routine available.' },
    localFolder: { status: 'fallback', detail: 'The native folder could not be checked; local app storage remains available.' },
    fileAccess: { status: 'fallback', detail: 'File access could not be checked. Local saving and manual export/import remain available.' },
    calendarAlarm: { status: 'fallback', detail: 'Reminder timing could not be checked; local and in-app reminders remain available.' },
    deviceCalendar: { status: 'fallback', detail: 'Device calendar support could not be checked. Download an .ics file as a fallback.' },
    batteryOptimization: { status: 'fallback', detail: 'Android battery-optimization status could not be checked.' },
    reminderQueue: { status: 'fallback', scheduledCount: 0, detail: 'The scheduled reminder queue could not be inspected.' },
    health: { status: 'fallback', detail: 'Health connection status could not be checked. Manual health data and routines remain available.' },
  };
}

function describeNotification(status, runtime) {
  if (status.status === 'granted') return runtime.isNative
    ? 'System notifications are allowed. FlowDay can deliver scheduled reminders while the app is backgrounded.'
    : 'Browser notifications are allowed. Browser timers still require the app or tab to remain available.';
  if (status.status === 'denied') return runtime.isNative && runtime.platform === 'android'
    ? 'Blocked by Android. Open Settings → Apps → FlowDay → Notifications; in-app reminders and local saving continue.'
    : runtime.isNative
      ? 'Blocked by iOS. Open Settings → Notifications → Flowday and allow alerts; local saving and routines continue.'
      : 'Blocked by the browser. Open this site’s settings → Notifications → Allow, then return and check again.';
  if (status.status === 'needs-permission') return runtime.isNative
    ? 'Allow notifications to receive routine, office-rhythm and health reminders when FlowDay is closed.'
    : 'Allow browser alerts for reminders. Keep FlowDay open for its in-app timers.';
  return status.detail || 'System notifications are unavailable here; in-app reminders remain available.';
}

function formatSyncTime(value) {
  if (!value) return '';
  try { return new Date(value).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); }
  catch { return ''; }
}

function describeReminderQueue(queue, settings, notificationStatus) {
  if (queue?.detail) return queue.detail;
  if (!settings?.notifications) return 'FlowDay system reminders are turned off; in-app reminders and local saving remain available.';
  if (notificationStatus?.status !== 'granted') return 'Allow system notifications first. Then use Test Alert Now (5s) below to verify delivery.';
  const count = Number(queue?.scheduledCount) || 0;
  if (!count) return 'No future system reminders are currently queued. Check that task alerts or office wake-up are enabled and upcoming, then use Test Alert Now (5s) below.';
  const next = formatSyncTime(queue?.nextAt);
  const soundNote = queue?.alertSoundValid === false
    ? ' The FlowDay alert WAV was unavailable; Android will use its system notification sound fallback.'
    : '';
  return `${count} future reminder${count === 1 ? '' : 's'} queued on this device${next ? ` · next ${next}` : ''}. Use Test Alert Now (5s) below to verify sound and vibration.${soundNote}`;
}

export default function PermissionsSetup({
  state, storageStatus, onNotifications, onUpdateSettings, onSyncNow, showToast,
}) {
  const [statuses, setStatuses] = useState(null);
  const [busy, setBusy] = useState('');
  const runtime = statuses?.runtime || detectFlowdayRuntime();

  const refresh = useCallback(async () => {
    try {
      const next = await readPermissionStatuses(storageStatus, state);
      setStatuses(next);
      return next;
    } catch {
      const fallback = fallbackStatuses();
      setStatuses(fallback);
      return fallback;
    }
  }, [storageStatus, state]);

  useEffect(() => {
    let active = true;
    const update = async () => {
      try {
        const next = await readPermissionStatuses(storageStatus, state);
        if (active) setStatuses(next);
      } catch {
        if (active) setStatuses(fallbackStatuses());
      }
    };
    const resume = () => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') void update();
    };
    void update();
    if (typeof window !== 'undefined') window.addEventListener('focus', resume);
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', resume);
    return () => {
      active = false;
      if (typeof window !== 'undefined') window.removeEventListener('focus', resume);
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', resume);
    };
  }, [storageStatus, state]);

  const finishSetup = () => onUpdateSettings?.({ permissionsPromptDismissed: true });
  const persistHealthSummary = (summary) => {
    if (summary) onUpdateSettings?.({ healthSync: summary });
  };

  const requestNotifications = async () => {
    setBusy('notifications');
    try {
      const granted = await onNotifications(true, { silent: true });
      if (granted) finishSetup();
      await refresh();
      if (!granted) showToast?.('Notifications were not enabled. FlowDay’s local routine and in-app reminders still work.');
    } catch {
      await refresh();
      showToast?.('Could not request notifications. Your routine and local reminders remain available.');
    } finally { setBusy(''); }
  };

  const toggleNotifications = async () => {
    const notification = statuses?.notifications || { status: 'checking' };
    if (notification.status === 'denied' && runtime.isNative && runtime.platform === 'android') {
      setBusy('notifications');
      const opened = await openAndroidAppSettings('notifications');
      await refresh();
      if (opened.status !== 'opened') showToast?.('Open Android Settings → Apps → FlowDay → Notifications to allow alerts.');
      setBusy('');
      return;
    }
    if (notification.status === 'denied' && runtime.isNative) {
      showToast?.('Open iOS Settings → Notifications → Flowday, allow alerts, and return to Permissions to check again.');
      return;
    }
    if (notification.status === 'denied' && !runtime.isNative) {
      showToast?.('Notifications are blocked. Open this site’s browser settings → Notifications, choose Allow, then return to Flowday.');
      return;
    }
    if (notification.status === 'granted' && state.settings?.notifications) {
      setBusy('notifications');
      try {
        await onNotifications(false, { silent: true });
        await refresh();
        showToast?.('System notifications are off. In-app reminders stay available.');
      } catch {
        showToast?.('Could not update notifications. Your local routine remains available.');
      } finally { setBusy(''); }
      return;
    }
    await requestNotifications();
  };

  const requestFiles = async () => {
    setBusy('files');
    try {
      const result = await requestFileAccessPermission(runtime);
      if (result.status === 'granted') {
        if (state.settings?.autoBackup) {
          try { await onSyncNow?.(); } catch { /* browser storage remains available */ }
        }
        finishSetup();
        showToast?.('Backup folder connected. Browser storage remains active as the local fallback.');
      } else if (!result.cancelled) {
        showToast?.(result.detail || 'Folder access was not granted. Local storage and manual export/import remain available.');
      }
      await refresh();
    } catch (error) {
      await refresh();
      if (error?.name !== 'AbortError') showToast?.(error?.message || 'Folder access was not granted. Local saving is unaffected.');
    } finally { setBusy(''); }
  };

  const handleCalendarAlarm = async () => {
    const calendarAlarm = statuses?.calendarAlarm || { status: 'checking' };
    const notification = statuses?.notifications || { status: 'checking' };
    setBusy('alarms');
    try {
      if (runtime.isNative && runtime.platform === 'android' && notification.status === 'denied') {
        const opened = await openAndroidAppSettings('notifications');
        if (opened.status !== 'opened') showToast?.('Open Android Settings → Apps → FlowDay → Notifications, then enable alerts.');
      } else if (runtime.isNative && runtime.platform === 'android' && notification.status !== 'granted') {
        await requestNotifications();
        return;
      } else if (runtime.isNative && runtime.platform === 'android') {
        const result = await requestExactAlarmPermission();
        if (result.status === 'denied') showToast?.(result.detail);
        else if (result.status === 'granted') showToast?.('Exact alarm timing is enabled. Android notification and battery settings still apply.');
        else showToast?.(result.detail || 'Exact-alarm settings are unavailable on this Android version.');
      } else if (runtime.isNative && runtime.platform === 'ios' && calendarAlarm.status === 'denied') {
        showToast?.('Open iOS Settings → Notifications → Flowday and allow scheduled alerts.');
      } else if (calendarAlarm.status === 'needs-permission') {
        await requestNotifications();
        return;
      } else {
        showToast?.('FlowDay uses its own calendar and in-app reminders; no system Calendar access is needed.');
      }
      await refresh();
    } catch {
      await refresh();
      showToast?.('Could not open alarm settings. FlowDay’s in-app reminders remain available.');
    } finally { setBusy(''); }
  };

  const exportCalendarFile = () => {
    const result = downloadFlowdayCalendarIcs(state.tasks);
    showToast?.(result.detail || (result.status === 'downloaded' ? 'Calendar file downloaded.' : 'The calendar file could not be created.'));
  };

  const handleDeviceCalendarSync = async () => {
    setBusy('device-calendar');
    try {
      const isAndroid = runtime.isNative && runtime.platform === 'android';
      let connection = statuses?.deviceCalendar || { status: 'checking' };
      if (!isAndroid) {
        const fallback = downloadFlowdayCalendarIcs(state.tasks);
        showToast?.(fallback.detail || 'Import the downloaded .ics file into your device calendar.');
        return;
      }

      if (connection.status === 'fallback') {
        const fallback = downloadFlowdayCalendarIcs(state.tasks);
        showToast?.(fallback.detail || 'Import the downloaded .ics file into your device calendar.');
        return;
      }
      if (connection.status !== 'granted') connection = await requestDeviceCalendarPermission();
      if (connection.status !== 'granted') {
        const fallback = downloadFlowdayCalendarIcs(state.tasks);
        showToast?.(`Calendar permission or provider is unavailable. ${fallback.detail || 'Use the .ics file to import the schedule.'}`);
        await refresh();
        return;
      }

      const result = await syncFlowdayToDeviceCalendar(state.tasks);
      if (result.status === 'synced') {
        onUpdateSettings?.({ calendarSyncEnabled: true });
        showToast?.(`${result.detail || 'FlowDay items synced.'} Future schedule changes will sync automatically.`);
      } else {
        const fallback = downloadFlowdayCalendarIcs(state.tasks);
        showToast?.(`${result.detail || 'Device calendar sync failed.'} ${fallback.detail || ''}`.trim());
      }
      await refresh();
    } catch (error) {
      const fallback = downloadFlowdayCalendarIcs(state.tasks);
      showToast?.(`${error?.message || 'Device calendar sync failed.'} ${fallback.detail || ''}`.trim());
      await refresh();
    } finally { setBusy(''); }
  };

  const pauseDeviceCalendarSync = () => {
    onUpdateSettings?.({ calendarSyncEnabled: false });
    showToast?.('Automatic FlowDay-to-calendar sync is paused. Existing calendar entries are left in place.');
  };

  const handleBatteryOptimization = async () => {
    setBusy('battery');
    try {
      const opened = await openAndroidAppSettings('battery');
      if (opened.status !== 'opened') {
        showToast?.('Open Android Settings → Battery → Battery optimization, find FlowDay, and choose Unrestricted/Don’t optimize if you want fewer background delays.');
      }
      await refresh();
    } catch {
      showToast?.('Battery optimization is optional. Review Android Settings → Apps → FlowDay → Battery; exact alarms remain a separate setting.');
    } finally { setBusy(''); }
  };

  const handleHealthConnect = async () => {
    const health = statuses?.health || { status: 'checking' };
    setBusy('health');
    try {
      if (health.status === 'denied' && health.available) {
        const opened = await openHealthDataSettings();
        if (opened.status !== 'opened') showToast?.(opened.detail || 'Open Health Connect settings to review FlowDay access.');
        await refresh();
        return;
      }
      let connection = health;
      if (health.status !== 'granted') connection = await connectHealthData();
      if (connection.status === 'granted' || connection.grantedTypes?.length) {
        const result = await syncHealthData();
        persistHealthSummary(result.summary);
        showToast?.(result.summary ? result.detail : connection.detail || result.detail);
      } else {
        showToast?.(connection.detail || 'Health data was not connected. Manual profile data and routines continue to work.');
      }
      await refresh();
    } catch (error) {
      showToast?.(error?.message || 'Health Connect could not be reached. Manual health data remains available.');
      await refresh();
    } finally { setBusy(''); }
  };

  const allowNeededPermissions = async () => {
    setBusy('all');
    let notificationsGranted = false;
    let exactGranted = false;
    let healthConnected = false;
    try {
      try { notificationsGranted = (await onNotifications(true, { silent: true })) === true; } catch { /* continue to independent features */ }

      if (runtime.isNative && runtime.platform === 'android' && notificationsGranted) {
        try {
          const exact = await requestExactAlarmPermission();
          exactGranted = exact.status === 'granted';
        } catch { exactGranted = false; }
      }
      if (runtime.isNative && runtime.platform === 'android' && statuses?.health?.status !== 'fallback') {
        try {
          const connection = await connectHealthData();
          healthConnected = connection.status === 'granted' || !!connection.grantedTypes?.length;
          if (healthConnected) {
            const result = await syncHealthData();
            persistHealthSummary(result.summary);
          }
        } catch { healthConnected = false; }
      }

      finishSetup();
      await refresh();
      if (notificationsGranted && (exactGranted || runtime.platform !== 'android')) showToast?.('Reminders are enabled. Private local saving continues independently.');
      else if (notificationsGranted) showToast?.('Notifications are enabled. Exact alarms remain optional; Android may delay alerts in battery-saving modes.');
      else if (healthConnected) showToast?.('Available setup finished. FlowDay routines and private local saving remain available.');
      else showToast?.('Setup finished. Your local routine and in-app reminders still work.');
    } catch {
      finishSetup();
      await refresh();
      showToast?.('Setup was interrupted. Your routine and local saving still work.');
    } finally { setBusy(''); }
  };

  const checkLocalData = async () => {
    setBusy('storage');
    try {
      if (statuses?.localData?.status === 'denied') {
        if (runtime.isNative && runtime.platform === 'android') {
          const opened = await openAndroidAppSettings('app');
          if (opened.status !== 'opened') showToast?.('Open Android Settings → Apps → FlowDay → Storage and allow app data.');
        } else if (runtime.isNative) {
          showToast?.('Open iOS Settings → Flowday and review the app’s storage access.');
        } else {
          showToast?.('Open this site’s browser settings and allow site data or storage, then return to Flowday.');
        }
      }
      await refresh();
    } finally { setBusy(''); }
  };

  const notification = statuses?.notifications || { status: 'checking', detail: '' };
  const localData = statuses?.localData || { status: 'checking', detail: 'Checking automatic on-device saving…' };
  const localFolder = statuses?.localFolder || { status: 'checking', detail: 'Checking the private Flowday folder…' };
  const fileAccess = statuses?.fileAccess || { status: 'checking', detail: 'Checking optional backup access…' };
  const calendarAlarm = statuses?.calendarAlarm || { status: 'checking', detail: 'Checking exact-alarm timing…' };
  const deviceCalendar = statuses?.deviceCalendar || { status: 'checking', detail: 'Checking device-calendar support…' };
  const batteryOptimization = statuses?.batteryOptimization || { status: 'checking', detail: 'Checking Android battery settings…' };
  const reminderQueue = statuses?.reminderQueue || { status: 'checking', scheduledCount: 0, detail: 'Checking the scheduled reminder queue…' };
  const health = statuses?.health || { status: 'checking', detail: 'Checking Health Connect…' };
  const healthSync = state.settings?.healthSync;
  const setupDescription = runtime.isNative && runtime.platform === 'android'
    ? 'Set up background reminders, review exact-alarm timing, and connect Health Connect for read-only metrics. Your routines and private app-folder backups stay on this device.'
    : runtime.isNative && runtime.platform === 'ios'
      ? 'Set up iOS notifications for scheduled reminders. Health Connect and Android exact alarms are unavailable; routines and app-private backups stay on this device.'
      : 'Set up browser notifications; keep Flowday open for timer-based reminders. Device Health Connect and exact alarms are unavailable here; routines stay in local browser storage.';
  const allowPermissionNote = runtime.isNative && runtime.platform === 'android'
    ? 'This asks for notification access and may open Android’s optional exact-alarm screen plus Health Connect’s separate read-only permission sheet. Private Flowday storage needs no device-file permission.'
    : runtime.isNative && runtime.platform === 'ios'
      ? 'This requests iOS notification permission. iOS manages reminder timing; Health Connect and exact alarms are Android-only.'
      : 'This requests browser notification permission. Browser storage needs no separate permission, and timer alerts require Flowday to remain open.';
  const canRequestFiles = !runtime.isNative && fileAccess.status !== 'fallback';
  const canConnectHealth = runtime.isNative && runtime.platform === 'android' && health.status !== 'fallback';

  return (
    <section className="permission-manager glass" aria-labelledby="permissions-heading">
      <div className="permission-manager-head">
        <span className="permission-manager-icon"><Icon name="bell" size={19} /></span>
        <div className="permission-manager-title">
          <span className="tiny muted">DEVICE SETUP</span>
          <h2 id="permissions-heading">Permissions & connections</h2>
          <p className="small muted">{setupDescription}</p>
        </div>
        <span className="permission-runtime">{runtime.label}</span>
      </div>

      <button type="button" className="btn btn-primary permission-allow-all" onClick={allowNeededPermissions} disabled={!!busy}>
        <Icon name={busy === 'all' ? 'clock' : 'check'} size={16} />
        {busy === 'all' ? 'Checking permissions…' : 'Allow Needed Permissions'}
      </button>
      <p className="permission-allow-note">{allowPermissionNote}</p>

      <div className="permission-list">
        <article className="permission-row">
          <span className="permission-row-icon"><Icon name="bell" size={17} /></span>
          <div className="permission-row-copy">
            <div className="permission-row-title"><b>Notifications & reminders</b><StatusBadge status={notification.status} runtime={runtime} /></div>
            <p>{describeNotification(notification, runtime)}</p>
          </div>
          <button type="button" className="permission-row-action" disabled={!!busy || notification.status === 'fallback'} onClick={toggleNotifications}>
            {busy === 'notifications' ? 'Checking…' : notification.status === 'granted' ? state.settings?.notifications ? 'Turn off' : 'Turn on' : notification.status === 'denied' ? runtime.isNative ? 'Open Settings' : 'See guidance' : notification.status === 'fallback' ? 'In-app only' : 'Allow'}
          </button>
        </article>

        <article className="permission-row">
          <span className="permission-row-icon"><Icon name="clock" size={17} /></span>
          <div className="permission-row-copy">
            <div className="permission-row-title"><b>{runtime.isNative && runtime.platform === 'android' ? 'Alarms & exact timing' : 'Reminder timing'}</b><StatusBadge status={calendarAlarm.status} runtime={runtime} /></div>
            <p>{calendarAlarm.detail}</p>
          </div>
          <button type="button" className="permission-row-action" disabled={!!busy || calendarAlarm.status === 'granted' || calendarAlarm.status === 'fallback' || !runtime.isNative} onClick={handleCalendarAlarm}>
            {busy === 'alarms' ? 'Opening…' : calendarAlarm.status === 'granted' ? 'Ready' : calendarAlarm.status === 'denied' ? 'Open Settings' : calendarAlarm.status === 'fallback' ? 'In-app alerts' : runtime.platform === 'android' ? 'Allow timing' : 'Allow'}
          </button>
        </article>

        <article className="permission-row permission-row-calendar">
          <span className="permission-row-icon"><Icon name="cal" size={17} /></span>
          <div className="permission-row-copy">
            <div className="permission-row-title"><b>Device calendar · FlowDay → calendar</b><StatusBadge status={deviceCalendar.status} runtime={runtime} /></div>
            <p>{deviceCalendar.detail} Calendar entries use a 30-minute default length; calendar changes never sync back into FlowDay.</p>
          </div>
          <div className="permission-row-actions">
            <button type="button" className="permission-row-action" disabled={!!busy} onClick={handleDeviceCalendarSync}>
              {busy === 'device-calendar' ? 'Syncing…' : state.settings?.calendarSyncEnabled ? 'Sync now' : runtime.isNative && runtime.platform === 'android' && deviceCalendar.status !== 'fallback' ? 'Enable sync' : 'Download .ics'}
            </button>
            <button type="button" className="permission-row-action permission-row-action-secondary" disabled={!!busy} onClick={exportCalendarFile}>.ics file</button>
            {state.settings?.calendarSyncEnabled && <button type="button" className="permission-row-action permission-row-action-secondary" disabled={!!busy} onClick={pauseDeviceCalendarSync}>Pause auto-sync</button>}
          </div>
        </article>

        <article className="permission-row">
          <span className="permission-row-icon"><Icon name="bell" size={17} /></span>
          <div className="permission-row-copy">
            <div className="permission-row-title">
              <b>Notification diagnostics</b>
              <span className={`permission-status permission-status-${reminderQueue.status === 'scheduled' && reminderQueue.scheduledCount > 0 ? 'granted' : reminderQueue.status === 'scheduled' ? 'fallback' : reminderQueue.status || 'checking'}`} role="status">
                {runtime.isNative ? `${Number(reminderQueue.scheduledCount) || 0} queued` : 'In-app only'}
              </span>
            </div>
            <p>{describeReminderQueue(reminderQueue, state.settings, notification)}</p>
          </div>
          <button type="button" className="permission-row-action" disabled={!!busy} onClick={refresh}>Check now</button>
        </article>

        {runtime.isNative && runtime.platform === 'android' && <article className="permission-row">
          <span className="permission-row-icon"><Icon name="zap" size={17} /></span>
          <div className="permission-row-copy">
            <div className="permission-row-title"><b>Battery & background limits</b><StatusBadge status={batteryOptimization.status} runtime={runtime} labelOverride={batteryOptimization.status === 'granted' ? 'Not restricted' : batteryOptimization.status === 'needs-permission' ? 'Optional setting' : batteryOptimization.status === 'fallback' ? 'Status unavailable' : undefined} /></div>
            <p>{batteryOptimization.detail}</p>
          </div>
          <button type="button" className="permission-row-action" disabled={!!busy || batteryOptimization.status === 'granted'} onClick={handleBatteryOptimization}>
            {busy === 'battery' ? 'Opening…' : batteryOptimization.status === 'granted' ? 'Ready' : 'Battery settings'}
          </button>
        </article>}

        <article className="permission-row">
          <span className="permission-row-icon"><Icon name="check" size={17} /></span>
          <div className="permission-row-copy">
            <div className="permission-row-title"><b>Local storage</b><StatusBadge status={localData.status} runtime={runtime} /></div>
            <p>{localData.detail}</p>
          </div>
          <button type="button" className="permission-row-action" disabled={!!busy} onClick={checkLocalData}>{busy === 'storage' ? 'Checking…' : localData.status === 'denied' ? 'Open Settings' : 'Check'}</button>
        </article>

        <article className="permission-row">
          <span className="permission-row-icon"><Icon name="edit" size={17} /></span>
          <div className="permission-row-copy">
            <div className="permission-row-title"><b>Flowday local folder</b><StatusBadge status={localFolder.status} runtime={runtime} /></div>
            <p>{localFolder.detail}</p>
          </div>
          <button type="button" className="permission-row-action" disabled>{localFolder.status === 'granted' ? 'Auto-created' : 'Fallback'}</button>
        </article>

        <article className="permission-row">
          <span className="permission-row-icon"><Icon name="upload" size={17} /></span>
          <div className="permission-row-copy">
            <div className="permission-row-title"><b>Optional backup file access</b><StatusBadge status={fileAccess.status} runtime={runtime} /></div>
            <p>{fileAccess.detail}</p>
          </div>
          <button type="button" className="permission-row-action" disabled={!!busy || !canRequestFiles || fileAccess.status === 'granted'} onClick={requestFiles}>
            {busy === 'files' ? 'Checking…' : fileAccess.status === 'granted' ? 'Ready' : fileAccess.status === 'denied' ? 'Open Settings' : fileAccess.status === 'fallback' ? 'Fallback' : runtime.isNative ? 'Allow access' : 'Choose folder'}
          </button>
        </article>

        <article className="permission-row">
          <span className="permission-row-icon"><Icon name="heart" size={17} /></span>
          <div className="permission-row-copy">
            <div className="permission-row-title"><b>Health Connect</b><StatusBadge status={health.status} runtime={runtime} /></div>
            <p>{health.detail}</p>
          </div>
          <button type="button" className="permission-row-action" disabled={!!busy || !canConnectHealth || health.status === 'granted' && !healthSync} onClick={handleHealthConnect}>
            {busy === 'health' ? 'Syncing…' : !canConnectHealth ? 'Manual data' : health.status === 'granted' ? 'Sync now' : health.status === 'denied' ? 'Open Settings' : health.providerInstalled === false ? 'Install & connect' : 'Connect'}
          </button>
        </article>
      </div>

      {healthSync && <div className="health-sync-summary" aria-live="polite">
        <div className="health-sync-summary-head"><b>Latest Health Connect sync</b><small>{formatSyncTime(healthSync.syncedAt)}</small></div>
        <div className="health-sync-metrics">
          <span><b>{healthSync.steps == null ? '—' : healthSync.steps.toLocaleString()}</b><small>steps today</small></span>
          <span><b>{healthSync.activeCaloriesKcal == null ? '—' : `${healthSync.activeCaloriesKcal} kcal`}</b><small>active energy</small></span>
          <span><b>{healthSync.restingHeartRateBpm == null ? '—' : `${healthSync.restingHeartRateBpm} bpm`}</b><small>resting heart rate</small></span>
          <span><b>{healthSync.weightKg == null ? '—' : `${healthSync.weightKg} kg`}</b><small>latest weight</small></span>
        </div>
        <p>Read-only daily totals are saved on this device; no raw Health Connect records are copied into Flowday.</p>
      </div>}

      <p className="permission-manager-foot"><Icon name="heart" size={13} /> Core tracking and app-private saving work if you skip or deny permissions. Android may delay exact alarms if its notification, alarm or battery settings are restricted.</p>
    </section>
  );
}
