import { useEffect } from 'react';
import { short } from '../core/dates.ts';
import { checkDue } from '../data/notify.ts';
import { useData } from '../data/store.ts';
import { isConnected, useSync } from '../sync/sync.ts';
import { go, Icon, TopBar, useRoute } from './common.tsx';
import { Home } from './Home.tsx';
import { NoteEditor } from './NoteEditor.tsx';
import { ProjectDetail, Projects } from './Projects.tsx';
import { Settings } from './Settings.tsx';
import { TaskDetail } from './TaskDetail.tsx';
import { Timeline } from './Timeline.tsx';

const TABS = [
  { key: 'home', label: '홈', icon: 'home' },
  { key: 'timeline', label: '타임라인', icon: 'timeline' },
  { key: 'projects', label: '프로젝트', icon: 'folder' },
  { key: 'settings', label: '설정', icon: 'gear' },
];

export function App() {
  const s = useData();
  const [r0, r1] = useRoute();

  useEffect(() => {
    checkDue(s);
  }, [s]);
  useEffect(() => {
    const t = setInterval(() => checkDue(s), 10 * 60_000);
    return () => clearInterval(t);
  }, [s]);

  let page;
  switch (r0) {
    case 'timeline':
      page = <Timeline s={s} />;
      break;
    case 'projects':
      page = <Projects s={s} creating={r1 === 'new'} />;
      break;
    case 'project':
      page = <ProjectDetail key={r1} s={s} id={r1} />;
      break;
    case 'task':
      page = <TaskDetail key={r1} s={s} id={r1} />;
      break;
    case 'note':
      page = <NoteEditor key={r1} s={s} id={r1} />;
      break;
    case 'settings':
      page = <Settings s={s} />;
      break;
    default:
      page = (
        <>
          <TopBar title={`오늘 · ${short(s.today)}`} right={<SyncPill />} />
          <Home s={s} />
        </>
      );
  }

  const active = r0 === 'project' || r0 === 'task' || r0 === 'note' ? 'projects' : r0 || 'home';

  return (
    <div className="shell">
      <nav className="nav" aria-label="주 메뉴">
        <div className="brand">200 라이너</div>
        {TABS.map((t) => (
          <button key={t.key} className={`nav-item${active === t.key ? ' on' : ''}`} onClick={() => go(`/${t.key}`)}>
            <Icon name={t.icon} />
            <span>{t.label}</span>
          </button>
        ))}
      </nav>
      <main className="main">{page}</main>
    </div>
  );
}

function SyncPill() {
  const sync = useSync();
  if (!isConnected()) {
    return (
      <button className="pill" onClick={() => go('/settings')}>
        이 기기에만 저장
      </button>
    );
  }
  const label: Record<string, string> = {
    idle: '동기화됨',
    syncing: '동기화 중',
    error: '동기화 오류',
    'needs-auth': '다시 연결',
    offline: '오프라인',
    off: '꺼짐',
  };
  return (
    <button className={`pill pill-${sync.status}`} onClick={() => go('/settings')}>
      <Icon name="sync" size={14} />
      {label[sync.status]}
    </button>
  );
}
