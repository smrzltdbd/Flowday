import { useState } from 'react';
import { normalizeWeekendDays, WEEKDAYS, WEEKEND_PRESETS, weekendPreset } from '../lib/engine.js';

export default function WeekendSelector({ days, onChange, compact = false }) {
  const selected = normalizeWeekendDays(days);
  const signature = selected.join(',');
  const [customSignature, setCustomSignature] = useState(null);
  const mode = customSignature === signature ? 'custom' : weekendPreset(selected);

  const choosePreset = (preset) => {
    if (preset.id === 'custom') {
      setCustomSignature(signature);
      return;
    }
    setCustomSignature(null);
    onChange(preset.days);
  };

  const toggleDay = (day) => {
    const next = selected.includes(day)
      ? selected.filter((value) => value !== day)
      : [...selected, day];
    if (next.length > 6) return; // Keep at least one workday in the weekly rhythm.
    const normalized = normalizeWeekendDays(next);
    setCustomSignature(null);
    onChange(normalized);
  };

  return (
    <section className={`weekend-selector ${compact ? 'compact' : ''}`} aria-label="Weekend routine days">
      <div className="weekend-selector-head">
        <div><span className="tiny muted">DAYS OFF</span><p className="small muted weekend-selector-copy">Choose your days off; FlowDay will give them a gentler rhythm.</p></div>
      </div>
      <div className="weekend-preset-row" aria-label="Weekend presets">
        {WEEKEND_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className={`weekend-preset ${mode === preset.id ? 'active' : ''}`}
            aria-pressed={mode === preset.id}
            onClick={() => choosePreset(preset)}
          >{preset.label}</button>
        ))}
      </div>
      <div className="weekend-day-grid" role="group" aria-label="Choose weekend days">
        {WEEKDAYS.map((day) => {
          const active = selected.includes(day.value);
          const disabled = !active && selected.length >= 6;
          return (
            <button
              type="button"
              key={day.value}
              className={`weekend-day ${active ? 'selected' : ''}`}
              aria-pressed={active}
              aria-label={`${day.long}${active ? ', off-day' : ', workday'}`}
              disabled={disabled}
              onClick={() => toggleDay(day.value)}
            >{day.short}</button>
          );
        })}
      </div>
    </section>
  );
}
