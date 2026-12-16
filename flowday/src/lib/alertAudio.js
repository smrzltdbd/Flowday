export const BUILT_IN_RINGTONES = [
  { id: 'soft-glass-chime', label: 'Soft Glass Chime' },
  { id: 'obsidian-pulse', label: 'Obsidian Pulse' },
  { id: 'morning-bell', label: 'Morning Bell' },
  { id: 'gentle-marimba', label: 'Gentle Marimba' },
];
export const DEVICE_AUDIO_ID = 'device-audio';
export const DEFAULT_WAKE_RINGTONE = 'morning-bell';
export const DEFAULT_TASK_RINGTONE = 'soft-glass-chime';

const PATTERNS = {
  'soft-glass-chime': [
    { frequency: 880, delay: 0, duration: 0.42, type: 'sine', volume: 0.13 },
    { frequency: 1320, delay: 0.24, duration: 0.62, type: 'sine', volume: 0.1 },
  ],
  'obsidian-pulse': [
    { frequency: 330, delay: 0, duration: 0.34, type: 'triangle', volume: 0.16 },
    { frequency: 246.94, delay: 0.42, duration: 0.38, type: 'sine', volume: 0.14 },
    { frequency: 330, delay: 0.92, duration: 0.34, type: 'triangle', volume: 0.16 },
  ],
  'morning-bell': [
    { frequency: 659.25, delay: 0, duration: 0.54, type: 'sine', volume: 0.14 },
    { frequency: 880, delay: 0.5, duration: 0.7, type: 'sine', volume: 0.13 },
  ],
  'gentle-marimba': [
    { frequency: 523.25, delay: 0, duration: 0.28, type: 'triangle', volume: 0.12 },
    { frequency: 659.25, delay: 0.24, duration: 0.3, type: 'triangle', volume: 0.12 },
    { frequency: 783.99, delay: 0.52, duration: 0.38, type: 'triangle', volume: 0.12 },
  ],
};

const safeVibrate = () => {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate([130, 90, 130]);
  } catch { /* vibration is optional and blocked by some WebViews */ }
};

function closeAudioContext(context) {
  if (!context || context.state === 'closed') return;
  try {
    const closing = context.close();
    if (closing?.catch) closing.catch(() => {});
  } catch { /* some WebViews close audio contexts synchronously */ }
}

function playPattern(context, ringtoneId) {
  const notes = PATTERNS[ringtoneId] || PATTERNS['soft-glass-chime'];
  const origin = context.currentTime + 0.03;
  notes.forEach((note) => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    const start = origin + note.delay;
    const end = start + note.duration;
    oscillator.type = note.type;
    oscillator.frequency.setValueAtTime(note.frequency, start);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(note.volume, start + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(start);
    oscillator.stop(end + 0.04);
  });
  return Math.max(...notes.map((note) => note.delay + note.duration)) + 0.2;
}

export async function startRingtone({ ringtoneId, customAudio = null, repeat = true, vibrate = true, audioEnabled = true } = {}) {
  let stopped = false;
  let audioContext = null;
  let audio = null;
  let objectUrl = '';
  let ringTimer = null;
  let vibrationTimer = null;
  let stopTimer = null;
  let activeTone = ringtoneId || 'soft-glass-chime';

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (ringTimer) window.clearInterval(ringTimer);
    if (vibrationTimer) window.clearInterval(vibrationTimer);
    if (stopTimer) window.clearTimeout(stopTimer);
    if (audio) {
      try { audio.pause(); audio.currentTime = 0; } catch { /* media may already be released */ }
    }
    if (objectUrl) {
      try { URL.revokeObjectURL(objectUrl); } catch { /* best effort */ }
    }
    closeAudioContext(audioContext);
    try { if (vibrate && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') navigator.vibrate(0); } catch { /* optional */ }
  };

  if (audioEnabled && activeTone === DEVICE_AUDIO_ID && customAudio && typeof Audio !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
    try {
      objectUrl = URL.createObjectURL(customAudio);
      audio = new Audio(objectUrl);
      audio.volume = 0.85;
      audio.loop = repeat;
      const playing = audio.play();
      if (playing?.then) await playing;
      if (!repeat) stopTimer = window.setTimeout(stop, 6000);
    } catch {
      if (audio) { try { audio.pause(); } catch { /* ignore failed playback */ } }
      audio = null;
      if (objectUrl) { try { URL.revokeObjectURL(objectUrl); } catch { /* ignore */ } objectUrl = ''; }
      activeTone = 'soft-glass-chime';
    }
  } else if (activeTone === DEVICE_AUDIO_ID && audioEnabled) {
    activeTone = 'soft-glass-chime';
  }

  if (audioEnabled && !audio) {
    const AudioContextConstructor = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
    if (AudioContextConstructor) {
      try {
        audioContext = new AudioContextConstructor();
        if (audioContext.state === 'suspended') await audioContext.resume();
        const duration = playPattern(audioContext, activeTone);
        if (repeat) ringTimer = window.setInterval(() => {
          if (!stopped && audioContext?.state === 'running') playPattern(audioContext, activeTone);
        }, Math.max(1800, Math.ceil(duration * 1000) + 750));
        else stopTimer = window.setTimeout(stop, Math.max(1800, Math.ceil(duration * 1000) + 300));
      } catch {
        closeAudioContext(audioContext);
        audioContext = null;
      }
    }
  }

  if (vibrate) {
    safeVibrate();
    if (repeat && typeof window !== 'undefined') vibrationTimer = window.setInterval(safeVibrate, 4500);
  }
  return { stop };
}
