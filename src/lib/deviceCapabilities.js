function positiveNumber(value) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

export function classifyDeviceCapabilities({
  width = 390,
  height = 844,
  deviceMemory = null,
  hardwareConcurrency = null,
  saveData = false,
  reducedMotion = false,
} = {}) {
  const w = Math.max(1, Number(width) || 390);
  const h = Math.max(1, Number(height) || 844);
  const memory = positiveNumber(deviceMemory);
  const cores = positiveNumber(hardwareConcurrency);
  const lowPower = Boolean(saveData) || (memory !== null && memory <= 2) || (cores !== null && cores <= 4);
  const constrained = lowPower || (memory !== null && memory <= 4) || (cores !== null && cores <= 6);
  const performance = lowPower ? 'low' : constrained ? 'balanced' : 'high';
  const orientation = w >= h ? 'landscape' : 'portrait';
  const deviceSize = Math.min(w, h) >= 600 ? 'tablet' : 'phone';
  const blur = performance === 'low' ? 11 : performance === 'balanced' ? 16 : 22;
  const motion = reducedMotion || performance === 'low' ? 'reduced' : 'full';
  return {
    width: w,
    height: h,
    orientation,
    deviceSize,
    performance,
    motion,
    blur,
    blurSoft: Math.max(7, Math.round(blur * 0.72)),
  };
}

export function readDeviceCapabilities(win = globalThis.window, nav = globalThis.navigator) {
  let reducedMotion = false;
  let width = 390;
  let height = 844;
  try {
    width = Number(win?.innerWidth) || Number(win?.screen?.width) || width;
    height = Number(win?.innerHeight) || Number(win?.screen?.height) || height;
  } catch { /* restricted WebViews can omit viewport metrics */ }
  try { reducedMotion = !!win?.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches; } catch { /* optional browser API */ }
  let deviceMemory = null;
  let hardwareConcurrency = null;
  let saveData = false;
  try {
    deviceMemory = nav?.deviceMemory;
    hardwareConcurrency = nav?.hardwareConcurrency;
    saveData = nav?.connection?.saveData === true;
  } catch { /* use viewport-only heuristics */ }
  return classifyDeviceCapabilities({ width, height, deviceMemory, hardwareConcurrency, saveData, reducedMotion });
}
