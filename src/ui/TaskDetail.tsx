import { useEffect, useState } from 'react';
import { daysBetween, short } from '../core/dates.ts';
import type { TaskEval } from '../core/progress.ts';
import { PRIORITY_LABEL, STATUS_LABEL, type ID, type Task, type TaskStatus } from '../core/types.ts';
import { createNote, createTask, removeTask, resetBaseline, updateTask, type Snapshot } from '../data/store.ts';
import { back, go, HealthBadge, Icon, ProgressBar, TopBar } from './common.tsx';
import { Missing } from './Projects.tsx';
import { TaskRow } from './TaskRow.tsx';

export function TaskDetail({ s, id }: { s: Snapshot; id: ID }) {
  const t = s.taskById.get(id);
  const [tab, setTab] = useState<'sub' | 'notes'>('sub');
  const [title, setTitle] = useState(t?.title ?? '');
  const [desc, setDesc] = useState(t?.description ?? '');
  const [newSub, setNewSub] = useState('');

  useEffect(() => {
    setTitle(t?.title ?? '');
    setDesc(t?.description ?? '');
    // 다른 업무로 이동했거나 동기화로 내용이 바뀌었을 때만 입력값을 갈아 끼운다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, t?.updatedAt]);

  if (!t) return <Missing />;
  const ev = s.evals.get(t.id)!;
  const project = s.projectById.get(t.projectId);
  const parent = t.parentId ? s.taskById.get(t.parentId) : undefined;
  const children = s.tasks.filter((c) => c.parentId === t.id).sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  const notes = s.notes.filter((n) => n.taskId === t.id);
  const set = (patch: Partial<Task>) => void updateTask(t.id, patch);

  const descendants = (pid: ID): Task[] => s.tasks.filter((c) => c.parentId === pid).flatMap((c) => [c, ...descendants(c.id)]);
  const moveProject = (projectId: ID) => {
    set({ projectId });
    for (const d of descendants(t.id)) void updateTask(d.id, { projectId });
  };

  const addSub = async () => {
    if (!newSub.trim()) return;
    await createTask({ projectId: t.projectId, parentId: t.id, title: newSub });
    setNewSub('');
  };

  return (
    <div className="page">
      <TopBar
        onBack={() => back(project ? `/project/${project.id}` : '/')}
        title="업무"
        right={
          <button
            className="icon-btn"
            aria-label="업무 삭제"
            onClick={() => {
              if (confirm(`'${t.title}'와 하위 업무·노트를 삭제할까요?`)) {
                void removeTask(t.id);
                back('/');
              }
            }}
          >
            <Icon name="trash" />
          </button>
        }
      />

      <div className="crumb">
        {project && (
          <button className="proj-chip" onClick={() => go(`/project/${project.id}`)}>
            <i style={{ background: project.color }} />
            {project.name}
          </button>
        )}
        {parent && (
          <>
            <span className="muted">›</span>
            <button className="link" onClick={() => go(`/task/${parent.id}`)}>
              {parent.title}
            </button>
          </>
        )}
      </div>

      <input className="title-input" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => title.trim() && title !== t.title && set({ title: title.trim() })} aria-label="업무 이름" />

      <section className={`card status-card health-${ev.health}`}>
        <div className="status-top">
          <b className="big-num">{ev.progress}%</b>
          <span className="status-text">
            <HealthBadge health={t.status === 'done' ? 'done' : ev.ownHealth === 'late' ? 'late' : ev.health} slip={ev.slipDays} />
            <span className="muted">{healthText(t, ev, s.today)}</span>
          </span>
        </div>
        <ProgressBar value={ev.progress} health={t.status === 'done' ? 'done' : ev.health} />
        {ev.elapsed !== null && t.status !== 'done' && (
          <div className="elapsed">
            <span>시간 경과 {Math.round(ev.elapsed)}%</span>
            <span className="elapsed-track">
              <span style={{ width: `${ev.elapsed}%` }} />
            </span>
          </div>
        )}
        {t.baseline?.dueDate && (
          <p className="muted small">
            기준 일정 {short(t.baseline.startDate)} ~ {short(t.baseline.dueDate)}
            {ev.slipDays > 0 && <b className="text-late"> · {ev.slipDays}일 밀림</b>}
            <button className="link small" onClick={() => confirm('지금 일정을 새 기준 일정으로 저장할까요?') && void resetBaseline(t.id)}>
              기준 다시 잡기
            </button>
          </p>
        )}
      </section>

      <section className="card form">
        <div>
          <span className="label">상태</span>
          <div className="seg wide">
            {(Object.keys(STATUS_LABEL) as TaskStatus[]).map((k) => (
              <button key={k} className={t.status === k ? 'on' : ''} onClick={() => set({ status: k })}>
                {STATUS_LABEL[k]}
              </button>
            ))}
          </div>
        </div>
        <div className="two">
          <label>
            시작일
            <input type="date" value={t.startDate ?? ''} onChange={(e) => set({ startDate: e.target.value || null })} />
          </label>
          <label>
            마감일
            <input type="date" value={t.dueDate ?? ''} min={t.startDate ?? undefined} onChange={(e) => set({ dueDate: e.target.value || null })} />
          </label>
        </div>
        {children.length === 0 ? (
          <label>
            진척률 {t.progressManual ?? 0}%
            <input type="range" min={0} max={100} step={10} value={t.progressManual ?? 0} onChange={(e) => set({ progressManual: Number(e.target.value) })} />
          </label>
        ) : (
          <p className="muted small">진척률은 하위 업무 {ev.doneChildCount}/{ev.childCount}개 완료 기준으로 자동 계산됩니다.</p>
        )}
        <div className="two">
          <label>
            우선순위
            <select value={t.priority} onChange={(e) => set({ priority: Number(e.target.value) as Task['priority'] })}>
              {PRIORITY_LABEL.map((l, i) => (
                <option key={l} value={i}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          {!t.parentId && (
            <label>
              프로젝트
              <select value={t.projectId} onChange={(e) => moveProject(e.target.value)}>
                {s.projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <label>
          설명
          <textarea rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} onBlur={() => desc !== t.description && set({ description: desc })} placeholder="업무 목표, 참고 링크 등" />
        </label>
      </section>

      <div className="tabs">
        <button className={tab === 'sub' ? 'on' : ''} onClick={() => setTab('sub')}>
          하위 업무 {children.length > 0 && <small>{children.length}</small>}
        </button>
        <button className={tab === 'notes' ? 'on' : ''} onClick={() => setTab('notes')}>
          노트·회의록 {notes.length > 0 && <small>{notes.length}</small>}
        </button>
      </div>

      {tab === 'sub' ? (
        <section className="card">
          {children.map((c) => (
            <TaskRow key={c.id} t={c} s={s} showProject={false} />
          ))}
          <form
            className="inline-add"
            onSubmit={(e) => {
              e.preventDefault();
              void addSub();
            }}
          >
            <Icon name="plus" size={16} />
            <input value={newSub} onChange={(e) => setNewSub(e.target.value)} placeholder="하위 업무 입력 후 Enter" aria-label="하위 업무 추가" />
          </form>
        </section>
      ) : (
        <section className="card">
          <div className="row-gap pad">
            <button className="btn small primary" onClick={async () => go(`/note/${(await createNote(t.id, 'meeting')).id}`)}>
              새 회의록
            </button>
            <button className="btn small" onClick={async () => go(`/note/${(await createNote(t.id, 'general')).id}`)}>
              새 메모
            </button>
          </div>
          {notes.length === 0 && <p className="muted pad">이 업무에 대한 회의록이나 메모를 남겨 보세요.</p>}
          {notes.map((n) => (
            <button key={n.id} className="note-row" onClick={() => go(`/note/${n.id}`)}>
              <span className={`note-type ${n.type}`}>{n.type === 'meeting' ? '회의록' : '메모'}</span>
              <span className="note-main">
                <b>{n.title || '(제목 없음)'}</b>
                <small className="muted">
                  {short(n.date)} · {preview(n.body)}
                </small>
              </span>
              <Icon name="chevron" size={16} />
            </button>
          ))}
        </section>
      )}
    </div>
  );
}

function preview(body: string): string {
  const line = body
    .split('\n')
    .map((l) => l.replace(/^[#>\-*\s[\]x]+/i, '').replace(/\*\*/g, '').trim())
    .find((l) => l.length > 0);
  return (line ?? '내용 없음').slice(0, 40);
}

function healthText(t: Task, ev: TaskEval, today: string): string {
  if (t.status === 'done') return '완료됨';
  if (t.status === 'hold') return '보류 중';
  if (ev.ownHealth === 'late' && t.dueDate) return `마감이 ${daysBetween(t.dueDate, today)}일 지났습니다`;
  if (ev.health === 'late') return '하위 업무 중 지연이 있습니다';
  if (ev.health === 'risk' && ev.elapsed !== null && ev.ownHealth === 'risk') return `시간 경과가 진척보다 ${Math.round(ev.elapsed - ev.progress)}%p 앞서 있습니다`;
  if (ev.health === 'risk') return '하위 업무 중 주의가 있습니다';
  if (ev.health === 'none') return '마감일을 넣으면 지연 여부를 판단합니다';
  return '계획대로 진행 중';
}
