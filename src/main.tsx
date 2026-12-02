import { createRoot } from 'react-dom/client';
import { loadStore } from './data/store.ts';
import { initSync } from './sync/sync.ts';
import { App } from './ui/App.tsx';
import './styles.css';

async function start() {
  const root = createRoot(document.getElementById('root')!);
  try {
    await loadStore();
  } catch (e) {
    document.getElementById('root')!.textContent = `저장소를 열지 못했습니다: ${(e as Error).message}`;
    return;
  }
  root.render(<App />);
  void initSync();

  const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || local)) {
    navigator.serviceWorker.register('sw.js').catch(() => undefined);
  }
}

void start();
