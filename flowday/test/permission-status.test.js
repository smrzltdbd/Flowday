import test from 'node:test';
import assert from 'node:assert/strict';
import { detectFlowdayRuntime, readPermissionStatuses } from '../src/lib/permissionStatus.js';

test('runtime detection remains safe when optional native and browser APIs are absent', () => {
  const runtime = detectFlowdayRuntime();
  assert.ok(['browser', 'webview', 'cordova', 'capacitor-native'].includes(runtime.kind));
  assert.equal(typeof runtime.isNative, 'boolean');
  assert.equal(typeof runtime.label, 'string');
});

test('permission checks degrade to local and in-app fallbacks without browser APIs', async () => {
  const statuses = await readPermissionStatuses({ phase: 'loading' });
  for (const key of ['notifications', 'localData', 'localFolder', 'fileAccess', 'calendarAlarm', 'batteryOptimization', 'reminderQueue', 'health']) {
    assert.ok(statuses[key]);
    assert.ok(['granted', 'needs-permission', 'denied', 'fallback', 'checking'].includes(statuses[key].status));
  }
  assert.equal(statuses.localData.status, 'checking');
  assert.equal(statuses.calendarAlarm.status, 'fallback');
});
