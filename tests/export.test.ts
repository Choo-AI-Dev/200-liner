import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { buildSheets, buildWorkbook, countOpenLines, noteRuns, orderedTasks, overallProgress, tint, wrappedLines } from '../src/core/export.ts';
import { evaluateProject, evaluateTasks } from '../src/core/progress.ts';
import { colName, crc32, excelDate, esc, ref, StyleBook } from '../src/core/xlsx.ts';
import type { Note, Project, Task } from '../src/core/types.ts';

const base = { createdAt: 1, updatedAt: 1, deletedAt: null, deviceId: 'a' };
const P = (id: string, name: string, color: string, archived = false): Project => ({ ...base, kind: 'project', id, name, color, archived, order: 0 });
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

export function sample() {
  const today = '2026-12-02';
  const projects = [P('p1', '신규 라인 검사 자동화', '#2f6fdb'), P('p2', '학위 연구 보고서', '#0f9d76'), P('p3', '끝난 일', '#7c3aed', true)];
  const tasks = [
    T({ id: 'e', title: '검사 조건 정리', startDate: '2026-11-20', dueDate: '2026-11-29', status: 'done' }),
    T({ id: 'a', title: '판정 모델 학습 데이터 수집', startDate: '2026-11-26', dueDate: '2026-12-01', priority: 3 }),
    T({ id: 'a1', title: '불량 이미지 라벨링', parentId: 'a', status: 'done' }),
    T({ id: 'a2', title: '양품 샘플 <추가> & 확보', parentId: 'a' }),
    T({ id: 'b', title: '라인 적용 테스트', startDate: '2026-11-28', dueDate: '2026-12-10', progressManual: 10, status: 'doing', baseline: { startDate: '2026-11-28', dueDate: '2026-12-07', savedAt: 1 }, description: '샘플 200개로 3일간\n판정 기준 비교' }),
    T({ id: 'f', title: '결과 보고', startDate: '2026-12-11', dueDate: '2026-12-14', priority: 2 }),
    T({ id: 'c', title: '실험 결과 표 정리', projectId: 'p2', startDate: '2026-11-30', dueDate: '2026-12-06', progressManual: 50 }),
    T({ id: 'g', title: '본문 초안', projectId: 'p2', startDate: '2026-12-05', dueDate: '2026-12-22' }),
    T({ id: 'd', title: '보관 프로젝트 업무', projectId: 'p3' }),
  ];
  const notes: Note[] = [
    {
      ...base,
      kind: 'note',
      id: 'n1',
      taskId: 'b',
      type: 'meeting',
      date: '2026-12-02',
      title: '라인 적용 일정 회의',
      body: '## 12/2(수) 회의 — 라인 적용 테스트\n\n**참석자**: 생산기술, 품질\n\n### 결정 사항\n- 테스트 기간 3일 연장\n\n### 할 일\n- [ ] 테스트 샘플 200개 준비\n- [x] 판정 기준 문서 공유',
      attendees: [],
      conflictOf: null,
    },
    { ...base, kind: 'note', id: 'n2', taskId: 'c', type: 'general', date: '2026-11-30', title: '메모', body: '표 3은 단위 통일 필요', attendees: [], conflictOf: null },
  ];
  const evals = evaluateTasks(tasks, { today });
  const projectEvals = new Map(projects.map((p) => [p.id, evaluateProject(p.id, tasks, evals)]));
  return { today, projects, tasks, notes, evals, projectEvals };
}

test('CRC32·셀 좌표·엑셀 날짜·이스케이프', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.equal(colName(0), 'A');
  assert.equal(colName(26), 'AA');
  assert.equal(ref(4, 16), 'P4');
  assert.equal(excelDate('1900-03-01'), 61);
  assert.equal(excelDate('2026-12-02'), 46358);
  assert.equal(esc('a<b>&"c"\u0001'), 'a&lt;b&gt;&amp;&quot;c&quot;');
  assert.equal(tint('#2f6fdb', 1), 'FFFFFF');
  assert.equal(tint('2F6FDB', 0), '2F6FDB');
});

test('서식은 같은 모양이면 한 번만 등록', () => {
  const b = new StyleBook();
  const a = b.id({ font: { b: true }, fill: 'EEEEEE' });
  assert.equal(b.id({ font: { b: true }, fill: 'EEEEEE' }), a);
  assert.notEqual(b.id({ font: { b: true }, fill: 'DDDDDD' }), a);
  assert.match(b.xml(), /cellXfs count="3"/);
});

test('진행 중 줄 수와 전체 진척', () => {
  const d = sample();
  assert.equal(countOpenLines(d.tasks, d.projects), 6);
  assert.ok(overallProgress(d) > 0);
});

test('업무 순서: 프로젝트 → 상위 → 하위', () => {
  const d = sample();
  const order = orderedTasks(d.projects, d.tasks).map((x) => `${x.depth}:${x.t.id}`);
  assert.deepEqual(order, ['0:e', '0:a', '1:a1', '1:a2', '0:b', '0:f', '0:c', '0:g', '0:d']);
});

test('시트 구성: 요약·업무·타임라인·회의록', () => {
  const sheets = buildSheets(sample());
  assert.deepEqual(sheets.map((s) => s.name), ['요약', '업무', '타임라인', '회의록']);
  const tasks = sheets[1];
  assert.equal(tasks.cells.get(6)?.get(6)?.v, '지연'); // 2번째 업무(판정 모델...) 판정
  assert.equal(tasks.filter, 'A4:P13');
});

test('회의록 마크다운 정리', () => {
  const { runs, lines } = noteRuns('### 할 일\n- [ ] 샘플 준비\n- [x] 끝남\n**참석자**: 품질');
  assert.deepEqual(lines, ['할 일', '☐ 샘플 준비', '✓ 끝남', '참석자: 품질']);
  assert.ok(runs.some((r) => r.b && r.t.startsWith('할 일')));
  assert.ok(runs.some((r) => r.b && r.t === '참석자'));
  assert.equal(wrappedLines(['가'.repeat(80)], 72), 3);
});

test('xlsx 파일 생성 (압축)', async () => {
  const bytes = await buildWorkbook(sample());
  assert.equal(bytes[0], 0x50); // 'PK'
  assert.equal(bytes[1], 0x4b);
  if (process.env.XLSX_OUT) writeFileSync(process.env.XLSX_OUT, bytes);
});
