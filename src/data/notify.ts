// 마감 알림. 앱(또는 설치한 홈 화면 앱)이 열려 있는 동안 확인해서 하루 한 번씩만 알린다.
// 앱이 완전히 꺼진 상태의 예약 알림은 서버 없는 웹앱에서는 어렵기 때문에 v2의 APK 단계에서 다룬다.
import { addDays } from '../core/dates.ts';
import type { Snapshot } from './store.ts';
import { getSettings, lsGet, lsSet } from './settings.ts';

const SENT_KEY = '200liner.notified';

export function notificationsSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export async function askPermission(): Promise<boolean> {
  if (!notificationsSupported()) return false;
  if (Notification.permission === 'granted') return true;
  return (await Notification.requestPermission()) === 'granted';
}

async function show(title: string, body: string, tag: string) {
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) {
      await reg.showNotification(title, { body, tag, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png' });
      return;
    }
  } catch {
    /* 서비스 워커가 없으면 아래로 */
  }
  try {
    new Notification(title, { body, tag });
  } catch {
    /* 일부 모바일 브라우저는 서비스 워커 알림만 허용 */
  }
}

export function checkDue(s: Snapshot): void {
  if (!getSettings().notify || !notificationsSupported() || Notification.permission !== 'granted') return;
  let sent: Record<string, string> = {};
  try {
    sent = JSON.parse(lsGet(SENT_KEY) || '{}');
  } catch {
    sent = {};
  }
  const tomorrow = addDays(s.today, 1);
  const late: string[] = [];
  const todayDue: string[] = [];
  const tomorrowDue: string[] = [];
  for (const t of s.tasks) {
    if (t.status === 'done' || !t.dueDate) continue;
    const key = `${t.id}:${t.dueDate}`;
    if (sent[key] === s.today) continue;
    if (t.dueDate < s.today) late.push(t.title);
    else if (t.dueDate === s.today) todayDue.push(t.title);
    else if (t.dueDate === tomorrow) tomorrowDue.push(t.title);
    else continue;
    sent[key] = s.today;
  }
  const list = (a: string[]) => a.slice(0, 4).join(', ') + (a.length > 4 ? ` 외 ${a.length - 4}건` : '');
  if (late.length) void show(`지연 ${late.length}건`, list(late), '200liner-late');
  if (todayDue.length) void show(`오늘 마감 ${todayDue.length}건`, list(todayDue), '200liner-today');
  if (tomorrowDue.length) void show(`내일 마감 ${tomorrowDue.length}건`, list(tomorrowDue), '200liner-tomorrow');
  // 오래된 기록 정리
  for (const k of Object.keys(sent)) if (sent[k] < addDays(s.today, -7)) delete sent[k];
  lsSet(SENT_KEY, JSON.stringify(sent));
}
