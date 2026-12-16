// ============================================================
// FlowDay engine — biometrics, routine generation, parsing
// ============================================================

// ---------- Date / time utils ----------
export const pad = (n) => String(n).padStart(2, '0');
export const toDateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayStr = () => toDateStr(new Date());
export const isValidDateString = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-([0-2]\d|3[01])$/.test(value)) return false;
  const parsed = new Date(`${value}T12:00:00`);
  return Number.isFinite(parsed.getTime()) && toDateStr(parsed) === value;
};
export const isValidTimeString = (value) => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export const PRIORITY_LEVELS = ['low', 'medium', 'high'];
export const normalizePriority = (priority) => {
  const normalized = String(priority || '').trim().toLowerCase();
  if (normalized === 'normal') return 'medium';
  return PRIORITY_LEVELS.includes(normalized) ? normalized : 'medium';
};
export const nextPriority = (priority) => {
  const index = PRIORITY_LEVELS.indexOf(normalizePriority(priority));
  return PRIORITY_LEVELS[(index + 1) % PRIORITY_LEVELS.length];
};
export function autoPriorityForTask(task, now = new Date()) {
  const title = String(task?.title || '').toLowerCase();
  const detail = String(task?.detail || '').toLowerCase();
  const category = String(task?.category || '').trim().toLowerCase();
  const text = `${title} ${detail}`;
  const deadline = /\b(deadline|due|urgent|asap|medical|doctor|medication|appointment|health check|weight check-in)\b/.test(text);
  if (deadline) return 'high';

  const routine = task?.generatedType === 'routine'
    || String(task?.id || '').startsWith('h-')
    || category.includes('routine')
    || /\b(wake up|slow morning|breakfast|drink water|lunch|dinner|wind down|sleep|stretch break|mobility break|focus block|movement break|active recovery|outdoor walk|personal recharge|flexible breakfast|flexible lunch|relaxed dinner)\b/.test(title);
  if (routine) return 'medium';
  if (category === 'health' || task?.kind === 'health') return 'high';

  if (!task?.done && isValidDateString(task?.date)) {
    const today = toDateStr(now);
    if (task.date < today) return 'high';
    if (task.date === today && isValidTimeString(task?.start)) {
      const currentMinute = now.getHours() * 60 + now.getMinutes();
      if (timeToMin(task.start) <= currentMinute + 120) return 'high';
    }
  }

  if (category === 'optional' || /\b(optional|nice to have|if there is time|if time|no rush|leisure)\b/.test(text)) return 'low';
  return 'medium';
}
export const WEEKDAYS = [
  { value: 0, short: 'Sun', long: 'Sunday' },
  { value: 1, short: 'Mon', long: 'Monday' },
  { value: 2, short: 'Tue', long: 'Tuesday' },
  { value: 3, short: 'Wed', long: 'Wednesday' },
  { value: 4, short: 'Thu', long: 'Thursday' },
  { value: 5, short: 'Fri', long: 'Friday' },
  { value: 6, short: 'Sat', long: 'Saturday' },
];
export const DEFAULT_WEEKEND_DAYS = [0, 6]; // Saturday + Sunday
export const WEEKEND_PRESETS = [
  { id: 'fri-sat', label: 'Fri – Sat', days: [5, 6] },
  { id: 'sat-sun', label: 'Sat – Sun', days: [0, 6] },
  { id: 'custom', label: 'Custom', days: null },
];
export const normalizeWeekendDays = (days) => Array.isArray(days)
  ? [...new Set(days.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b)
  : [...DEFAULT_WEEKEND_DAYS];
export const normalizeWorkweekOffDays = (days) => {
  const normalized = normalizeWeekendDays(days);
  if (normalized.length <= 6) return normalized;
  const selected = new Set(normalized);
  return [1, 2, 3, 4, 5, 6, 0].filter((day) => selected.has(day)).slice(0, 6).sort((a, b) => a - b);
};
export const weekendPreset = (days) => {
  const normalized = normalizeWeekendDays(days);
  const preset = WEEKEND_PRESETS.find((option) => option.days && option.days.length === normalized.length && option.days.every((day) => normalized.includes(day)));
  return preset?.id || 'custom';
};
export const isWeekendDate = (dateStr, profile) => {
  if (!isValidDateString(dateStr)) return false;
  const day = new Date(`${dateStr}T12:00:00`).getDay();
  return normalizeWeekendDays(profile?.weekendDays).includes(day);
};
const normalizeDays = (days) => Array.isArray(days)
  ? [...new Set(days.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort((a, b) => a - b)
  : [];
export const defaultOfficeDays = (weekendDays) => {
  const weekends = normalizeWeekendDays(weekendDays);
  return WEEKDAYS.map((day) => day.value).filter((day) => !weekends.includes(day));
};
export const normalizeOfficeWakeUp = (config, weekendDays) => {
  const daysCustomized = Boolean(config?.daysCustomized);
  const rawTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(config?.time || '') ? config.time : '06:30';
  const minutes = timeToMin(rawTime);
  const time = minToTime(Math.min(11 * 60, Math.max(3 * 60, minutes)));
  return {
    enabled: Boolean(config?.enabled), time, daysCustomized,
    days: daysCustomized ? normalizeDays(config?.days) : defaultOfficeDays(weekendDays),
  };
};
export const officeWakeUpApplies = (config, dateStr, weekendDays) => {
  if (!dateStr) return false;
  const day = new Date(`${dateStr}T12:00:00`).getDay();
  const wake = normalizeOfficeWakeUp(config, weekendDays);
  return wake.enabled && wake.days.includes(day);
};

export const DEFAULT_DEPARTURE_CHECKLIST = ['Keys', 'Wallet / ID', 'Charger', 'Water bottle'];
export const DEFAULT_WORK_RHYTHM = {
  enabled: false,
  leaveTime: '08:00',
  officeStartTime: '09:00',
  workFinishTime: '17:30',
  departureBuffer: 10,
  checklistEnabled: true,
  checklistItems: DEFAULT_DEPARTURE_CHECKLIST,
  focusBreaksEnabled: true,
  anchorRingtones: { leave: 'default', officeStart: 'default', workFinish: 'default' },
  lateFinishAdjustments: {},
};
const WORKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const WORK_RHYTHM_TONES = ['default', 'soft-glass-chime', 'obsidian-pulse', 'morning-bell', 'gentle-marimba', 'device-audio'];
export const getWorkdaysPerWeek = (offDays) => 7 - normalizeWorkweekOffDays(offDays).length;

function longestOffDayRun(selected) {
  if (!selected.size) return null;
  if (selected.size === 7) return { start: 0, length: 7 };
  const runs = [];
  WORKDAY_ORDER.forEach((day, index) => {
    if (!selected.has(day) || selected.has(WORKDAY_ORDER[(index + 6) % 7])) return;
    let length = 0;
    while (length < 7 && selected.has(WORKDAY_ORDER[(index + length) % 7])) length += 1;
    runs.push({ start: index, length });
  });
  return runs.sort((a, b) => b.length - a.length || a.start - b.start)[0] || null;
}

export function offDaysForWorkdayCount(currentOffDays, workdays) {
  const targetWorkdays = Math.min(7, Math.max(1, Math.round(Number(workdays) || 1)));
  const targetOffDays = 7 - targetWorkdays;
  if (!targetOffDays) return [];
  const current = normalizeWeekendDays(currentOffDays);
  const selected = new Set(current);
  if (!selected.size) [0, 6].forEach((day) => selected.add(day));
  if (selected.size > targetOffDays) {
    const retained = WORKDAY_ORDER.filter((day) => selected.has(day)).slice(0, targetOffDays);
    return normalizeWeekendDays(retained);
  }
  while (selected.size < targetOffDays) {
    const run = longestOffDayRun(selected);
    if (!run || run.length >= 7) break;
    const left = WORKDAY_ORDER[(run.start + 6) % 7];
    const right = WORKDAY_ORDER[(run.start + run.length) % 7];
    const leftWeekend = left === 0 || left === 6;
    const rightWeekend = right === 0 || right === 6;
    const candidate = leftWeekend !== rightWeekend ? (leftWeekend ? left : right) : left;
    selected.add(candidate);
  }
  return normalizeWeekendDays([...selected]);
}

const validTime = (value, fallback) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value || '') ? value : fallback;
const validDateKey = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || '');

export function normalizeWorkRhythm(config = {}) {
  const lateFinishAdjustments = {};
  if (config?.lateFinishAdjustments && typeof config.lateFinishAdjustments === 'object') {
    Object.entries(config.lateFinishAdjustments).forEach(([date, minutes]) => {
      const value = Number(minutes);
      if (validDateKey(date) && [30, 60].includes(value)) lateFinishAdjustments[date] = value;
    });
  }
  const checklistItems = Array.isArray(config?.checklistItems)
    ? DEFAULT_DEPARTURE_CHECKLIST.filter((item) => config.checklistItems.includes(item))
    : [...DEFAULT_DEPARTURE_CHECKLIST];
  const anchorRingtones = {};
  ['leave', 'officeStart', 'workFinish'].forEach((key) => {
    anchorRingtones[key] = WORK_RHYTHM_TONES.includes(config?.anchorRingtones?.[key]) ? config.anchorRingtones[key] : 'default';
  });
  return {
    ...DEFAULT_WORK_RHYTHM,
    ...(config || {}),
    enabled: Boolean(config?.enabled),
    leaveTime: validTime(config?.leaveTime, DEFAULT_WORK_RHYTHM.leaveTime),
    officeStartTime: validTime(config?.officeStartTime, DEFAULT_WORK_RHYTHM.officeStartTime),
    workFinishTime: validTime(config?.workFinishTime, DEFAULT_WORK_RHYTHM.workFinishTime),
    departureBuffer: Number(config?.departureBuffer) === 15 ? 15 : 10,
    checklistEnabled: config?.checklistEnabled !== false,
    checklistItems,
    focusBreaksEnabled: config?.focusBreaksEnabled !== false,
    anchorRingtones,
    lateFinishAdjustments,
  };
}

export function analyzeOfficeAnchors(workRhythm, officeWakeUp = null, weekendDays = DEFAULT_WEEKEND_DAYS) {
  const rhythm = normalizeWorkRhythm(workRhythm);
  const leave = timeToMin(rhythm.leaveTime);
  const start = timeToMin(rhythm.officeStartTime);
  const finish = timeToMin(rhythm.workFinishTime);
  const warnings = [];
  if (leave >= start) warnings.push('Leave for Office should be earlier than Office Start; commute duration cannot be calculated yet.');
  if (start >= finish) warnings.push('Work Finish should be later than Office Start to create a valid work span.');
  const wake = normalizeOfficeWakeUp(officeWakeUp, weekendDays);
  if (wake.enabled && timeToMin(wake.time) >= leave) warnings.push('Wake-Up is at or after Leave for Office. Consider moving it earlier or turning it off.');
  const commuteMinutes = leave < start ? start - leave : null;
  const workSpanMinutes = start < finish ? finish - start : null;
  return { commuteMinutes, workSpanMinutes, warnings, valid: commuteMinutes !== null && workSpanMinutes !== null };
}

export const addDays = (dateStr, n) => {
  if (!isValidDateString(dateStr) || !Number.isFinite(Number(n))) return todayStr();
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + Number(n));
  return toDateStr(d);
};
export const timeToMin = (t) => {
  if (!isValidTimeString(t)) return Number.NaN;
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
export const safeTimeToMin = (time, fallback = Number.MAX_SAFE_INTEGER) => isValidTimeString(time) ? timeToMin(time) : fallback;
export const compareTaskStart = (a, b) => safeTimeToMin(a?.start) - safeTimeToMin(b?.start);
export const tasksForDate = (tasks, date) => {
  if (!isValidDateString(date) || !Array.isArray(tasks)) return [];
  return tasks.filter((task) => task && typeof task === 'object' && isValidDateString(task.date) && task.date === date);
};
export const minToTime = (min) => Number.isFinite(Number(min)) ? `${pad(Math.floor(Number(min) / 60) % 24)}:${pad(Number(min) % 60)}` : '00:00';

/** Construct a device-local date/time without accepting dates normalized through a DST gap. */
export function localDateTimeFromParts(dateStr, timeStr) {
  if (!isValidDateString(dateStr) || !isValidTimeString(timeStr)) return null;
  const [year, month, day] = dateStr.split('-').map(Number);
  const [hour, minute] = timeStr.split(':').map(Number);
  const result = new Date(year, month - 1, day, hour, minute, 0, 0);
  if (!Number.isFinite(result.getTime())
    || result.getFullYear() !== year || result.getMonth() !== month - 1 || result.getDate() !== day
    || result.getHours() !== hour || result.getMinutes() !== minute) return null;
  return result;
}

export function nextTaskStart(now = new Date()) {
  const current = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  if (!Number.isFinite(current.getTime())) return { date: todayStr(), start: '09:00' };
  const minutes = current.getHours() * 60 + current.getMinutes();
  const next = Math.floor(minutes / 30) * 30 + 30;
  return {
    date: next >= 1440 ? addDays(toDateStr(current), 1) : toDateStr(current),
    start: minToTime(next % 1440),
  };
}

export function isTaskStartInPast(dateStr, timeStr, now = new Date()) {
  const start = localDateTimeFromParts(dateStr, timeStr);
  const current = now instanceof Date ? now : new Date(now);
  return !start || !Number.isFinite(current.getTime()) || start.getTime() <= current.getTime();
}

export const stripTaskEnd = (task) => {
  if (!task || typeof task !== 'object' || Array.isArray(task)) return task;
  const remaining = { ...task };
  delete remaining.end;
  return remaining;
};

export const fmtTime = (t) => {
  if (!isValidTimeString(t)) return '—';
  const [hour, minute] = t.split(':').map(Number);
  const localTime = new Date(2000, 0, 1, hour, minute, 0, 0);
  return localTime.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
};
export const formatDuration = (minutes) => {
  if (!Number.isFinite(Number(minutes))) return '—';
  const total = Math.max(0, Math.round(Number(minutes)));
  const hours = Math.floor(total / 60);
  const remainder = total % 60;
  if (!hours) return `${remainder} min`;
  if (!remainder) return `${hours} hr${hours === 1 ? '' : 's'}`;
  return `${hours} hr ${remainder} min`;
};
export const fmtDateLong = (dateStr) => {
  if (!isValidDateString(dateStr)) return 'Date unavailable';
  const d = new Date(dateStr + 'T12:00:00');
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
};
export const greeting = () => {
  const h = new Date().getHours();
  if (h < 5) return 'Still up?';
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  if (h < 21) return 'Good evening';
  return 'Winding down';
};

// ---------- Goals ----------
export const GOALS = {
  desk: {
    label: 'High-Focus Desk Work',
    desc: 'Long deep-work blocks, screen-heavy days',
    wake: '07:00', windDown: '22:30', activity: 1.35,
    movement: 'Desk stretch break', moveDetail: 'Neck, shoulders & wrists — 5 min',
    meals: { breakfast: '07:30', lunch: '13:00', dinner: '19:30' },
    icon: 'focus',
  },
  active: {
    label: 'Active / On-the-Go',
    desc: 'Busy, moving a lot, irregular schedule',
    wake: '06:30', windDown: '22:00', activity: 1.55,
    movement: 'Brisk walk', moveDetail: '10 min walk + daylight — 10 min',
    meals: { breakfast: '07:00', lunch: '12:30', dinner: '19:00' },
    icon: 'walk',
  },
  recovery: {
    label: 'Energy & Sleep Recovery',
    desc: 'Prioritising rest, energy and better sleep',
    wake: '07:30', windDown: '21:30', activity: 1.45,
    movement: 'Gentle mobility', moveDetail: 'Slow mobility + breathing — 8 min',
    meals: { breakfast: '08:00', lunch: '13:00', dinner: '18:30' },
    icon: 'moon',
  },
};

// ---------- Biometric calculations ----------
export function calcMetrics(p) {
  const kg = p.weightKg, cm = p.heightCm, age = p.age;
  const bmi = kg / Math.pow(cm / 100, 2);
  // Mifflin-St Jeor (sex-aware, neutral midpoint if unknown)
  const base = 10 * kg + 6.25 * cm - 5 * age;
  const bmr = p.sex === 'female' ? base - 161 : p.sex === 'male' ? base + 5 : base - 78;
  const goal = GOALS[p.goal] || GOALS.desk;
  const tdee = Math.round(bmr * goal.activity);
  const waterMl = Math.round((kg * 35) / 50) * 50; // 35 ml per kg, rounded
  const bmiCat = bmi < 18.5 ? 'Underweight' : bmi < 25 ? 'Healthy' : bmi < 30 ? 'Overweight' : 'Obese';
  return { bmi: Math.round(bmi * 10) / 10, bmiCat, bmr: Math.round(bmr), tdee, waterMl };
}

// ---------- Routine generation ----------
export function generateRoutine(p, metrics, variant = 0) {
  const g = GOALS[p.goal] || GOALS.desk;
  const shift = variant === 0 ? 0 : (variant % 2 === 0 ? 15 : -15); // re-balance nudges times
  const wake = minToTime(timeToMin(g.wake) + shift);
  const windDown = minToTime(timeToMin(g.windDown) + (variant ? -shift : 0));
  const items = [];

  items.push({ time: wake, title: 'Wake up + daylight', detail: 'Open curtains, 2 min of light', icon: 'sun', kind: 'health', dur: 5 });
  items.push({ time: g.meals.breakfast, title: 'Breakfast', detail: 'Protein-rich start — eggs, yogurt or oats', icon: 'food', kind: 'health', dur: 20 });

  // Water intervals: every ~2h across waking hours
  const startW = timeToMin(wake) + 30, endW = timeToMin(windDown) - 60;
  const slots = [];
  for (let t = startW; t <= endW; t += 120) slots.push(t);
  const perSlot = Math.round(metrics.waterMl / slots.length / 10) * 10;
  slots.forEach((t) => items.push({ time: minToTime(t), title: 'Drink water', detail: `${perSlot} ml`, icon: 'drop', kind: 'health', dur: 2 }));

  // Movement breaks are paced by lifestyle, with gentler/frequent mobility for older adults.
  const olderAdult = p.age >= 60;
  const moveDur = olderAdult ? 6 : p.goal === 'active' ? 10 : p.goal === 'recovery' ? 8 : 5;
  const moveTitle = olderAdult ? 'Gentle mobility break' : g.movement;
  const moveDetail = olderAdult ? 'Low-impact posture + balance reset — 6 min' : g.moveDetail;
  const moveInterval = olderAdult ? 90 : 120;
  for (let t = startW + 60; t <= endW - 60; t += moveInterval) {
    items.push({ time: minToTime(t), title: moveTitle, detail: moveDetail, icon: 'walk', kind: 'health', dur: moveDur });
  }

  items.push({ time: g.meals.lunch, title: 'Lunch', detail: 'Balanced plate — protein, veg, whole grains', icon: 'food', kind: 'health', dur: 30 });
  items.push({ time: g.meals.dinner, title: 'Dinner', detail: 'Lighter evening meal, finish 2h before bed', icon: 'food', kind: 'health', dur: 30 });
  items.push({ time: windDown, title: 'Wind down', detail: 'Screens off, dim lights, stretch', icon: 'moon', kind: 'health', dur: 30 });
  items.push({ time: minToTime(timeToMin(windDown) + 30), title: 'Sleep', detail: 'Aim for 7–9h of sleep', icon: 'moon', kind: 'health', dur: 480 });

  return items.sort((a, b) => timeToMin(a.time) - timeToMin(b.time));
}

export function generateWeekendRoutine(profile, metrics, variant = 0) {
  const g = GOALS[profile.goal] || GOALS.desk;
  const shift = variant ? (variant % 2 === 0 ? 15 : -15) : 0;
  const wake = minToTime(timeToMin(g.wake) + 60 + shift);
  const windDown = minToTime(timeToMin(g.windDown) + 30 - shift);
  const breakfast = minToTime(timeToMin(g.meals.breakfast) + 45 + shift);
  const lunch = minToTime(timeToMin(g.meals.lunch) + 30 + shift);
  const dinner = minToTime(timeToMin(g.meals.dinner) + 30 - shift);
  const olderAdult = profile.age >= 60;
  const items = [
    { time: wake, title: 'Slow morning + daylight', detail: 'Wake gently, open the curtains and ease into the day', icon: 'sun', kind: 'health', dur: 8 },
    { time: breakfast, title: 'Flexible breakfast', detail: 'A relaxed, nourishing start — no rush', icon: 'food', kind: 'health', dur: 30 },
    { time: minToTime(timeToMin(wake) + 75), title: 'Active recovery', detail: 'Easy mobility, light stretching and rest — no performance target', icon: 'walk', kind: 'health', dur: 10 },
    { time: minToTime(timeToMin(wake) + 120), title: 'Outdoor walk', detail: olderAdult ? 'Easy, low-impact walk in fresh air — 15 min' : 'Fresh air and an easy outdoor walk — 20 min', icon: 'walk', kind: 'health', dur: olderAdult ? 15 : 20 },
    { time: lunch, title: 'Flexible lunch', detail: 'Balanced plate, whenever your day settles', icon: 'food', kind: 'health', dur: 35 },
    { time: minToTime(timeToMin(lunch) + 150), title: 'Personal recharge', detail: 'Rest, hobbies or quiet time — 30 min', icon: 'moon', kind: 'health', dur: 30 },
    { time: dinner, title: 'Relaxed dinner', detail: 'A flexible evening meal, away from the desk', icon: 'food', kind: 'health', dur: 35 },
    { time: windDown, title: 'Gentle wind down', detail: 'Lower the lights, stretch if it feels good', icon: 'moon', kind: 'health', dur: 30 },
    { time: minToTime(timeToMin(windDown) + 30), title: 'Sleep', detail: 'Keep a comfortable 7–9 hour sleep window', icon: 'moon', kind: 'health', dur: 480 },
  ];

  const waterStart = timeToMin(wake) + 45;
  const waterEnd = timeToMin(windDown) - 60;
  const waterTimes = [];
  for (let t = waterStart; t <= waterEnd; t += 150) waterTimes.push(t);
  const perSlot = Math.max(150, Math.round((metrics?.waterMl || 2000) / Math.max(1, waterTimes.length) / 10) * 10);
  waterTimes.forEach((time) => items.push({
    time: minToTime(time), title: 'Drink water', detail: `${perSlot} ml`, icon: 'drop', kind: 'health', dur: 2,
  }));
  return items.sort((a, b) => timeToMin(a.time) - timeToMin(b.time));
}

function alignRoutineToOfficeWake(routine, profile, dateStr, officeWakeUp) {
  const wakeUp = normalizeOfficeWakeUp(officeWakeUp, profile?.weekendDays);
  if (!wakeUp.enabled || !officeWakeUpApplies(wakeUp, dateStr, profile?.weekendDays)) return routine;
  const wakeItem = routine.find((item) => /^(Wake up|Slow morning)/i.test(item.title)) || routine.find((item) => item.icon === 'sun');
  if (!wakeItem) return routine;
  const oldWake = timeToMin(wakeItem.time);
  const newWake = timeToMin(wakeUp.time);
  const delta = newWake - oldWake;
  if (!delta) return routine;
  const lunch = routine.find((item) => /^(Lunch|Flexible lunch)/i.test(item.title));
  const lunchMinute = lunch ? timeToMin(lunch.time) : oldWake + 360;
  return routine.flatMap((item) => {
    const itemMinute = timeToMin(item.time);
    if (item === wakeItem) return [{ ...item, time: wakeUp.time }];
    if (itemMinute < oldWake || itemMinute >= lunchMinute) return [item];
    const shifted = itemMinute + delta;
    const duration = Number(item.dur) || 5;
    return shifted + duration <= lunchMinute ? [{ ...item, time: minToTime(shifted) }] : [];
  }).sort((a, b) => timeToMin(a.time) - timeToMin(b.time));
}

function alignRoutineToWorkRhythm(routine, profile, dateStr, workRhythm, officeWakeUp) {
  const rhythm = normalizeWorkRhythm(workRhythm);
  if (!rhythm.enabled || isWeekendDate(dateStr, profile)) return routine;
  const analysis = analyzeOfficeAnchors(rhythm, officeWakeUp, profile?.weekendDays);
  if (!analysis.valid) return routine;
  const lateMinutes = rhythm.lateFinishAdjustments[dateStr] || 0;
  const finish = Math.min(1435, timeToMin(rhythm.workFinishTime) + lateMinutes);
  const arriveHome = finish + 5 + analysis.commuteMinutes;
  const decompressionEnd = Math.min(23 * 60 + 30, arriveHome < 1440 ? arriveHome + 20 : 23 * 60);
  const dinner = routine.find((item) => /^(Dinner|Relaxed dinner)/i.test(item.title));
  const existingDinner = dinner ? timeToMin(dinner.time) : 19 * 60;
  const dinnerMinute = Math.min(23 * 60 + 30, Math.max(existingDinner + lateMinutes, decompressionEnd));
  const windDown = routine.find((item) => /wind down/i.test(item.title));
  const existingWindDown = windDown ? timeToMin(windDown.time) : dinnerMinute + 120;
  const windDownMinute = Math.min(23 * 60 + 40, Math.max(existingWindDown + lateMinutes, dinnerMinute + 90));
  const sleep = routine.find((item) => /^Sleep$/i.test(item.title));
  const existingSleep = sleep ? timeToMin(sleep.time) : windDownMinute + 30;
  const sleepMinute = Math.min(23 * 60 + 55, Math.max(existingSleep + lateMinutes, windDownMinute + 30));
  return routine.map((item) => {
    if (item === dinner) return { ...item, time: minToTime(dinnerMinute) };
    if (item === windDown) return { ...item, time: minToTime(windDownMinute) };
    if (item === sleep) return { ...item, time: minToTime(sleepMinute) };
    return item;
  }).sort((a, b) => timeToMin(a.time) - timeToMin(b.time));
}

function trimOfficeDayRoutine(routine, profile, dateStr, workRhythm, officeWakeUp) {
  const rhythm = normalizeWorkRhythm(workRhythm);
  if (!rhythm.enabled || isWeekendDate(dateStr, profile)) return routine;
  const analysis = analyzeOfficeAnchors(rhythm, officeWakeUp, profile?.weekendDays);
  const lateMinutes = rhythm.lateFinishAdjustments[dateStr] || 0;
  const leaveSoon = Math.max(0, timeToMin(rhythm.leaveTime) - rhythm.departureBuffer);
  const finish = Math.min(1435, timeToMin(rhythm.workFinishTime) + lateMinutes);
  const homeAfter = Math.min(1439, finish + (analysis.commuteMinutes ?? 0) + 5);
  return routine.filter((item) => {
    const start = timeToMin(item.time);
    const end = start + Math.max(1, Number(item.dur) || 5);
    return end <= leaveSoon || start >= homeAfter;
  });
}

function officeBlock(time, dur, title, detail, icon, extra = {}) {
  return {
    time: minToTime(time), dur, title, detail, icon, kind: 'task', category: 'Work',
    reminder: 'none', taskRingtone: 'default', generatedType: 'office', fixedTime: true, ...extra,
  };
}

function officeDayBlocks(profile, dateStr, workRhythm, officeWakeUp) {
  const rhythm = normalizeWorkRhythm(workRhythm);
  if (!rhythm.enabled || isWeekendDate(dateStr, profile)) return [];
  const leave = timeToMin(rhythm.leaveTime);
  const start = timeToMin(rhythm.officeStartTime);
  const lateMinutes = rhythm.lateFinishAdjustments[dateStr] || 0;
  const finish = Math.min(1435, timeToMin(rhythm.workFinishTime) + lateMinutes);
  const analysis = analyzeOfficeAnchors(rhythm, officeWakeUp, profile?.weekendDays);
  const checklist = rhythm.checklistEnabled ? rhythm.checklistItems : [];
  const checklistText = checklist.length ? `Checklist: ${checklist.join(' · ')}` : 'Gather what you need and head out calmly.';
  const items = [];
  const leavingSoon = Math.max(0, leave - rhythm.departureBuffer);
  const prepStart = Math.max(0, leavingSoon - 20);
  if (leavingSoon - prepStart >= 5) {
    items.push(officeBlock(prepStart, Math.min(15, leavingSoon - prepStart), 'Get ready for the office', 'Dress, pack lunch and set up for an unhurried departure', 'sun', { category: 'Personal' }));
  }
  if (leave - leavingSoon > 0) {
    items.push(officeBlock(leavingSoon, leave - leavingSoon, `Leaving Soon · ${rhythm.departureBuffer} min buffer`, checklistText, 'briefcase', {
      reminder: 'at', taskRingtone: rhythm.anchorRingtones.leave, anchorKey: 'leave',
    }));
  }
  if (leave < 1440) {
    const commuteText = analysis.commuteMinutes === null
      ? 'Departure anchor · commute estimate needs valid leave and office-start times'
      : `Start your commute · ${formatDuration(analysis.commuteMinutes)} estimated one way`;
    items.push(officeBlock(leave, 5, 'Leave for Office', commuteText, 'briefcase', {
      reminder: 'at', taskRingtone: rhythm.anchorRingtones.leave, anchorKey: 'leave',
    }));
  }

  if (start < 1440) {
    items.push(officeBlock(start, 10, 'Office Start · set priorities', 'Choose the day’s first focus and settle in', 'focus', {
      reminder: 'at', taskRingtone: rhythm.anchorRingtones.officeStart, anchorKey: 'officeStart',
    }));
  }

  const wrapStart = finish - 20;
  const validWorkWindow = start < finish;
  const addFocusBlocks = (windowStart, windowEnd, label) => {
    let cursor = windowStart;
    let count = 1;
    while (windowEnd - cursor >= 40 && count <= 4) {
      const remaining = windowEnd - cursor;
      const duration = Math.min(90, remaining - (rhythm.focusBreaksEnabled && remaining > 100 ? 10 : 0));
      if (duration < 40) break;
      items.push(officeBlock(cursor, duration, `${label} focus block ${count}`, 'Protected work time · take the next clear priority', 'focus'));
      cursor += duration;
      count += 1;
      if (rhythm.focusBreaksEnabled && windowEnd - cursor >= 40) {
        items.push(officeBlock(cursor, 10, 'Screen + movement break', 'Step away, stretch and reset your eyes', 'walk', { category: 'Health' }));
        cursor += 10;
      }
    }
  };

  if (validWorkWindow && finish - start >= 50) {
    let lunchStart = null;
    if (finish - start >= 180) {
      const span = finish - start;
      const offset = span >= 360 ? 240 : Math.round((span - 30) / 60) * 30;
      lunchStart = Math.max(start + 45, Math.min(wrapStart - 30, start + offset));
      if (lunchStart + 30 > wrapStart) lunchStart = null;
    }
    if (lunchStart !== null) {
      addFocusBlocks(start + 15, lunchStart, 'Morning');
      items.push(officeBlock(lunchStart, 30, 'Lunch break', 'Step away from the desk for a balanced meal', 'food', { category: 'Health' }));
      addFocusBlocks(lunchStart + 30, wrapStart, 'Afternoon');
    } else {
      addFocusBlocks(start + 15, wrapStart, 'Focus');
    }
  }

  if (validWorkWindow && wrapStart >= start + 10) {
    items.push(officeBlock(wrapStart, finish - wrapStart, 'Workday wrap-up', 'Capture loose ends and choose tomorrow’s first step', 'cal'));
  }
  if (finish < 1440) {
    items.push(officeBlock(finish, 5, 'Work Finish', 'Close the workday and transition into recovery', 'moon', {
      reminder: 'at', taskRingtone: rhythm.anchorRingtones.workFinish, anchorKey: 'workFinish',
    }));
  }
  const homeTime = finish + (analysis.commuteMinutes ?? 0) + 5;
  if (homeTime < 1440) {
    items.push(officeBlock(homeTime, 20, 'Post-work recovery', 'Put work away, hydrate and take a short reset before the evening', 'moon', { category: 'Health' }));
  }
  return items.sort((a, b) => timeToMin(a.time) - timeToMin(b.time));
}

export function generateRoutineForDate(profile, metrics, dateStr, variant = 0, workdayRoutine = null, officeWakeUp = null, workRhythm = null) {
  if (!profile || !metrics || !isValidDateString(dateStr)) return [];
  const savedRoutine = Array.isArray(workdayRoutine)
    ? workdayRoutine.filter((item) => item && typeof item === 'object' && isValidTimeString(item.time))
    : [];
  const routine = isWeekendDate(dateStr, profile)
    ? generateWeekendRoutine(profile, metrics, variant)
    : savedRoutine.length
      ? savedRoutine
      : generateRoutine(profile, metrics, variant);
  const wakeAligned = alignRoutineToOfficeWake(routine, profile, dateStr, officeWakeUp);
  const workAligned = alignRoutineToWorkRhythm(wakeAligned, profile, dateStr, workRhythm, officeWakeUp);
  return trimOfficeDayRoutine(workAligned, profile, dateStr, workRhythm, officeWakeUp);
}

export function monthDateStrings(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) return [];
  const [year, monthNumber] = month.split('-').map(Number);
  const count = new Date(year, monthNumber, 0, 12).getDate();
  return Array.from({ length: count }, (_, index) => `${year}-${pad(monthNumber)}-${pad(index + 1)}`);
}

export function summarizeMonthSchedule(tasks, month, profile, workRhythm = null) {
  const dates = monthDateStrings(month);
  const workdays = dates.filter((date) => !isWeekendDate(date, profile)).length;
  const offDays = dates.length - workdays;
  const rhythm = normalizeWorkRhythm(workRhythm);
  const analysis = analyzeOfficeAnchors(rhythm, null, profile?.weekendDays);
  const commuteOneWayMinutes = rhythm.enabled ? analysis.commuteMinutes : null;
  const commuteMinutes = commuteOneWayMinutes === null ? null : commuteOneWayMinutes * 2 * workdays;
  const prefix = `${month}-`;
  const monthTasks = (Array.isArray(tasks) ? tasks : []).filter((task) => task && typeof task === 'object'
    && isValidDateString(task.date) && task.date.startsWith(prefix));
  return {
    workdays, offDays, commuteOneWayMinutes, commuteMinutes,
    scheduledBlockCount: monthTasks.length,
  };
}

export function hasGeneratedMonth(tasks, month) {
  return (Array.isArray(tasks) ? tasks : []).some((task) => task && task.generatedBy === 'auto-month' && task.generatedMonth === month);
}

export function clearGeneratedMonth(tasks, month) {
  return (Array.isArray(tasks) ? tasks : []).filter((task) => !task || !(task.generatedBy === 'auto-month' && task.generatedMonth === month));
}

const taskInterval = (task) => {
  if (!isValidTimeString(task?.start)) return null;
  const start = timeToMin(task.start);
  // Start-only user items reserve a modest 30-minute planning slot during
  // auto-generation. This collision window is internal and is never persisted.
  return { start, blockEnd: Math.min(1440, start + 30) };
};

const intervalOverlaps = (start, blockEnd, busy) => {
  const visibleEnd = Math.min(1440, blockEnd);
  return busy.some((interval) => start < interval.blockEnd && visibleEnd > interval.start);
};

const titleKey = (value) => String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const eventPriority = (item) => {
  if (/wake|breakfast|lunch|dinner|wind down|sleep|slow morning|flexible|relaxed dinner/i.test(item.title)) return 0;
  if (/water/i.test(item.title)) return 3;
  return 1;
};

function nearbyFreeSlot(preferred, duration, busy, maxShift = 90) {
  for (let offset = 0; offset <= maxShift; offset += 5) {
    const candidates = offset === 0 ? [preferred] : [preferred + offset, preferred - offset];
    for (const start of candidates) {
      if (start < 0 || start >= 1440) continue;
      if (!intervalOverlaps(start, start + duration, busy)) return start;
    }
  }
  return null;
}

function firstFreeSlot(windowStart, windowEnd, duration, busy) {
  for (let start = Math.ceil(windowStart / 5) * 5; start + duration <= windowEnd; start += 5) {
    if (!intervalOverlaps(start, start + duration, busy)) return start;
  }
  return null;
}

function makeMonthTask(month, date, id, item, start, generatedSource = undefined) {
  return {
    id, title: item.title, detail: item.detail || '', icon: item.icon || (item.kind === 'health' ? 'heart' : 'focus'),
    kind: item.kind || 'task', date, start: minToTime(start),
    priority: item.priority || 'normal', reminder: item.reminder || (item.kind === 'task' ? '10' : 'none'),
    category: item.category || (item.kind === 'health' ? 'Health routine' : 'Planned task'),
    taskRingtone: item.taskRingtone || 'default', done: false, createdAt: Date.now(),
    generatedBy: 'auto-month', generatedMonth: month,
    ...(generatedSource ? { generatedSource } : {}),
  };
}

function preserveGeneratedCompletions(fresh, previous) {
  const used = new Set();
  return fresh.map((task) => {
    let match = -1;
    let best = Infinity;
    previous.forEach((old, index) => {
      if (used.has(index) || !old.done || old.date !== task.date || old.kind !== task.kind || titleKey(old.title) !== titleKey(task.title)) return;
      const delta = Math.abs(timeToMin(old.start) - timeToMin(task.start));
      if (delta < best) { best = delta; match = index; }
    });
    if (match < 0 || best > 240) return task;
    used.add(match);
    return { ...task, done: true };
  });
}

function isWeekendResetDate(date, profile) {
  const days = normalizeWeekendDays(profile?.weekendDays);
  if (!days.length) return false;
  const resetDay = days.includes(6) ? 6 : days.includes(0) ? 0 : days[days.length - 1];
  return new Date(`${date}T12:00:00`).getDay() === resetDay;
}

function isEndOfWorkweek(date, profile) {
  if (isWeekendDate(date, profile) || !isWeekendDate(addDays(date, 1), profile)) return false;
  const weekday = new Date(`${date}T12:00:00`).getDay();
  const monday = addDays(date, -((weekday + 6) % 7));
  return !Array.from({ length: 7 }, (_, index) => addDays(monday, index))
    .some((candidate) => candidate < date && isWeekendDate(candidate, profile));
}

/**
 * Build a complete month without touching user-created tasks. Generated records carry
 * an explicit month marker so they can be replaced or cleared independently.
 */
export function generateMonthSchedule(tasks, profile, metrics, routine, month, officeWakeUp = null, workRhythm = null) {
  const dates = monthDateStrings(month);
  const existingTasks = (Array.isArray(tasks) ? tasks : [])
    .filter((task) => task && typeof task === 'object' && !Array.isArray(task))
    .map(stripTaskEnd);
  if (!dates.length || !profile) return existingTasks;
  const dateSet = new Set(dates);
  const isLegacyRoutine = (task) => task?.kind === 'health' && isValidDateString(task.date) && task.id?.startsWith(`h-${task.date}-`);
  const replaced = existingTasks.filter((task) => (
    task.generatedBy === 'auto-month' && task.generatedMonth === month
  ) || (dateSet.has(task.date) && isLegacyRoutine(task)));
  const sourceRoutineDates = new Set(replaced
    .filter((task) => task.generatedSource === 'routine' || isLegacyRoutine(task))
    .map((task) => task.date));
  const customTasks = existingTasks.filter((task) => !replaced.includes(task));
  const generated = [];

  dates.forEach((date) => {
    const goal = GOALS[profile.goal] || GOALS.desk;
    const scheduledWake = officeWakeUpApplies(officeWakeUp, date, profile.weekendDays)
      ? normalizeOfficeWakeUp(officeWakeUp, profile.weekendDays).time
      : goal.wake;
    const wakeMinute = timeToMin(scheduledWake);
    const dateCustom = customTasks.filter((task) => task.date === date);
    const dateBusy = dateCustom.map(taskInterval).filter(Boolean);
    const duplicateTitle = (title) => dateCustom.some((task) => titleKey(task.title) === titleKey(title));
    const weekend = isWeekendDate(date, profile);
    const routineItems = [...generateRoutineForDate(profile, metrics, date, 0, routine, officeWakeUp, workRhythm)];
    if (weekend) {
      routineItems.push({
        time: '11:00', title: 'Light errands & personal tasks',
        detail: 'A flexible window for errands, hobbies or anything you have been putting off',
        icon: 'sparkles', kind: 'task', category: 'Personal', dur: 45,
        reminder: 'none', generatedType: 'offday',
      });
    } else {
      routineItems.push(...officeDayBlocks(profile, date, workRhythm, officeWakeUp));
    }
    const sourceMarker = sourceRoutineDates.has(date) ? 'routine' : undefined;
    const occupied = [...dateBusy];
    let healthIndex = 0;

    routineItems.slice().sort((a, b) => Number(Boolean(b.fixedTime)) - Number(Boolean(a.fixedTime))
      || timeToMin(a.time) - timeToMin(b.time)
      || eventPriority(a) - eventPriority(b)).forEach((item) => {
      if (duplicateTitle(item.title)) return;
      const duration = Math.max(1, Number(item.dur) || 5);
      const preferred = timeToMin(item.time);
      const flexibleMeal = /flexible|relaxed dinner/i.test(item.title);
      const maxShift = /sleep/i.test(item.title) ? 45 : flexibleMeal ? 120 : /water/i.test(item.title) ? 45 : 90;
      const start = item.fixedTime
        ? (intervalOverlaps(preferred, preferred + duration, occupied) ? null : preferred)
        : nearbyFreeSlot(preferred, duration, occupied, maxShift);
      if (start === null) return;
      const id = `gm-${date}-${item.generatedType === 'office' ? 'office' : item.generatedType === 'offday' ? 'offday' : 'health'}-${healthIndex++}`;
      const generatedSource = item.generatedType === 'office' || item.generatedType === 'offday' ? undefined : sourceMarker;
      const task = makeMonthTask(month, date, id, item, start, generatedSource);
      task.generatedType = item.generatedType || 'routine';
      generated.push(task);
      occupied.push({ start, blockEnd: Math.min(1440, start + duration) });
    });

    const placeEvent = (id, item, preferred, duration, minShift = 120) => {
      if (duplicateTitle(item.title)) return null;
      const start = nearbyFreeSlot(preferred, duration, occupied, minShift);
      if (start === null) return null;
      const task = makeMonthTask(month, date, id, item, start);
      generated.push(task);
      occupied.push({ start, blockEnd: Math.min(1440, start + duration) });
      return task;
    };

    const dayNumber = Number(date.slice(-2));
    if (dayNumber === 1 || dayNumber === 15) {
      placeEvent(`gm-${date}-health-check-in`, {
        title: 'Health + weight check-in', detail: 'Log your weight, refresh your health baseline and note how you feel',
        icon: 'heart', kind: 'health',
      }, Math.max(7 * 60, wakeMinute + 30), 10, 180);
    }

    if (!weekend) {
      if (!normalizeWorkRhythm(workRhythm).enabled) {
        const lunch = timeToMin(goal.meals.lunch);
        const morningStart = Math.max(8 * 60 + 30, wakeMinute + 120);
        const morningSlot = firstFreeSlot(morningStart, lunch - 5, 50, occupied);
        const focusDetail = profile.goal === 'recovery'
          ? 'Gentle priority block · 50 min'
          : profile.goal === 'active'
            ? 'Protected priority work · 50 min'
            : 'Protected deep work · 50 min';
        if (morningSlot !== null && !duplicateTitle('Focused work block')) {
          const task = makeMonthTask(month, date, `gm-${date}-focus-am`, {
            title: 'Focused work block', detail: focusDetail, icon: 'focus', kind: 'task',
          }, morningSlot, 50);
          generated.push(task); occupied.push({ start: morningSlot, blockEnd: morningSlot + 50 });
        }
        const afternoonStart = lunch + 35;
        const afternoonSlot = firstFreeSlot(afternoonStart, 17 * 60 + 30, 50, occupied);
        if (afternoonSlot !== null && !duplicateTitle('Focused work block')) {
          const task = makeMonthTask(month, date, `gm-${date}-focus-pm`, {
            title: 'Focused work block', detail: focusDetail, icon: 'focus', kind: 'task',
          }, afternoonSlot, 50);
          generated.push(task); occupied.push({ start: afternoonSlot, blockEnd: afternoonSlot + 50 });
        }
      }

      if (isEndOfWorkweek(date, profile)) {
        placeEvent(`gm-${date}-weekly-review`, {
          title: 'Weekly review & planning', detail: 'Close the week, capture loose ends and choose next week’s priorities',
          icon: 'cal', kind: 'task',
        }, 17 * 60, 30, 150);
      }
    }

    if (weekend && isWeekendResetDate(date, profile)) {
      placeEvent(`gm-${date}-weekend-reset`, {
        title: 'Weekend reset', detail: 'A light reset for your space, plans and energy — keep it easy',
        icon: 'sparkles', kind: 'task',
      }, 17 * 60, 30, 150);
    }
  });

  const completed = preserveGeneratedCompletions(generated, replaced);
  return [...customTasks, ...completed];
}

// Materialise health routine items as concrete tasks for a date
export function materializeHealth(tasks, dateStr, routine) {
  const existingTasks = (Array.isArray(tasks) ? tasks : [])
    .filter((task) => task && typeof task === 'object' && !Array.isArray(task))
    .map(stripTaskEnd);
  if (!isValidDateString(dateStr) || !Array.isArray(routine)) return existingTasks;
  const existing = new Set(existingTasks.map((task) => task.id));
  const fresh = [];
  routine.forEach((item, index) => {
    if (!item || !isValidTimeString(item.time)) return;
    const id = `h-${dateStr}-${item.time}-${index}`;
    if (!existing.has(id)) {
      fresh.push({
        id, title: item.title || 'Health routine', detail: item.detail || '', icon: item.icon || 'heart', kind: 'health',
        date: dateStr, start: item.time,
        priority: 'medium', reminder: 'none', done: false, createdAt: Date.now(),
      });
    }
  });
  return fresh.length ? [...existingTasks, ...fresh] : existingTasks;
}

// ---------- Natural-language quick entry ----------
// Handles examples like “Call client tomorrow at 3pm”, “Lunch Friday 12:30” and “Gym in 2 hours”.
export function parseQuickEntry(raw, now = new Date()) {
  const current = now instanceof Date ? new Date(now.getTime()) : new Date(now);
  if (!Number.isFinite(current.getTime())) return { title: String(raw || '').trim() || 'New task', ...nextTaskStart() };
  let text = String(raw || '').trim();
  const lower = text.toLowerCase();
  let date = toDateStr(current);
  let start = null;

  // Relative dates: check the longer phrase before the word “tomorrow”.
  if (/\bday after tomorrow\b/.test(lower)) {
    date = addDays(toDateStr(current), 2);
    text = text.replace(/\bday after tomorrow\b/i, '');
  } else if (/\btomorrow\b/.test(lower)) {
    date = addDays(toDateStr(current), 1);
    text = text.replace(/\btomorrow\b/i, '');
  }
  const inDays = text.match(/\bin (\d+)\s*days?\b/i);
  if (inDays) {
    date = addDays(toDateStr(current), parseInt(inDays[1], 10));
    text = text.replace(inDays[0], '');
  }

  // Named weekdays resolve to the next occurrence (never silently to today).
  const days = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  for (let i = 0; i < days.length; i++) {
    const re = new RegExp(`\\b(?:next\\s+)?${days[i]}\\b`, 'i');
    const match = text.match(re);
    if (!match) continue;
    let diff = (i - current.getDay() + 7) % 7;
    if (diff === 0 || /^next\s/i.test(match[0])) diff += 7;
    date = addDays(toDateStr(current), diff);
    text = text.replace(re, '');
    break;
  }

  // Relative time (“in 2 hours”, “in 20 minutes”).
  const relative = text.match(/\bin (\d+)\s*(hours?|hrs?|minutes?|mins?)\b/i);
  if (relative) {
    const amount = parseInt(relative[1], 10);
    const minutes = /^h/i.test(relative[2]) ? amount * 60 : amount;
    const target = new Date(current.getTime() + minutes * 60000);
    date = toDateStr(target);
    start = `${pad(target.getHours())}:${pad(target.getMinutes())}`;
    text = text.replace(relative[0], '');
  }

  const convertTime = (hour, minute, meridiem) => {
    let hours = parseInt(hour, 10);
    const minutes = parseInt(minute || '0', 10);
    const suffix = String(meridiem || '').toLowerCase();
    if (suffix === 'pm' && hours < 12) hours += 12;
    if (suffix === 'am' && hours === 12) hours = 0;
    if (!suffix && hours < 8) hours += 12; // “at 3” is more likely 3pm than 3am for a task.
    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
    return `${pad(hours)}:${pad(minutes)}`;
  };

  // A written range contributes only its first time; FlowDay schedules starts only.
  const rangeRe = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\s*(?:-|to)\s*(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i;
  const range = text.match(rangeRe);
  if (range) {
    const meridiem = (range[3] || range[6] || '').toLowerCase();
    start = start || convertTime(range[1], range[2], meridiem);
    text = text.replace(rangeRe, ' ');
  }

  // Explicit start time: 3pm, 3:30 pm, 15:00, or “at 9”.
  if (!start) {
    const timeRe = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i;
    const match = text.match(timeRe);
    if (match) {
      start = convertTime(match[1], match[2], match[3]);
      text = text.replace(timeRe, ' ');
    }
  }

  text = text.replace(/\b(today|at)\b/gi, '').replace(/[,]/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (!start) {
    const suggestion = nextTaskStart(current);
    start = suggestion.start;
    if (date === toDateStr(current)) date = suggestion.date;
  }
  return { title: text || 'New task', date, start };
}

// ---------- Demo seed ----------
export function seedDemo() {
  const profile = { age: 29, sex: 'male', heightCm: 178, weightKg: 74, goal: 'desk', weekendDays: [...DEFAULT_WEEKEND_DAYS], onboarded: true };
  const metrics = calcMetrics(profile);
  const routine = generateRoutine(profile, metrics);
  const t = todayStr(), tm = addDays(t, 1);
  const mk = (id, title, date, start, priority = 'normal', detail = '') => ({
    id, title, date, start, priority, reminder: '10', done: false, kind: 'task', detail, createdAt: Date.now(),
  });
  let tasks = [
    mk('d1', 'Team standup', t, '09:30', 'normal', 'Zoom — sprint board'),
    mk('d2', 'Deep work: Q3 report', t, '10:00', 'high', 'Draft sections 2–3'),
    mk('d3', 'Client call — Acme Corp', t, '15:00', 'high', 'Renewal discussion'),
    mk('d4', 'Inbox zero + admin', t, '16:30'),
    mk('d5', 'Evening walk', t, '18:30', 'normal', '30 min, no phone'),
    mk('d6', 'Read 20 pages', t, '21:00'),
    mk('d7', 'Prepare tomorrow’s priorities', tm, '08:00'),
    mk('d8', 'Dentist appointment', tm, '11:00', 'high'),
    mk('d9', 'Design review with product', tm, '14:00'),
    mk('d10', 'Gym — upper body', tm, '18:00'),
  ];
  tasks = materializeHealth(tasks, t, generateRoutineForDate(profile, metrics, t, 0, routine));
  tasks = materializeHealth(tasks, tm, generateRoutineForDate(profile, metrics, tm, 0, routine));
  return {
    profile, metrics, routine, tasks,
    streak: { count: 6, lastDate: addDays(t, -1) },
    settings: { demo: true, notifications: false },
  };
}

export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
