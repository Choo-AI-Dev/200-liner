import type { DateStr } from './types.ts';

const DAY = 86_400_000;
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

/** 현지 날짜를 'YYYY-MM-DD'로 */
export function fmt(d: Date): DateStr {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export const today = (): DateStr => fmt(new Date());

/** 날짜 문자열을 UTC 기준 일 수로 (시간대와 무관하게 날짜 차이 계산용) */
export function dayNumber(s: DateStr): number {
  const [y, m, d] = s.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / DAY;
}

export function daysBetween(a: DateStr, b: DateStr): number {
  return dayNumber(b) - dayNumber(a);
}

export function addDays(s: DateStr, n: number): DateStr {
  const t = new Date((dayNumber(s) + n) * DAY);
  const y = t.getUTCFullYear();
  const m = String(t.getUTCMonth() + 1).padStart(2, '0');
  const d = String(t.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function weekday(s: DateStr): string {
  return WEEKDAY[new Date(dayNumber(s) * DAY).getUTCDay()];
}

/** '12/2(수)' */
export function short(s: DateStr | null | undefined): string {
  if (!s) return '';
  const [, m, d] = s.split('-').map(Number);
  return `${m}/${d}(${weekday(s)})`;
}

/** 오늘 기준 상대 표현: '오늘', '내일', '3일 남음', '2일 지남' */
export function relative(s: DateStr, base: DateStr): string {
  const n = daysBetween(base, s);
  if (n === 0) return '오늘';
  if (n === 1) return '내일';
  if (n === -1) return '어제';
  return n > 0 ? `${n}일 남음` : `${-n}일 지남`;
}

export function isValidDate(s: unknown): s is DateStr {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}
