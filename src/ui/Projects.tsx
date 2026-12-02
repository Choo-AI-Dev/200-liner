import { useState } from 'react';
import { short } from '../core/dates.ts';
import { HEALTH_LABEL } from '../core/progress.ts';
import { PROJECT_COLORS, type ID, type Task } from '../core/types.ts';
import { createProject, removeProject, updateProject, type Snapshot } from '../data/store.ts';
import { back, Empty, go, Icon, Modal, ProgressBar, TopBar } from './common.tsx';
import { QuickAdd } from './QuickAdd.tsx';
import { TaskRow } from './TaskRow.tsx';
import { downloadExcel } from './download.ts';

export function Projects({ s, creating }: { s: Snapshot; creating: boolean }) {
  const [name, setName] = useState('');
  const [open, setOpen] = useState(creating);
  const active = s.projects.filter((p) => !p.archived);
  const archived = s.projects.filter((p) => p.archived);

  const submit = async () => {
    const p = await createProject(name);
    setName('');
    setOpen(false);
    go(`/project/${p.id}`);
  };

  return (
    <div className="page">
      <TopBar
        title="프로젝트"
        right={
          <>
            <button className="btn small" onClick={() => void downloadExcel(s)} disabled={s.tasks.length === 0}>
              엑셀
            </button>
            <button className="btn small primary" onClick={() => setOpen(true)}>
              새 프로젝트
            </button>
          </>
        }
      />
      {active.length === 0 && <Empty>아직 프로젝트가 없습니다.</Empty>}
      <div className="card-list">
        {active.map((p) => {
          const pe = s.projectEvals.get(p.id)!;
          return (
            <button key={p.id} className="card proj-card" onClick={() => go(`/project/${p.id}`)}>
              <span className="proj-name">
                <i style={{ background: p.color }} />
                {p.name}
              </span>
              <span className="proj-stat">
                {pe.late > 0 && <span className="badge badge-late">지연 {pe.late}</span>}
                {pe.risk > 0 && <span className="badge badge-risk">주의 {pe.risk}</span>}
                <b>{pe.progress}%</b>
              </span>
              <ProgressBar value={pe.progress} health={pe.health} />
              <small className="muted">
                업무 {pe.done}/{pe.total} 완료 · {HEALTH_LABEL[pe.health]}
                {pe.start && pe.end ? ` · ${short(pe.start)} ~ ${short(pe.end)}` : ''}
              </small>
            </button>
          );
        })}
      </div>
      {archived.length > 0 && (
        <section className="card">
          <h3 className="sec-title">보관한 프로젝트</h3>
          {archived.map((p) => (
            <button key={p.id} className="link-row" onClick={() => go(`/project/${p.id}`)}>
              {p.name}
            </button>
          ))}
        </section>
      )}
      <Modal open={open} title="새 프로젝트" onClose={() => setOpen(false)}>
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <label>
            프로젝트 이름
            <input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 신규 라인 검사 자동화" />
          </label>
          <div className="row-gap end">
            <button type="submit" className="btn primary">
              만들기
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export function ProjectDetail({ s, id }: { s: Snapshot; id: ID }) {
  const p = s.projectById.get(id);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [hideDone, setHideDone] = useState(false);
  if (!p) return <Missing />;
  const pe = s.projectEvals.get(p.id)!;

  const tree: { t: Task; depth: number }[] = [];
  const kids = (pid: ID | null) =>
    s.tasks
      .filter((t) => t.projectId === p.id && (t.parentId ?? null) === pid && !(hideDone && t.status === 'done'))
      .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') || a.order - b.order);
  const walk = (pid: ID | null, depth: number) => {
    for (const t of kids(pid)) {
      tree.push({ t, depth });
      walk(t.id, depth + 1);
    }
  };
  walk(null, 0);

  return (
    <div className="page">
      <TopBar
        onBack={() => back('/projects')}
        title={
          <span className="proj-name">
            <i style={{ background: p.color }} />
            {p.name}
          </span>
        }
        right={
          <button className="btn small" onClick={() => setEditing(true)}>
            편집
          </button>
        }
      />
      <section className="card">
        <div className="proj-stat big">
          <b>{pe.progress}%</b>
          <span className="muted">
            {HEALTH_LABEL[pe.health]}
            {pe.start && pe.end ? ` · ${short(pe.start)} ~ ${short(pe.end)}` : ''}
          </span>
        </div>
        <ProgressBar value={pe.progress} health={pe.health} />
      </section>

      <section className="card">
        <div className="sec-head">
          <h3 className="sec-title">업무</h3>
          <label className="switch">
            <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> 완료 숨기기
          </label>
        </div>
        {tree.length === 0 && <p className="muted pad">업무를 추가해 보세요.</p>}
        {tree.map(({ t, depth }) => (
          <TaskRow key={t.id} t={t} s={s} showProject={false} depth={depth} />
        ))}
        <button className="add-row" onClick={() => setAdding(true)}>
          <Icon name="plus" size={16} /> 업무 추가
        </button>
      </section>

      <QuickAdd open={adding} onClose={() => setAdding(false)} s={s} projectId={p.id} />
      <EditProject open={editing} onClose={() => setEditing(false)} s={s} id={p.id} />
    </div>
  );
}

function EditProject({ open, onClose, s, id }: { open: boolean; onClose: () => void; s: Snapshot; id: ID }) {
  const p = s.projectById.get(id)!;
  const [name, setName] = useState(p.name);
  return (
    <Modal open={open} title="프로젝트 편집" onClose={onClose}>
      <div className="form">
        <label>
          이름
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void updateProject(id, { name: name.trim() || p.name })} />
        </label>
        <div>
          <span className="label">색</span>
          <div className="swatches">
            {PROJECT_COLORS.map((c) => (
              <button key={c} className={`swatch${p.color === c ? ' on' : ''}`} style={{ background: c }} aria-label={c} onClick={() => void updateProject(id, { color: c })} />
            ))}
          </div>
        </div>
        <div className="row-gap">
          <button className="btn" onClick={() => void updateProject(id, { archived: !p.archived })}>
            {p.archived ? '보관 해제' : '보관하기'}
          </button>
          <button
            className="btn danger"
            onClick={() => {
              if (confirm(`'${p.name}' 프로젝트와 그 안의 업무·노트를 모두 삭제할까요?`)) {
                void removeProject(id);
                onClose();
                go('/projects');
              }
            }}
          >
            삭제
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function Missing() {
  return (
    <div className="page">
      <TopBar onBack={() => back('/')} title="찾을 수 없음" />
      <Empty>삭제되었거나 아직 동기화되지 않은 항목입니다.</Empty>
    </div>
  );
}
