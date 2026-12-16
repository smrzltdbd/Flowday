import { Capacitor, registerPlugin } from '@capacitor/core';

const FlowdaySettings = registerPlugin('FlowdaySettings');

function isAndroidNative() {
  try {
    return typeof Capacitor?.isNativePlatform === 'function'
      && Capacitor.isNativePlatform()
      && typeof Capacitor.getPlatform === 'function'
      && Capacitor.getPlatform() === 'android';
  } catch { return false; }
}

export async function readAndroidSystemStatus() {
  if (!isAndroidNative()) return { available: false };
  try {
    if (typeof FlowdaySettings?.getSystemStatus !== 'function') return { available: false };
    return { available: true, ...(await FlowdaySettings.getSystemStatus()) };
  } catch (error) {
    return { available: false, error: error?.message || 'Android settings status could not be checked.' };
  }
}

export async function readBatteryOptimizationStatus(systemStatus = null) {
  if (!isAndroidNative()) {
    return {
      status: 'fallback',
      detail: 'Android battery-optimization settings are not available in this runtime.',
    };
  }
  const current = systemStatus || await readAndroidSystemStatus();
  if (!current?.available) {
    return {
      status: 'fallback',
      detail: 'Battery-optimization status could not be checked. Android Settings → Apps → FlowDay → Battery shows the available background options.',
    };
  }
  if (current.batteryOptimizationIgnored && !current.backgroundRestricted) {
    return {
      status: 'granted',
      detail: 'Android is not restricting FlowDay with battery optimization. Exact alarms and notification permission are still checked separately.',
    };
  }
  return {
    status: 'needs-permission',
    detail: current.backgroundRestricted
      ? 'Android reports FlowDay as background-restricted. This is optional to change, but may delay or suppress background work; open Battery settings and allow background activity if you want the most reliable reminders.'
      : 'Battery optimization is active (the normal Android default). It is optional to change; exact alarms can still run, but some devices may delay or suppress background delivery. Open the optimization list and set FlowDay to Unrestricted/Don’t optimize if punctuality is more important than battery use.',
  };
}

export async function openAndroidAppSettings(section = 'app') {
  try {
    if (typeof FlowdaySettings?.openSettings !== 'function') return { status: 'fallback' };
    await FlowdaySettings.openSettings({ section });
    return { status: 'opened' };
  } catch (error) {
    return { status: 'fallback', detail: error?.message || 'Could not open Android app settings.' };
  }
}
