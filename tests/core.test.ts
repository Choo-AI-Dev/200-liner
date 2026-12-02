import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDays, daysBetween, relative, short } from '../src/core/dates.ts';
import { evaluateProject, evaluateTasks } from '../src/core/progress.ts';
import { mergeRemote, newestById, type DeviceFile } from '../src/core/merge.ts';
import { findActionItems, markConverted, renderMarkdown } from '../src/core/notes.ts';
import type { Note, Rec, Task } from '../src/core/types.ts';

const T = (over: Partial<Task>): Task => ({
  kind: 'task',
  id: over.id ?? Math.random().toString(36).slice(2),
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
  deviceId: 'a',
  projectId: 'p1',
  parentId: null,
  title: 't',
  description: '',
  status: 'todo',
  priority: 0,
  tags: [],
  startDate: null,
  dueDate: null,
  progressManual: null,
  completedAt: null,
  order: 0,
  baseline: null,
  ...over,
});

const N = (over: Partial<Note>): Note => ({
  kind: 'note',
  id: 'n1',
  createdAt: 1,
  updatedAt: 1,
  deletedAt: null,
  deviceId: 'a',
  taskId: 't1',
  type: 'general',
  date: '2026-12-02',
  title: '노트',
  body: '',
  attendees: [],
  conflictOf: null,
  ...over,
});

test('날짜 계산', () => {
  assert.equal(daysBetween('2026-12-01', '2026-12-31'), 30);
  assert.equal(addDays('2026-12-30', 3), '2027-01-02');
  assert.equal(short('2026-12-02'), '12/2(수)');
  assert.equal(relative('2026-12-01', '2026-12-02'), '어제');
  assert.equal(relative('2026-12-05', '2026-12-02'), '3일 남음');
});

test('하위 업무 완료 비율로 진척률 계산', () => {
  const parent = T({ id: 'p', startDate: '2026-12-01', dueDate: '2026-12-10' });
  const kids = [
    T({ id: 'k1', parentId: 'p', status: 'done' }),
    T({ id: 'k2', parentId: 'p', status: 'done' }),
    T({ id: 'k3', parentId: 'p' }),
    T({ id: 'k4', parentId: 'p' }),
  ];
  const ev = evaluateTasks([parent, ...kids], { today: '2026-12-02' });
  assert.equal(ev.get('p')!.progress, 50);
  assert.equal(ev.get('p')!.childCount, 4);
  assert.equal(ev.get('p')!.doneChildCount, 2);
});

test('삭제된 하위 업무는 진척률에서 빠진다', () => {
  const parent = T({ id: 'p' });
  const kids = [T({ id: 'k1', parentId: 'p', status: 'done' }), T({ id: 'k2', parentId: 'p', deletedAt: 5 })];
  const ev = evaluateTasks([parent, ...kids], { today: '2026-12-02' });
  assert.equal(ev.get('p')!.progress, 100);
});

test('마감이 지나고 미완료면 지연', () => {
  const t = T({ id: 'a', startDate: '2026-11-20', dueDate: '2026-12-01', progressManual: 90 });
  assert.equal(evaluateTasks([t], { today: '2026-12-02' }).get('a')!.health, 'late');
  const done = T({ id: 'b', dueDate: '2026-12-01', status: 'done' });
  assert.equal(evaluateTasks([done], { today: '2026-12-02' }).get('b')!.health, 'done');
});

test('경과율이 진척률보다 20%p 이상 앞서면 주의', () => {
  // 10일 중 6일 경과(60%), 진척 30% → 주의
  const risky = T({ id: 'r', startDate: '2026-12-01', dueDate: '2026-12-10', progressManual: 30 });
  // 진척 45% → 차이 15%p → 정상
  const fine = T({ id: 'f', startDate: '2026-12-01', dueDate: '2026-12-10', progressManual: 45 });
  const ev = evaluateTasks([risky, fine], { today: '2026-12-06' });
  assert.equal(ev.get('r')!.elapsed, 60);
  assert.equal(ev.get('r')!.health, 'risk');
  assert.equal(ev.get('f')!.health, 'ok');
});

test('하위 업무가 지연이면 부모도 지연으로 표시', () => {
  const parent = T({ id: 'p', startDate: '2026-12-01', dueDate: '2026-12-31' });
  const kid = T({ id: 'k', parentId: 'p', dueDate: '2026-12-01' });
  const ev = evaluateTasks([parent, kid], { today: '2026-12-02' });
  assert.equal(ev.get('p')!.ownHealth, 'ok');
  assert.equal(ev.get('p')!.health, 'late');
});

test('기준 일정보다 늦어진 일수', () => {
  const t = T({ id: 's', dueDate: '2026-12-15', baseline: { startDate: null, dueDate: '2026-12-10', savedAt: 1 } });
  assert.equal(evaluateTasks([t], { today: '2026-12-02' }).get('s')!.slipDays, 5);
});

test('프로젝트 진척은 기간 가중 평균', () => {
  const a = T({ id: 'a', startDate: '2026-12-01', dueDate: '2026-12-09', progressManual: 100 }); // 9일
  const b = T({ id: 'b', startDate: '2026-12-01', dueDate: '2026-12-03', progressManual: 0 }); // 3일
  const tasks = [a, b];
  const pe = evaluateProject('p1', tasks, evaluateTasks(tasks, { today: '2026-12-01' }));
  assert.equal(pe.progress, 75);
  assert.equal(pe.start, '2026-12-01');
  assert.equal(pe.end, '2026-12-09');
});

test('동기화: 더 늦게 고친 쪽이 이긴다', () => {
  const local = new Map<string, Rec>([['t1', T({ id: 't1', title: '옛 제목', updatedAt: 10 })]]);
  const remote = new Map<string, Rec>([['t1', T({ id: 't1', title: '새 제목', updatedAt: 20, deviceId: 'b' })]]);
  const r = mergeRemote({ local, remote, base: { t1: 10 }, deviceId: 'a', now: 30, newId: () => 'x' });
  assert.equal(r.toWrite.length, 1);
  assert.equal((r.toWrite[0] as Task).title, '새 제목');
  assert.equal(r.conflicts.length, 0);
});

test('동기화: 로컬이 더 최신이면 그대로 둔다', () => {
  const local = new Map<string, Rec>([['t1', T({ id: 't1', updatedAt: 30 })]]);
  const remote = new Map<string, Rec>([['t1', T({ id: 't1', updatedAt: 20, deviceId: 'b' })]]);
  const r = mergeRemote({ local, remote, base: {}, deviceId: 'a', now: 40, newId: () => 'x' });
  assert.equal(r.toWrite.length, 0);
});

test('동기화: 양쪽에서 같은 노트를 고치면 충돌 사본을 만든다', () => {
  const local = new Map<string, Rec>([['n1', N({ body: '폰에서 쓴 내용', updatedAt: 15 })]]);
  const remote = new Map<string, Rec>([['n1', N({ body: 'PC에서 쓴 내용', updatedAt: 20, deviceId: 'b' })]]);
  const r = mergeRemote({ local, remote, base: { n1: 10 }, deviceId: 'a', now: 50, newId: () => 'copy' });
  assert.equal(r.conflicts.length, 1);
  assert.equal(r.conflicts[0].body, '폰에서 쓴 내용');
  assert.equal(r.conflicts[0].conflictOf, 'n1');
  assert.ok(r.toWrite.some((x) => x.id === 'n1' && (x as Note).body === 'PC에서 쓴 내용'));
});

test('동기화: 원격이 마지막 동기화 이후 안 바뀌었으면 충돌 아님', () => {
  const local = new Map<string, Rec>([['n1', N({ body: '새로 고침', updatedAt: 30 })]]);
  const remote = new Map<string, Rec>([['n1', N({ body: '예전 내용', updatedAt: 10, deviceId: 'b' })]]);
  const r = mergeRemote({ local, remote, base: { n1: 10 }, deviceId: 'a', now: 50, newId: () => 'copy' });
  assert.equal(r.conflicts.length, 0);
  assert.equal(r.toWrite.length, 0);
});

test('동기화: 여러 기기 파일에서 최신 레코드만 고른다', () => {
  const f = (deviceId: string, recs: Rec[]): DeviceFile => ({ app: '200liner', version: 1, deviceId, deviceName: deviceId, savedAt: 0, records: recs });
  const m = newestById([f('b', [T({ id: 'x', updatedAt: 5, title: 'b' })]), f('c', [T({ id: 'x', updatedAt: 9, title: 'c' })])]);
  assert.equal((m.get('x') as Task).title, 'c');
});

test('회의록 할 일 추출과 변환 표시', () => {
  const body = '### 할 일\n- [ ] 도면 회신\n- [x] 끝난 일\n- [ ] 샘플 발주\n- [ ] ';
  const items = findActionItems(body);
  assert.deepEqual(items.map((i) => i.text), ['도면 회신', '샘플 발주']);
  const marked = markConverted(body, items.map((i) => i.line));
  assert.equal(findActionItems(marked).length, 0);
});

test('마크다운 미리보기는 HTML을 이스케이프한다', () => {
  const html = renderMarkdown('# 제목\n<script>alert(1)</script>\n- [x] 완료');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('md-task done'));
});
