import { Capacitor } from '@capacitor/core';
import { HealthConnect } from '@pianissimoproject/capacitor-health-connect';
import { todayStr } from './engine.js';

export const HEALTH_READ_TYPES = ['Steps', 'ActiveCaloriesBurned', 'RestingHeartRate', 'Weight'];
const HEALTH_PERMISSION_NAME = {
  Steps: 'android.permission.health.READ_STEPS',
  ActiveCaloriesBurned: 'android.permission.health.READ_ACTIVE_CALORIES_BURNED',
  RestingHeartRate: 'android.permission.health.READ_RESTING_HEART_RATE',
  Weight: 'android.permission.health.READ_WEIGHT',
};

function isAndroidNative() {
  try {
    return typeof Capacitor?.isNativePlatform === 'function'
      && Capacitor.isNativePlatform()
      && typeof Capacitor.getPlatform === 'function'
      && Capacitor.getPlatform() === 'android';
  } catch { return false; }
}

function pluginAvailable() {
  try { return typeof Capacitor?.isPluginAvailable === 'function' && Capacitor.isPluginAvailable('HealthConnect'); } catch { return false; }
}

function fallbackStatus(detail) {
  return { status: 'fallback', available: false, hasAllPermissions: false, grantedPermissions: [], detail };
}

function healthPermissionState(grantedPermissions = []) {
  const granted = new Set(grantedPermissions);
  const grantedTypes = HEALTH_READ_TYPES.filter((type) => granted.has(HEALTH_PERMISSION_NAME[type]));
  return {
    grantedPermissions,
    grantedTypes,
    hasAllPermissions: HEALTH_READ_TYPES.every((type) => granted.has(HEALTH_PERMISSION_NAME[type])),
  };
}

export async function inspectHealthConnection() {
  if (!isAndroidNative()) {
    return fallbackStatus('Health Connect is available on supported Android devices. FlowDay’s manual health profile and routine tracking continue on web and other platforms.');
  }
  if (!pluginAvailable()) {
    return fallbackStatus('The Health Connect native bridge is not installed in this build. Manual health profile and Flowday routines remain available.');
  }

  try {
    const { availability } = await HealthConnect.checkAvailability();
    if (availability === 'NotSupported') {
      return fallbackStatus('This Android version does not support Health Connect. FlowDay keeps your existing manual profile and local health routines.');
    }
    if (availability === 'NotInstalled') {
      return {
        status: 'needs-permission', available: true, providerInstalled: false,
        hasAllPermissions: false, grantedPermissions: [], grantedTypes: [],
        detail: 'Health Connect needs to be installed or updated on this device before FlowDay can connect.',
      };
    }
    const permissions = await HealthConnect.checkHealthPermissions({ read: HEALTH_READ_TYPES, write: [] });
    const state = healthPermissionState(permissions?.grantedPermissions || []);
    return {
      status: state.hasAllPermissions ? 'granted' : 'needs-permission',
      available: true,
      providerInstalled: true,
      ...state,
      detail: state.hasAllPermissions
        ? 'Health Connect is connected for read-only steps, active calories, resting heart rate, and weight.'
        : state.grantedTypes.length
          ? `Partial Health Connect access · ${state.grantedTypes.length} of ${HEALTH_READ_TYPES.length} data types are allowed.`
          : 'Health Connect is ready. Connect read-only health data in the Health Connect permission sheet.',
    };
  } catch {
    return fallbackStatus('Health Connect status could not be read. Check that Health Connect is installed and up to date; FlowDay routines remain local.');
  }
}

export async function connectHealthData() {
  if (!isAndroidNative() || !pluginAvailable()) {
    return fallbackStatus('Health Connect is not available in this runtime. FlowDay’s manual profile and routines are still available.');
  }
  try {
    const before = await inspectHealthConnection();
    if (before.status === 'fallback' && !before.available) return before;
    if (before.status === 'granted') return before;
    const result = await HealthConnect.requestHealthPermissions({ read: HEALTH_READ_TYPES, write: [] });
    const after = await inspectHealthConnection();
    if (after.status === 'granted') return after;
    return {
      ...after,
      status: result?.grantedPermissions?.length ? 'needs-permission' : 'denied',
      detail: result?.grantedPermissions?.length
        ? 'Some health types remain unshared. You can adjust access in Health Connect settings; no routine data is blocked.'
        : 'Health access was not granted. FlowDay continues with manual health data and local routines.',
    };
  } catch (error) {
    return {
      status: 'denied', available: true, hasAllPermissions: false, grantedPermissions: [], grantedTypes: [],
      detail: error?.message || 'Health Connect access was cancelled or unavailable. Manual health data and local routines still work.',
    };
  }
}

export async function openHealthDataSettings() {
  if (!isAndroidNative() || !pluginAvailable()) return { status: 'fallback' };
  try {
    await HealthConnect.openHealthConnectSetting();
    return { status: 'opened' };
  } catch (error) {
    return { status: 'fallback', detail: error?.message || 'Could not open Health Connect settings.' };
  }
}

function dayStart(date) {
  const value = new Date(date);
  value.setHours(0, 0, 0, 0);
  return value;
}

function subtractDays(date, days) {
  const value = new Date(date);
  value.setDate(value.getDate() - days);
  return value;
}

async function readRecords(type, startTime, endTime) {
  const records = [];
  let pageToken;
  let pageCount = 0;
  do {
    const page = await HealthConnect.readRecords({
      type,
      timeRangeFilter: { type: 'between', startTime: startTime.toISOString(), endTime: endTime.toISOString() },
      ascendingOrder: false,
      pageSize: 1000,
      ...(pageToken ? { pageToken } : {}),
    });
    records.push(...(Array.isArray(page?.records) ? page.records : []));
    pageToken = page?.pageToken || undefined;
    pageCount += 1;
  } while (pageToken && pageCount < 20);
  return records;
}

function dateOfRecord(record) {
  const time = record?.time || record?.startTime || record?.endTime;
  const value = time instanceof Date ? time : new Date(time);
  return Number.isFinite(value.getTime()) ? value : null;
}

function energyToKilocalories(energy) {
  const value = Number(energy?.value);
  if (!Number.isFinite(value)) return null;
  switch (energy?.unit) {
    case 'kilocalories': return value;
    case 'calories': return value / 1000;
    case 'kilojoules': return value / 4.184;
    case 'joules': return value / 4184;
    default: return null;
  }
}

function weightToKilograms(weight) {
  const value = Number(weight?.value);
  if (!Number.isFinite(value)) return null;
  switch (weight?.unit) {
    case 'kilogram': return value;
    case 'gram': return value / 1000;
    case 'pound': return value * 0.45359237;
    case 'ounce': return value * 0.028349523125;
    default: return null;
  }
}

export function summarizeHealthRecords(recordsByType, { day = todayStr(), syncedAt = new Date().toISOString() } = {}) {
  const steps = (recordsByType.Steps || []).reduce((total, record) => total + Math.max(0, Number(record?.count) || 0), 0);
  const activeCalories = (recordsByType.ActiveCaloriesBurned || [])
    .map((record) => energyToKilocalories(record?.energy))
    .filter(Number.isFinite)
    .reduce((total, value) => total + value, 0);
  const restingRecords = [...(recordsByType.RestingHeartRate || [])]
    .filter((record) => Number.isFinite(Number(record?.beatsPerMinute)))
    .sort((a, b) => (dateOfRecord(b)?.getTime() || 0) - (dateOfRecord(a)?.getTime() || 0));
  const weightRecords = [...(recordsByType.Weight || [])]
    .map((record) => ({ record, kilograms: weightToKilograms(record?.weight) }))
    .filter((entry) => Number.isFinite(entry.kilograms))
    .sort((a, b) => (dateOfRecord(b.record)?.getTime() || 0) - (dateOfRecord(a.record)?.getTime() || 0));

  return {
    provider: 'Health Connect',
    day,
    syncedAt,
    steps: recordsByType.Steps?.length ? Math.round(steps) : null,
    activeCaloriesKcal: recordsByType.ActiveCaloriesBurned?.length ? Math.round(activeCalories) : null,
    restingHeartRateBpm: restingRecords.length ? Math.round(Number(restingRecords[0].beatsPerMinute)) : null,
    weightKg: weightRecords.length ? Math.round(weightRecords[0].kilograms * 10) / 10 : null,
  };
}

export async function syncHealthData() {
  const connection = await inspectHealthConnection();
  if (connection.status !== 'granted' && !connection.grantedTypes?.length) {
    return { status: connection.status, connection, summary: null, detail: connection.detail };
  }

  const now = new Date();
  const today = dayStart(now);
  const sevenDaysAgo = subtractDays(now, 7);
  const thirtyDaysAgo = subtractDays(now, 30);
  const allowed = new Set(connection.grantedTypes || []);
  const result = { Steps: [], ActiveCaloriesBurned: [], RestingHeartRate: [], Weight: [] };
  const ranges = {
    Steps: [today, now],
    ActiveCaloriesBurned: [today, now],
    RestingHeartRate: [sevenDaysAgo, now],
    Weight: [thirtyDaysAgo, now],
  };
  const reads = HEALTH_READ_TYPES.filter((type) => allowed.has(type)).map(async (type) => {
    const records = await readRecords(type, ...ranges[type]);
    result[type] = records;
  });
  const outcomes = await Promise.allSettled(reads);
  const failedReads = outcomes.filter((item) => item.status === 'rejected').length;
  const summary = summarizeHealthRecords(result, { day: todayStr(), syncedAt: new Date().toISOString() });
  return {
    status: failedReads === reads.length && reads.length ? 'fallback' : 'synced',
    connection,
    summary,
    detail: failedReads === reads.length && reads.length
      ? 'Health Connect is connected but could not return records right now. Try again later.'
      : Object.values(summary).some((value) => value !== null) && summary.day
        ? 'Today’s available Health Connect totals were saved locally.'
        : 'Connected successfully. Health Connect has no shared records in the selected date ranges yet.',
  };
}
