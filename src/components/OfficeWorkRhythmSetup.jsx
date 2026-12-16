import Icon from './icons.jsx';
import {
  analyzeOfficeAnchors, DEFAULT_DEPARTURE_CHECKLIST, formatDuration, normalizeWorkRhythm,
} from '../lib/engine.js';
import { BUILT_IN_RINGTONES, DEVICE_AUDIO_ID } from '../lib/alertAudio.js';

function Toggle({ value, label, onChange }) {
  return <button type="button" className={`switch ${value ? 'on' : ''}`} role="switch" aria-checked={value} aria-label={label} onClick={() => onChange(!value)} />;
}

export default function OfficeWorkRhythmSetup({ config, officeWakeUp, weekendDays, customAudio, onChange }) {
  const rhythm = normalizeWorkRhythm(config);
  const analysis = analyzeOfficeAnchors(rhythm, officeWakeUp, weekendDays);
  const ringtoneOptions = [
    { value: 'default', label: 'Scheduled-task tone' },
    ...BUILT_IN_RINGTONES.map((tone) => ({ value: tone.id, label: tone.label })),
    ...(customAudio?.id === DEVICE_AUDIO_ID ? [{ value: DEVICE_AUDIO_ID, label: `My audio · ${customAudio.name}` }] : []),
  ];
  const update = (patch) => onChange(normalizeWorkRhythm({
    ...rhythm,
    ...patch,
    anchorRingtones: { ...rhythm.anchorRingtones, ...patch.anchorRingtones },
    lateFinishAdjustments: patch.lateFinishAdjustments ?? rhythm.lateFinishAdjustments,
    checklistItems: patch.checklistItems ?? rhythm.checklistItems,
  }));
  const updateAnchorTone = (key, value) => update({ anchorRingtones: { [key]: value } });
  const toggleChecklistItem = (item) => {
    const checklistItems = rhythm.checklistItems.includes(item)
      ? rhythm.checklistItems.filter((value) => value !== item)
      : [...rhythm.checklistItems, item];
    update({ checklistItems });
  };

  return (
    <section className="office-rhythm-card glass-soft" aria-label="Office and work rhythm">
      <div className="office-rhythm-heading">
        <span className="office-rhythm-icon"><Icon name="briefcase" size={18} /></span>
        <div className="office-rhythm-copy"><b>Office &amp; Work Rhythm</b><small>Optional anchors shape full-month workdays and evening recovery.</small></div>
        <Toggle value={rhythm.enabled} label="Enable Office and Work Rhythm" onChange={(enabled) => update({ enabled })} />
      </div>

      {rhythm.enabled && <div className="office-rhythm-options">
        <div className="office-time-grid">
          <label>Leave for office<input className="input office-time-input" type="time" value={rhythm.leaveTime} onChange={(event) => update({ leaveTime: event.target.value })} /></label>
          <label>Office starts<input className="input office-time-input" type="time" value={rhythm.officeStartTime} onChange={(event) => update({ officeStartTime: event.target.value })} /></label>
          <label>Work finishes<input className="input office-time-input" type="time" value={rhythm.workFinishTime} onChange={(event) => update({ workFinishTime: event.target.value })} /></label>
        </div>

        <div className="office-analysis-grid" aria-label="Office time estimates">
          <div><small>ONE-WAY COMMUTE EST.</small><b>{analysis.commuteMinutes === null ? '—' : formatDuration(analysis.commuteMinutes)}</b></div>
          <div><small>WORKDAY SPAN</small><b>{analysis.workSpanMinutes === null ? '—' : formatDuration(analysis.workSpanMinutes)}</b></div>
        </div>
        <p className="office-estimate-note">Estimated from the anchors only; actual travel time can vary with traffic.</p>
        {analysis.warnings.length > 0 && <div className="office-warning-list" role="status">
          {analysis.warnings.map((warning) => <p key={warning}><Icon name="sparkles" size={14} />{warning}</p>)}
        </div>}

        <div className="office-subsection">
          <div className="office-setting-line"><div><b>Leaving Soon buffer</b><small>Ring before the scheduled departure time.</small></div>
            <div className="office-buffer-options" role="group" aria-label="Leaving Soon buffer">
              {[10, 15].map((minutes) => <button type="button" key={minutes} className={`office-buffer-pill ${rhythm.departureBuffer === minutes ? 'selected' : ''}`} aria-pressed={rhythm.departureBuffer === minutes} onClick={() => update({ departureBuffer: minutes })}>{minutes} min</button>)}
            </div>
          </div>
        </div>

        <div className="office-subsection">
          <div className="office-setting-line"><div><b>Departure checklist</b><small>Show these essentials in the Leaving Soon reminder.</small></div>
            <Toggle value={rhythm.checklistEnabled} label="Enable departure checklist" onChange={(checklistEnabled) => update({ checklistEnabled })} />
          </div>
          {rhythm.checklistEnabled && <div className="departure-checklist" role="group" aria-label="Departure checklist items">
            {DEFAULT_DEPARTURE_CHECKLIST.map((item) => <button type="button" key={item} className={`checklist-pill ${rhythm.checklistItems.includes(item) ? 'selected' : ''}`} aria-pressed={rhythm.checklistItems.includes(item)} onClick={() => toggleChecklistItem(item)}><Icon name={rhythm.checklistItems.includes(item) ? 'check' : 'plus'} size={13} />{item}</button>)}
          </div>}
        </div>

        <div className="office-subsection">
          <div className="office-setting-line"><div><b>Focus + short breaks</b><small>Place protected focus blocks with screen and movement resets.</small></div>
            <Toggle value={rhythm.focusBreaksEnabled} label="Schedule focus and short breaks" onChange={(focusBreaksEnabled) => update({ focusBreaksEnabled })} />
          </div>
        </div>

        <div className="anchor-tone-settings">
          <div className="anchor-tone-heading"><Icon name="music" size={15} /><span><b>Anchor sounds</b><small>Choose a tone for key workday reminders.</small></span></div>
          {[
            ['leave', 'Leaving Soon + departure'],
            ['officeStart', 'Office start'],
            ['workFinish', 'Work finish'],
          ].map(([key, label]) => (
            <label className="anchor-tone-row" key={key}>{label}
              <select className="input" value={ringtoneOptions.some((option) => option.value === rhythm.anchorRingtones[key]) ? rhythm.anchorRingtones[key] : 'default'} onChange={(event) => updateAnchorTone(key, event.target.value)}>
                {ringtoneOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
          ))}
          <p className="office-estimate-note">Built-in tones work offline. Device audio is available after choosing a file in Alert Sounds.</p>
        </div>
      </div>}
    </section>
  );
}
