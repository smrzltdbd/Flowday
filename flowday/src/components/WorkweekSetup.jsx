import Icon from './icons.jsx';
import { getWorkdaysPerWeek, normalizeWorkweekOffDays, offDaysForWorkdayCount, WEEKDAYS } from '../lib/engine.js';

export default function WorkweekSetup({ days, onChange }) {
  const selected = normalizeWorkweekOffDays(days);
  const workdays = getWorkdaysPerWeek(selected);
  const selectedNames = WEEKDAYS.filter((day) => selected.includes(day.value))
    .sort((a, b) => (a.value || 7) - (b.value || 7))
    .map((day) => day.short);

  const setCount = (count) => onChange(offDaysForWorkdayCount(selected, count));
  const toggleOffDay = (day) => {
    const next = selected.includes(day)
      ? selected.filter((value) => value !== day)
      : [...selected, day];
    if (next.length > 6) return;
    onChange(normalizeWorkweekOffDays(next));
  };

  return (
    <section className="workweek-card glass-soft" aria-label="Workdays and days off">
      <div className="workweek-heading">
        <span className="workweek-icon"><Icon name="cal" size={17} /></span>
        <div><b>Workdays per week</b><small>Choose 1–7. Your off-day selection stays in sync.</small></div>
      </div>
      <div className="workday-count-grid" role="group" aria-label="Number of workdays per week">
        {Array.from({ length: 7 }, (_, index) => index + 1).map((count) => (
          <button
            type="button"
            key={count}
            className={`workday-count-pill ${workdays === count ? 'selected' : ''}`}
            aria-pressed={workdays === count}
            onClick={() => setCount(count)}
          >{count}</button>
        ))}
      </div>
      <div className="workweek-status"><b>{workdays} workday{workdays === 1 ? '' : 's'}</b><span>·</span><span>{selected.length} off-day{selected.length === 1 ? '' : 's'}{selectedNames.length ? ` · ${selectedNames.join(', ')} off` : ''}</span></div>
      <div className="offday-selector-label"><span className="tiny muted">SELECT OFF-DAYS</span><small>Tap to change the weekly pattern.</small></div>
      <div className="workweek-day-grid" role="group" aria-label="Select days off">
        {WEEKDAYS.map((day) => {
          const active = selected.includes(day.value);
          const disabled = !active && selected.length >= 6;
          return (
            <button
              type="button"
              key={day.value}
              className={`workweek-day-pill ${active ? 'selected' : ''}`}
              aria-pressed={active}
              aria-label={`${day.long}${active ? ', off-day' : ', workday'}`}
              disabled={disabled}
              onClick={() => toggleOffDay(day.value)}
            >{day.short}</button>
          );
        })}
      </div>
    </section>
  );
}
