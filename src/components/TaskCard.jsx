import { useRef, useState } from 'react';
import Icon from './icons.jsx';
import PriorityControl from './PriorityControl.jsx';
import { fmtTime, normalizePriority } from '../lib/engine.js';

export default function TaskCard({ task, isNow = false, onToggle, onSnooze, onEdit, onPriorityChange }) {
  const [dragX, setDragX] = useState(0);
  const drag = useRef(null);
  const skipClick = useRef(false);
  const health = task.kind === 'health';
  const priority = normalizePriority(task.priority);
  const icon = task.icon || (priority === 'high' ? 'zap' : 'focus');

  const pointerDown = (e) => {
    if (e.target.closest('button')) return;
    drag.current = { x: e.clientX, y: e.clientY, moved: false };
  };
  const pointerMove = (e) => {
    if (!drag.current) return;
    const dx = e.clientX - drag.current.x;
    const dy = e.clientY - drag.current.y;
    if (Math.abs(dx) > 7 && Math.abs(dx) > Math.abs(dy) * 1.15) {
      drag.current.moved = true;
      drag.current.lastDx = dx;
      setDragX(Math.max(-112, Math.min(112, dx * 0.72)));
    }
  };
  const pointerUp = () => {
    if (!drag.current) return;
    const dx = drag.current.lastDx || 0;
    const moved = drag.current.moved;
    drag.current = null;
    setDragX(0);
    if (moved && Math.abs(dx) > 74) {
      skipClick.current = true;
      window.setTimeout(() => { skipClick.current = false; }, 140);
      if (dx > 0) onToggle(task.id);
      else onSnooze(task.id, 15);
    }
  };

  const onClick = () => {
    if (skipClick.current) { skipClick.current = false; return; }
    onEdit(task);
  };

  return (
    <div className="tl-item" style={{ animationDelay: '0ms' }}>
      <span className={`tl-node ${health ? 'health' : ''} ${isNow ? 'now' : ''}`} />
      <div className={`task-wrap ${dragX < -20 ? 'swiping-left' : ''} ${dragX > 20 ? 'swiping-right' : ''}`}>
        <div className="swipe-bg right" aria-hidden="true"><span className="swipe-action"><Icon name="check" size={22} /><span>DONE</span></span></div>
        <div className="swipe-bg left" aria-hidden="true"><span className="swipe-action"><span>SNOOZE 15M</span><Icon name="clock" size={20} /></span></div>
        <div
          className={`task-card ${health ? 'is-health' : ''} ${priority === 'high' ? 'is-high' : ''} ${task.done ? 'done' : ''} ${dragX ? 'dragging' : ''}`}
          style={{ transform: `translateX(${dragX}px)` }}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={pointerUp}
          onPointerCancel={pointerUp}
          onClick={onClick}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.target.closest('button')) return;
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); }
          }}
          aria-label={`${task.title || 'Untitled item'}, ${fmtTime(task.start)}${task.done ? ', completed' : ''}`}
        >
          <span className="task-icon"><Icon name={icon} size={19} /></span>
          <span className="task-body">
            <span className="task-title-row">
              <span className="task-title">{task.title || 'Untitled item'}</span>
              <PriorityControl task={task} onChange={onPriorityChange} compact />
            </span>
            <span className="task-sub">{task.detail || (health ? 'Health habit' : 'Personal task')} · {health ? 'HEALTH' : 'TASK'}</span>
          </span>
          <span className="task-time">{fmtTime(task.start)}<br /><span className="faint" style={{ fontSize: 10.5 }}>{fmtTime(task.end)}</span></span>
          <button
            type="button"
            className={`check ${task.done ? 'on' : ''}`}
            aria-label={task.done ? 'Mark incomplete' : 'Mark complete'}
            onClick={(e) => { e.stopPropagation(); onToggle(task.id); }}
          ><Icon name="check" size={16} strokeWidth={2.5} /></button>
        </div>
      </div>
    </div>
  );
}
