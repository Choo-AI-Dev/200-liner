import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { addDays, dayNumber, daysBetween, short } from '../core/dates.ts';
import type { Health } from '../core/progress.ts';
import type { ID, Project, Task } from '../core/types.ts';
import { getSettings, setSettings } from '../data/settings.ts';
import { updateTask, type Snapshot } from '../data/store.ts';
import { Empty, go, HEALTH_VAR, TopBar } from './common.tsx';

const ROW = 38;
const HEAD = 46;

type Row = { kind: 'project'; p: Project } | { kind: 'task'; t: Task; depth: number };

interface Drag {
  id: ID;
  mode: 'move' | 'resize';
  x0: number;
  delta: number;
  started: boolean;
}

export function Timeline({ s }: { s: Snapshot }) {
  const scale = getSettings().timelineScale;
  const px = scale === 'week' ? 30 : 11;
  const [hideDone, setHideDone] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<ID>>(new Set());
  const [drag, setDrag] = useState<Drag | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => {
    const out: Row[] = [];
    const byParent = new Map<string, Task[]>();
    for (const t of s.tasks) {
      if (hideDone && t.status === 'done') continue;
      const k = `${t.projectId}:${t.parentId ?? ''}`;
      const list = byParent.get(k);
      if (list) list.push(t);
      else byParent.set(k, [t]);
    }
    const sortFn = (a: Task, b: Task) => (a.startDate ?? a.dueDate ?? '9999').localeCompare(b.startDate ?? b.dueDate ?? '9999') || a.order - b.order;
    const walk = (pid: ID, parent: ID | null, depth: number) => {
      for (const t of (byParent.get(`${pid}:${parent ?? ''}`) ?? []).sort(sortFn)) {
        out.push({ kind: 'task', t, depth });
        walk(pid, t.id, depth + 1);
      }
    };
    for (const p of s.projects) {
      if (p.archived) continue;
      out.push({ kind: 'project', p });
      if (!collapsed.has(p.id)) walk(p.id, null, 0);
    }
    return out;
  }, [s, hideDone, collapsed]);

  // 날짜 범위: 업무 전체 + 오늘 앞뒤 여유
  const [d0, d1] = useMemo(() => {
    let lo = addDays(s.today, -10);
    let hi = addDays(s.today, 30);
    for (const t of s.tasks) {
      for (const d of [t.startDate, t.dueDate, t.baseline?.startDate, t.baseline?.dueDate]) {
        if (!d) continue;
        if (d < lo) lo = d;
        if (d > hi) hi = d;
      }
    }
    return [addDays(lo, -3), addDays(hi, 7)];
  }, [s]);

  const days = daysBetween(d0, d1) + 1;
  const width = days * px;
  const height = HEAD + rows.length * ROW + 8;
  const x = (d: string) => daysBetween(d0, d) * px;
  const todayX = x(s.today);

  useEffect(() => {
    if (scroller.current) scroller.current.scrollLeft = Math.max(0, todayX - (scroller.current.clientWidth * 0.3));
    // 처음 열 때와 배율을 바꿀 때만 오늘로 맞춘다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [px]);

  const ticks = useMemo(() => {
    const out: { d: string; label: string; month: boolean; weekend: boolean }[] = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(d0, i);
      const dow = new Date(dayNumber(d) * 86_400_000).getUTCDay();
      const dd = Number(d.slice(8));
      const month = dd === 1;
      const show = scale === 'week' ? true : dow === 1;
      out.push({ d, label: show ? String(dd) : '', month, weekend: dow === 0 || dow === 6 });
    }
    return out;
  }, [d0, days, scale]);

  const onDown = (e: RPointerEvent<SVGGElement>, t: Task, barRight: number) => {
    const svg = (e.currentTarget as SVGGElement).ownerSVGElement;
    const svgX = svg ? e.clientX - svg.getBoundingClientRect().left : 0;
    const mode = barRight - svgX < 12 ? 'resize' : 'move';
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    setDrag({ id: t.id, mode, x0: e.clientX, delta: 0, started: false });
  };
  const onMove = (e: RPointerEvent<SVGGElement>) => {
    if (!drag) return;
    const dx = e.clientX - drag.x0;
    const started = drag.started || Math.abs(dx) > 6;
    setDrag({ ...drag, started, delta: started ? Math.round(dx / px) : 0 });
  };
  const onUp = (t: Task) => {
    if (!drag) return;
    const { started, delta, mode } = drag;
    setDrag(null);
    if (!started) {
      go(`/task/${t.id}`);
      return;
    }
    if (!delta) return;
    if (mode === 'move') {
      void updateTask(t.id, {
        startDate: t.startDate ? addDays(t.startDate, delta) : null,
        dueDate: t.dueDate ? addDays(t.dueDate, delta) : null,
      });
    } else if (t.dueDate) {
      const nd = addDays(t.dueDate, delta);
      void updateTask(t.id, { dueDate: t.startDate && nd < t.startDate ? t.startDate : nd });
    }
  };

  if (s.projects.length === 0) {
    return (
      <div className="page">
        <TopBar title="타임라인" />
        <Empty>프로젝트와 업무를 만들면 여기에 일정 막대가 나타납니다.</Empty>
      </div>
    );
  }

  return (
    <div className="page page-wide">
      <TopBar
        title="타임라인"
        right={
          <div className="seg">
            <button className={scale === 'week' ? 'on' : ''} onClick={() => setSettings({ timelineScale: 'week' })}>
              일
            </button>
            <button className={scale === 'month' ? 'on' : ''} onClick={() => setSettings({ timelineScale: 'month' })}>
              주
            </button>
          </div>
        }
      />
      <div className="tl-tools">
        <label className="switch">
          <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} /> 완료 숨기기
        </label>
        <button className="btn small" onClick={() => scroller.current && (scroller.current.scrollLeft = Math.max(0, todayX - scroller.current.clientWidth * 0.3))}>
          오늘로
        </button>
        <span className="legend">
          <i style={{ background: HEALTH_VAR.ok }} />정상 <i style={{ background: HEALTH_VAR.risk }} />주의 <i style={{ background: HEALTH_VAR.late }} />지연
          <i style={{ background: HEALTH_VAR.done }} />완료 <i className="ghost" />기준 일정
        </span>
      </div>

      <div className="tl-wrap">
        <div className="tl-names" style={{ height }}>
          <div className="tl-head" style={{ height: HEAD }} />
          {rows.map((r) =>
            r.kind === 'project' ? (
              <button
                key={r.p.id}
                className="tl-name tl-proj"
                style={{ height: ROW }}
                onClick={() =>
                  setCollapsed((c) => {
                    const n = new Set(c);
                    if (n.has(r.p.id)) n.delete(r.p.id);
                    else n.add(r.p.id);
                    return n;
                  })
                }
              >
                <span className="caret">{collapsed.has(r.p.id) ? '▸' : '▾'}</span>
                <i style={{ background: r.p.color }} />
                {r.p.name}
              </button>
            ) : (
              <button key={r.t.id} className={`tl-name${r.t.status === 'done' ? ' is-done' : ''}${!r.t.startDate && !r.t.dueDate ? ' no-date' : ''}`} style={{ height: ROW, paddingLeft: 10 + r.depth * 14 }} onClick={() => go(`/task/${r.t.id}`)}>
                {r.t.title}
              </button>
            ),
          )}
        </div>

        <div className="tl-scroll" ref={scroller}>
          <svg width={width} height={height} className="tl-svg" role="img" aria-label="업무 타임라인">
            {/* 주말 음영과 날짜 */}
            {ticks.map((tk, i) => (
              <g key={tk.d}>
                {tk.weekend && <rect x={i * px} y={HEAD} width={px} height={height - HEAD} className="tl-weekend" />}
                {(tk.month || i === 0) && (
                  <text x={i * px + 3} y={16} className="tl-month">
                    {Number(tk.d.slice(5, 7))}월
                  </text>
                )}
                {tk.label && (
                  <text x={i * px + px / 2} y={36} textAnchor="middle" className={`tl-day${tk.d === s.today ? ' today' : ''}`}>
                    {tk.label}
                  </text>
                )}
                {(scale === 'week' || tk.label) && <line x1={i * px} x2={i * px} y1={HEAD - 6} y2={height} className="tl-grid" />}
              </g>
            ))}
            <line x1={0} x2={width} y1={HEAD} y2={HEAD} className="tl-axis" />

            {rows.map((r, i) => {
              const y = HEAD + i * ROW;
              if (r.kind === 'project') {
                const pe = s.projectEvals.get(r.p.id)!;
                if (!pe.start || !pe.end) return <rect key={r.p.id} x={0} y={y} width={width} height={ROW} className="tl-proj-band" />;
                const bx = x(pe.start);
                const bw = (daysBetween(pe.start, pe.end) + 1) * px;
                return (
                  <g key={r.p.id}>
                    <rect x={0} y={y} width={width} height={ROW} className="tl-proj-band" />
                    <rect x={bx} y={y + 14} width={bw} height={10} rx={5} fill={r.p.color} opacity={0.25} />
                    <rect x={bx} y={y + 14} width={(bw * pe.progress) / 100} height={10} rx={5} fill={r.p.color} />
                    <text x={bx + bw + 6} y={y + 23} className="tl-label">
                      {pe.progress}%
                    </text>
                  </g>
                );
              }
              return <TaskBar key={r.t.id} t={r.t} y={y} s={s} x={x} px={px} drag={drag?.id === r.t.id ? drag : null} onDown={onDown} onMove={onMove} onUp={onUp} onCancel={() => setDrag(null)} />;
            })}

            <line x1={todayX + px / 2} x2={todayX + px / 2} y1={HEAD - 4} y2={height} className="tl-today" />
          </svg>
        </div>
      </div>
      <p className="hint pad">막대를 끌면 일정이 이동하고, 오른쪽 끝을 끌면 마감일만 바뀝니다. 막대를 누르면 업무가 열립니다.</p>
    </div>
  );
}

function TaskBar({
  t,
  y,
  s,
  x,
  px,
  drag,
  onDown,
  onMove,
  onUp,
  onCancel,
}: {
  t: Task;
  y: number;
  s: Snapshot;
  x: (d: string) => number;
  px: number;
  drag: Drag | null;
  onDown: (e: RPointerEvent<SVGGElement>, t: Task, right: number) => void;
  onMove: (e: RPointerEvent<SVGGElement>) => void;
  onUp: (t: Task) => void;
  onCancel: () => void;
}) {
  const ev = s.evals.get(t.id);
  const health: Health = ev ? (t.status === 'done' ? 'done' : ev.ownHealth === 'late' ? 'late' : ev.health) : 'none';
  const color = HEALTH_VAR[health];
  let start = t.startDate ?? t.dueDate;
  let due = t.dueDate ?? t.startDate;
  if (!start || !due) return null; // 날짜가 없는 업무는 이름 칸에만 '날짜 없음'으로 표시
  const shift = drag?.started ? drag.delta : 0;
  if (drag?.mode === 'move') {
    start = addDays(start, shift);
    due = addDays(due, shift);
  } else if (drag?.mode === 'resize') {
    due = addDays(due, shift);
    if (due < start) due = start;
  }
  const bx = x(start);
  const bw = (daysBetween(start, due) + 1) * px;
  const b = t.baseline;
  const showBase = b?.dueDate && (b.dueDate !== t.dueDate || (b.startDate && b.startDate !== t.startDate));
  const prog = ev?.progress ?? 0;
  const label = drag?.started ? `${short(start)} ~ ${short(due)}` : ev && ev.slipDays > 0 && t.status !== 'done' ? `+${ev.slipDays}일` : '';
  return (
    <g>
      {showBase && b?.dueDate && (
        <rect
          x={x(b.startDate ?? b.dueDate)}
          y={y + 29}
          width={(daysBetween(b.startDate ?? b.dueDate, b.dueDate) + 1) * px}
          height={4}
          rx={2}
          className="tl-baseline"
        >
          <title>기준 일정 {short(b.startDate)} ~ {short(b.dueDate)}</title>
        </rect>
      )}
      <g className="tl-bar" style={{ touchAction: 'none' }} onPointerDown={(e) => onDown(e, t, bx + bw)} onPointerMove={onMove} onPointerUp={() => onUp(t)} onPointerCancel={onCancel}>
        <rect x={bx} y={y + 9} width={bw} height={18} rx={6} fill={color} fillOpacity={0.18} stroke={color} strokeWidth={1.3} />
        <rect x={bx} y={y + 9} width={(bw * prog) / 100} height={18} rx={6} fill={color} fillOpacity={0.75} />
        <rect x={bx + bw - 8} y={y + 9} width={8} height={18} fill="transparent" style={{ cursor: 'ew-resize' }} />
        <title>
          {t.title} · {short(t.startDate)} ~ {short(t.dueDate)} · {prog}%
        </title>
      </g>
      {label && (
        <text x={bx + bw + 6} y={y + 23} className={`tl-label${drag?.started ? '' : ' slip'}`}>
          {label}
        </text>
      )}
    </g>
  );
}
