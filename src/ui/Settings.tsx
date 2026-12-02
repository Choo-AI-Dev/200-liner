import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { APP_VERSION } from '../config.ts';
import { askPermission, notificationsSupported } from '../data/notify.ts';
import { getSettings, setSettings, subscribeSettings } from '../data/settings.ts';
import { device, exportJson, importJson, setDeviceName, type Snapshot } from '../data/store.ts';
import { connect, disconnect, isConnected, syncNow, useSync } from '../sync/sync.ts';
import { TopBar } from './common.tsx';
import { downloadExcel, saveBlob } from './download.ts';

interface InstallPrompt extends Event {
  prompt: () => Promise<void>;
}
let installEvent: InstallPrompt | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    installEvent = e as InstallPrompt;
  });
}

export function Settings({ s }: { s: Snapshot }) {
  const settings = useSyncExternalStore(subscribeSettings, getSettings);
  const sync = useSync();
  const [clientId, setClientId] = useState(settings.googleClientId);
  const [name, setName] = useState(device.name);
  const [msg, setMsg] = useState('');
  const file = useRef<HTMLInputElement>(null);
  const connected = isConnected();

  useEffect(() => setName(device.name), [s.version]);

  const download = () => saveBlob(new Blob([exportJson()], { type: 'application/json' }), `200liner-backup-${s.today}.json`);

  const upload = async (f: File) => {
    const text = await f.text();
    const replace = confirm('확인: 이 기기의 데이터를 백업 파일로 완전히 바꿉니다.\n취소: 기존 데이터에 합칩니다 (더 최신인 쪽 유지).');
    try {
      const n = await importJson(text, replace ? 'replace' : 'merge');
      setMsg(`백업에서 ${n}건을 불러왔습니다.`);
    } catch (e) {
      setMsg(`불러오지 못했습니다: ${(e as Error).message}`);
    }
  };

  const statusText: Record<string, string> = {
    off: '꺼짐',
    idle: '동기화됨',
    syncing: '동기화 중…',
    error: '오류',
    'needs-auth': '다시 연결 필요',
    offline: '오프라인',
  };

  return (
    <div className="page">
      <TopBar title="설정" />

      <section className="card form">
        <h3 className="sec-title">구글 드라이브 동기화</h3>
        <p className="small">
          상태: <b>{statusText[sync.status]}</b>
          {sync.lastSyncAt && <span className="muted"> · 마지막 {new Date(sync.lastSyncAt).toLocaleString('ko-KR')}</span>}
        </p>
        {sync.message && <p className="small muted">{sync.message}</p>}
        {sync.devices.length > 0 && <p className="small muted">함께 동기화된 기기: {sync.devices.join(', ')}</p>}
        <div className="row-gap">
          {!connected || sync.status === 'needs-auth' ? (
            <button className="btn primary" disabled={!settings.googleClientId} onClick={() => void connect()}>
              {connected ? '다시 연결' : '구글 계정 연결'}
            </button>
          ) : (
            <>
              <button className="btn primary" onClick={() => void syncNow()}>
                지금 동기화
              </button>
              <button className="btn" onClick={disconnect}>
                연결 해제
              </button>
            </>
          )}
        </div>
        <p className="hint">데이터는 내 구글 드라이브의 '앱 전용 숨김 폴더'에만 저장됩니다. 이 앱은 다른 드라이브 파일에 접근하지 않습니다.</p>
        <details>
          <summary>OAuth 클라이언트 ID {settings.googleClientId ? '(입력됨)' : '(필요)'}</summary>
          <label>
            클라이언트 ID
            <input value={clientId} onChange={(e) => setClientId(e.target.value)} onBlur={() => setSettings({ googleClientId: clientId.trim() })} placeholder="1234...apps.googleusercontent.com" />
          </label>
          <p className="hint">
            구글 클라우드 콘솔에서 '웹 애플리케이션' 클라이언트를 만들고, 승인된 자바스크립트 원본에 <code>{location.origin}</code> 을 추가하세요. 자세한 순서는 README에 있습니다.
          </p>
        </details>
      </section>

      <section className="card form">
        <h3 className="sec-title">알림</h3>
        {notificationsSupported() ? (
          <label className="switch">
            <input
              type="checkbox"
              checked={settings.notify}
              onChange={async (e) => {
                if (e.target.checked && !(await askPermission())) {
                  setMsg('브라우저에서 알림 권한을 허용해야 합니다.');
                  return;
                }
                setSettings({ notify: e.target.checked });
              }}
            />
            지연·오늘 마감·내일 마감 알림 받기
          </label>
        ) : (
          <p className="muted small">이 브라우저는 알림을 지원하지 않습니다.</p>
        )}
        <p className="hint">앱이 열려 있거나 백그라운드에 있을 때 하루 한 번 알려 줍니다. 앱을 완전히 닫은 상태의 정시 알림은 다음 단계(안드로이드 APK)에서 지원할 예정입니다.</p>
      </section>

      <section className="card form">
        <h3 className="sec-title">지연 판정</h3>
        <label>
          '주의' 기준: 시간 경과율이 진척률보다 {settings.riskGap}%p 이상 앞설 때
          <input type="range" min={10} max={50} step={5} value={settings.riskGap} onChange={(e) => setSettings({ riskGap: Number(e.target.value) })} />
        </label>
        <p className="hint">마감일이 지났는데 완료되지 않은 업무는 항상 '지연'으로 표시됩니다.</p>
      </section>

      <section className="card form">
        <h3 className="sec-title">내보내기·백업</h3>
        <div className="row-gap">
          <button className="btn primary" onClick={() => void downloadExcel(s)} disabled={s.tasks.length === 0}>
            엑셀로 내려받기 (.xlsx)
          </button>
          <button className="btn" onClick={download}>
            JSON으로 내보내기
          </button>
          <button className="btn" onClick={() => file.current?.click()}>
            백업 불러오기
          </button>
          <input ref={file} type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && void upload(e.target.files[0])} />
        </div>
        <p className="hint">엑셀에는 요약, 업무(한 업무 = 한 줄), 타임라인(날짜별 막대), 회의록 시트가 들어갑니다. 보기·보고용이라 엑셀에서 고친 내용은 앱으로 다시 들어오지 않습니다.</p>
        <p className="hint">구글 드라이브에서 앱 연결을 해제하면 앱 전용 폴더도 함께 지워집니다. 가끔 내보내기로 따로 보관하세요.</p>
      </section>

      <section className="card form">
        <h3 className="sec-title">이 기기</h3>
        <label>
          기기 이름 (동기화 목록에 표시)
          <input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void setDeviceName(name)} />
        </label>
        {installEvent && (
          <button className="btn" onClick={() => void installEvent?.prompt()}>
            홈 화면에 앱 설치
          </button>
        )}
        <p className="hint">
          안드로이드 크롬에서는 메뉴(⋮) → '앱 설치' 또는 '홈 화면에 추가'로 앱처럼 쓸 수 있습니다. 버전 {APP_VERSION} · 기기 ID {device.id.slice(0, 8)}
        </p>
      </section>

      {msg && <div className="toast" onClick={() => setMsg('')}>{msg}</div>}
    </div>
  );
}
