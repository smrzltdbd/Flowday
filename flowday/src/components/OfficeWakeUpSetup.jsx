import Icon from './icons.jsx';
import { normalizeOfficeWakeUp, WEEKDAYS } from '../lib/engine.js';

export default function OfficeWakeUpSetup({ config, weekendDays, onChange, showSkip = false }) {
  const wakeUp = normalizeOfficeWakeUp(config, weekendDays);
  const update = (patch) => onChange({ ...wakeUp, ...patch });

  const toggleDay = (day) => {
    const days = wakeUp.days.includes(day)
      ? wakeUp.days.filter((value) => value !== day)
      : [...wakeUp.days, day].sort((a, b) => a - b);
    update({ days, daysCustomized: true });
  };

  return (
    <div className="wake-setup-card glass-soft">
      <div className="wake-setup-head">
        <span className="wake-setup-icon"><Icon name="clock" size={18} /></span>
        <span className="wake-setup-copy"><b>Daily Office Wake-Up</b><small>Optional alarm · works while FlowDay is open</small></span>
        <button
          type="button"
          className={`switch ${wakeUp.enabled ? 'on' : ''}`}
          role="switch"
          aria-checked={wakeUp.enabled}
          aria-label="Daily Office Wake-Up"
          onClick={() => update({ enabled: !wakeUp.enabled })}
        />
      </div>
      {wakeUp.enabled ? (
        <div className="wake-setup-options">
          <div className="wake-time-row">
            <label htmlFor="office-wake-time">Office Wake-Up Time</label>
            <div className="wake-time-input-wrap">
              <input
                id="office-wake-time"
                className="input wake-time-input"
                type="time"
                min="03:00"
                max="11:00"
                value={wakeUp.time}
                onChange={(event) => update({ time: event.target.value })}
              />
            </div>
          </div>
          <p className="wake-days-hint">Choose alarm days. Workdays are selected by default; toggle a weekend day on if you need it.</p>
          <div className="wake-day-grid" role="group" aria-label="Office wake-up days">
            {WEEKDAYS.map((day) => {
              const active = wakeUp.days.includes(day.value);
              return (
                <button
                  type="button"
                  key={day.value}
                  className={`wake-day-pill ${active ? 'selected' : ''}`}
                  aria-pressed={active}
                  aria-label={`${day.long}${active ? ', alarm on' : ', alarm off'}`}
                  onClick={() => toggleDay(day.value)}
                >{day.short}</button>
              );
            })}
          </div>
        </div>
      ) : (
        <p className="wake-setup-off-copy">Off for now. Your normal date-aware routine stays in place.</p>
      )}
      {showSkip && <button type="button" className="wake-skip-btn" onClick={() => update({ enabled: false })}>Skip for now</button>}
    </div>
  );
}
