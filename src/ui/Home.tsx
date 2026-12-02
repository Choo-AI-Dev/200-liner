import { useState } from 'react';
import { addDays, short } from '../core/dates.ts';
import { HEALTH_LABEL } from '../core/progress.ts';
import { LINE_LIMIT } from '../core/types.ts';
import { countOpenLines } from '../core/export.ts';
import { seedSample, type Snapshot } from '../data/store.ts';
import { Empty, go, ProgressBar } from './common.tsx';
import { QuickAdd } from './QuickAdd.tsx';
import { TaskRow } from './TaskRow.tsx';
import { downloadExcel } from './download.ts';

export function Home({ s }: { s: Snapshot }) {
  const [adding, setAdding] = useState(false);
  const open = s.tasks.filter((t) => t.status !== 'done' && t.status !== 'hold');
  const late = open.filter((t) => s.evals.get(t.id)?.ownHealth === 'late').sort(byDue);
  const risk = open.filter((t) => s.evals.get(t.id)?.ownHealth === 'risk').sort(byDue);
  const week = addDays(s.today, 7);
  const upcoming = open.filter((t) => t.dueDate && t.dueDate >= s.today && t.dueDate <= week && s.evals.get(t.id)?.ownHealth !== 'risk').sort(byDue);
  const dueToday = open.filter((t) => t.dueDate === s.today).length;
  const in7 = open.filter((t) => t.dueDate && t.dueDate >= s.today && t.dueDate <= week).length;

  if (s.loaded && s.projects.length === 0) {
    return (
      <div className="page">
        <Empty>
          <h2>업무와 일정을 한곳에서</h2>
          <p>프로젝트를 만들고 업무를 넣으면, 진척도와 지연 여부를 자동으로 보여 줍니다.</p>
          <div className="row-gap">
            <button className="btn primary" onClick={() => go('/projects/new')}>
              첫 프로젝트 만들기
            </button>
            <button className="btn" onClick={() => void seedSample()}>
              예시 데이터로 둘러보기
            </button>
          </div>
        </Empty>
      </div>
    );
  }

  return (
    <div className="page">
      <LineMeter s={s} />
      <div className="tiles">
        <Tile label="오늘 마감" value={dueToday} />
        <Tile label="지연" value={late.length} tone={late.length ? 'late' : undefined} />
        <Tile label="주의" value={risk.length} tone={risk.length ? 'risk' : undefined} />
        <Tile label="7일 내 마감" value={in7} />
      </div>

      {late.length > 0 && (
        <section className="card">
          <h3 className="sec-title text-late">지연 · 마감이 지났는데 끝나지 않은 업무</h3>
          {late.map((t) => (
            <TaskRow key={t.id} t={t} s={s} />
          ))}
        </section>
      )}

      {risk.length > 0 && (
        <section className="card">
          <h3 className="sec-title text-risk">주의 · 시간 경과에 비해 진척이 느린 업무</h3>
          {risk.map((t) => (
            <TaskRow key={t.id} t={t} s={s} />
          ))}
        </section>
      )}

      <section className="card">
        <h3 className="sec-title">다가오는 마감 · {short(s.today)} ~ {short(week)}</h3>
        {upcoming.length ? upcoming.map((t) => <TaskRow key={t.id} t={t} s={s} />) : <p className="muted pad">7일 안에 마감인 업무가 없습니다.</p>}
      </section>

      <section className="card">
        <h3 className="sec-title">프로젝트 진척</h3>
        {s.projects
          .filter((p) => !p.archived)
          .map((p) => {
            const pe = s.projectEvals.get(p.id)!;
            return (
              <button key={p.id} className="proj-line" onClick={() => go(`/project/${p.id}`)}>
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
                  {pe.end ? ` · 마감 ${short(pe.end)}` : ''}
                </small>
              </button>
            );
          })}
      </section>

      <button className="fab" onClick={() => setAdding(true)} aria-label="업무 추가">
        +
      </button>
      <QuickAdd open={adding} onClose={() => setAdding(false)} s={s} />
    </div>
  );
}

function Tile({ label, value, tone }: { label: string; value: number; tone?: 'late' | 'risk' }) {
  return (
    <div className={`tile${tone ? ` tile-${tone}` : ''}`}>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

function byDue(a: { dueDate: string | null }, b: { dueDate: string | null }) {
  return (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999');
}

function LineMeter({ s }: { s: Snapshot }) {
  const lines = countOpenLines(s.tasks, s.projects);
  const over = lines > LINE_LIMIT;
  return (
    <div className={`line-meter${over ? ' over' : ''}`}>
      <div className="line-meter-top">
        <span>
          <b>{lines}</b> / {LINE_LIMIT}줄
        </span>
        <span className="muted">진행 중인 업무</span>
      </div>
      <div className="bar thin">
        <div className="bar-fill" style={{ width: `${Math.min(100, (lines / LINE_LIMIT) * 100)}%`, background: over ? 'var(--risk)' : 'var(--accent)' }} />
      </div>
      {over && <small>200줄을 넘었습니다. 끝난 업무는 완료로 바꾸고, 비슷한 업무는 하나로 묶어 보세요.</small>}
      <button className="link small meter-link" onClick={() => void downloadExcel(s)}>
        엑셀로 내려받기
      </button>
    </div>
  );
}
