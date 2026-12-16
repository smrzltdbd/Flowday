import { useMemo, useState } from 'react';
import Icon from './icons.jsx';
import BrandLogo from './BrandLogo.jsx';
import PriorityControl from './PriorityControl.jsx';
import PermissionBanner from './PermissionBanner.jsx';
import TaskCard from './TaskCard.jsx';
import WeekStrip from './WeekStrip.jsx';
import { compareTaskStart, fmtDateLong, fmtTime, greeting, isWeekendDate, localDateTimeFromParts, parseQuickEntry, todayStr } from '../lib/engine.js';

function CompletionRing({ tasks }) {
  const done = tasks.filter((t) => t.done).length;
  const pct = tasks.length ? Math.round(done / tasks.length * 100) : 0;
  const healthDone = tasks.filter((t) => t.kind === 'health' && t.done).length;
  const healthAll = tasks.filter((t) => t.kind === 'health').length;
  const taskDone = tasks.filter((t) => t.kind !== 'health' && t.done).length;
  const taskAll = tasks.filter((t) => t.kind !== 'health').length;
  const r = 49, c = 2 * Math.PI * r;
  const fillY = 105 - pct / 100 * 92;
  return (
    <div className="glass ring-card">
      <div className="ring-wrap">
        <svg width="118" height="118" viewBox="0 0 118 118" aria-label={`${pct}% complete`}>
          <defs><clipPath id="daily-liquid-clip"><circle cx="59" cy="59" r="45" /></clipPath></defs>
          <g clipPath="url(#daily-liquid-clip)">
            <rect x="14" y={fillY} width="90" height={Math.max(0, 91 - fillY + 14)} fill="rgba(255,255,255,.1)" />
            {pct > 0 && <path d={`M-20 ${fillY} Q-2 ${fillY - 5} 16 ${fillY} T52 ${fillY} T88 ${fillY} T124 ${fillY} L124 108 L-20 108 Z`} fill="rgba(255,255,255,.18)">
              <animateTransform attributeName="transform" type="translate" values="0 0;-36 0;0 0" dur="3.2s" repeatCount="indefinite" />
            </path>}
          </g>
          <circle className="ring-track" cx="59" cy="59" r={r} fill="none" strokeWidth="7" />
          <circle className="ring-fill" cx="59" cy="59" r={r} fill="none" strokeWidth="7" strokeDasharray={c} strokeDashoffset={c * (1 - pct / 100)} />
        </svg>
        <div className="ring-center"><span className="pct">{pct}%</span><span className="tiny muted" style={{ fontSize: 9 }}>TODAY</span></div>
      </div>
      <div className="ring-meta">
        <h3 style={{ marginBottom: 8 }}>Your daily flow</h3>
        <div className="row"><span><i className="dot dot-health" />Health habits</span><b>{healthDone}<span className="muted">/{healthAll}</span></b></div>
        <div className="row"><span><i className="dot dot-task" />Life & work</span><b>{taskDone}<span className="muted">/{taskAll}</span></b></div>
        <p className="small muted" style={{ marginTop: 7 }}>{tasks.length - done} {tasks.length - done === 1 ? 'thing' : 'things'} left to go</p>
      </div>
    </div>
  );
}

function FocusCard({ task, label, onToggle, onSnooze, onEdit, onPriorityChange }) {
  if (!task) return (
    <div className="glass focus-card quiet-card">
      <div className="goal-icon"><Icon name="sparkles" size={20} /></div>
      <div><span className="tiny muted">A LITTLE SPACE</span><h3 style={{ marginTop: 4 }}>No rush. You're between blocks.</h3><p className="small muted" style={{ marginTop: 4 }}>Take a breath, then make the next thing yours.</p></div>
    </div>
  );
  return (
    <div className="glass focus-card">
      <div className="focus-top"><span className="tiny muted">{label}</span><span className="focus-time"><Icon name="clock" size={13} /> {fmtTime(task.start)}</span></div>
      <div className="focus-main">
        <span className="focus-icon"><Icon name={task.icon || (task.kind === 'health' ? 'heart' : 'focus')} size={22} /></span>
        <div style={{ minWidth: 0, flex: 1 }}><h3>{task.title}</h3><p className="small muted" style={{ marginTop: 4 }}>{task.detail || (task.kind === 'health' ? 'Health habit' : 'Personal task')}</p></div>
      </div>
      <div className="focus-actions">
        <span className="focus-kind"><i className={`dot ${task.kind === 'health' ? 'dot-health' : 'dot-task'}`} />{task.kind === 'health' ? 'HEALTH HABIT' : 'LIFE & WORK'}</span>
        <PriorityControl task={task} onChange={onPriorityChange} compact />
        <button className="focus-snooze" onClick={() => onEdit(task)} aria-label="Edit item"><Icon name="edit" size={15} /></button>
        <button className="focus-snooze" onClick={() => onSnooze(task.id, 15)} aria-label="Snooze 15 minutes"><Icon name="clock" size={16} /></button>
        <button className="focus-done" onClick={() => onToggle(task.id)}><Icon name="check" size={15} /> Done</button>
      </div>
    </div>
  );
}

function MissedBar({ items, onDismiss, onClear }) {
  const latest = items.slice(-3).reverse();
  return (
    <section className="missed-banner glass" role="status" aria-live="polite" aria-label="Missed scheduled items">
      <span className="missed-banner-icon"><Icon name="clock" size={17} /></span>
      <div className="missed-banner-copy">
        <b>{items.length} missed {items.length === 1 ? 'item' : 'items'}</b>
        <div className="missed-banner-list">
          {latest.map((item) => <span key={`${item.taskId || item.id}:${item.date}`}>
            {item.title || 'Untitled item'} <small>{fmtDateLong(item.date)} · {fmtTime(item.start)}</small>
          </span>)}
          {items.length > latest.length && <small>and {items.length - latest.length} more</small>}
        </div>
      </div>
      <div className="missed-banner-actions">
        <button type="button" onClick={onDismiss} aria-label="Dismiss missed items banner">Dismiss</button>
        <button type="button" className="clear" onClick={onClear} aria-label="Clear missed items">Clear</button>
      </div>
    </section>
  );
}

function QuickEntry({ onCreate, showToast }) {
  const [text, setText] = useState('');
  const [listening, setListening] = useState(false);
  const submit = () => {
    if (!text.trim()) return;
    onCreate(parseQuickEntry(text));
    setText('');
  };
  const startVoice = () => {
    const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Speech) { showToast('Voice entry is not available in this browser. Try typing instead.'); return; }
    const recognition = new Speech();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;
    recognition.onstart = () => setListening(true);
    recognition.onend = () => setListening(false);
    recognition.onerror = () => { setListening(false); showToast('Could not hear that. Try again or type your task.'); };
    recognition.onresult = (event) => {
      const words = event.results?.[0]?.[0]?.transcript || '';
      setText(words);
      if (words) onCreate(parseQuickEntry(words));
    };
    try { recognition.start(); } catch { setListening(false); showToast('Voice entry could not start.'); }
  };
  return (
    <>
      <div className="quick-entry">
        <input className="input" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(); }} placeholder="Add a task… “Call Sam tomorrow at 3pm”" aria-label="Quick-add task" />
        {text.trim() ? <button className="icon-btn" onClick={submit} aria-label="Create task"><Icon name="arrow" size={19} /></button> : <button className={`icon-btn ${listening ? 'listening' : ''}`} onClick={startVoice} aria-label="Add task by voice"><Icon name="mic" size={19} /></button>}
      </div>
      <p className="quick-hint"><Icon name="sparkles" size={12} /> Type naturally — date and time are picked up for you</p>
    </>
  );
}

export default function Today({ state, selectedDate, setSelectedDate, onOpenCalendar, onAdd, onEdit, onToggle, onSnooze, onPriorityChange, onEvening, onRebalance, showToast, currentTime, showPermissionsBanner, onOpenPermissions, onDismissPermissions, onDismissMissed, onClearMissed }) {
  const isToday = selectedDate === todayStr();
  const selectedTasks = useMemo(() => state.tasks.filter((t) => t.date === selectedDate).sort(compareTaskStart), [state.tasks, selectedDate]);
  const nowMs = currentTime.getTime();
  const graceMs = 10 * 60 * 1000;
  const startAt = (task) => localDateTimeFromParts(task.date, task.start);
  const openPast = selectedTasks.filter((task) => {
    if (task.done) return false;
    const scheduledStart = startAt(task);
    return scheduledStart && scheduledStart.getTime() <= nowMs && nowMs - scheduledStart.getTime() < graceMs;
  });
  const active = openPast.find((task) => Math.floor(startAt(task).getTime() / 60_000) === Math.floor(nowMs / 60_000));
  const next = selectedTasks.find((task) => {
    const scheduledStart = startAt(task);
    return !task.done && scheduledStart && scheduledStart.getTime() > nowMs;
  });
  const focusTask = isToday ? (openPast[0] || next) : selectedTasks.find((task) => !task.done) || selectedTasks[0];
  const focusLabel = !isToday ? 'YOUR NEXT MOMENT' : active ? 'HAPPENING NOW' : openPast.length ? 'NEEDS A MOMENT' : next ? 'UP NEXT' : selectedTasks.length ? 'DAY COMPLETE' : 'YOUR DAY';
  const focus = selectedTasks.length ? focusTask : null;

  const visible = isToday
    ? selectedTasks.filter((task) => {
      const scheduledStart = startAt(task);
      if (!scheduledStart || scheduledStart.getTime() >= nowMs) return true;
      return !task.done && nowMs - scheduledStart.getTime() < graceMs;
    })
    : selectedTasks;
  const earlier = isToday ? selectedTasks.filter((task) => {
    const scheduledStart = startAt(task);
    if (!scheduledStart || scheduledStart.getTime() >= nowMs) return false;
    return task.done || nowMs - scheduledStart.getTime() >= graceMs;
  }) : [];

  const onCreateQuick = (parsed) => onAdd({ ...parsed, priority: 'medium', kind: 'task' });

  return (
    <div className="screen" key="today">
      <div className="topbar">
        <div className="topbar-row">
          <div>
            <BrandLogo className="today-brand" />
            <h1 style={{ fontSize: 25 }}>{isToday ? greeting() : 'Your plan'}</h1>
            <div className="selected-date-line" style={{ marginTop: 3 }}>
              <p className="small muted">{fmtDateLong(selectedDate)}</p>
              {isWeekendDate(selectedDate, state.profile) && <span className="weekend-badge">OFF DAY</span>}
            </div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 9 }}>
            <div className="streak-pill"><Icon name="flame" size={15} /> {state.streak?.count || 0} <span className="muted" style={{ fontWeight: 500 }}>day streak</span></div>
            <button className="rebalance-mini" onClick={() => { onRebalance(); showToast('Your health routine has been rebalanced.'); }}><Icon name="sparkles" size={13} /> Re-balance</button>
          </div>
        </div>
        <WeekStrip selectedDate={selectedDate} onSelect={setSelectedDate} tasks={state.tasks} profile={state.profile} routine={state.routine} metrics={state.metrics} officeWakeUp={state.settings?.officeWakeUp} workRhythm={state.settings?.workRhythm} onOpenCalendar={onOpenCalendar} />
      </div>

      {showPermissionsBanner && <PermissionBanner onOpen={onOpenPermissions} onDismiss={onDismissPermissions} />}
      {state.missedItems?.length > 0 && !state.missedDismissed && <MissedBar items={state.missedItems} onDismiss={onDismissMissed} onClear={onClearMissed} />}
      <CompletionRing tasks={selectedTasks} />
      <QuickEntry onCreate={onCreateQuick} showToast={showToast} />

      <div className="section-head" style={{ marginTop: 0 }}><div><span className="tiny muted">RIGHT NOW</span><h2 style={{ marginTop: 3 }}>{isToday ? 'Your next moment' : 'First on your list'}</h2></div></div>
      <FocusCard task={focus} label={focusLabel} onToggle={onToggle} onSnooze={onSnooze} onEdit={onEdit} onPriorityChange={onPriorityChange} />

      <div className="section-head" style={{ marginTop: 23 }}>
        <div><span className="tiny muted">ONE THING AT A TIME</span><h2 style={{ marginTop: 3 }}>Today's flow</h2></div>
        <span className="small muted">{selectedTasks.length} items</span>
      </div>

      {selectedTasks.length === 0 ? (
        <div className="glass empty"><div className="big">✦</div><h3>Space for a fresh start.</h3><p className="small muted" style={{ marginTop: 5 }}>Add a task or come back to your routine.</p><button className="btn btn-ghost" style={{ marginTop: 16 }} onClick={() => onAdd({ date: selectedDate })}><Icon name="plus" size={16} /> Add your first task</button></div>
      ) : (
        <>
          {openPast.length > 0 && isToday && <div className="attention-banner"><Icon name="clock" size={16} /><span>{openPast.length} earlier {openPast.length === 1 ? 'item needs' : 'items need'} a decision</span></div>}
          <div className="timeline">
            {visible.length > 0 ? visible.map((task) => (
              <TaskCard key={task.id} task={task} isNow={task === active || task === openPast[0]} onToggle={onToggle} onSnooze={onSnooze} onEdit={onEdit} onPriorityChange={onPriorityChange} />
            )) : <div className="empty" style={{ padding: '18px 10px' }}><p className="small muted">No upcoming items. Protect this breathing room.</p></div>}
          </div>
          {earlier.length > 0 && <details className="earlier-details">
            <summary><span>Earlier today</span><span className="earlier-count">{earlier.length}</span><Icon name="chevR" size={15} /></summary>
            <div className="timeline" style={{ marginTop: 14 }}>{earlier.slice().reverse().map((task) => <TaskCard key={task.id} task={task} onToggle={onToggle} onSnooze={onSnooze} onEdit={onEdit} onPriorityChange={onPriorityChange} />)}</div>
          </details>}
        </>
      )}

      {isToday && <button className="wrap-card" onClick={onEvening}>
        <span className="wrap-icon"><Icon name="moon" size={19} /></span>
        <span style={{ textAlign: 'left', flex: 1 }}><b>Evening wrap-up</b><small>10 seconds to close the loop</small></span>
        <Icon name="chevR" size={17} />
      </button>}
      <div style={{ height: 16 }} />
    </div>
  );
}
