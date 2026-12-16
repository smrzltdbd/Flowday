import { useState } from 'react';
import Icon from './icons.jsx';
import BiometricPreview from './BiometricPreview.jsx';
import OfficeWakeUpSetup from './OfficeWakeUpSetup.jsx';
import NumericStepper from './NumericStepper.jsx';
import WeekendSelector from './WeekendSelector.jsx';
import { DEFAULT_WEEKEND_DAYS, GOALS } from '../lib/engine.js';

const cmToFtIn = (cm) => { const totalIn = Math.round(cm / 2.54); return { ft: Math.floor(totalIn / 12), inch: totalIn % 12 }; };
const ftInToCm = (ft, inch) => Math.round((ft * 12 + inch) * 2.54);

export default function Onboarding({ onFinish, onDemo }) {
  const [step, setStep] = useState(0);
  const [age, setAge] = useState(28);
  const [sex, setSex] = useState('male');
  const [heightCm, setHeightCm] = useState(175);
  const [weightKg, setWeightKg] = useState(72);
  const [hUnit, setHUnit] = useState('cm');
  const [wUnit, setWUnit] = useState('kg');
  const [goal, setGoal] = useState('desk');
  const [weekendDays, setWeekendDays] = useState(DEFAULT_WEEKEND_DAYS);
  const [officeWakeUp, setOfficeWakeUp] = useState({ enabled: false, time: '06:30', days: [], daysCustomized: false });

  const { ft, inch } = cmToFtIn(heightCm);
  const weightDisplay = wUnit === 'kg' ? weightKg : Math.round(weightKg * 2.20462);

  const setWeightDisplay = (v) => {
    const min = wUnit === 'kg' ? 20 : 44, max = wUnit === 'kg' ? 300 : 661;
    const safe = Math.min(max, Math.max(min, Number(v) || min));
    setWeightKg(wUnit === 'kg' ? Math.round(safe * 10) / 10 : Math.round(safe / 2.20462 * 10) / 10);
  };
  const setHeightCmValue = (v) => setHeightCm(Math.round(Math.min(250, Math.max(50, Number(v) || 50)) * 10) / 10);
  const setHeightFt = (v) => setHeightCmValue(ftInToCm(Math.min(8, Math.max(1, Number(v) || 1)), inch));
  const setHeightIn = (v) => setHeightCmValue(ftInToCm(ft, Math.min(11, Math.max(0, Number(v) || 0))));

  const finish = () => onFinish({ age, sex, heightCm, weightKg, goal, weekendDays, onboarded: true }, officeWakeUp);

  return (
    <div className="onboard">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 }}>
        <span className="ai-badge"><Icon name="sparkles" size={13} /> FLOWDAY AI</span>
      </div>
      <h1>{step === 0 ? 'Let’s build your day.' : step === 1 ? 'Your biometrics.' : 'How do you live?'}</h1>
      <p className="muted small" style={{ marginTop: 8 }}>
        {step === 0 && 'A personalised health baseline, generated in seconds.'}
        {step === 1 && 'We use this to calculate BMI, calories & hydration.'}
        {step === 2 && 'Your routine pace adapts to your lifestyle.'}
      </p>
      <div className="ob-dots">
        {[0, 1, 2].map((i) => <div key={i} className={`ob-dot ${i <= step ? 'on' : ''}`} />)}
      </div>

      {step === 0 && (
        <div className="ob-step" key="s0">
          <div className="field">
            <label>Age (years)</label>
            <NumericStepper value={age} onChange={setAge} min={10} max={120} step={1} precision={0} inputMode="numeric" label="Age in years" />
          </div>
          <div className="field">
            <label>Biological sex <span style={{ textTransform: 'none', letterSpacing: 0 }}>(for accurate BMR)</span></label>
            <div className="seg">
              {['female', 'male', 'other'].map((s) => (
                <button key={s} className={sex === s ? 'active' : ''} onClick={() => setSex(s)}>{s[0].toUpperCase() + s.slice(1)}</button>
              ))}
            </div>
          </div>
          <div className="glass-soft" style={{ padding: 16, marginTop: 6 }}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <Icon name="heart" size={22} />
              <p className="small muted">Your AI routine will include wake & wind-down windows, water intervals, meal timing and movement breaks — tuned to your age.</p>
            </div>
          </div>
        </div>
      )}

      {step === 1 && (
        <div className="ob-step" key="s1">
          <div className="field">
            <label>Height</label>
            <div className="seg" style={{ marginBottom: 12 }}>
              <button className={hUnit === 'cm' ? 'active' : ''} onClick={() => setHUnit('cm')}>cm</button>
              <button className={hUnit === 'ft' ? 'active' : ''} onClick={() => setHUnit('ft')}>ft / in</button>
            </div>
            {hUnit === 'cm' ? (
              <NumericStepper value={heightCm} onChange={setHeightCmValue} min={50} max={250} step={1} precision={1} inputMode="decimal" label="Height in centimeters" />
            ) : (
              <div className="two-col">
                <div><span className="tiny muted" style={{ display: 'block', textAlign: 'center', marginBottom: 6 }}>FEET</span>
                  <NumericStepper compact value={ft} onChange={setHeightFt} min={1} max={8} step={1} precision={0} inputMode="numeric" label="Height in feet" />
                </div>
                <div><span className="tiny muted" style={{ display: 'block', textAlign: 'center', marginBottom: 6 }}>INCHES</span>
                  <NumericStepper compact value={inch} onChange={setHeightIn} min={0} max={11} step={1} precision={0} inputMode="numeric" label="Height in inches" />
                </div>
              </div>
            )}
          </div>
          <div className="field">
            <label>Weight</label>
            <div className="seg" style={{ marginBottom: 12 }}>
              <button className={wUnit === 'kg' ? 'active' : ''} onClick={() => setWUnit('kg')}>kg</button>
              <button className={wUnit === 'lbs' ? 'active' : ''} onClick={() => setWUnit('lbs')}>lbs</button>
            </div>
            <NumericStepper
              key={wUnit}
              value={weightDisplay}
              onChange={setWeightDisplay}
              min={wUnit === 'kg' ? 20 : 44}
              max={wUnit === 'kg' ? 300 : 661}
              step={1}
              precision={wUnit === 'kg' ? 1 : 0}
              inputMode="decimal"
              label={`Weight in ${wUnit}`}
            />
          </div>
          <p className="tiny faint" style={{ marginTop: 4 }}>Stored locally on your device only.</p>
        </div>
      )}

      {step === 2 && (
        <div className="ob-step" key="s2">
          {Object.entries(GOALS).map(([key, g]) => (
            <button key={key} className={`goal-card ${goal === key ? 'selected' : ''}`} onClick={() => setGoal(key)}>
              <span className="goal-icon"><Icon name={g.icon} size={22} /></span>
              <span>
                <h3>{g.label}</h3>
                <p className="muted small" style={{ marginTop: 3 }}>{g.desc}</p>
              </span>
            </button>
          ))}
          <WeekendSelector days={weekendDays} onChange={setWeekendDays} />
          <OfficeWakeUpSetup config={officeWakeUp} weekendDays={weekendDays} onChange={setOfficeWakeUp} showSkip />
        </div>
      )}

      <BiometricPreview profile={{ age, sex, heightCm, weightKg, goal }} />

      <div className="ob-nav">
        {step > 0 && <button className="btn btn-ghost" style={{ flex: 1 }} onClick={() => setStep(step - 1)}>Back</button>}
        {step < 2 ? (
          <button className="btn btn-primary" style={{ flex: 2 }} onClick={() => setStep(step + 1)}>Continue</button>
        ) : (
          <button className="btn btn-primary" style={{ flex: 2 }} onClick={finish}>
            <Icon name="sparkles" size={17} /> Generate my routine
          </button>
        )}
      </div>
      {onDemo && <button className="demo-link" onClick={onDemo}>Skip setup · explore the sample day</button>}
    </div>
  );
}
