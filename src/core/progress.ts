// 진척률과 지연 판정. 저장하지 않고 매번 계산해서 기기마다 값이 어긋나지 않게 한다.
import { daysBetween } from './dates.ts';
import type { DateStr, ID, Task } from './types.ts';

export type Health = 'done' | 'none' | 'ok' | 'risk' | 'late';

/** 나쁜 순서: 지연 > 주의 > 정상 > 날짜 없음 > 완료 */
const RANK: Record<Health, number> = { done: 0, none: 1, ok: 2, risk: 3, late: 4 };

export const HEALTH_LABEL: Record<Health, string> = {
  done: '완료',
  none: '날짜 없음',
  ok: '정상',
  risk: '주의',
  late: '지연',
};

export function worse(a: Health, b: Health): Health {
  return RANK[a] >= RANK[b] ? a : b;
}

export interface TaskEval {
  progress: number; // 0~100
  health: Health; // 자기 자신과 하위 업무 중 가장 나쁜 상태
  ownHealth: Health; // 자기 자신만
  slipDays: number; // 기준 일정 대비 마감이 밀린 일수 (0 이상)
  elapsed: number | null; // 시간 경과율 0~100 (시작·마감이 있을 때)
  childCount: number;
  doneChildCount: number;
}

export interface EvalOptions {
  today: DateStr;
  riskGap?: number; // 경과율이 진척률보다 몇 %p 이상 앞서면 '주의' (기본 20)
}

export function childrenIndex(tasks: Task[]): Map<ID | null, Task[]> {
  const idx = new Map<ID | null, Task[]>();
  for (const t of tasks) {
    if (t.deletedAt) continue;
    const key = t.parentId ?? null;
    const list = idx.get(key);
    if (list) list.push(t);
    else idx.set(key, [t]);
  }
  for (const list of idx.values()) list.sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  return idx;
}

export function elapsedRatio(start: DateStr | null, due: DateStr | null, today: DateStr): number | null {
  if (!start || !due) return null;
  const total = daysBetween(start, due) + 1;
  if (total <= 0) return null;
  const passed = daysBetween(start, today) + 1;
  return Math.max(0, Math.min(100, (passed / total) * 100));
}

export function ownHealth(t: Task, progress: number, opts: EvalOptions): Health {
  if (t.status === 'done') return 'done';
  if (!t.dueDate) return 'none';
  if (daysBetween(t.dueDate, opts.today) > 0) return 'late';
  const el = elapsedRatio(t.startDate, t.dueDate, opts.today);
  const gap = opts.riskGap ?? 20;
  if (el !== null && el - progress >= gap) return 'risk';
  return 'ok';
}

export function slipDays(t: Task): number {
  if (!t.baseline?.dueDate || !t.dueDate) return 0;
  return Math.max(0, daysBetween(t.baseline.dueDate, t.dueDate));
}

/** 모든 업무의 진척률·상태를 계산한다 (하위 업무부터 위로 합산). */
export function evaluateTasks(tasks: Task[], opts: EvalOptions): Map<ID, TaskEval> {
  const idx = childrenIndex(tasks);
  const out = new Map<ID, TaskEval>();

  const visit = (t: Task, seen: Set<ID>): TaskEval => {
    const cached = out.get(t.id);
    if (cached) return cached;
    if (seen.has(t.id)) throw new Error(`업무 순환 참조: ${t.id}`);
    seen.add(t.id);

    const kids = idx.get(t.id) ?? [];
    const kidEvals = kids.map((k) => visit(k, seen));
    let progress: number;
    if (t.status === 'done') progress = 100;
    else if (kidEvals.length > 0) progress = kidEvals.reduce((s, e) => s + e.progress, 0) / kidEvals.length;
    else progress = clamp(t.progressManual ?? 0);

    const own = ownHealth(t, progress, opts);
    let health = own;
    if (t.status !== 'done') for (const e of kidEvals) health = worse(health, e.health === 'done' ? 'none' : e.health);
    if (health === 'none' && own !== 'none') health = own;

    const ev: TaskEval = {
      progress: Math.round(progress),
      health,
      ownHealth: own,
      slipDays: slipDays(t),
      elapsed: elapsedRatio(t.startDate, t.dueDate, opts.today),
      childCount: kids.length,
      doneChildCount: kids.filter((k) => k.status === 'done').length,
    };
    out.set(t.id, ev);
    return ev;
  };

  for (const t of tasks) if (!t.deletedAt) visit(t, new Set());
  return out;
}

export interface ProjectEval {
  progress: number;
  health: Health;
  late: number;
  risk: number;
  total: number;
  done: number;
  start: DateStr | null;
  end: DateStr | null;
}

/** 프로젝트 진척 = 최상위 업무 진척을 기간 길이로 가중 평균 (날짜가 없으면 가중치 1). */
export function evaluateProject(projectId: ID, tasks: Task[], evals: Map<ID, TaskEval>): ProjectEval {
  const top = tasks.filter((t) => !t.deletedAt && t.projectId === projectId && !t.parentId);
  const all = tasks.filter((t) => !t.deletedAt && t.projectId === projectId);
  let wsum = 0;
  let psum = 0;
  let health: Health = 'none';
  let start: DateStr | null = null;
  let end: DateStr | null = null;
  for (const t of top) {
    const e = evals.get(t.id);
    if (!e) continue;
    const w = t.startDate && t.dueDate ? Math.max(1, daysBetween(t.startDate, t.dueDate) + 1) : 1;
    wsum += w;
    psum += w * e.progress;
    health = worse(health, e.health === 'done' ? 'none' : e.health);
  }
  for (const t of all) {
    if (t.startDate && (!start || t.startDate < start)) start = t.startDate;
    const last = t.dueDate ?? t.startDate;
    if (last && (!end || last > end)) end = last;
  }
  const done = top.length > 0 && top.every((t) => t.status === 'done');
  return {
    progress: wsum ? Math.round(psum / wsum) : 0,
    health: done ? 'done' : health,
    late: all.filter((t) => evals.get(t.id)?.ownHealth === 'late').length,
    risk: all.filter((t) => evals.get(t.id)?.ownHealth === 'risk').length,
    total: top.length,
    done: top.filter((t) => t.status === 'done').length,
    start,
    end,
  };
}

function clamp(n: number): number {
  return Math.max(0, Math.min(100, n));
}
