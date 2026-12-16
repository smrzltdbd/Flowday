import { nextPriority, normalizePriority } from '../lib/engine.js';

const LABELS = { low: 'LOW', medium: 'MED', high: 'HIGH' };
const LONG_LABELS = { low: 'Low', medium: 'Medium', high: 'High' };

export default function PriorityControl({ task, onChange, compact = false }) {
  const priority = normalizePriority(task?.priority);
  const next = nextPriority(priority);
  const label = LONG_LABELS[priority];
  const nextLabel = LONG_LABELS[next];
  return (
    <button
      type="button"
      className={`priority-cycle priority-${priority} ${compact ? 'compact' : ''}`}
      aria-label={`Priority ${label}. Click to set ${nextLabel}.`}
      title={`Priority: ${label} · click for ${nextLabel}`}
      disabled={!onChange || !task?.id}
      onClick={(event) => {
        event.stopPropagation();
        onChange?.(task.id, next);
      }}
    >
      <span className="priority-cycle-dot" aria-hidden="true" />
      <span>{compact ? LABELS[priority] : label}</span>
    </button>
  );
}
