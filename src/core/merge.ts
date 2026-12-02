// 동기화 병합 규칙.
// - 기기마다 자기 전체 데이터를 device-<id>.json 하나로 올린다.
// - 받을 때는 레코드마다 updatedAt이 더 늦은 쪽을 채택한다 (같으면 deviceId가 큰 쪽).
// - 노트 본문은 양쪽이 마지막 동기화 이후 각각 바뀌었으면 덮어쓰지 않고 '충돌 사본'을 만든다.
import { APP_ID, type ID, type Note, type Rec } from './types.ts';

export interface DeviceFile {
  app: typeof APP_ID;
  version: 1;
  deviceId: string;
  deviceName: string;
  savedAt: number;
  records: Rec[];
}

export function newer(a: Rec, b: Rec): boolean {
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt;
  return a.deviceId > b.deviceId;
}

/** 여러 기기 파일에서 레코드별로 가장 최신 것만 남긴다. */
export function newestById(files: DeviceFile[]): Map<ID, Rec> {
  const out = new Map<ID, Rec>();
  for (const f of files) {
    for (const r of f.records ?? []) {
      if (!r || typeof r.id !== 'string') continue;
      const cur = out.get(r.id);
      if (!cur || newer(r, cur)) out.set(r.id, r);
    }
  }
  return out;
}

export interface MergeInput {
  local: Map<ID, Rec>;
  remote: Map<ID, Rec>;
  /** 마지막으로 동기화에 성공했을 때 각 레코드의 updatedAt */
  base: Record<ID, number>;
  deviceId: string;
  now: number;
  newId: () => ID;
}

export interface MergeResult {
  /** 로컬에 써야 할 레코드 (원격이 이긴 것 + 충돌 사본) */
  toWrite: Rec[];
  conflicts: Note[];
}

function changedSinceBase(r: Rec, base: Record<ID, number>): boolean {
  return r.updatedAt > (base[r.id] ?? 0);
}

function isLiveNote(r: Rec | undefined): r is Note {
  return !!r && r.kind === 'note' && !r.deletedAt;
}

function conflictCopy(loser: Note, winnerId: ID, input: MergeInput): Note {
  return {
    ...loser,
    id: input.newId(),
    title: `${loser.title || '노트'} (충돌 사본)`,
    conflictOf: winnerId,
    createdAt: input.now,
    updatedAt: input.now,
    deviceId: input.deviceId,
  };
}

export function mergeRemote(input: MergeInput): MergeResult {
  const toWrite: Rec[] = [];
  const conflicts: Note[] = [];
  for (const [id, r] of input.remote) {
    const l = input.local.get(id);
    if (!l) {
      toWrite.push(r);
      continue;
    }
    if (l.updatedAt === r.updatedAt && l.deviceId === r.deviceId) continue; // 같은 버전

    const bothEdited =
      isLiveNote(l) &&
      isLiveNote(r) &&
      l.body !== r.body &&
      changedSinceBase(l, input.base) &&
      changedSinceBase(r, input.base);

    if (newer(r, l)) {
      if (bothEdited) conflicts.push(conflictCopy(l as Note, id, input));
      toWrite.push(r);
    } else if (bothEdited) {
      conflicts.push(conflictCopy(r as Note, id, input));
    }
  }
  toWrite.push(...conflicts);
  return { toWrite, conflicts };
}

export function isDeviceFile(x: unknown): x is DeviceFile {
  const f = x as DeviceFile;
  return !!f && f.app === APP_ID && Array.isArray(f.records) && typeof f.deviceId === 'string';
}
