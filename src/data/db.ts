// IndexedDB 래퍼. 레코드(프로젝트·업무·노트)는 'records', 기기 정보와 동기화 기준값은 'meta'에 둔다.
import type { Rec } from '../core/types.ts';

const DB_NAME = '200liner';
const VERSION = 1;
let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('records')) db.createObjectStore('records', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'key' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export async function getAllRecords(): Promise<Rec[]> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction('records', 'readonly').objectStore('records').getAll();
    req.onsuccess = () => resolve(req.result as Rec[]);
    req.onerror = () => reject(req.error);
  });
}

export async function putRecords(recs: Rec[]): Promise<void> {
  if (!recs.length) return;
  const db = await open();
  const tx = db.transaction('records', 'readwrite');
  const st = tx.objectStore('records');
  for (const r of recs) st.put(r);
  await done(tx);
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const req = db.transaction('meta', 'readonly').objectStore('meta').get(key);
    req.onsuccess = () => resolve((req.result as { value: T } | undefined)?.value);
    req.onerror = () => reject(req.error);
  });
}

export async function setMeta<T>(key: string, value: T): Promise<void> {
  const db = await open();
  const tx = db.transaction('meta', 'readwrite');
  tx.objectStore('meta').put({ key, value });
  await done(tx);
}

export async function clearRecords(): Promise<void> {
  const db = await open();
  const tx = db.transaction(['records', 'meta'], 'readwrite');
  tx.objectStore('records').clear();
  tx.objectStore('meta').delete('syncBase');
  await done(tx);
}
