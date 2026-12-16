import { useEffect, useMemo, useState } from 'react';
import Icon from './icons.jsx';
import { BUILT_IN_RINGTONES, DEFAULT_TASK_RINGTONE, DEVICE_AUDIO_ID } from '../lib/alertAudio.js';
import { fmtDateLong, formatDuration, generateRoutineForDate, isValidDateString, isValidTimeString, isWeekendDate, localDateTimeFromParts, monthDateStrings, nextTaskStart, normalizePriority, pad, summarizeMonthSchedule, todayStr } from '../lib/engine.js';

const monthLabel = (date) => new Date(date + 'T12:00:00').toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

export function CalendarSheet({ selectedDate, tasks, profile, metrics, routine, officeWakeUp, workRhythm, onSelect, onClose, onGenerateMonth, onClearMonth }) {
  const safeSelectedDate = isValidDateString(selectedDate) ? selectedDate : todayStr();
  const safeTasks = useMemo(() => Array.isArray(tasks) ? tasks.filter((task) => task && typeof task === 'object' && !Array.isArray(task)) : [], [tasks]);
  const [month, setMonth] = useState(() => `${safeSelectedDate.slice(0, 7)}-01`);
  const year = Number(month.slice(0, 4));
  const mon = Number(month.slice(5, 7)) - 1;
  const first = new Date(year, mon, 1, 12);
  const gridStart = new Date(year, mon, 1 - ((first.getDay() + 6) % 7), 12);
  const dates = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(gridStart);
    d.setDate(gridStart.getDate() + i);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  });
  const prevMonth = () => {
    const d = new Date(year, mon - 1, 1, 12);
    setMonth(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`);
  };
  const nextMonth = () => {
    const d = new Date(year, mon + 1, 1, 12);
    setMonth(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-01`);
  };
  const today = todayStr();
  const monthKey = month.slice(0, 7);
  const counts = useMemo(() => {
    const totals = {};
    const healthTotals = {};
    safeTasks.forEach((task) => {
      if (!isValidDateString(task.date)) return;
      totals[task.date] = (totals[task.date] || 0) + 1;
      if (task.kind === 'health') healthTotals[task.date] = (healthTotals[task.date] || 0) + 1;
    });
    if (profile?.onboarded && metrics && Array.isArray(routine) && routine.length) {
      monthDateStrings(monthKey).forEach((date) => {
        let expectedHealth = 0;
        try {
          expectedHealth = generateRoutineForDate(profile, metrics, date, 0, routine, officeWakeUp, workRhythm)
            .filter((item) => item?.kind === 'health').length;
        } catch { /* malformed saved routine data should never blank the calendar */ }
        totals[date] = (totals[date] || 0) + Math.max(0, expectedHealth - (healthTotals[date] || 0));
      });
    }
    return totals;
  }, [safeTasks, monthKey, profile, metrics, routine, officeWakeUp, workRhythm]);
  const monthGenerated = safeTasks.some((task) => task.generatedBy === 'auto-month' && task.generatedMonth === monthKey);
  const summary = useMemo(() => summarizeMonthSchedule(safeTasks, monthKey, profile, workRhythm), [safeTasks, monthKey, profile, workRhythm]);

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} style={{ maxHeight: '82dvh' }}>
        <div className="sheet-grab" />
        <div className="sheet-head">
          <div>
            <span className="tiny muted">YOUR SCHEDULE</span>
            <h2 style={{ marginTop: 3 }}>{monthLabel(month)}</h2>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="icon-btn" aria-label="Previous month" onClick={prevMonth}><Icon name="chevL" size={18} /></button>
            <button className="icon-btn" aria-label="Next month" onClick={nextMonth}><Icon name="chevR" size={18} /></button>
            <button className="icon-btn" aria-label="Close calendar" onClick={onClose}><Icon name="x" size={18} /></button>
          </div>
        </div>
        <div className="calendar-month-actions">
          <button className="btn btn-primary month-generate-btn" onClick={() => onGenerateMonth(monthKey)}>
            <Icon name="sparkles" size={15} /> {monthGenerated ? 'Regenerate Month' : 'Auto-Generate Month'}
          </button>
          {monthGenerated && <button className="month-clear-btn" onClick={() => onClearMonth(monthKey)}><Icon name="trash" size={14} /> Clear Month</button>}
          <p className="calendar-action-note">Personalized routines for every date. Your custom events stay untouched.</p>
        </div>
        <div className="calendar-month-summary glass-soft" aria-label="Monthly work and schedule totals">
          <div><b>{summary.workdays}</b><small>workdays</small></div>
          <div><b>{summary.offDays}</b><small>off-days</small></div>
          <div><b>{summary.commuteMinutes === null ? '—' : formatDuration(summary.commuteMinutes)}</b><small>commute · RT est.</small></div>
          <div><b>{summary.scheduledBlockCount}</b><small>scheduled blocks</small></div>
        </div>
        <div className="cal-grid">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span className="cal-dow" key={`${d}${i}`}>{d}</span>)}
          {dates.map((date) => {
            const d = new Date(date + 'T12:00:00');
            const isMonth = d.getMonth() === mon;
            const has = counts[date] > 0;
            const weekend = isWeekendDate(date, profile);
            return (
              <button key={date} className={`cal-day ${!isMonth ? 'other' : ''} ${date === today ? 'today' : ''} ${date === safeSelectedDate ? 'selected' : ''}`} onClick={() => { onSelect(date); onClose(); }}>
                <span className="cal-day-number">{d.getDate()}</span>
                {has && <span className={`cdot ${weekend ? 'ring' : 'solid'}`} />}
              </button>
            );
          })}
        </div>
        <div className="glass-soft" style={{ padding: 14, marginTop: 18, display: 'flex', alignItems: 'center', gap: 12 }}>
          <Icon name="cal" size={18} />
          <div>
            <div className="calendar-selected-line"><p style={{ fontWeight: 700, fontSize: 13 }}>{fmtDateLong(safeSelectedDate)}</p>{isWeekendDate(safeSelectedDate, profile) && <span className="weekend-badge">OFF DAY</span>}</div>
            <p className="small muted" style={{ marginTop: 2 }}>{counts[safeSelectedDate] || 0} scheduled items</p>
          </div>
        </div>
      </div>
    </div>
  );
}

export function TaskFormSheet({ initial, prefill, date, settings, onClose, onSave, onDelete, onSnooze }) {
  const isEdit = !!initial;
  const nextSlot = nextTaskStart();
  const requestedDate = [initial?.date, prefill?.date, date].find(isValidDateString);
  const requestedStart = [initial?.start, prefill?.start].find(isValidTimeString);
  const baseDate = requestedDate || nextSlot.date;
  const initialDate = !isEdit && !requestedStart && baseDate === todayStr() && nextSlot.date !== baseDate
    ? nextSlot.date
    : baseDate;
  const initialStart = requestedStart || nextSlot.start;
  const [title, setTitle] = useState(initial?.title || prefill?.title || '');
  const [detail, setDetail] = useState(initial?.detail || prefill?.detail || '');
  const [taskDate, setTaskDate] = useState(initialDate);
  const [start, setStart] = useState(initialStart);
  const [formNow, setFormNow] = useState(() => new Date());
  const [priority, setPriority] = useState(normalizePriority(initial?.priority || prefill?.priority || 'medium'));
  const [category, setCategory] = useState(initial?.category || prefill?.category || (initial?.kind === 'health' ? 'Health' : 'Personal'));
  const [taskRingtone, setTaskRingtone] = useState(initial?.taskRingtone || 'default');
  const [error, setError] = useState('');
  const defaultToneId = settings?.taskRingtone || DEFAULT_TASK_RINGTONE;
  const defaultToneLabel = defaultToneId === DEVICE_AUDIO_ID
    ? `My audio · ${settings?.customAudio?.name || 'selected file'}`
    : BUILT_IN_RINGTONES.find((tone) => tone.id === defaultToneId)?.label || 'Soft Glass Chime';
  const taskToneOptions = [
    { value: 'default', label: `Default · ${defaultToneLabel}` },
    ...BUILT_IN_RINGTONES.map((tone) => ({ value: tone.id, label: tone.label })),
    ...(settings?.customAudio?.id === DEVICE_AUDIO_ID ? [{ value: DEVICE_AUDIO_ID, label: `My audio · ${settings.customAudio.name}` }] : []),
  ];

  useEffect(() => {
    const refreshClock = () => setFormNow(new Date());
    const timer = window.setInterval(refreshClock, 15_000);
    window.addEventListener('focus', refreshClock);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', refreshClock);
    };
  }, []);

  const inputTimeMin = taskDate === todayStr() ? `${pad(formNow.getHours())}:${pad(formNow.getMinutes())}` : undefined;
  const clearError = () => setError('');

  const submit = (e) => {
    e.preventDefault();
    if (!title.trim()) { setError('Add a name for this task.'); return; }
    const scheduledStart = localDateTimeFromParts(taskDate, start);
    if (!scheduledStart) {
      setError('Choose a valid date and local start time for this device.');
      return;
    }
    if (scheduledStart.getTime() <= Date.now()) {
      setError('Choose a future start time using your device’s local date and clock.');
      return;
    }
    onSave({
      title: title.trim(), detail: detail.trim(), date: taskDate, start, priority,
      category, taskRingtone: taskToneOptions.some((option) => option.value === taskRingtone) ? taskRingtone : 'default',
      kind: initial?.kind || 'task', icon: initial?.icon,
    });
  };

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="sheet-grab" />
        <div className="sheet-head">
          <div><span className="tiny muted">{isEdit ? 'EDIT ITEM' : 'NEW ITEM'}</span><h2 style={{ marginTop: 3 }}>{isEdit ? 'Make it yours.' : 'Plan a moment.'}</h2></div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="field">
          <label>What needs doing?</label>
          <input className="input" autoFocus={!initial} value={title} onChange={(e) => { setTitle(e.target.value); setError(''); }} placeholder="e.g. Review the project brief" maxLength={90} />
        </div>
        <div className="field">
          <label>Notes <span style={{ textTransform: 'none', letterSpacing: 0 }}>(optional)</span></label>
          <input className="input" value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="Add a little context" maxLength={130} />
        </div>
        <div className="field">
          <label>Local date</label>
          <input className="input" type="date" min={todayStr()} value={taskDate} onChange={(e) => { setTaskDate(e.target.value); clearError(); }} />
        </div>
        <div className="field">
          <label>Start time · device local</label>
          <input className="input" type="time" step="60" min={inputTimeMin} value={start} onChange={(e) => { setStart(e.target.value); clearError(); }} />
          <p className="field-hint">FlowDay uses one scheduled start time. Unfinished items move to Missed Items 10 minutes after start.</p>
        </div>
        {error && <p className="field-error" role="alert">⚠ {error}</p>}
        <div className="field">
          <label>Category</label>
          <select className="input" value={category} onChange={(event) => setCategory(event.target.value)}>
            {['Personal', 'Work', 'Health', 'Family', 'Routine', 'Optional', 'Other'].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </div>
        <div className="field">
          <label>Priority</label>
          <div className="chip-row">
            {[["low", "Low"], ["medium", "Medium"], ["high", "High"]].map(([key, label]) => <button type="button" key={key} className={`chip ${priority === key ? 'active' : ''}`} onClick={() => setPriority(key)}>{label}</button>)}
          </div>
        </div>
        <div className="field">
          <label><Icon name="bell" size={13} /> Priority alerts</label>
          <p className="field-hint">Low stays silent · Medium alerts once at start · High rings for up to 5 minutes with a Stop action.</p>
        </div>
        <div className="field">
          <label><Icon name="music" size={13} /> Task ringtone</label>
          <select className="input" value={taskToneOptions.some((option) => option.value === taskRingtone) ? taskRingtone : 'default'} onChange={(event) => setTaskRingtone(event.target.value)}>
            {taskToneOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
          <p className="field-hint">Use Default to follow your scheduled-task ringtone in Settings.</p>
        </div>
        {isEdit && onSnooze && <div className="glass-soft" style={{ padding: 14, marginBottom: 16 }}>
          <p className="tiny muted" style={{ marginBottom: 10 }}>NEED A LITTLE MORE TIME?</p>
          <div className="chip-row">
            {[15, 30].map((n) => <button type="button" className="chip" key={n} onClick={() => onSnooze(initial.id, n)}><Icon name="clock" size={14} /> Snooze {n} min</button>)}
          </div>
        </div>}
        <div style={{ display: 'flex', gap: 10 }}>
          {isEdit && onDelete && <button type="button" className="icon-btn" aria-label="Delete task" onClick={() => onDelete(initial.id)} style={{ width: 52, height: 52, color: 'rgba(255,255,255,.7)' }}><Icon name="trash" size={18} /></button>}
          <button className="btn btn-primary btn-block" type="submit"><Icon name="check" size={17} /> {isEdit ? 'Save changes' : 'Add to my day'}</button>
        </div>
      </form>
    </div>
  );
}

export function EveningSheet({ tasks, onClose, onRoll }) {
  const [active, setActive] = useState(false);
  const [seconds, setSeconds] = useState(10);
  const [ready, setReady] = useState(false);
  const unfinished = tasks.filter((t) => !t.done && t.kind !== 'health');
  const missedHabits = tasks.filter((t) => !t.done && t.kind === 'health').length;
  const completed = tasks.filter((t) => t.done).length;

  useEffect(() => {
    if (!active) return undefined;
    const timer = window.setInterval(() => {
      setSeconds((s) => {
        if (s <= 1) { window.clearInterval(timer); setActive(false); setReady(true); return 0; }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [active]);

  const finishNow = () => { setSeconds(0); setActive(false); setReady(true); };
  const circumference = 2 * Math.PI * 35;

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} style={{ textAlign: 'center', paddingTop: 16 }}>
        <div className="sheet-grab" />
        <div className="sheet-head" style={{ textAlign: 'left' }}>
          <div><span className="tiny muted">EVENING RESET</span><h2 style={{ marginTop: 3 }}>Close the loop.</h2></div>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </div>
        <div className="countdown-ring" style={{ margin: '10px auto 18px' }}>
          <svg width="84" height="84" viewBox="0 0 84 84"><circle cx="42" cy="42" r="35" fill="none" stroke="rgba(255,255,255,.12)" strokeWidth="5" /><circle cx="42" cy="42" r="35" fill="none" stroke="white" strokeWidth="5" strokeLinecap="round" strokeDasharray={circumference} strokeDashoffset={circumference * (1 - seconds / 10)} style={{ transition: 'stroke-dashoffset 1s linear' }} /></svg>
          <div className="num">{ready ? <Icon name="check" size={27} /> : seconds}</div>
        </div>
        {!ready ? (
          <>
            <h3 style={{ fontSize: 17 }}>Take ten seconds for you.</h3>
            <p className="muted small" style={{ maxWidth: 280, margin: '8px auto 20px', lineHeight: 1.55 }}>Notice one thing that went well today. Let the rest wait here — we can carry it forward together.</p>
            <div className="glass-soft" style={{ padding: 15, textAlign: 'left', marginBottom: 18 }}>
              <div className="row" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}><span className="muted">Completed</span><b>{completed}</b></div>
              <div className="row" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}><span className="muted">Open work & life</span><b>{unfinished.length}</b></div>
              {missedHabits > 0 && <div className="row" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginTop: 7 }}><span className="muted">Health habits return tomorrow</span><b>{missedHabits}</b></div>}
            </div>
            {!active ? <button className="btn btn-primary btn-block" onClick={() => { setSeconds(10); setReady(false); setActive(true); }}>Start 10-second reset</button> : <button className="btn btn-ghost btn-block" onClick={finishNow}>Finish check-in now</button>}
          </>
        ) : (
          <>
            <h3 style={{ fontSize: 17 }}>{unfinished.length ? 'Tomorrow can hold the rest.' : missedHabits ? 'You did enough for today.' : 'You showed up for yourself.'}</h3>
            <p className="muted small" style={{ maxWidth: 280, margin: '8px auto 20px', lineHeight: 1.55 }}>{unfinished.length ? `${unfinished.length} unfinished ${unfinished.length === 1 ? 'item is' : 'items are'} ready to roll into tomorrow.` : missedHabits ? `${missedHabits} health ${missedHabits === 1 ? 'habit returns' : 'habits return'} with tomorrow’s rhythm. Let them go for now.` : 'Everything on today’s list is done. Take the win.'}</p>
            {unfinished.length > 0 ? <button className="btn btn-primary btn-block" onClick={() => { onRoll(); onClose(); }}>Roll {unfinished.length} {unfinished.length === 1 ? 'item' : 'items'} to tomorrow</button> : <button className="btn btn-primary btn-block" onClick={onClose}>Done for today</button>}
            <button className="btn btn-ghost btn-block" style={{ marginTop: 9 }} onClick={onClose}>Keep items here</button>
          </>
        )}
      </div>
    </div>
  );
}
