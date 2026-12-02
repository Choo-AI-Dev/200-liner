// 회의록 템플릿, 할 일 추출, 안전한 마크다운 미리보기.
import { short } from './dates.ts';
import type { DateStr } from './types.ts';

export function meetingTemplate(date: DateStr, taskTitle: string): string {
  return [
    `## ${short(date)} 회의 — ${taskTitle}`,
    '',
    '**참석자**: ',
    '',
    '### 안건',
    '- ',
    '',
    '### 결정 사항',
    '- ',
    '',
    '### 할 일',
    '- [ ] ',
    '',
  ].join('\n');
}

export const CONVERTED_MARK = ' ↳업무';

export interface ActionItem {
  line: number;
  text: string;
}

/** 아직 업무로 바꾸지 않은 '- [ ] 할 일' 줄을 찾는다. */
export function findActionItems(body: string): ActionItem[] {
  const out: ActionItem[] = [];
  body.split('\n').forEach((raw, i) => {
    const m = /^\s*[-*]\s+\[ \]\s+(.+?)\s*$/.exec(raw);
    if (!m) return;
    const text = m[1];
    if (!text.trim() || text.endsWith(CONVERTED_MARK.trim())) return;
    out.push({ line: i, text: text.trim() });
  });
  return out;
}

/** 업무로 바꾼 줄 끝에 표시를 붙여 중복 등록을 막는다. */
export function markConverted(body: string, lines: number[]): string {
  const set = new Set(lines);
  return body
    .split('\n')
    .map((l, i) => (set.has(i) ? l.replace(/\s*$/, '') + CONVERTED_MARK : l))
    .join('\n');
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function inline(s: string): string {
  let h = esc(s);
  h = h.replace(/`([^`]+)`/g, '<code>$1</code>');
  h = h.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  h = h.replace(/(^|[^*])\*([^*]+)\*/g, '$1<em>$2</em>');
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  return h;
}

/** 작은 마크다운 변환기: 제목, 목록, 체크박스, 굵게/기울임, 코드, 링크. 모든 입력은 먼저 이스케이프한다. */
export function renderMarkdown(md: string): string {
  const lines = md.split('\n');
  const out: string[] = [];
  let list: 'ul' | null = null;
  const closeList = () => {
    if (list) out.push('</ul>');
    list = null;
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    const h = /^(#{1,4})\s+(.*)$/.exec(line);
    const task = /^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/.exec(line);
    const item = /^\s*[-*]\s+(.*)$/.exec(line);
    if (h) {
      closeList();
      const lvl = Math.min(4, h[1].length + 1);
      out.push(`<h${lvl}>${inline(h[2])}</h${lvl}>`);
    } else if (task) {
      if (!list) out.push('<ul class="md-list">'), (list = 'ul');
      const done = task[1].toLowerCase() === 'x';
      out.push(`<li class="md-task${done ? ' done' : ''}"><span class="md-box">${done ? '✓' : ''}</span>${inline(task[2])}</li>`);
    } else if (item) {
      if (!list) out.push('<ul class="md-list">'), (list = 'ul');
      out.push(`<li>${inline(item[1])}</li>`);
    } else if (!line.trim()) {
      closeList();
    } else {
      closeList();
      out.push(`<p>${inline(line)}</p>`);
    }
  }
  closeList();
  return out.join('\n');
}
