// 동기화 흐름: 다른 기기 파일 받기 → 병합 → 내 전체 데이터 올리기.
import { useSyncExternalStore } from 'react';
import { isDeviceFile, mergeRemote, newestById, type DeviceFile } from '../core/merge.ts';
import { APP_ID } from '../core/types.ts';
import type { ID, Rec } from '../core/types.ts';
import { getMeta, setMeta } from '../data/db.ts';
import { getSettings, lsGet, lsSet } from '../data/settings.ts';
import { allRecords, applyRemote, device, onLocalChange, uid } from '../data/store.ts';
import { AuthError, downloadJson, hasValidToken, listAppFiles, requestToken, revoke, uploadJson } from './google.ts';

export type SyncStatus = 'off' | 'idle' | 'syncing' | 'error' | 'needs-auth' | 'offline';

export interface SyncState {
  status: SyncStatus;
  lastSyncAt: number | null;
  message: string;
  devices: string[];
}

const CONNECTED_KEY = '200liner.google.connected';
let state: SyncState = { status: 'off', lastSyncAt: null, message: '', devices: [] };
const listeners = new Set<() => void>();
let running: Promise<void> | null = null;
let dirty = false;
let timer: ReturnType<typeof setTimeout> | null = null;

function set(patch: Partial<SyncState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

export function useSync(): SyncState {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => state,
  );
}

export const isConnected = () => lsGet(CONNECTED_KEY) === '1';

export async function initSync(): Promise<void> {
  const last = await getMeta<number>('lastSyncAt');
  set({ lastSyncAt: last ?? null, status: isConnected() ? 'needs-auth' : 'off' });
  onLocalChange(() => scheduleSync());
  window.addEventListener('online', () => isConnected() && void syncNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && isConnected() && hasValidToken()) void syncNow();
  });
  setInterval(() => {
    if (document.visibilityState === 'visible' && isConnected() && hasValidToken()) void syncNow();
  }, 5 * 60_000);
  if (isConnected()) {
    // 저장된 로그인으로 조용히 토큰을 다시 받아 본다. 안 되면 '다시 연결' 버튼을 보여 준다.
    try {
      await requestToken(getSettings().googleClientId, false);
      await syncNow();
    } catch {
      set({ status: 'needs-auth', message: '구글 계정을 다시 연결하세요.' });
    }
  }
}

/** 버튼을 눌렀을 때 호출: 로그인 창을 띄우고 바로 동기화한다. */
export async function connect(): Promise<void> {
  try {
    await requestToken(getSettings().googleClientId, true);
    lsSet(CONNECTED_KEY, '1');
    await syncNow();
  } catch (e) {
    set({ status: 'error', message: (e as Error).message });
  }
}

export function disconnect(): void {
  revoke();
  lsSet(CONNECTED_KEY, '0');
  set({ status: 'off', message: '동기화를 껐습니다. 이 기기의 데이터는 그대로 남아 있습니다.' });
}

export function scheduleSync(delay = 4000) {
  if (!isConnected()) return;
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), delay);
}

export function syncNow(): Promise<void> {
  if (running) {
    dirty = true;
    return running;
  }
  running = doSync().finally(() => {
    running = null;
    if (dirty) {
      dirty = false;
      scheduleSync(500);
    }
  });
  return running;
}

async function doSync(): Promise<void> {
  if (!isConnected()) return;
  if (!navigator.onLine) {
    set({ status: 'offline', message: '오프라인 — 연결되면 동기화합니다.' });
    return;
  }
  if (!hasValidToken()) {
    set({ status: 'needs-auth', message: '구글 계정을 다시 연결하세요.' });
    return;
  }
  set({ status: 'syncing', message: '동기화 중…' });
  try {
    const myName = `device-${device.id}.json`;
    const files = await listAppFiles();
    const mine = files.find((f) => f.name === myName);
    const others = files.filter((f) => f.name !== myName);
    const remoteFiles: DeviceFile[] = [];
    for (const f of others) {
      const data = await downloadJson(f.id);
      if (isDeviceFile(data)) remoteFiles.push(data);
    }

    const base = (await getMeta<Record<ID, number>>('syncBase')) ?? {};
    const local = new Map<ID, Rec>(allRecords().map((r) => [r.id, r]));
    const result = mergeRemote({ local, remote: newestById(remoteFiles), base, deviceId: device.id, now: Date.now(), newId: uid });
    await applyRemote(result.toWrite);

    const snapshot = allRecords();
    const payload: DeviceFile = { app: APP_ID, version: 1, deviceId: device.id, deviceName: device.name, savedAt: Date.now(), records: snapshot };
    await uploadJson(myName, JSON.stringify(payload), mine?.id);

    const newBase: Record<ID, number> = {};
    for (const r of snapshot) newBase[r.id] = r.updatedAt;
    const now = Date.now();
    await setMeta('syncBase', newBase);
    await setMeta('lastSyncAt', now);
    const conflictMsg = result.conflicts.length ? ` · 충돌 사본 ${result.conflicts.length}개 생성` : '';
    set({
      status: 'idle',
      lastSyncAt: now,
      devices: remoteFiles.map((f) => f.deviceName),
      message: `받은 변경 ${result.toWrite.length - result.conflicts.length}건${conflictMsg}`,
    });
  } catch (e) {
    if (e instanceof AuthError) set({ status: 'needs-auth', message: e.message });
    else set({ status: 'error', message: (e as Error).message });
  }
}
