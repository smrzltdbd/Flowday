import {
  getBackupFolderHandle, isNativePlatform, nativePlatformName,
  requestBackupFolder, supportsDirectoryPicker,
} from './deviceBackup.js';
import { ensureFlowdayLocalFolder } from './localFolder.js';
import { inspectHealthConnection } from './healthConnect.js';
import { readDeviceCalendarStatus } from './deviceCalendar.js';
import { readExactAlarmPermission, readReminderQueueStatus, readSystemNotificationPermission } from './notifications.js';
import { readAndroidSystemStatus, readBatteryOptimizationStatus } from './nativeSettings.js';

export function detectFlowdayRuntime() {
  let platform = 'web';
  let native = false;
  let cordova = false;
  let cordovaPlatform = 'app';
  let webview = false;
  let userAgent = '';
  try { platform = nativePlatformName() || 'web'; } catch { platform = 'web'; }
  try { native = isNativePlatform(); } catch { native = false; }
  try {
    const root = typeof globalThis === 'undefined' ? {} : globalThis;
    const cordovaApi = root.cordova || root.window?.cordova;
    cordova = !!cordovaApi && typeof cordovaApi === 'object';
    cordovaPlatform = String(cordovaApi?.platformId || 'app');
    userAgent = String(root.navigator?.userAgent || '');
    webview = /;\s*wv\)|\bWebView\b|FlowDayWebView/i.test(userAgent) || /iPhone|iPad|iPod/i.test(userAgent) && /AppleWebKit/i.test(userAgent) && !/Safari/i.test(userAgent);
  } catch { /* platform APIs are optional in restricted webviews */ }

  const normalizedPlatform = String(platform).toLowerCase();
  const isNative = native || ['android', 'ios'].includes(normalizedPlatform);
  const kind = isNative ? 'capacitor-native' : cordova ? 'cordova' : webview ? 'webview' : 'browser';
  const label = isNative
    ? `Capacitor ${normalizedPlatform === 'web' ? 'app' : normalizedPlatform}`
    : cordova
      ? `Cordova ${cordovaPlatform}`
      : webview
        ? `Embedded WebView${normalizedPlatform !== 'web' ? ` · ${normalizedPlatform}` : ''}`
        : 'Web browser';
  return { kind, platform: normalizedPlatform, label, isNative, isWebView: webview || cordova };
}

async function readNotificationStatus() {
  return readSystemNotificationPermission();
}

function localStorageCanWrite() {
  try {
    const storage = globalThis.localStorage;
    if (!storage || typeof storage.setItem !== 'function') return false;
    const key = `flowday-permission-check-${Date.now()}`;
    storage.setItem(key, '1');
    storage.removeItem(key);
    return true;
  } catch { return false; }
}

function readLocalDataStatus(storageStatus) {
  if (storageStatus?.local?.indexedDbSaved) {
    return { status: 'granted', detail: 'FlowDay is saving your routine locally in IndexedDB on this device.' };
  }
  if (storageStatus?.local?.localStorageSaved) {
    return { status: 'fallback', detail: 'IndexedDB is unavailable; local browser storage is saving your routine instead.' };
  }
  if (storageStatus?.phase === 'loading' || storageStatus?.phase === 'saving') {
    return { status: 'checking', detail: 'Checking local save access…' };
  }
  if (storageStatus?.local || storageStatus?.error) {
    return { status: 'denied', detail: 'Browser storage appears blocked. Allow site data for FlowDay in browser settings; in-app routines remain available for this session.' };
  }
  try {
    if (typeof globalThis.indexedDB?.open === 'function') {
      return { status: 'granted', detail: 'On-device IndexedDB is available. FlowDay saves automatically without a separate permission prompt.' };
    }
  } catch { /* check localStorage below */ }
  if (localStorageCanWrite()) {
    return { status: 'fallback', detail: 'Local browser storage is available as a fallback; no separate permission is needed.' };
  }
  return { status: 'denied', detail: 'Browser storage appears blocked. Allow site data for FlowDay in browser settings; in-app routines remain available for this session.' };
}

async function readFileAccessStatus(runtime) {
  if (runtime.isNative) {
    if (runtime.platform === 'android') {
      return {
        status: 'fallback',
        detail: 'Automatic backups use Flowday’s private app folder and need no shared-storage permission. Use Download backup for a portable JSON file; older Documents backups remain readable when Android allows access.',
      };
    }
    return { status: 'granted', detail: 'Private app backup storage is available without a broad device-file permission.' };
  }

  if (!supportsDirectoryPicker()) {
    return {
      status: 'fallback',
      detail: 'This browser does not expose persistent folder access. FlowDay still saves locally; Download backup and JSON-file restore work without it.',
    };
  }
  try {
    const handle = await getBackupFolderHandle();
    if (!handle) {
      return { status: 'needs-permission', detail: 'Choose a folder to enable optional automatic file backups. Local browser storage already saves your routine.' };
    }
    if (typeof handle.queryPermission !== 'function') {
      return { status: 'needs-permission', detail: 'Re-select the backup folder to renew its browser permission.' };
    }
    const permission = await handle.queryPermission({ mode: 'readwrite' });
    if (permission === 'granted') return { status: 'granted', detail: `Folder access is ready for ${handle.name || 'your selected backup folder'}.` };
    if (permission === 'denied') {
      return { status: 'denied', detail: 'Folder access is blocked. Re-select the folder in FlowDay settings or change this site’s file permissions in your browser.' };
    }
    return { status: 'needs-permission', detail: 'Re-select the backup folder to grant access. Download and file restore remain available.' };
  } catch {
    return { status: 'fallback', detail: 'Folder access could not be checked; local browser storage remains the save fallback.' };
  }
}

async function readLocalFolderStatus(runtime) {
  if (!runtime.isNative) {
    return {
      status: 'fallback',
      path: 'IndexedDB / browser storage',
      detail: 'Browsers and preview builds use local browser storage instead of a native folder.',
    };
  }
  try {
    const folder = await ensureFlowdayLocalFolder();
    return { status: folder.status, path: folder.path, detail: folder.detail };
  } catch {
    return { status: 'fallback', path: 'IndexedDB / app storage', detail: 'The private app folder could not be checked; local browser storage remains available.' };
  }
}

async function readCalendarAlarmStatus(runtime, notificationStatus) {
  if (runtime.isNative && runtime.platform === 'android') {
    if (notificationStatus.status !== 'granted') {
      return {
        status: notificationStatus.status,
        detail: 'Android notifications must be allowed first. Exact timing is optional; without it, Android may delay reminders in battery-saving modes.',
      };
    }
    const exact = await readExactAlarmPermission();
    return {
      ...exact,
      detail: exact.detail || 'Exact-alarm status unavailable. Device-calendar sync is controlled separately below.',
    };
  }
  if (runtime.isNative && runtime.platform === 'ios') {
    return {
      status: notificationStatus.status,
      detail: 'iOS has no separate exact-alarm permission. Flowday schedules native local notifications; delivery follows iOS notification, Focus and device settings.',
    };
  }
  return {
    status: 'fallback',
    detail: 'Browser reminder timing is best-effort while FlowDay stays open. Device-calendar export is available separately as an .ics file.',
  };
}

export async function readPermissionStatuses(storageStatus, appState = null) {
  const runtime = detectFlowdayRuntime();
  const notifications = await readNotificationStatus(runtime);
  const localData = readLocalDataStatus(storageStatus);
  const androidSystem = runtime.isNative && runtime.platform === 'android'
    ? await readAndroidSystemStatus()
    : { available: false };
  const [localFolder, fileAccess, calendarAlarm, deviceCalendar, health, batteryOptimization, reminderQueue] = await Promise.all([
    readLocalFolderStatus(runtime),
    readFileAccessStatus(runtime),
    readCalendarAlarmStatus(runtime, notifications),
    readDeviceCalendarStatus(),
    inspectHealthConnection(),
    readBatteryOptimizationStatus(androidSystem),
    readReminderQueueStatus(appState),
  ]);
  return {
    runtime, notifications, localData, localFolder, fileAccess, calendarAlarm, deviceCalendar,
    batteryOptimization, reminderQueue, androidSystem, health,
  };
}

export async function requestFileAccessPermission(runtime = detectFlowdayRuntime()) {
  if (runtime.isNative) {
    return runtime.platform === 'android'
      ? { status: 'fallback', detail: 'Flowday’s automatic private backup does not require shared-storage permission.' }
      : { status: 'granted', detail: 'Private app backup storage is available.' };
  }
  if (!supportsDirectoryPicker()) return { status: 'fallback', detail: 'This browser uses local browser storage and file download/import instead.' };
  try {
    await requestBackupFolder();
    return { status: 'granted' };
  } catch (error) {
    if (error?.name === 'AbortError') return { status: 'needs-permission', cancelled: true };
    return { status: error?.name === 'NotAllowedError' ? 'denied' : 'fallback', detail: error?.message || 'Folder access could not be granted.' };
  }
}
