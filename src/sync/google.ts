// 구글 로그인(Google Identity Services 토큰 방식)과 드라이브 앱 데이터 폴더 API.
// 서버 없이 브라우저에서 바로 호출한다. 권한은 drive.appdata(이 앱 전용 숨김 폴더)만 요청한다.

/* eslint-disable @typescript-eslint/no-explicit-any */
declare global {
  interface Window {
    google?: any;
  }
}

const GIS_SRC = 'https://accounts.google.com/gsi/client';
export const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';

export class AuthError extends Error {}

let gisPromise: Promise<void> | null = null;
let token: { value: string; exp: number } | null = null;

export function loadGis(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = GIS_SRC;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      gisPromise = null;
      reject(new Error('구글 로그인 스크립트를 불러오지 못했습니다 (네트워크 확인).'));
    };
    document.head.appendChild(s);
  });
  return gisPromise;
}

export function hasValidToken(): boolean {
  return !!token && token.exp - Date.now() > 60_000;
}

export function currentToken(): string | null {
  return hasValidToken() ? token!.value : null;
}

/** interactive=true면 구글 계정 선택·동의 창을 띄운다 (버튼을 누른 직후에만 호출). */
export async function requestToken(clientId: string, interactive: boolean): Promise<string> {
  if (!clientId) throw new AuthError('구글 OAuth 클라이언트 ID가 없습니다. 설정에서 입력하세요.');
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (resp: any) => {
        if (resp?.error || !resp?.access_token) {
          reject(new AuthError(resp?.error_description || resp?.error || '구글 로그인에 실패했습니다.'));
          return;
        }
        token = { value: resp.access_token, exp: Date.now() + Number(resp.expires_in || 3600) * 1000 };
        resolve(token.value);
      },
      error_callback: (err: any) => reject(new AuthError(err?.message || err?.type || '로그인 창을 열지 못했습니다.')),
    });
    client.requestAccessToken({ prompt: interactive ? '' : 'none' });
  });
}

export function revoke(): void {
  if (token && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(token.value, () => undefined);
  token = null;
}

async function api(url: string, init: RequestInit = {}): Promise<Response> {
  const t = currentToken();
  if (!t) throw new AuthError('로그인이 만료되었습니다.');
  const res = await fetch(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${t}` } });
  if (res.status === 401 || res.status === 403) {
    token = null;
    throw new AuthError(`드라이브 권한 오류 (${res.status})`);
  }
  if (!res.ok) throw new Error(`드라이브 요청 실패 (${res.status})`);
  return res;
}

export interface DriveFile {
  id: string;
  name: string;
  modifiedTime: string;
}

export async function listAppFiles(): Promise<DriveFile[]> {
  const q = encodeURIComponent("name contains 'device-' and trashed = false");
  const res = await api(`${API}/files?spaces=appDataFolder&q=${q}&fields=files(id,name,modifiedTime)&pageSize=100`);
  const data = await res.json();
  return (data.files ?? []) as DriveFile[];
}

export async function downloadJson(id: string): Promise<unknown> {
  const res = await api(`${API}/files/${id}?alt=media`);
  return res.json();
}

/** 새 파일이면 앱 데이터 폴더에 만들고, 있으면 내용을 덮어쓴다. */
export async function uploadJson(name: string, content: string, existingId?: string): Promise<string> {
  const boundary = `liner200${Math.random().toString(36).slice(2)}`;
  const meta = existingId ? {} : { name, parents: ['appDataFolder'], mimeType: 'application/json' };
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
  const url = existingId ? `${UPLOAD}/files/${existingId}?uploadType=multipart&fields=id` : `${UPLOAD}/files?uploadType=multipart&fields=id`;
  const res = await api(url, {
    method: existingId ? 'PATCH' : 'POST',
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
  });
  const data = await res.json();
  return data.id as string;
}
