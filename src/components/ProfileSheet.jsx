import { useState } from 'react';
import Icon from './icons.jsx';
import BiometricPreview from './BiometricPreview.jsx';
import NumericStepper from './NumericStepper.jsx';
import { GOALS } from '../lib/engine.js';

const kgToLbs = (kg) => Math.round(kg * 2.20462);
const lbsToKg = (lbs) => Math.round(lbs / 2.20462 * 10) / 10;
const cmToParts = (cm) => { const all = Math.round(cm / 2.54); return { ft: Math.floor(all / 12), inch: all % 12 }; };
const partsToCm = (ft, inch) => Math.round((ft * 12 + inch) * 2.54);

export default function ProfileSheet({ profile, onClose, onSave }) {
  const [age, setAge] = useState(profile.age);
  const [sex, setSex] = useState(profile.sex || 'other');
  const [heightCm, setHeightCm] = useState(profile.heightCm);
  const [weightKg, setWeightKg] = useState(profile.weightKg);
  const [goal, setGoal] = useState(profile.goal);
  const [hUnit, setHUnit] = useState('cm');
  const [wUnit, setWUnit] = useState('kg');
  const { ft, inch } = cmToParts(heightCm);
  const weight = wUnit === 'kg' ? weightKg : kgToLbs(weightKg);
  const setWeight = (n) => {
    const min = wUnit === 'kg' ? 20 : 44, max = wUnit === 'kg' ? 300 : 661;
    const safe = Math.min(max, Math.max(min, Number(n) || min));
    setWeightKg(wUnit === 'kg' ? Math.round(safe * 10) / 10 : lbsToKg(safe));
  };
  const setHeightValue = (value) => setHeightCm(Math.round(Math.min(250, Math.max(50, Number(value) || 50)) * 10) / 10);
  const setHeightFt = (value) => setHeightValue(partsToCm(Math.min(8, Math.max(1, Number(value) || 1)), inch));
  const setHeightIn = (value) => setHeightValue(partsToCm(ft, Math.min(11, Math.max(0, Number(value) || 0)))); 

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-grab" />
        <div className="sheet-head"><div><span className="tiny muted">YOUR PERSONAL BASELINE</span><h2 style={{ marginTop: 3 }}>Health profile.</h2></div><button className="icon-btn" onClick={onClose}><Icon name="x" size={18} /></button></div>
        <div className="two-col">
          <div className="field"><label>Age</label><NumericStepper compact value={age} onChange={setAge} min={10} max={120} step={1} precision={0} inputMode="numeric" label="Age in years" /></div>
          <div className="field"><label>Sex</label><select className="input" value={sex} onChange={(e) => setSex(e.target.value)}><option value="female">Female</option><option value="male">Male</option><option value="other">Other / prefer not to say</option></select></div>
        </div>
        <div className="field"><label>Height</label><div className="seg" style={{ marginBottom: 10 }}><button className={hUnit === 'cm' ? 'active' : ''} onClick={() => setHUnit('cm')}>cm</button><button className={hUnit === 'ft' ? 'active' : ''} onClick={() => setHUnit('ft')}>ft / in</button></div>
          {hUnit === 'cm' ? (
            <NumericStepper value={heightCm} onChange={setHeightValue} min={50} max={250} step={1} precision={1} inputMode="decimal" label="Height in centimeters" />
          ) : (
            <div className="two-col">
              <div><span className="tiny muted" style={{ display: 'block', textAlign: 'center', marginBottom: 6 }}>FEET</span><NumericStepper compact value={ft} onChange={setHeightFt} min={1} max={8} step={1} precision={0} inputMode="numeric" label="Height in feet" /></div>
              <div><span className="tiny muted" style={{ display: 'block', textAlign: 'center', marginBottom: 6 }}>INCHES</span><NumericStepper compact value={inch} onChange={setHeightIn} min={0} max={11} step={1} precision={0} inputMode="numeric" label="Height in inches" /></div>
            </div>
          )}
        </div>
        <div className="field"><label>Weight</label><div className="seg" style={{ marginBottom: 10 }}><button className={wUnit === 'kg' ? 'active' : ''} onClick={() => setWUnit('kg')}>kg</button><button className={wUnit === 'lbs' ? 'active' : ''} onClick={() => setWUnit('lbs')}>lbs</button></div>
          <NumericStepper key={wUnit} value={weight} onChange={setWeight} min={wUnit === 'kg' ? 20 : 44} max={wUnit === 'kg' ? 300 : 661} step={1} precision={wUnit === 'kg' ? 1 : 0} inputMode="decimal" label={`Weight in ${wUnit}`} />
        </div>
        <div className="field"><label>Primary goal</label><select className="input" value={goal} onChange={(e) => setGoal(e.target.value)}>{Object.entries(GOALS).map(([key, g]) => <option key={key} value={key}>{g.label}</option>)}</select></div>
        <BiometricPreview profile={{ age, sex, heightCm, weightKg, goal }} />
        <button className="btn btn-primary btn-block" onClick={() => { onSave({ age, sex, heightCm, weightKg, goal, onboarded: true }); onClose(); }}><Icon name="check" size={17} /> Update my baseline</button>
      </div>
    </div>
  );
}
