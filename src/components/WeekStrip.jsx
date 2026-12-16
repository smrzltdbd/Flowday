import { useMemo } from 'react';
import Icon from './icons.jsx';
import {
  addDays, generateRoutineForDate, isValidDateString, isWeekendDate, tasksForDate, todayStr,
} from '../lib/engine.js';

const day = (date) => new Date(`${date}T12:00:00`);

export default function WeekStrip({ selectedDate, onSelect, tasks, profile, routine, metrics, officeWakeUp, workRhythm, onOpenCalendar }) {
  const activeDate = isValidDateString(selectedDate) ? selectedDate : todayStr();
  const d = day(activeDate);
  const mondayOffset = (d.getDay() + 6) % 7;
  const monday = addDays(activeDate, -mondayOffset);
  const today = todayStr();
  const dates = useMemo(() => Array.from({ length: 7 }, (_, index) => addDays(monday, index)), [monday]);
  const safeTasks = useMemo(() => Array.isArray(tasks) ? tasks : [], [tasks]);
  const counts = useMemo(() => {
    const result = {};
    dates.forEach((date) => {
      const dateTasks = tasksForDate(safeTasks, date);
      let expectedHealth = 0;
      if (profile?.onboarded && metrics && Array.isArray(routine) && routine.length) {
        try {
          expectedHealth = generateRoutineForDate(profile, metrics, date, 0, routine, officeWakeUp, workRhythm)
            .filter((item) => item?.kind === 'health').length;
        } catch { /* Keep the day strip usable with imperfect saved routine data. */ }
      }
      const existingHealth = dateTasks.filter((task) => task.kind === 'health').length;
      result[date] = dateTasks.length + Math.max(0, expectedHealth - existingHealth);
    });
    return result;
  }, [dates, safeTasks, profile, routine, metrics, officeWakeUp, workRhythm]);

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '6px 0 10px' }}>
      <div className="week-strip" style={{ flex: 1, minWidth: 0 }}>
        {dates.map((date) => {
          const x = day(date);
          const count = counts[date] || 0;
          const weekend = isWeekendDate(date, profile);
          return (
            <button
              key={date}
              className={`day-pill ${activeDate === date ? 'selected' : ''} ${date === today ? 'today-ring' : ''}`}
              onClick={() => onSelect(date)}
              aria-label={`${x.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}${date === today ? ', today' : ''}${count ? `, ${count} scheduled items` : ''}`}
            >
              <span className="dow">{x.toLocaleDateString(undefined, { weekday: 'short' })}</span>
              <span className="dnum">{x.getDate()}</span>
              <span className={`has-dot ${weekend ? 'ring' : ''}`} style={{ opacity: count ? 1 : 0 }} />
            </button>
          );
        })}
      </div>
      <button className="icon-btn" aria-label="Open full calendar" onClick={onOpenCalendar}><Icon name="cal" size={18} /></button>
    </div>
  );
}
