import { useEffect, useState, type ReactNode } from 'react';
import { relative } from '../core/dates.ts';
import { HEALTH_LABEL, type Health } from '../core/progress.ts';

// ---------- 라우팅 (해시) ----------

function parseHash(): string[] {
  return (location.hash.replace(/^#\/?/, '') || 'home').split('/').filter(Boolean);
}

export function useRoute(): string[] {
  const [route, setRoute] = useState(parseHash);
  useEffect(() => {
    const on = () => {
      setRoute(parseHash());
      window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

export const go = (path: string) => {
  location.hash = path.startsWith('/') ? path : `/${path}`;
};

export const back = (fallback = '/') => {
  if (history.length > 1) history.back();
  else go(fallback);
};

// ---------- 표시 요소 ----------

export const HEALTH_VAR: Record<Health, string> = {
  done: 'var(--done)',
  none: 'var(--muted)',
  ok: 'var(--accent)',
  risk: 'var(--risk)',
  late: 'var(--late)',
};

export function ProgressBar({ value, health = 'ok', thin }: { value: number; health?: Health; thin?: boolean }) {
  return (
    <div className={`bar${thin ? ' thin' : ''}`} role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <div className="bar-fill" style={{ width: `${Math.max(0, Math.min(100, value))}%`, background: HEALTH_VAR[health] }} />
    </div>
  );
}

export function HealthBadge({ health, slip = 0 }: { health: Health; slip?: number }) {
  return (
    <span className="badges">
      {health !== 'none' && health !== 'ok' && <span className={`badge badge-${health}`}>{HEALTH_LABEL[health]}</span>}
      {slip > 0 && <span className="badge badge-slip" title="기준 일정보다 늦어진 일수">+{slip}일</span>}
    </span>
  );
}

export function DueText({ due, today, done }: { due: string | null; today: string; done?: boolean }) {
  if (!due) return <span className="muted">마감 없음</span>;
  const cls = done ? 'muted' : due < today ? 'text-late' : due === today ? 'text-risk' : 'muted';
  return <span className={cls}>{done ? due.slice(5).replace('-', '/') : relative(due, today)}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="empty">{children}</div>;
}

export function Modal({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    if (!open) return;
    const on = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal" role="dialog" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="닫기">
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const PATHS: Record<string, string> = {
  home: 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z',
  timeline: 'M4 6h9M7 12h11M5 18h7M4 3v18',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  gear: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zm8 3-2-.6-.5-1.3 1-1.8-1.8-1.8-1.8 1-1.3-.5L13 4h-2l-.6 2-1.3.5-1.8-1-1.8 1.8 1 1.8L6 10.4 4 11v2l2 .6.5 1.3-1 1.8 1.8 1.8 1.8-1 1.3.5.6 2h2l.6-2 1.3-.5 1.8 1 1.8-1.8-1-1.8.5-1.3 2-.6z',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6 6 18',
  back: 'M15 5l-7 7 7 7',
  note: 'M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5',
  sync: 'M4 12a8 8 0 0 1 14-5.3M20 12a8 8 0 0 1-14 5.3M18 3v4h-4M6 21v-4h4',
  trash: 'M5 7h14M10 11v6M14 11v6M7 7l1 13h8l1-13M9 7V4h6v3',
  check: 'M5 12l5 5 9-10',
  chevron: 'M9 6l6 6-6 6',
};

export function Icon({ name, size = 20 }: { name: keyof typeof PATHS | string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name] ?? ''} />
    </svg>
  );
}

export function TopBar({ title, onBack, right }: { title: ReactNode; onBack?: () => void; right?: ReactNode }) {
  return (
    <header className="topbar">
      {onBack && (
        <button className="icon-btn" onClick={onBack} aria-label="뒤로">
          <Icon name="back" />
        </button>
      )}
      <h1 className="topbar-title">{title}</h1>
      <div className="topbar-right">{right}</div>
    </header>
  );
}
