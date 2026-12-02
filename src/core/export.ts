// 엑셀 내보내기 — 요약 · 업무(한 업무 = 한 줄) · 타임라인(날짜별 막대) · 회의록 네 시트.
import { addDays, dayNumber, daysBetween, weekday } from './dates.ts';
import type { Health, ProjectEval, TaskEval } from './progress.ts';
import { APP_NAME, LINE_LIMIT, PRIORITY_LABEL, STATUS_LABEL, type ID, type Note, type Project, type Task, type TaskStatus } from './types.ts';
import { buildXlsx, SheetBuilder, type Run, type Style } from './xlsx.ts';

export interface ExportInput {
  today: string;
  projects: Project[];
  tasks: Task[];
  notes: Note[];
  evals: Map<ID, TaskEval>;
  projectEvals: Map<ID, ProjectEval>;
}

// ---------- 색 ----------

const C = {
  accent: '2F6FDB',
  accentSoft: 'DCE6FA',
  ink: '1C2330',
  muted: '6B7384',
  faint: '9AA3B2',
  head: '2B3445',
  line: 'E6E9EF',
  band: 'F7F9FC',
  card: 'F3F6FB',
  white: 'FFFFFF',
  todayCol: 'FFF4CC',
  weekend: 'F3F4F7',
};

const HEALTH: Record<Health, { label: string; bg: string; fg: string; bar: string }> = {
  late: { label: '지연', bg: 'FDE2E2', fg: 'B42318', bar: 'E5534B' },
  risk: { label: '주의', bg: 'FFF1D6', fg: '9A5B00', bar: 'F0A52A' },
  ok: { label: '정상', bg: 'E6EFFC', fg: '2F6FDB', bar: '5B8DEF' },
  done: { label: '완료', bg: 'E3F4EA', fg: '1E7A4A', bar: '6CC08F' },
  none: { label: '-', bg: 'F0F2F5', fg: '6B7384', bar: 'C3C9D4' },
};

const STATUS: Record<TaskStatus, { bg: string; fg: string }> = {
  todo: { bg: 'F0F2F5', fg: '5B6475' },
  doing: { bg: 'E6EFFC', fg: '2F6FDB' },
  done: { bg: 'E3F4EA', fg: '1E7A4A' },
  hold: { bg: 'FFF6DB', fg: '8A6D00' },
};

const DATE_FMT = 'yy.mm.dd';
const DDAY_FMT = '"D-"0;"D+"0;"D-day"';

/** 색을 흰색 쪽으로 섞는다 (t=0.8이면 80% 흰색) */
export function tint(hex: string, t: number): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const ch = (shift: number) => Math.round(((n >> shift) & 255) * (1 - t) + 255 * t);
  return [ch(16), ch(8), ch(0)].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}

const hex = (c: string) => c.replace('#', '').toUpperCase();

// ---------- 공통 계산 ----------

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

/** 프로젝트 순서 → 업무 계층(시작·마감 순)으로 펼친 목록 */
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

/** 전체 진척: 보관하지 않은 프로젝트의 최상위 업무를 기간 길이로 가중 평균 */
export function overallProgress(d: ExportInput): number {
  const archived = new Set(d.projects.filter((p) => p.archived).map((p) => p.id));
  let w = 0;
  let sum = 0;
  for (const t of d.tasks) {
    if (t.deletedAt || t.parentId || archived.has(t.projectId)) continue;
    const ev = d.evals.get(t.id);
    if (!ev) continue;
    const wt = t.startDate && t.dueDate ? Math.max(1, daysBetween(t.startDate, t.dueDate) + 1) : 1;
    w += wt;
    sum += wt * ev.progress;
  }
  return w ? Math.round(sum / w) : 0;
}

function koDate(d: string): string {
  const [y, m, day] = d.split('-').map(Number);
  return `${y}년 ${m}월 ${day}일(${weekday(d)})`;
}

// ---------- 공통 모양 ----------

function titleBand(sh: SheetBuilder, lastCol: number, title: string, subtitle: string) {
  sh.row(1, { ht: 36 }).merge(1, 1, 1, lastCol, { v: title, s: { font: { b: true, sz: 18, color: C.white }, fill: C.accent, align: { indent: 1 } } });
  sh.row(2, { ht: 22 }).merge(2, 1, 2, lastCol, { v: subtitle, s: { font: { sz: 10, color: C.accentSoft }, fill: C.accent, align: { indent: 1, v: 'top' } } });
  sh.row(3, { ht: 10 });
}

const headStyle = (align: 'left' | 'center' = 'center'): Style => ({
  font: { b: true, sz: 10, color: C.white },
  fill: C.head,
  align: { h: align, indent: align === 'left' ? 1 : undefined },
  border: { right: { style: 'thin', color: '3B4558' } },
});

function header(sh: SheetBuilder, r: number, labels: [number, string, ('left' | 'center')?][], ht = 26) {
  sh.row(r, { ht });
  for (const [c, label, align] of labels) sh.set(r, c, { v: label, s: headStyle(align) });
}

const pill = (bg: string, fg: string): Style => ({ font: { b: true, sz: 9, color: fg }, fill: bg, align: { h: 'center' }, border: { left: { style: 'medium', color: C.white }, right: { style: 'medium', color: C.white }, top: { style: 'thin', color: C.white }, bottom: { style: 'thin', color: C.white } } });

// ---------- 1. 요약 ----------

function summarySheet(d: ExportInput): SheetBuilder {
  const sh = new SheetBuilder('요약');
  sh.tab = C.accent;
  sh.widths = [2, 34, 13, 13, 13, 13, 13, 13, 2];
  const last = 9;
  const week = addDays(d.today, 7);
  const lines = countOpenLines(d.tasks, d.projects);
  const archived = new Set(d.projects.filter((p) => p.archived).map((p) => p.id));
  const live = d.tasks.filter((t) => !t.deletedAt && !archived.has(t.projectId));
  const open = live.filter((t) => t.status !== 'done' && t.status !== 'hold');
  const late = open.filter((t) => d.evals.get(t.id)?.ownHealth === 'late');
  const risk = open.filter((t) => d.evals.get(t.id)?.ownHealth === 'risk');
  const dueToday = open.filter((t) => t.dueDate === d.today);
  const due7 = open.filter((t) => t.dueDate && t.dueDate >= d.today && t.dueDate <= week);
  const done = live.filter((t) => t.status === 'done');
  const overall = overallProgress(d);

  titleBand(sh, last, APP_NAME, `모든 업무를 ${LINE_LIMIT}줄 안에 · ${koDate(d.today)} 기준`);

  // 카드
  const cards: { label: string; value: number | Run[]; sub: string; color: string; pct?: boolean }[] = [
    {
      label: '진행 중 업무',
      value: [
        { t: String(lines), b: true, sz: 26, color: lines > LINE_LIMIT ? HEALTH.risk.fg : C.accent },
        { t: ` / ${LINE_LIMIT}줄`, sz: 12, color: C.muted },
      ],
      sub: lines > LINE_LIMIT ? `${lines - LINE_LIMIT}줄 넘음 — 정리가 필요해요` : `${LINE_LIMIT}줄 중 ${Math.round((lines / LINE_LIMIT) * 100)}% 사용`,
      color: lines > LINE_LIMIT ? HEALTH.risk.bar : C.accent,
    },
    { label: '지연', value: late.length, sub: '마감이 지난 업무', color: HEALTH.late.bar },
    { label: '주의', value: risk.length, sub: '진척이 느린 업무', color: HEALTH.risk.bar },
    { label: '오늘 마감', value: dueToday.length, sub: 'D-day', color: C.accent },
    { label: '7일 내 마감', value: due7.length, sub: `~ ${week.slice(5).replace('-', '/')}`, color: C.accent },
    { label: '완료', value: done.length, sub: `전체 ${live.length}건 중`, color: HEALTH.done.bar },
    { label: '전체 진척', value: overall / 100, sub: '기간 가중 평균', color: C.accent, pct: true },
  ];
  sh.row(5, { ht: 24 }).row(6, { ht: 44 }).row(7, { ht: 22 });
  cards.forEach((card, i) => {
    const c = 2 + i;
    const side = { style: 'thick' as const, color: C.white };
    const box = (top?: boolean) => ({ left: side, right: side, ...(top ? { top: { style: 'thick' as const, color: card.color } } : {}) });
    const align = { h: (i === 0 ? 'left' : 'center') as 'left' | 'center', indent: i === 0 ? 1 : undefined };
    sh.set(5, c, { v: card.label, s: { font: { b: true, sz: 9.5, color: C.muted }, fill: C.card, border: box(true), align } });
    const valueColor = typeof card.value === 'number' && card.value > 0 && (i === 1 || i === 2) ? card.color : i === 0 ? C.accent : C.ink;
    if (Array.isArray(card.value)) sh.set(6, c, { rich: card.value, s: { fill: C.card, border: box(), align } });
    else sh.set(6, c, { v: card.value, s: { font: { b: true, sz: 26, color: valueColor }, fill: C.card, border: box(), align, fmt: card.pct ? '0%' : '0' } });
    sh.set(7, c, { v: card.sub, s: { font: { sz: 8.5, color: C.muted }, fill: C.card, border: box(), align: { ...align, v: 'top' } } });
  });

  // 프로젝트별 진척
  let r = 9;
  sh.row(r, { ht: 28 }).merge(r, 2, r, 8, { v: '프로젝트별 진척', s: { font: { b: true, sz: 12 }, border: { bottom: { style: 'medium', color: C.ink } }, align: { v: 'bottom' } } });
  r = 10;
  header(sh, r, [
    [2, '프로젝트', 'left'],
    [3, '진척률'],
    [4, '판정'],
    [5, '완료 / 전체'],
    [6, '지연'],
    [7, '주의'],
    [8, '마감'],
  ]);
  const pStart = r + 1;
  d.projects.forEach((p, i) => {
    r++;
    const pe = d.projectEvals.get(p.id);
    const h: Health = pe?.health ?? 'none';
    const band = i % 2 ? C.band : C.white;
    const base: Style = { fill: band, border: { bottom: C.line } };
    sh.row(r, { ht: 26 });
    sh.set(r, 2, { v: p.archived ? `${p.name} (보관)` : p.name, s: { ...base, font: { b: true, color: p.archived ? C.faint : C.ink }, align: { indent: 1 }, border: { bottom: C.line, left: { style: 'thick', color: hex(p.color) } } } });
    sh.set(r, 3, { v: (pe?.progress ?? 0) / 100, s: { ...base, fmt: '0%', font: { b: true }, align: { h: 'center' } } });
    sh.set(r, 4, { v: HEALTH[h].label, s: pill(HEALTH[h].bg, HEALTH[h].fg) });
    sh.set(r, 5, { v: `${pe?.done ?? 0} / ${pe?.total ?? 0}`, s: { ...base, align: { h: 'center' } } });
    sh.set(r, 6, { v: pe?.late ?? 0, s: { ...base, align: { h: 'center' }, font: pe?.late ? { b: true, color: HEALTH.late.fg } : { color: C.faint } } });
    sh.set(r, 7, { v: pe?.risk ?? 0, s: { ...base, align: { h: 'center' }, font: pe?.risk ? { b: true, color: HEALTH.risk.fg } : { color: C.faint } } });
    sh.set(r, 8, { v: pe?.end ?? null, date: true, s: { ...base, fmt: DATE_FMT, align: { h: 'center' } } });
  });
  if (d.projects.length) sh.dataBars.push({ ref: `C${pStart}:C${r}`, color: '8FB3F2' });
  else sh.merge(++r, 2, r, 8, { v: '프로젝트가 없습니다.', s: { font: { color: C.muted } } });

  // 확인이 필요한 업무
  r += 2;
  sh.row(r, { ht: 28 }).merge(r, 2, r, 8, { v: '확인이 필요한 업무 · 지연 · 주의 · 7일 내 마감', s: { font: { b: true, sz: 12 }, border: { bottom: { style: 'medium', color: C.ink } }, align: { v: 'bottom' } } });
  r++;
  header(sh, r, [
    [2, '업무', 'left'],
    [3, '판정'],
    [4, '마감'],
    [5, 'D-day'],
    [6, '진척률'],
    [7, '프로젝트', 'left'],
    [8, ''],
  ]);
  sh.merges.push(`G${r}:H${r}`);
  const rank = (t: Task) => ({ late: 0, risk: 1, ok: 2, none: 3, done: 4 })[rowHealth(t, d.evals.get(t.id))];
  const watch = [...new Set([...late, ...risk, ...due7])].sort((a, b) => rank(a) - rank(b) || (a.dueDate ?? '').localeCompare(b.dueDate ?? '')).slice(0, 20);
  const taskById = new Map(d.tasks.map((t) => [t.id, t]));
  const projectById = new Map(d.projects.map((p) => [p.id, p]));
  const wStart = r + 1;
  watch.forEach((t, i) => {
    r++;
    const ev = d.evals.get(t.id);
    const h = rowHealth(t, ev);
    const band = i % 2 ? C.band : C.white;
    const base: Style = { fill: band, border: { bottom: C.line } };
    const parent = t.parentId ? taskById.get(t.parentId) : undefined;
    const p = projectById.get(t.projectId);
    const remain = t.dueDate ? daysBetween(d.today, t.dueDate) : null;
    sh.row(r, { ht: 24 });
    sh.set(r, 2, {
      rich: parent ? [{ t: `${parent.title} › `, color: C.faint }, { t: t.title, b: true }] : [{ t: t.title, b: true }],
      s: { ...base, align: { indent: 1 } },
    });
    sh.set(r, 3, { v: HEALTH[h].label, s: pill(HEALTH[h].bg, HEALTH[h].fg) });
    sh.set(r, 4, { v: t.dueDate, date: true, s: { ...base, fmt: DATE_FMT, align: { h: 'center' } } });
    sh.set(r, 5, { v: remain, s: { ...base, fmt: DDAY_FMT, align: { h: 'center' }, font: { b: true, color: remain !== null && remain < 0 ? HEALTH.late.fg : remain !== null && remain <= 2 ? HEALTH.risk.fg : C.ink } } });
    sh.set(r, 6, { v: (ev?.progress ?? 0) / 100, s: { ...base, fmt: '0%', align: { h: 'center' } } });
    sh.merge(r, 7, r, 8, { v: p?.name ?? '', s: { ...base, font: { color: C.muted }, align: { indent: 1 }, border: { bottom: C.line, left: { style: 'thick', color: hex(p?.color ?? '#C3C9D4') } } } });
  });
  if (watch.length) sh.dataBars.push({ ref: `F${wStart}:F${r}`, color: 'B9CCF0' });
  else sh.merge(++r, 2, r, 8, { v: '지금은 확인이 필요한 업무가 없습니다.', s: { font: { color: C.muted }, align: { indent: 1 } } });
  sh.row(r + 1, { ht: 12 });
  return sh;
}

// ---------- 2. 업무 ----------

function tasksSheet(d: ExportInput): SheetBuilder {
  const sh = new SheetBuilder('업무');
  sh.tab = C.head;
  sh.widths = [1.6, 5, 18, 40, 8, 8, 11, 10, 10, 10, 8, 8, 8, 8, 6, 40];
  const last = sh.widths.length;
  const projectById = new Map(d.projects.map((p) => [p.id, p]));
  const noteCount = new Map<ID, number>();
  for (const n of d.notes) if (!n.deletedAt) noteCount.set(n.taskId, (noteCount.get(n.taskId) ?? 0) + 1);
  const ordered = orderedTasks(d.projects, d.tasks);
  const lines = countOpenLines(d.tasks, d.projects);
  const lateN = ordered.filter(({ t }) => rowHealth(t, d.evals.get(t.id)) === 'late').length;
  const riskN = ordered.filter(({ t }) => rowHealth(t, d.evals.get(t.id)) === 'risk').length;

  titleBand(sh, last, `${APP_NAME} · 업무 목록`, `${koDate(d.today)} 기준 · 진행 중 ${lines} / ${LINE_LIMIT}줄 · 지연 ${lateN} · 주의 ${riskN} · 전체 ${ordered.length}건 · 한 업무 = 한 줄`);
  const H = 4;
  header(sh, H, [
    [1, ''],
    [2, '줄'],
    [3, '프로젝트', 'left'],
    [4, '업무', 'left'],
    [5, '상태'],
    [6, '판정'],
    [7, '진척률'],
    [8, '시작'],
    [9, '마감'],
    [10, '기준 마감'],
    [11, '밀림'],
    [12, 'D-day'],
    [13, '우선순위'],
    [14, '하위 업무'],
    [15, '노트'],
    [16, '설명', 'left'],
  ]);

  let r = H;
  ordered.forEach(({ t, depth }, i) => {
    r++;
    const ev = d.evals.get(t.id);
    const h = rowHealth(t, ev);
    const isDone = t.status === 'done';
    const p = projectById.get(t.projectId);
    const band = i % 2 ? C.band : C.white;
    const ink = isDone ? C.faint : C.ink;
    const base: Style = { fill: band, border: { bottom: C.line } };
    const center = (font?: Style['font'], fmt?: string): Style => ({ ...base, align: { h: 'center' }, font: { color: ink, ...font }, fmt });
    const remain = !isDone && t.dueDate ? daysBetween(d.today, t.dueDate) : null;
    const descLines = t.description ? Math.min(4, t.description.split('\n').length) : 1;

    sh.row(r, { ht: Math.max(22, descLines * 14 + 6), outline: depth });
    sh.set(r, 1, { s: { fill: p ? (depth ? tint(p.color, 0.45) : hex(p.color)) : C.line } });
    sh.set(r, 2, { v: i + 1, s: center({ color: C.faint, sz: 9 }) });
    sh.set(r, 3, { v: p ? `${p.name}${p.archived ? ' (보관)' : ''}` : '', s: { ...base, font: { color: depth ? C.faint : C.muted, sz: 9.5 }, align: { indent: 1 } } });
    sh.set(r, 4, {
      v: `${depth ? '└ ' : ''}${t.title}`,
      s: { ...base, font: { b: !depth && !isDone, color: ink, strike: isDone }, align: { indent: 1 + depth * 2 } },
    });
    sh.set(r, 5, { v: STATUS_LABEL[t.status], s: pill(STATUS[t.status].bg, STATUS[t.status].fg) });
    sh.set(r, 6, { v: HEALTH[h].label, s: pill(HEALTH[h].bg, HEALTH[h].fg) });
    sh.set(r, 7, { v: (ev?.progress ?? (isDone ? 100 : 0)) / 100, s: center({ b: !isDone }, '0%') });
    sh.set(r, 8, { v: t.startDate, date: true, s: center({}, DATE_FMT) });
    sh.set(r, 9, { v: t.dueDate, date: true, s: center({ b: !isDone && !!t.dueDate }, DATE_FMT) });
    sh.set(r, 10, { v: t.baseline?.dueDate ?? null, date: true, s: center({ color: C.faint }, DATE_FMT) });
    sh.set(r, 11, { v: ev && ev.slipDays > 0 ? ev.slipDays : null, s: center({ b: true, color: isDone ? C.faint : HEALTH.late.fg }, '"+"0"일"') });
    sh.set(r, 12, { v: remain, s: center({ b: true, color: remain === null ? ink : remain < 0 ? HEALTH.late.fg : remain <= 2 ? HEALTH.risk.fg : C.ink }, DDAY_FMT) });
    const pr = t.priority;
    sh.set(r, 13, { v: pr ? PRIORITY_LABEL[pr] : null, s: center({ b: pr === 3, color: pr === 3 ? HEALTH.late.fg : pr === 2 ? HEALTH.risk.fg : C.faint }) });
    sh.set(r, 14, { v: ev && ev.childCount ? `${ev.doneChildCount} / ${ev.childCount}` : null, s: center({ color: C.muted }) });
    sh.set(r, 15, { v: noteCount.get(t.id) ?? null, s: center({ color: C.muted }) });
    sh.set(r, 16, { v: t.description || null, s: { ...base, font: { sz: 9, color: C.muted }, align: { wrap: true, indent: 1 } } });
  });
  if (!ordered.length) sh.merge(++r, 2, r, last, { v: '아직 업무가 없습니다.', s: { font: { color: C.muted }, align: { indent: 1 } } });

  sh.freeze = { rows: H, cols: 4 };
  sh.filter = `A${H}:${'P'}${Math.max(H + 1, r)}`;
  sh.printTitleRows = [H, H];
  if (ordered.length) sh.dataBars.push({ ref: `G${H + 1}:G${r}`, color: '8FB3F2' });
  return sh;
}

// ---------- 3. 타임라인 ----------

function timelineSheet(d: ExportInput): SheetBuilder {
  const sh = new SheetBuilder('타임라인');
  sh.tab = HEALTH.risk.bar;
  sh.zoom = 90;
  const archived = new Set(d.projects.filter((p) => p.archived).map((p) => p.id));
  const projects = d.projects.filter((p) => !p.archived);
  const tasks = d.tasks.filter((t) => !t.deletedAt && !archived.has(t.projectId));

  // 기간: 오늘 앞 1주 ~ 뒤 3주를 기본으로, 업무 날짜까지 넓힌다. 월요일 ~ 일요일로 맞춤.
  let lo = addDays(d.today, -7);
  let hi = addDays(d.today, 21);
  for (const t of tasks) {
    for (const x of [t.startDate, t.dueDate]) {
      if (!x) continue;
      if (x < lo) lo = x;
      if (x > hi) hi = x;
    }
  }
  const dow = (x: string) => new Date(dayNumber(x) * 86_400_000).getUTCDay();
  lo = addDays(lo, -((dow(lo) + 6) % 7));
  hi = addDays(hi, (7 - dow(hi)) % 7);
  const totalDays = daysBetween(lo, hi) + 1;
  const weekly = totalDays > 182;
  const step = weekly ? 7 : 1;
  const units = Math.min(weekly ? 104 : 182, Math.ceil(totalDays / step));
  const unitStart = (i: number) => addDays(lo, i * step);
  const unitOf = (x: string) => Math.floor(daysBetween(lo, x) / step);
  const todayU = unitOf(d.today);
  const C0 = 4; // 첫 날짜 열
  const lastCol = C0 + units - 1;
  sh.widths = [1.6, 32, 7, ...Array(units).fill(weekly ? 4.4 : 3)];

  titleBand(sh, lastCol, `${APP_NAME} · 타임라인`, `${koDate(d.today)} 기준 · ${weekly ? '한 칸 = 1주' : '한 칸 = 1일'} · 진한 부분 = 진척률만큼 끝난 구간`);
  sh.row(3, { ht: 22 });
  const legend: Run[] = [];
  for (const h of ['ok', 'risk', 'late', 'done'] as Health[]) legend.push({ t: '■ ', color: HEALTH[h].bar, sz: 11 }, { t: `${HEALTH[h].label}   `, color: C.muted, sz: 9 });
  legend.push({ t: '■ ', color: 'F2C94C', sz: 11 }, { t: `오늘   `, color: C.muted, sz: 9 }, { t: '+N일', color: HEALTH.late.fg, b: true, sz: 9 }, { t: ' = 기준 일정보다 밀린 일수', color: C.muted, sz: 9 });
  sh.merge(3, 2, 3, Math.min(lastCol, C0 + 30), { rich: legend, s: { align: { indent: 1 } } });

  // 머리글: 월 / 일
  sh.row(4, { ht: 20 }).row(5, { ht: 18 });
  sh.merge(4, 1, 5, 2, { v: '업무', s: headStyle('left') });
  sh.merge(4, 3, 5, 3, { v: '진척', s: headStyle() });
  let i0 = 0;
  while (i0 < units) {
    const m = unitStart(i0).slice(0, 7);
    let i1 = i0;
    while (i1 + 1 < units && unitStart(i1 + 1).slice(0, 7) === m) i1++;
    const [yy, mm] = m.split('-');
    const label = i1 - i0 >= 2 ? `${yy}.${mm}` : mm;
    sh.merge(4, C0 + i0, 4, C0 + i1, { v: label, s: { font: { b: true, sz: 9, color: C.white }, fill: C.head, align: { h: 'left', indent: 1 }, border: { left: { style: 'thin', color: '5A6578' } } } });
    i0 = i1 + 1;
  }
  for (let i = 0; i < units; i++) {
    const day = unitStart(i);
    const isToday = i === todayU;
    const weekend = !weekly && (dow(day) === 0 || dow(day) === 6);
    sh.set(5, C0 + i, {
      v: weekly ? `${Number(day.slice(5, 7))}/${Number(day.slice(8))}` : Number(day.slice(8)),
      s: {
        font: { sz: weekly ? 7 : 8, b: isToday, color: isToday ? C.white : weekend ? C.faint : C.muted },
        fill: isToday ? C.accent : weekend ? 'E4E8EF' : 'EEF1F5',
        align: { h: 'center' },
      },
    });
  }

  const bg = (i: number): string | undefined => {
    if (i === todayU) return C.todayCol;
    if (!weekly) {
      const w = dow(unitStart(i));
      if (w === 0 || w === 6) return C.weekend;
    }
    return undefined;
  };
  const paintRow = (r: number, start: string | null, due: string | null, full: string, light: string, progress: number) => {
    const s0 = start ?? due;
    const s1 = due ?? start;
    for (let i = 0; i < units; i++) {
      const f = bg(i);
      if (f) sh.set(r, C0 + i, { s: { fill: f } });
    }
    if (!s0 || !s1) return null;
    const a = Math.max(0, unitOf(s0));
    const b = Math.min(units - 1, unitOf(s1));
    const doneUntil = a + Math.round(((b - a + 1) * progress) / 100) - 1;
    for (let i = a; i <= b; i++) sh.set(r, C0 + i, { s: { fill: i <= doneUntil ? full : light, border: { top: { style: 'thin', color: C.white }, bottom: { style: 'thin', color: C.white } } } });
    return b;
  };

  let r = 5;
  for (const p of projects) {
    const pe = d.projectEvals.get(p.id);
    r++;
    const pc = hex(p.color);
    sh.row(r, { ht: 24 });
    sh.set(r, 1, { s: { fill: pc } });
    sh.set(r, 2, { v: p.name, s: { font: { b: true, sz: 10.5 }, fill: 'EEF1F5', align: { indent: 1 } } });
    sh.set(r, 3, { v: (pe?.progress ?? 0) / 100, s: { font: { b: true, sz: 9.5 }, fill: 'EEF1F5', fmt: '0%', align: { h: 'center' } } });
    paintRow(r, pe?.start ?? null, pe?.end ?? null, tint(p.color, 0.15), tint(p.color, 0.7), pe?.progress ?? 0);

    for (const { t, depth } of orderedTasks([p], tasks)) {
      r++;
      const ev = d.evals.get(t.id);
      const h = rowHealth(t, ev);
      const isDone = t.status === 'done';
      sh.row(r, { ht: 19, outline: 1 + depth });
      sh.set(r, 1, { s: { fill: tint(p.color, 0.45) } });
      sh.set(r, 2, { v: `${depth ? '└ ' : ''}${t.title}`, s: { font: { sz: 9.5, color: isDone ? C.faint : C.ink, strike: isDone }, align: { indent: 1 + depth * 2 } } });
      sh.set(r, 3, { v: t.startDate || t.dueDate ? (ev?.progress ?? 0) / 100 : '-', s: { font: { sz: 8.5, color: C.muted }, fmt: '0%', align: { h: 'center' } } });
      const end = paintRow(r, t.startDate, t.dueDate, HEALTH[h].bar, tint(HEALTH[h].bar, 0.6), ev?.progress ?? 0);
      if (end !== null && ev && ev.slipDays > 0 && !isDone && end + 1 < units) {
        sh.set(r, C0 + end + 1, { v: `+${ev.slipDays}일`, s: { font: { b: true, sz: 8, color: HEALTH.late.fg }, fill: bg(end + 1) } });
      }
    }
  }
  if (!projects.length) sh.merge(6, 2, 6, Math.min(lastCol, 20), { v: '표시할 업무가 없습니다.', s: { font: { color: C.muted } } });
  sh.freeze = { rows: 5, cols: 3 };
  sh.printTitleRows = [4, 5];
  return sh;
}

// ---------- 4. 회의록 ----------

/** 마크다운을 엑셀 셀용 서식 있는 글자로: 제목은 굵게, 할 일은 ☐/✓, 목록은 • */
export function noteRuns(md: string): { runs: Run[]; lines: string[] } {
  const runs: Run[] = [];
  const lines: string[] = [];
  const src = md.replace(/\s+$/, '').split('\n');
  src.forEach((raw, idx) => {
    const nl = idx < src.length - 1 ? '\n' : '';
    const line = raw.replace(/\s+$/, '');
    const h = /^#{1,6}\s+(.*)$/.exec(line);
    const task = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(line);
    const item = /^(\s*)[-*]\s+(.*)$/.exec(line);
    let text: string;
    if (h) {
      text = h[1].replace(/\*\*/g, '');
      runs.push({ t: text + nl, b: true, color: C.accent });
      lines.push(text);
      return;
    }
    if (task) text = `${task[1] === ' ' ? '☐' : '✓'} ${task[2]}`;
    else if (item) text = `${item[1]}• ${item[2]}`;
    else text = line;
    // **굵게** 부분만 굵게
    const parts = text.split(/\*\*(.+?)\*\*/);
    parts.forEach((part, i) => {
      if (!part && i !== parts.length - 1) return;
      runs.push({ t: part + (i === parts.length - 1 ? nl : ''), b: i % 2 === 1, color: task && task[1] !== ' ' ? C.faint : undefined });
    });
    lines.push(text.replace(/\*\*/g, ''));
  });
  return { runs: runs.filter((r) => r.t.length > 0), lines };
}

/** 셀 너비(엑셀 열 너비 단위) 안에서 몇 줄로 보일지 대략 계산 (한글은 약 1.8칸) */
export function wrappedLines(lines: string[], width: number): number {
  const per = Math.max(4, width - 2);
  let n = 0;
  for (const l of lines) {
    let units = 0;
    for (const ch of l) units += ch.charCodeAt(0) < 0x2e80 ? 1 : 1.8;
    n += Math.max(1, Math.ceil(units / per));
  }
  return n;
}

function notesSheet(d: ExportInput): SheetBuilder {
  const sh = new SheetBuilder('회의록');
  sh.tab = HEALTH.done.bar;
  sh.widths = [1.6, 11, 8, 16, 24, 20, 74];
  const last = sh.widths.length;
  const taskById = new Map(d.tasks.map((t) => [t.id, t]));
  const projectById = new Map(d.projects.map((p) => [p.id, p]));
  const notes = d.notes
    .filter((n) => !n.deletedAt && taskById.has(n.taskId))
    .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const meetings = notes.filter((n) => n.type === 'meeting').length;

  titleBand(sh, last, `${APP_NAME} · 회의록·노트`, `${koDate(d.today)} 기준 · 회의록 ${meetings}건 · 메모 ${notes.length - meetings}건 · 최근 날짜 순`);
  const H = 4;
  header(sh, H, [
    [1, ''],
    [2, '날짜'],
    [3, '종류'],
    [4, '프로젝트', 'left'],
    [5, '업무', 'left'],
    [6, '제목', 'left'],
    [7, '내용', 'left'],
  ]);
  let r = H;
  notes.forEach((n, i) => {
    r++;
    const t = taskById.get(n.taskId)!;
    const p = projectById.get(t.projectId);
    const band = i % 2 ? C.band : C.white;
    const base: Style = { fill: band, border: { bottom: C.line }, align: { v: 'top', wrap: true, indent: 1 } };
    const { runs, lines } = noteRuns(n.body || '');
    const ht = Math.min(409, Math.max(26, wrappedLines(lines.length ? lines : [''], 72) * 14 + 10));
    sh.row(r, { ht });
    sh.set(r, 1, { s: { fill: p ? hex(p.color) : C.line } });
    sh.set(r, 2, { v: n.date, date: true, s: { ...base, fmt: DATE_FMT, align: { h: 'center', v: 'top' }, font: { b: true } } });
    const kind = n.type === 'meeting' ? { ...HEALTH.ok, label: '회의록' } : { ...HEALTH.none, label: '메모' };
    sh.set(r, 3, { v: kind.label, s: { ...base, font: { b: true, sz: 9, color: kind.fg }, align: { h: 'center', v: 'top' } } });
    sh.set(r, 4, { v: p?.name ?? '', s: { ...base, font: { color: C.muted, sz: 9.5 } } });
    sh.set(r, 5, { v: t.title, s: { ...base, font: { b: true } } });
    sh.set(r, 6, { v: n.title, s: { ...base } });
    if (runs.length) sh.set(r, 7, { rich: runs, s: base });
    else sh.set(r, 7, { v: '(내용 없음)', s: { ...base, font: { color: C.faint } } });
  });
  if (!notes.length) sh.merge(++r, 2, r, last, { v: '아직 회의록·노트가 없습니다.', s: { font: { color: C.muted }, align: { indent: 1 } } });
  sh.freeze = { rows: H, cols: 0 };
  sh.filter = `A${H}:G${Math.max(H + 1, r)}`;
  sh.printTitleRows = [H, H];
  return sh;
}

// ---------- 묶기 ----------

export function buildSheets(d: ExportInput): SheetBuilder[] {
  return [summarySheet(d), tasksSheet(d), timelineSheet(d), notesSheet(d)];
}

export function buildWorkbook(d: ExportInput): Promise<Uint8Array> {
  return buildXlsx(buildSheets(d));
}
