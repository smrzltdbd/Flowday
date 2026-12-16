import { useEffect, useMemo, useState } from 'react';
import Icon from './icons.jsx';
import TaskCard from './TaskCard.jsx';
import WeekStrip from './WeekStrip.jsx';
import {
  autoPriorityForTask, compareTaskStart, fmtDateLong, fmtTime, formatDuration, generateMonthSchedule,
  isValidDateString, isWeekendDate, monthDateStrings, normalizePriority, normalizeWorkRhythm,
  summarizeMonthSchedule, tasksForDate, timeToMin, todayStr,
} from '../lib/engine.js';

function MonthSnapshot({ summary, workRhythm, month }) {
  const rhythm = normalizeWorkRhythm(workRhythm);
  const commuteNote = !rhythm.enabled
    ? 'Enable Office Rhythm for an estimate'
    : summary.commuteMinutes === null
      ? 'Check leave and office-start order'
      : `${formatDuration(summary.commuteOneWayMinutes)} one-way · round-trip total`;
  return (
    <section className="month-summary glass-soft" aria-label="Monthly schedule summary">
      <div className="month-summary-heading"><span className="tiny muted">FULL-MONTH SNAPSHOT</span><span>{month}</span></div>
      <div className="month-summary-grid">
        <div><b>{summary.workdays}</b><small>workdays</small></div>
        <div><b>{summary.offDays}</b><small>off-days</small></div>
        <div><b>{summary.commuteMinutes === null ? '—' : formatDuration(summary.commuteMinutes)}</b><small>commute · est.</small></div>
        <div><b>{summary.scheduledBlockCount}</b><small>scheduled blocks</small></div>
      </div>
      <div className="month-summary-foot"><Icon name="clock" size={13} /><span>{commuteNote}</span><i />
        <b>{formatDuration(summary.scheduledMinutes)} scheduled</b>
      </div>
    </section>
  );
}

function MonthPreview({ tasks, month, profile }) {
  const dates = monthDateStrings(month);
  return (
    <section className="month-preview glass-soft" aria-label="Full-month schedule preview">
      <div className="month-preview-heading"><div><span className="tiny muted">PREVIEW · EVERY DATE</span><b>{dates.length} days in {month}</b></div><small>Custom items are included and kept intact.</small></div>
      <div className="month-preview-list">
        {dates.map((date) => {
          const dayItems = tasksForDate(tasks, date).sort(compareTaskStart);
          const offDay = isWeekendDate(date, profile);
          const dayLabel = new Date(`${date}T12:00:00`).toLocaleDateString('en-US', { weekday: 'short' });
          return (
            <details className="month-preview-day" key={date}>
              <summary>
                <span className="month-preview-date"><b>{dayLabel} {Number(date.slice(-2))}</b><i className={`month-day-tag ${offDay ? 'off' : ''}`}>{offDay ? 'OFF' : 'WORK'}</i></span>
                <span className="month-preview-count">{dayItems.length} block{dayItems.length === 1 ? '' : 's'}</span>
              </summary>
              {dayItems.length ? <div className="month-preview-items">
                {dayItems.map((task) => <div key={task.id}><span>{fmtTime(task.start)}</span><b>{task.title || 'Untitled item'}</b>{task.generatedBy !== 'auto-month' && <i>YOUR ITEM</i>}</div>)}
              </div> : <p className="month-preview-empty">Open day · no scheduled blocks yet.</p>}
            </details>
          );
        })}
      </div>
    </section>
  );
}

export default function Schedule({
  state, selectedDate, setSelectedDate, onOpenCalendar, onAdd, onEdit, onToggle, onSnooze,
  onPriorityChange, onUpdatePriorities, onGenerateMonth, onClearMonth, onUpdateSettings, showToast,
}) {
  const [showPreview, setShowPreview] = useState(false);
  const [priorityScope, setPriorityScope] = useState('day');
  const activeDate = isValidDateString(selectedDate) ? selectedDate : todayStr();
  const allTasks = useMemo(() => Array.isArray(state.tasks)
    ? state.tasks.filter((task) => task && typeof task === 'object' && !Array.isArray(task))
    : [], [state.tasks]);
  const tasks = useMemo(() => tasksForDate(allTasks, activeDate).sort(compareTaskStart), [allTasks, activeDate]);
  const priorityTasks = priorityScope === 'all' ? allTasks : tasks;
  const healthCount = tasks.filter((task) => task.kind === 'health').length;
  const taskCount = tasks.length - healthCount;
  const selectedMonth = activeDate.slice(0, 7);
  const isToday = activeDate === todayStr();
  const rhythm = useMemo(() => normalizeWorkRhythm(state.settings?.workRhythm), [state.settings?.workRhythm]);
  const monthGenerated = allTasks.some((task) => task.generatedBy === 'auto-month' && task.generatedMonth === selectedMonth);
  const monthSummary = useMemo(() => summarizeMonthSchedule(allTasks, selectedMonth, state.profile, rhythm), [allTasks, selectedMonth, state.profile, rhythm]);
  const previewTasks = useMemo(() => showPreview
    ? generateMonthSchedule(allTasks, state.profile, state.metrics, state.routine, selectedMonth, state.settings?.officeWakeUp, rhythm)
    : [], [showPreview, allTasks, state.profile, state.metrics, state.routine, selectedMonth, state.settings?.officeWakeUp, rhythm]);
  const previewSummary = useMemo(() => showPreview
    ? summarizeMonthSchedule(previewTasks, selectedMonth, state.profile, rhythm)
    : null, [showPreview, previewTasks, selectedMonth, state.profile, rhythm]);
  const selectedOffDay = isWeekendDate(activeDate, state.profile);
  const lateMinutes = rhythm.lateFinishAdjustments[activeDate] || 0;
  const effectiveFinish = Math.min(1435, timeToMin(rhythm.workFinishTime) + lateMinutes);

  // A Calendar-tab mount revalidates the selected date and ensures recurring health
  // items are materialized for that day, including dates in the past.
  useEffect(() => { setSelectedDate(activeDate); }, [activeDate, setSelectedDate]);

  const setLateFinish = (minutes) => {
    const lateFinishAdjustments = { ...rhythm.lateFinishAdjustments };
    if (minutes) lateFinishAdjustments[activeDate] = minutes;
    else delete lateFinishAdjustments[activeDate];
    onUpdateSettings?.({ workRhythm: { ...rhythm, lateFinishAdjustments } });
  };
  const handleGenerateAction = () => {
    if (!showPreview) {
      setShowPreview(true);
      return;
    }
    onGenerateMonth(selectedMonth);
    setShowPreview(false);
  };

  const applyBulkPriority = (changes, message) => {
    if (!changes.length) {
      showToast?.(priorityTasks.length ? 'Those priorities already match.' : 'There are no tasks in this scope yet.');
      return;
    }
    const undo = changes.map(({ id }) => {
      const task = priorityTasks.find((item) => item.id === id);
      return { id, priority: task?.priority };
    });
    onUpdatePriorities?.(changes);
    showToast?.(message, {
      label: 'Undo',
      onClick: () => {
        onUpdatePriorities?.(undo);
        showToast?.('Priority changes undone.');
      },
    });
  };

  const setAllPriority = (priority) => {
    const changes = priorityTasks
      .filter((task) => task.id !== undefined && normalizePriority(task.priority) !== priority)
      .map((task) => ({ id: task.id, priority }));
    const label = priority[0].toUpperCase() + priority.slice(1);
    applyBulkPriority(changes, `Set ${changes.length} ${changes.length === 1 ? 'item' : 'items'} to ${label}.`);
  };

  const autoPrioritize = () => {
    const now = new Date();
    const changes = priorityTasks.flatMap((task) => {
      if (task.id === undefined) return [];
      const priority = autoPriorityForTask(task, now);
      return normalizePriority(task.priority) === priority ? [] : [{ id: task.id, priority }];
    });
    applyBulkPriority(changes, `Auto-prioritized ${changes.length} ${changes.length === 1 ? 'item' : 'items'}.`);
  };

  return (
    <div className="screen" key="schedule">
      <div className="topbar">
        <div className="topbar-row">
          <div><span className="ai-badge"><Icon name="cal" size={12} /> PLANNER</span><h1 style={{ marginTop: 8 }}>Your calendar.</h1><p className="small muted" style={{ marginTop: 4 }}>A calmer way to see what’s ahead.</p></div>
          <button className="icon-btn" onClick={onOpenCalendar} aria-label="Open month calendar"><Icon name="cal" size={19} /></button>
        </div>
        <WeekStrip
          selectedDate={activeDate} onSelect={setSelectedDate} tasks={allTasks} profile={state.profile}
          routine={state.routine} metrics={state.metrics} officeWakeUp={state.settings?.officeWakeUp} workRhythm={rhythm}
          onOpenCalendar={onOpenCalendar}
        />
      </div>

      <MonthSnapshot summary={monthSummary} workRhythm={rhythm} month={selectedMonth} />
      <div className="month-actions">
        <button className="btn btn-primary month-generate-btn" onClick={handleGenerateAction}>
          <Icon name={showPreview ? 'check' : 'sparkles'} size={16} />
          {showPreview ? (monthGenerated ? 'Apply & Regenerate Month' : 'Generate This Month') : (monthGenerated ? 'Preview / Regenerate Month' : 'Preview Full Month')}
        </button>
        {showPreview && <button className="month-clear-btn" onClick={() => setShowPreview(false)}>Close Preview</button>}
        {monthGenerated && <button className="month-clear-btn" onClick={() => { onClearMonth(selectedMonth); setShowPreview(false); }}><Icon name="trash" size={15} /> Clear Month</button>}
        <span className="month-action-note">Review every date before applying. Regeneration replaces only FlowDay-generated blocks.</span>
      </div>
      {showPreview && previewSummary && <>
        <MonthSnapshot summary={previewSummary} workRhythm={rhythm} month={selectedMonth} />
        <MonthPreview tasks={previewTasks} month={selectedMonth} profile={state.profile} />
      </>}

      <div className="glass date-summary">
        <div className="date-summary-copy">
          <span className="tiny muted">SELECTED DAY</span>
          <div className="date-summary-title"><h2>{fmtDateLong(activeDate)}</h2>{selectedOffDay && <span className="weekend-badge">OFF DAY</span>}</div>
        </div>
        <button className="icon-btn" onClick={() => onAdd({ date: activeDate })} aria-label="Add event"><Icon name="plus" size={19} /></button>
      </div>

      {rhythm.enabled && !selectedOffDay && <section className="late-controls glass-soft" aria-label="Working late adjustment">
        <div className="late-controls-copy"><b><Icon name="clock" size={15} /> Working late?</b><small>Finish {fmtTime(effectiveFinish)} · shifts this day’s evening routine only.</small></div>
        <div className="late-control-options" role="group" aria-label="Adjust this day's finish time">
          {[['0', 'On time', 0], ['30', '+30m', 30], ['60', '+1h', 60]].map(([key, label, minutes]) => <button type="button" key={key} className={`late-control-pill ${lateMinutes === minutes ? 'selected' : ''}`} aria-pressed={lateMinutes === minutes} onClick={() => setLateFinish(minutes)}>{label}</button>)}
        </div>
      </section>}

      <div className="schedule-stats">
        <span><i className="dot dot-health" />{healthCount} health</span><span><i className="dot dot-task" />{taskCount} life &amp; work</span>
      </div>
      <section className="priority-toolbar glass-soft" aria-label="Quick priority actions">
        <div className="priority-toolbar-head">
          <span><Icon name="zap" size={14} /> PRIORITY QUICK ACTION</span>
          <small>{priorityTasks.length} {priorityTasks.length === 1 ? 'item' : 'items'}</small>
        </div>
        <div className="priority-scope" role="group" aria-label="Priority change scope">
          <button type="button" className={priorityScope === 'day' ? 'active' : ''} aria-pressed={priorityScope === 'day'} onClick={() => setPriorityScope('day')}>
            {isToday ? 'Today’s Tasks' : 'Selected Day'}
          </button>
          <button type="button" className={priorityScope === 'all' ? 'active' : ''} aria-pressed={priorityScope === 'all'} onClick={() => setPriorityScope('all')}>All Tasks</button>
        </div>
        <div className="priority-actions" role="group" aria-label={`Set priority for ${priorityScope === 'all' ? 'all tasks' : isToday ? 'today’s tasks' : 'the selected day’s tasks'}`}>
          {['low', 'medium', 'high'].map((priority) => <button type="button" key={priority} className={`priority-action priority-${priority}`} aria-label={`Set all scoped tasks to ${priority}`} title={`Set all scoped tasks to ${priority}`} disabled={!priorityTasks.length} onClick={() => setAllPriority(priority)}>{priority[0].toUpperCase() + priority.slice(1)}</button>)}
          <button type="button" className="priority-action priority-auto" aria-label="Auto-prioritize by time and category" title="Auto-prioritize by time and category" disabled={!priorityTasks.length} onClick={autoPrioritize}><Icon name="sparkles" size={13} /> Auto</button>
        </div>
      </section>

      {tasks.length ? <div className="timeline schedule-timeline">
        {tasks.map((task, index) => <TaskCard key={task.id ?? `${activeDate}-${index}`} task={task} onToggle={onToggle} onSnooze={onSnooze} onEdit={onEdit} onPriorityChange={onPriorityChange} />)}
      </div> : <div className="glass empty"><div className="big">✦</div><h3>Clear calendar. Clear head.</h3><p className="small muted" style={{ marginTop: 5 }}>Create a task or enjoy the open space.</p><button className="btn btn-primary" style={{ marginTop: 17 }} onClick={() => onAdd({ date: activeDate })}><Icon name="plus" size={16} /> Add something</button></div>}
      <div style={{ height: 20 }} />
    </div>
  );
}
