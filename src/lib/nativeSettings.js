import { registerPlugin } from '@capacitor/core';

const FlowdaySettings = registerPlugin('FlowdaySettings');

export async function openAndroidAppSettings(section = 'app') {
  try {
    if (typeof FlowdaySettings?.openSettings !== 'function') return { status: 'fallback' };
    await FlowdaySettings.openSettings({ section });
    return { status: 'opened' };
  } catch (error) {
    return { status: 'fallback', detail: error?.message || 'Could not open Android app settings.' };
  }
}
