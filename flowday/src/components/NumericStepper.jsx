import { useEffect, useRef, useState } from 'react';

const roundTo = (value, precision) => {
  const factor = 10 ** precision;
  return Math.round(value * factor) / factor;
};
const formatNumber = (value, precision) => String(roundTo(Number(value) || 0, precision));

export default function NumericStepper({
  value, onChange, min, max, step = 1, precision = 0, inputMode = 'numeric',
  label, compact = false, className = '',
}) {
  const [draft, setDraft] = useState(() => formatNumber(value, precision));
  const [editing, setEditing] = useState(false);
  const inputRef = useRef(null);
  const valueRef = useRef(value);
  const skipNextBlur = useRef(false);

  useEffect(() => { valueRef.current = value; }, [value]);

  const normalize = (candidate) => roundTo(Math.min(max, Math.max(min, candidate)), precision);
  const visibleValue = editing ? draft : formatNumber(value, precision);

  const commitDraft = () => {
    const raw = draft.trim();
    const parsed = raw === '' ? valueRef.current : Number(raw);
    const next = normalize(Number.isFinite(parsed) ? parsed : valueRef.current);
    valueRef.current = next;
    onChange(next);
    setDraft(formatNumber(next, precision));
    setEditing(false);
  };

  const handleChange = (event) => {
    const raw = event.target.value;
    setDraft(raw);
    setEditing(true);
    if (raw.trim() === '') return;
    const parsed = Number(raw);
    if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
      const next = normalize(parsed);
      valueRef.current = next;
      onChange(next);
    }
  };

  const adjust = (direction) => {
    const raw = draft.trim();
    const parsed = raw === '' ? NaN : Number(raw);
    const focused = inputRef.current === document.activeElement;
    const base = focused && Number.isFinite(parsed) && parsed >= min && parsed <= max
      ? normalize(parsed)
      : valueRef.current;
    const next = normalize(base + step * direction);
    valueRef.current = next;
    onChange(next);
    setDraft(formatNumber(next, precision));
    setEditing(focused);
  };

  const handleFocus = (event) => {
    valueRef.current = value;
    setDraft(formatNumber(value, precision));
    setEditing(true);
    try { event.target.select(); } catch { /* some browsers don't expose text selection for number inputs */ }
  };

  const handleBlur = () => {
    if (skipNextBlur.current) {
      skipNextBlur.current = false;
      return;
    }
    commitDraft();
  };

  const handleKeyDown = (event) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    skipNextBlur.current = true;
    commitDraft();
    event.currentTarget.blur();
  };

  return (
    <div className={`stepper numeric-stepper ${compact ? 'compact' : ''} ${className}`.trim()}>
      <button
        type="button"
        className="step-btn"
        aria-label={`Decrease ${label || 'value'}`}
        onClick={() => adjust(-1)}
      >−</button>
      <input
        ref={inputRef}
        className="input stepper-input"
        type="number"
        inputMode={inputMode}
        min={min}
        max={max}
        step={precision ? 'any' : 1}
        value={visibleValue}
        aria-label={label || 'Value'}
        autoComplete="off"
        enterKeyHint="done"
        onFocus={handleFocus}
        onChange={handleChange}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
      />
      <button
        type="button"
        className="step-btn"
        aria-label={`Increase ${label || 'value'}`}
        onClick={() => adjust(1)}
      >+</button>
    </div>
  );
}
