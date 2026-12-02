// 기기별 설정(동기화하지 않음). localStorage에 저장하되 실패해도 앱은 동작하게 한다.
import { GOOGLE_CLIENT_ID } from '../config.ts';

export interface Settings {
  riskGap: number; // 주의 판정 기준 (%p)
  googleClientId: string;
  notify: boolean;
  timelineScale: 'week' | 'month';
}

const KEY = '200liner.settings';
const DEFAULTS: Settings = { riskGap: 20, googleClientId: GOOGLE_CLIENT_ID, notify: false, timelineScale: 'week' };

let cache: Settings | null = null;
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  if (cache) return cache;
  let saved: Partial<Settings> = {};
  try {
    saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    saved = {};
  }
  cache = { ...DEFAULTS, ...saved };
  if (!cache.googleClientId) cache.googleClientId = GOOGLE_CLIENT_ID;
  return cache;
}

export function setSettings(patch: Partial<Settings>): void {
  cache = { ...getSettings(), ...patch };
  try {
    localStorage.setItem(KEY, JSON.stringify(cache));
  } catch {
    /* 저장소를 못 쓰는 환경이면 메모리에만 둔다 */
  }
  listeners.forEach((l) => l());
}

export function subscribeSettings(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function lsGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function lsSet(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* 무시 */
  }
}
