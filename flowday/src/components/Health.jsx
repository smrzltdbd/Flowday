import { useMemo } from 'react';
import Icon from './icons.jsx';
import TaskCard from './TaskCard.jsx';
import { compareTaskStart, GOALS, todayStr } from '../lib/engine.js';

export default function Health({ state, onAddWater, onRebalance, onEdit, onToggle, onSnooze, onPriorityChange, showToast }) {
  const { profile, metrics } = state;
  const today = todayStr();
  const consumed = state.waterLog?.[today] || 0;
  const waterPct = Math.min(100, Math.round(consumed / (metrics?.waterMl || 2000) * 100));
  const habits = useMemo(() => state.tasks.filter((t) => t.date === today && t.kind === 'health').sort(compareTaskStart), [state.tasks, today]);
  const goal = GOALS[profile?.goal] || GOALS.desk;

  return (
    <div className="screen" key="health">
      <div className="topbar">
        <div className="topbar-row">
          <div><span className="ai-badge"><Icon name="heart" size={12} /> WELLNESS</span><h1 style={{ marginTop: 8 }}>Your health, in flow.</h1><p className="small muted" style={{ marginTop: 4 }}>A gentle baseline — not a rulebook.</p></div>
          <button className="icon-btn" onClick={() => { onRebalance(); showToast('Your routine has a fresh rhythm.'); }} aria-label="Re-balance routine"><Icon name="sparkles" size={19} /></button>
        </div>
      </div>

      <div className="metric-grid">
        <div className="glass metric"><span className="tiny muted">BODY MASS INDEX</span><div className="val">{metrics?.bmi ?? '—'}</div><span className="unit">{metrics?.bmiCat || 'Personal metric'}</span></div>
        <div className="glass metric"><span className="tiny muted">BASAL NEEDS</span><div className="val">{metrics?.bmr?.toLocaleString() ?? '—'}</div><span className="unit">kcal / day at rest</span></div>
        <div className="glass metric"><span className="tiny muted">EST. DAILY ENERGY</span><div className="val">{metrics?.tdee?.toLocaleString() ?? '—'}</div><span className="unit">kcal · {goal.label}</span></div>
        <div className="glass metric"><span className="tiny muted">SLEEP WINDOW</span><div className="val" style={{ fontSize: 21 }}>{goal.windDown}</div><span className="unit">wind-down target</span></div>
      </div>

      <div className="glass hydration-card">
        <div className="hydration-head">
          <span className="hydration-icon"><Icon name="drop" size={20} /></span>
          <div style={{ flex: 1 }}><span className="tiny muted">DAILY HYDRATION</span><h2 style={{ marginTop: 3 }}>{(consumed / 1000).toFixed(consumed % 1000 ? 2 : 0)} <span style={{ fontSize: 14, color: 'var(--muted)', fontWeight: 600 }}>of {(metrics?.waterMl / 1000 || 2).toFixed(1)} L</span></h2></div>
          <span className="hydration-pct">{waterPct}%</span>
        </div>
        <div className="hydration-bar"><div className="hydration-fill" style={{ width: `${waterPct}%` }} /></div>
        <div className="hydration-controls">
          <p className="small muted">Target based on your weight</p>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="water-btn" onClick={() => { onAddWater(250); showToast('+250 ml logged'); }}><Icon name="plus" size={13} /> 250 ml</button>
            <button className="water-btn" onClick={() => { onAddWater(500); showToast('+500 ml logged'); }}><Icon name="plus" size={13} /> 500 ml</button>
          </div>
        </div>
      </div>

      <div className="glass-soft pace-card">
        <span className="pace-symbol"><Icon name={goal.icon} size={20} /></span>
        <div style={{ flex: 1 }}><p className="tiny muted">YOUR LIFESTYLE PACE</p><h3 style={{ marginTop: 3 }}>{goal.label}</h3><p className="small muted" style={{ marginTop: 3 }}>{goal.desc}</p></div>
        <span className="ai-badge" style={{ fontSize: 9 }}>AI SET</span>
      </div>

      <div className="section-head"><div><span className="tiny muted">PERSONALISED BASELINE</span><h2 style={{ marginTop: 3 }}>Today's health rhythm</h2></div><span className="small muted">{habits.length} habits</span></div>
      <div className="timeline">
        {habits.map((task) => <TaskCard key={task.id} task={task} onToggle={onToggle} onSnooze={onSnooze} onEdit={onEdit} onPriorityChange={onPriorityChange} />)}
      </div>
      {habits.length === 0 && <div className="glass empty"><div className="big">✦</div><p className="small muted">Your health routine will appear here once the day is set.</p></div>}

      <div className="health-note"><Icon name="heart" size={14} /><p>Estimates are general wellness guidance, not medical advice. Your hydration target is a starting point — adjust for climate, exercise and clinician guidance.</p></div>
      <div style={{ height: 12 }} />
    </div>
  );
}
