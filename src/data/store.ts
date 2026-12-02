// 앱 전체 상태. 레코드를 메모리에 두고, 바뀌면 IndexedDB에 저장한 뒤 화면과 동기화 모듈에 알린다.
import { useMemo, useSyncExternalStore } from 'react';
import { addDays, today as todayStr } from '../core/dates.ts';
import { meetingTemplate } from '../core/notes.ts';
import { evaluateProject, evaluateTasks, type ProjectEval, type TaskEval } from '../core/progress.ts';
import { APP_ID, PROJECT_COLORS, type ID, type Note, type NoteType, type Project, type Rec, type Task } from '../core/types.ts';
import { clearRecords, getAllRecords, getMeta, putRecords, setMeta } from './db.ts';
import { getSettings, subscribeSettings } from './settings.ts';

let records = new Map<ID, Rec>();
let version = 0;
let loaded = false;
const listeners = new Set<() => void>();
export const device = { id: '', name: '' };
let localChangeHook: (() => void) | null = null;

export const uid = (): ID =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

function bump() {
  version++;
  listeners.forEach((l) => l());
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  const off = subscribeSettings(fn);
  return () => {
    listeners.delete(fn);
    off();
  };
}

export function onLocalChange(fn: () => void) {
  localChangeHook = fn;
}

function guessDeviceName(): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/Android/i.test(ua)) return '안드로이드';
  if (/iPhone|iPad/i.test(ua)) return '아이폰';
  return 'PC';
}

export async function loadStore(): Promise<void> {
  const all = await getAllRecords();
  records = new Map(all.map((r) => [r.id, r]));
  let id = await getMeta<string>('deviceId');
  if (!id) {
    id = uid();
    await setMeta('deviceId', id);
  }
  let name = await getMeta<string>('deviceName');
  if (!name) {
    name = guessDeviceName();
    await setMeta('deviceName', name);
  }
  device.id = id;
  device.name = name;
  loaded = true;
  bump();
}

export async function setDeviceName(name: string) {
  device.name = name.trim() || guessDeviceName();
  await setMeta('deviceName', device.name);
  bump();
}

export function allRecords(): Rec[] {
  return [...records.values()];
}

export function getRecord<T extends Rec>(id: ID): T | undefined {
  return records.get(id) as T | undefined;
}

/** 로컬에서 바꾼 레코드 저장: 수정 시각과 기기를 찍는다. */
async function commit(recs: Rec[]): Promise<void> {
  const now = Date.now();
  const out = recs.map((r) => ({ ...r, updatedAt: Math.max(now, (records.get(r.id)?.updatedAt ?? 0) + 1), deviceId: device.id }));
  for (const r of out) records.set(r.id, r);
  bump();
  await putRecords(out);
  localChangeHook?.();
}

/** 동기화로 받은 레코드 저장: 받은 그대로 둔다. */
export async function applyRemote(recs: Rec[]): Promise<void> {
  if (!recs.length) return;
  for (const r of recs) records.set(r.id, r);
  bump();
  await putRecords(recs);
}

// ---------- 화면용 파생 데이터 ----------

export interface Snapshot {
  version: number;
  loaded: boolean;
  today: string;
  projects: Project[];
  tasks: Task[];
  notes: Note[];
  evals: Map<ID, TaskEval>;
  projectEvals: Map<ID, ProjectEval>;
  projectById: Map<ID, Project>;
  taskById: Map<ID, Task>;
}

function buildSnapshot(v: number): Snapshot {
  const today = todayStr();
  const live = [...records.values()].filter((r) => !r.deletedAt);
  const projects = live.filter((r): r is Project => r.kind === 'project').sort((a, b) => a.order - b.order || a.createdAt - b.createdAt);
  const tasks = live.filter((r): r is Task => r.kind === 'task');
  const notes = live.filter((r): r is Note => r.kind === 'note').sort((a, b) => (b.date + b.createdAt).localeCompare(a.date + a.createdAt));
  const evals = evaluateTasks(tasks, { today, riskGap: getSettings().riskGap });
  const projectEvals = new Map(projects.map((p) => [p.id, evaluateProject(p.id, tasks, evals)]));
  return {
    version: v,
    loaded,
    today,
    projects,
    tasks,
    notes,
    evals,
    projectEvals,
    projectById: new Map(projects.map((p) => [p.id, p])),
    taskById: new Map(tasks.map((t) => [t.id, t])),
  };
}

let settingsVersion = 0;
subscribeSettings(() => settingsVersion++);

export function useData(): Snapshot {
  const v = useSyncExternalStore(subscribe, () => version + settingsVersion * 1e9);
  return useMemo(() => buildSnapshot(v), [v]);
}

// ---------- 변경 함수 ----------

const base = () => ({ id: uid(), createdAt: Date.now(), updatedAt: 0, deletedAt: null, deviceId: device.id });

export async function createProject(name: string): Promise<Project> {
  const count = [...records.values()].filter((r) => r.kind === 'project').length;
  const p: Project = { ...base(), kind: 'project', name: name.trim() || '새 프로젝트', color: PROJECT_COLORS[count % PROJECT_COLORS.length], archived: false, order: count };
  await commit([p]);
  return p;
}

export async function updateProject(id: ID, patch: Partial<Project>) {
  const p = getRecord<Project>(id);
  if (p) await commit([{ ...p, ...patch, id }]);
}

export async function createTask(init: Partial<Task> & { projectId: ID; title: string }): Promise<Task> {
  const siblings = [...records.values()].filter((r): r is Task => r.kind === 'task' && r.projectId === init.projectId && (r.parentId ?? null) === (init.parentId ?? null));
  const t: Task = {
    ...base(),
    kind: 'task',
    parentId: null,
    description: '',
    status: 'todo',
    priority: 0,
    tags: [],
    startDate: null,
    dueDate: null,
    progressManual: null,
    completedAt: null,
    order: siblings.length,
    baseline: null,
    ...init,
    title: init.title.trim() || '새 업무',
  };
  if (t.dueDate && !t.baseline) t.baseline = { startDate: t.startDate, dueDate: t.dueDate, savedAt: Date.now() };
  await commit([t]);
  return t;
}

export async function updateTask(id: ID, patch: Partial<Task>): Promise<void> {
  const prev = getRecord<Task>(id);
  if (!prev) return;
  const next: Task = { ...prev, ...patch, id };
  if (patch.status && patch.status !== prev.status) next.completedAt = patch.status === 'done' ? Date.now() : null;
  if (next.startDate && next.dueDate && next.startDate > next.dueDate) next.dueDate = next.startDate;
  // 처음 마감일을 넣는 순간을 기준 일정으로 저장한다.
  if (!prev.baseline && next.dueDate) next.baseline = { startDate: next.startDate, dueDate: next.dueDate, savedAt: Date.now() };
  await commit([next]);
}

export async function resetBaseline(id: ID): Promise<void> {
  const t = getRecord<Task>(id);
  if (!t) return;
  await commit([{ ...t, baseline: t.dueDate ? { startDate: t.startDate, dueDate: t.dueDate, savedAt: Date.now() } : null }]);
}

function descendants(taskId: ID): Task[] {
  const all = [...records.values()].filter((r): r is Task => r.kind === 'task' && !r.deletedAt);
  const out: Task[] = [];
  const walk = (pid: ID) => {
    for (const t of all) if (t.parentId === pid) out.push(t), walk(t.id);
  };
  walk(taskId);
  return out;
}

export async function removeTask(id: ID): Promise<void> {
  const t = getRecord<Task>(id);
  if (!t) return;
  const now = Date.now();
  const tasks = [t, ...descendants(id)];
  const ids = new Set(tasks.map((x) => x.id));
  const notes = [...records.values()].filter((r): r is Note => r.kind === 'note' && !r.deletedAt && ids.has(r.taskId));
  await commit([...tasks, ...notes].map((r) => ({ ...r, deletedAt: now })));
}

export async function removeProject(id: ID): Promise<void> {
  const p = getRecord<Project>(id);
  if (!p) return;
  const now = Date.now();
  const tasks = [...records.values()].filter((r): r is Task => r.kind === 'task' && !r.deletedAt && r.projectId === id);
  const ids = new Set(tasks.map((x) => x.id));
  const notes = [...records.values()].filter((r): r is Note => r.kind === 'note' && !r.deletedAt && ids.has(r.taskId));
  await commit([p, ...tasks, ...notes].map((r) => ({ ...r, deletedAt: now })));
}

export async function createNote(taskId: ID, type: NoteType): Promise<Note> {
  const t = getRecord<Task>(taskId);
  const date = todayStr();
  const n: Note = {
    ...base(),
    kind: 'note',
    taskId,
    type,
    date,
    title: type === 'meeting' ? '회의록' : '메모',
    body: type === 'meeting' ? meetingTemplate(date, t?.title ?? '') : '',
    attendees: [],
    conflictOf: null,
  };
  await commit([n]);
  return n;
}

export async function updateNote(id: ID, patch: Partial<Note>): Promise<void> {
  const n = getRecord<Note>(id);
  if (n) await commit([{ ...n, ...patch, id }]);
}

export async function removeNote(id: ID): Promise<void> {
  const n = getRecord<Note>(id);
  if (n) await commit([{ ...n, deletedAt: Date.now() }]);
}

// ---------- 백업 ----------

export function exportJson(): string {
  return JSON.stringify(
    { app: APP_ID, version: 1, deviceId: device.id, deviceName: device.name, savedAt: Date.now(), records: allRecords() },
    null,
    1,
  );
}

export async function importJson(text: string, mode: 'merge' | 'replace'): Promise<number> {
  const data = JSON.parse(text);
  const recs: Rec[] = Array.isArray(data?.records) ? data.records : [];
  const valid = recs.filter((r) => r && typeof r.id === 'string' && ['project', 'task', 'note'].includes(r.kind));
  if (mode === 'replace') {
    await clearRecords();
    records = new Map();
  }
  const toWrite = valid.filter((r) => {
    const cur = records.get(r.id);
    return !cur || r.updatedAt > cur.updatedAt;
  });
  await applyRemote(toWrite);
  localChangeHook?.();
  return toWrite.length;
}

// ---------- 예시 데이터 ----------

export async function seedSample(): Promise<void> {
  const d = (n: number) => addDays(todayStr(), n);
  const p1 = await createProject('신규 라인 검사 자동화');
  const p2 = await createProject('학위 연구 보고서');

  const a = await createTask({ projectId: p1.id, title: '검사 조건 정리', startDate: d(-12), dueDate: d(-3), status: 'done' });
  const b = await createTask({ projectId: p1.id, title: '판정 모델 학습 데이터 수집', startDate: d(-6), dueDate: d(-1) });
  await createTask({ projectId: p1.id, parentId: b.id, title: '불량 이미지 라벨링', status: 'done' });
  await createTask({ projectId: p1.id, parentId: b.id, title: '양품 샘플 추가 확보' });
  const c = await createTask({ projectId: p1.id, title: '라인 적용 테스트', startDate: d(-4), dueDate: d(5), progressManual: 10 });
  await updateTask(c.id, { dueDate: d(8) }); // 기준 일정보다 3일 밀림
  await createTask({ projectId: p1.id, title: '결과 보고', startDate: d(9), dueDate: d(12) });

  await createTask({ projectId: p2.id, title: '실험 결과 표 정리', startDate: d(-2), dueDate: d(4), progressManual: 50 });
  const e = await createTask({ projectId: p2.id, title: '본문 초안', startDate: d(3), dueDate: d(20) });
  await createTask({ projectId: p2.id, parentId: e.id, title: '서론' });
  await createTask({ projectId: p2.id, parentId: e.id, title: '방법' });

  const n = await createNote(c.id, 'meeting');
  await updateNote(n.id, {
    body: meetingTemplate(todayStr(), c.title)
      .replace('**참석자**: ', '**참석자**: 생산기술, 품질')
      .replace('### 안건\n- ', '### 안건\n- 라인 적용 일정 조정')
      .replace('### 결정 사항\n- ', '### 결정 사항\n- 테스트 기간 3일 연장')
      .replace('- [ ] ', '- [ ] 테스트 샘플 200개 준비\n- [ ] 판정 기준 문서 공유'),
  });
  void a;
}
