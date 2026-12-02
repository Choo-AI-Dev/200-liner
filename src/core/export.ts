// 엑셀 내보내기: 업무(한 업무 = 한 줄), 프로젝트, 회의록·노트 세 시트.
import { daysBetween } from './dates.ts';
import type { Health, ProjectEval, TaskEval } from './progress.ts';
import { APP_NAME, LINE_LIMIT, PRIORITY_LABEL, STATUS_LABEL, type ID, type Note, type Project, type Task } from './types.ts';
import { buildXlsx, S, type Cell, type Row, type Sheet, type StyleId } from './xlsx.ts';

export interface ExportInput {
  today: string;
  projects: Project[];
  tasks: Task[];
  notes: Note[];
  evals: Map<ID, TaskEval>;
  projectEvals: Map<ID, ProjectEval>;
}

const JUDGE: Record<Health, { label: string; s: StyleId }> = {
  late: { label: '지연', s: S.late },
  risk: { label: '주의', s: S.risk },
  done: { label: '완료', s: S.done },
  ok: { label: '정상', s: S.center },
  none: { label: '-', s: S.center },
};

/** '모든 업무를 200줄 안에': 끝나지 않은 업무(하위 업무 포함)를 한 줄로 센다. 보관한 프로젝트는 제외. */
export function countOpenLines(tasks: Task[], projects: Project[]): number {
  const archived = new Set(projects.filter((p) => p.archived).map((p) => p.id));
  return tasks.filter((t) => !t.deletedAt && t.status !== 'done' && !archived.has(t.projectId)).length;
}

export function rowHealth(t: Task, ev: TaskEval | undefined): Health {
  if (t.status === 'done') return 'done';
  if (!ev) return 'none';
  return ev.ownHealth === 'late' ? 'late' : ev.health;
}

/** 프로젝트 순서 → 업무 계층(시작·마감 순) 순서로 펼친 목록 */
export function orderedTasks(projects: Project[], tasks: Task[]): { t: Task; depth: number }[] {
  const live = tasks.filter((t) => !t.deletedAt);
  const byParent = new Map<string, Task[]>();
  for (const t of live) {
    const k = `${t.projectId}:${t.parentId ?? ''}`;
    const list = byParent.get(k);
    if (list) list.push(t);
    else byParent.set(k, [t]);
  }
  const sortFn = (a: Task, b: Task) =>
    (a.startDate ?? a.dueDate ?? '9999').localeCompare(b.startDate ?? b.dueDate ?? '9999') || a.order - b.order || a.createdAt - b.createdAt;
  const out: { t: Task; depth: number }[] = [];
  const walk = (pid: ID, parent: ID | null, depth: number) => {
    for (const t of (byParent.get(`${pid}:${parent ?? ''}`) ?? []).sort(sortFn)) {
      out.push({ t, depth });
      walk(pid, t.id, depth + 1);
    }
  };
  for (const p of projects) walk(p.id, null, 0);
  return out;
}

export function buildSheets(d: ExportInput): Sheet[] {
  const projectById = new Map(d.projects.map((p) => [p.id, p]));
  const noteCount = new Map<ID, number>();
  for (const n of d.notes) if (!n.deletedAt) noteCount.set(n.taskId, (noteCount.get(n.taskId) ?? 0) + 1);

  const ordered = orderedTasks(d.projects, d.tasks);
  const lines = countOpenLines(d.tasks, d.projects);
  let late = 0;
  let risk = 0;

  const taskRows: Row[] = ordered.map(({ t, depth }, i) => {
    const ev = d.evals.get(t.id);
    const h = rowHealth(t, ev);
    if (h === 'late') late++;
    if (h === 'risk') risk++;
    const done = t.status === 'done';
    const txt = (v: string | number | null): Cell => ({ v, s: done ? S.muted : S.normal });
    const date = (v: string | null | undefined): Cell => ({ v: v ?? null, date: true, s: done ? S.mutedDate : S.date });
    const p = projectById.get(t.projectId);
    const remain = !done && t.dueDate ? daysBetween(d.today, t.dueDate) : null;
    return {
      outline: depth,
      cells: [
        { v: i + 1, s: S.center },
        txt(p ? `${p.name}${p.archived ? ' (보관)' : ''}` : ''),
        { v: `${'    '.repeat(depth)}${depth ? '└ ' : ''}${t.title}`, s: done ? S.muted : depth ? S.normal : S.bold },
        { v: STATUS_LABEL[t.status], s: S.center },
        { v: JUDGE[h].label, s: JUDGE[h].s },
        { v: (ev?.progress ?? (done ? 100 : 0)) / 100, s: S.percent },
        date(t.startDate),
        date(t.dueDate),
        date(t.baseline?.dueDate),
        { v: ev && ev.slipDays > 0 ? ev.slipDays : null, s: ev && ev.slipDays > 0 && !done ? S.late : S.center },
        { v: remain, s: remain !== null && remain < 0 ? S.late : S.center },
        { v: t.priority ? PRIORITY_LABEL[t.priority] : null, s: S.center },
        { v: ev && ev.childCount ? `${ev.doneChildCount}/${ev.childCount}` : null, s: S.center },
        { v: noteCount.get(t.id) ?? null, s: S.center },
        { v: t.description || null, s: S.wrap },
      ],
    };
  });

  const tasksSheet: Sheet = {
    name: '업무',
    title: `${APP_NAME} — 업무 목록`,
    subtitle: `${d.today} 기준 · 진행 중 ${lines} / ${LINE_LIMIT}줄 · 지연 ${late} · 주의 ${risk} · 전체 ${ordered.length}건`,
    header: ['줄', '프로젝트', '업무', '상태', '판정', '진척률', '시작일', '마감일', '기준 마감', '밀림(일)', '남은 일수', '우선순위', '하위 업무', '노트', '설명'],
    widths: [6, 20, 36, 8, 8, 9, 12, 12, 12, 9, 10, 9, 10, 7, 40],
    freezeCols: 3,
    rows: taskRows,
  };

  const projectSheet: Sheet = {
    name: '프로젝트',
    title: `${APP_NAME} — 프로젝트 요약`,
    subtitle: `${d.today} 기준`,
    header: ['프로젝트', '판정', '진척률', '최상위 업무', '완료', '지연', '주의', '진행 중 줄', '시작', '마감', '보관'],
    widths: [28, 8, 9, 11, 8, 8, 8, 11, 12, 12, 8],
    rows: d.projects.map((p) => {
      const pe = d.projectEvals.get(p.id);
      const h: Health = pe?.health ?? 'none';
      const open = d.tasks.filter((t) => !t.deletedAt && t.projectId === p.id && t.status !== 'done').length;
      return {
        cells: [
          { v: p.name, s: S.bold },
          { v: JUDGE[h].label, s: JUDGE[h].s },
          { v: (pe?.progress ?? 0) / 100, s: S.percent },
          { v: pe?.total ?? 0, s: S.center },
          { v: pe?.done ?? 0, s: S.center },
          { v: pe?.late ?? 0, s: pe?.late ? S.late : S.center },
          { v: pe?.risk ?? 0, s: pe?.risk ? S.risk : S.center },
          { v: open, s: S.center },
          { v: pe?.start ?? null, date: true, s: S.date },
          { v: pe?.end ?? null, date: true, s: S.date },
          { v: p.archived ? '보관' : null, s: S.center },
        ],
      };
    }),
  };

  const taskById = new Map(d.tasks.map((t) => [t.id, t]));
  const noteRows: Row[] = d.notes
    .filter((n) => !n.deletedAt && taskById.has(n.taskId))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt)
    .map((n) => {
      const t = taskById.get(n.taskId)!;
      return {
        cells: [
          { v: n.date, date: true, s: S.date },
          { v: n.type === 'meeting' ? '회의록' : '메모', s: S.center },
          { v: projectById.get(t.projectId)?.name ?? '', s: S.wrap },
          { v: t.title, s: S.wrap },
          { v: n.title, s: S.wrap },
          { v: n.body, s: S.wrap },
        ],
      };
    });

  const notesSheet: Sheet = {
    name: '회의록·노트',
    title: `${APP_NAME} — 회의록·노트`,
    subtitle: `${d.today} 기준 · ${noteRows.length}건`,
    header: ['날짜', '종류', '프로젝트', '업무', '제목', '내용'],
    widths: [12, 8, 20, 26, 20, 80],
    rows: noteRows,
  };

  return [tasksSheet, projectSheet, notesSheet];
}

export function buildWorkbook(d: ExportInput): Uint8Array {
  return buildXlsx(buildSheets(d));
}
