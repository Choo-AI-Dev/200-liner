import type { Task } from '../core/types.ts';
import { updateTask, type Snapshot } from '../data/store.ts';
import { DueText, go, HealthBadge, Icon, ProgressBar } from './common.tsx';

export function TaskRow({ t, s, showProject = true, depth = 0 }: { t: Task; s: Snapshot; showProject?: boolean; depth?: number }) {
  const ev = s.evals.get(t.id);
  const p = s.projectById.get(t.projectId);
  const done = t.status === 'done';
  const parent = t.parentId ? s.taskById.get(t.parentId) : undefined;
  return (
    <div className={`task-row${done ? ' is-done' : ''}`} style={{ paddingLeft: 12 + depth * 22 }}>
      <button
        className={`check${done ? ' on' : ''}`}
        aria-label={done ? '완료 취소' : '완료로 표시'}
        onClick={(e) => {
          e.stopPropagation();
          void updateTask(t.id, { status: done ? 'todo' : 'done' });
        }}
      >
        {done && <Icon name="check" size={14} />}
      </button>
      <button className="task-main" onClick={() => go(`/task/${t.id}`)}>
        <span className="task-title">{t.title}</span>
        <span className="task-meta">
          {showProject && p && (
            <span className="proj-chip">
              <i style={{ background: p.color }} />
              {p.name}
              {parent ? ` › ${parent.title}` : ''}
            </span>
          )}
          <DueText due={t.dueDate} today={s.today} done={done} />
          {ev && ev.childCount > 0 && (
            <span className="muted">
              하위 {ev.doneChildCount}/{ev.childCount}
            </span>
          )}
        </span>
      </button>
      <span className="task-side">
        {ev && !done && <HealthBadge health={ev.ownHealth === 'late' ? 'late' : ev.health} slip={ev.slipDays} />}
        {ev && !done && (ev.childCount > 0 || t.progressManual !== null) && (
          <span className="mini-progress">
            <ProgressBar value={ev.progress} health={ev.health} thin />
            <small>{ev.progress}%</small>
          </span>
        )}
      </span>
    </div>
  );
}
