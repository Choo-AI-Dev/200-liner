import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { buildSheets, buildWorkbook, countOpenLines, orderedTasks } from '../src/core/export.ts';
import { evaluateProject, evaluateTasks } from '../src/core/progress.ts';
import { colName, crc32, excelDate, esc } from '../src/core/xlsx.ts';
import type { Note, Project, Task } from '../src/core/types.ts';

const base = { createdAt: 1, updatedAt: 1, deletedAt: null, deviceId: 'a' };
const P = (id: string, name: string, archived = false): Project => ({ ...base, kind: 'project', id, name, color: '#000', archived, order: 0 });
const T = (o: Partial<Task> & { id: string; title: string }): Task => ({
  ...base,
  kind: 'task',
  projectId: 'p1',
  parentId: null,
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
  ...o,
});

function sample() {
  const today = '2026-12-02';
  const projects = [P('p1', '신규 라인 검사 자동화'), P('p2', '학위 연구 보고서'), P('p3', '끝난 일', true)];
  const tasks = [
    T({ id: 'a', title: '판정 모델 학습 데이터 수집', startDate: '2026-11-26', dueDate: '2026-12-01' }),
    T({ id: 'a1', title: '불량 이미지 라벨링', parentId: 'a', status: 'done' }),
    T({ id: 'a2', title: '양품 샘플 <추가> & 확보', parentId: 'a' }),
    T({ id: 'b', title: '라인 적용 테스트', startDate: '2026-11-28', dueDate: '2026-12-10', progressManual: 10, baseline: { startDate: '2026-11-28', dueDate: '2026-12-07', savedAt: 1 }, description: '여러 줄\n설명' }),
    T({ id: 'c', title: '실험 결과 표 정리', projectId: 'p2', startDate: '2026-11-30', dueDate: '2026-12-06', progressManual: 50, priority: 3 }),
    T({ id: 'd', title: '보관 프로젝트 업무', projectId: 'p3' }),
  ];
  const notes: Note[] = [
    { ...base, kind: 'note', id: 'n1', taskId: 'b', type: 'meeting', date: '2026-12-02', title: '회의록', body: '### 할 일\n- [ ] 샘플 200개', attendees: [], conflictOf: null },
  ];
  const evals = evaluateTasks(tasks, { today });
  const projectEvals = new Map(projects.map((p) => [p.id, evaluateProject(p.id, tasks, evals)]));
  return { today, projects, tasks, notes, evals, projectEvals };
}

test('CRC32·열 이름·엑셀 날짜', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(colName(0), 'A');
  assert.equal(colName(25), 'Z');
  assert.equal(colName(26), 'AA');
  assert.equal(excelDate('1900-03-01'), 61);
  assert.equal(excelDate('2026-12-02'), 46358);
  assert.equal(esc('a<b>&"c"\u0001'), 'a&lt;b&gt;&amp;&quot;c&quot;');
});

test('진행 중 줄 수: 완료·보관 프로젝트는 빼고 센다', () => {
  const d = sample();
  assert.equal(countOpenLines(d.tasks, d.projects), 4);
});

test('업무 시트는 프로젝트 → 상위 → 하위 순서', () => {
  const d = sample();
  const order = orderedTasks(d.projects, d.tasks).map((x) => `${x.depth}:${x.t.id}`);
  assert.deepEqual(order, ['0:a', '1:a1', '1:a2', '0:b', '0:c', '0:d']);
  const [tasks] = buildSheets(d);
  assert.equal(tasks.rows.length, 6);
  assert.match(tasks.subtitle!, /진행 중 4 \/ 200줄/);
  const judge = tasks.rows.map((r) => (r.cells[4] as { v: string }).v);
  assert.deepEqual(judge, ['지연', '완료', '-', '주의', '정상', '-']);
});

test('xlsx 파일 생성', () => {
  const bytes = buildWorkbook(sample());
  assert.equal(bytes[0], 0x50); // 'PK'
  assert.equal(bytes[1], 0x4b);
  if (process.env.XLSX_OUT) writeFileSync(process.env.XLSX_OUT, bytes);
});
