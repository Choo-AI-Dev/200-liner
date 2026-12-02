import { useEffect, useRef, useState } from 'react';
import { findActionItems, markConverted, renderMarkdown } from '../core/notes.ts';
import type { ID } from '../core/types.ts';
import { createTask, getRecord, removeNote, updateNote, type Snapshot } from '../data/store.ts';
import type { Note } from '../core/types.ts';
import { back, go, Icon, TopBar } from './common.tsx';
import { Missing } from './Projects.tsx';

export function NoteEditor({ s, id }: { s: Snapshot; id: ID }) {
  const n = s.notes.find((x) => x.id === id);
  const [body, setBody] = useState(n?.body ?? '');
  const [title, setTitle] = useState(n?.title ?? '');
  const [mode, setMode] = useState<'edit' | 'view'>(n && n.body.trim() && n.type === 'general' ? 'view' : 'edit');
  const [toast, setToast] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<string | null>(null);

  useEffect(() => {
    // 동기화로 바뀐 내용이 들어오면 반영 (내가 입력 중인 내용은 유지)
    if (n && pending.current === null) {
      setBody(n.body);
      setTitle(n.title);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n?.updatedAt]);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      if (pending.current !== null && getRecord<Note>(id)) void updateNote(id, { body: pending.current });
    },
    [id],
  );

  if (!n) return <Missing />;
  const task = s.taskById.get(n.taskId);
  const actions = findActionItems(body);

  const onBody = (v: string) => {
    setBody(v);
    pending.current = v;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const val = pending.current;
      pending.current = null;
      if (val !== null) void updateNote(id, { body: val });
    }, 700);
  };

  const convert = async () => {
    if (!task) return;
    for (const a of actions) await createTask({ projectId: task.projectId, parentId: task.id, title: a.text });
    const next = markConverted(body, actions.map((a) => a.line));
    pending.current = null;
    setBody(next);
    await updateNote(id, { body: next });
    setToast(`할 일 ${actions.length}개를 '${task.title}'의 하위 업무로 등록했습니다.`);
    setTimeout(() => setToast(''), 3500);
  };

  return (
    <div className="page">
      <TopBar
        onBack={() => back(task ? `/task/${task.id}` : '/')}
        title={n.type === 'meeting' ? '회의록' : '메모'}
        right={
          <>
            <div className="seg">
              <button className={mode === 'edit' ? 'on' : ''} onClick={() => setMode('edit')}>
                편집
              </button>
              <button className={mode === 'view' ? 'on' : ''} onClick={() => setMode('view')}>
                보기
              </button>
            </div>
            <button
              className="icon-btn"
              aria-label="노트 삭제"
              onClick={() => {
                if (confirm('이 노트를 삭제할까요?')) {
                  void removeNote(id);
                  back(task ? `/task/${task.id}` : '/');
                }
              }}
            >
              <Icon name="trash" />
            </button>
          </>
        }
      />

      {task && (
        <div className="crumb">
          <button className="link" onClick={() => go(`/task/${task.id}`)}>
            ← {task.title}
          </button>
        </div>
      )}

      {n.conflictOf && (
        <div className="banner warn">
          다른 기기에서 같은 노트를 동시에 고쳐서 만든 사본입니다. 원본과 비교해 필요한 내용을 옮긴 뒤 이 사본을 지우세요.{' '}
          <button className="link" onClick={() => go(`/note/${n.conflictOf}`)}>
            원본 열기
          </button>
        </div>
      )}

      <div className="note-head">
        <input className="title-input" value={title} onChange={(e) => setTitle(e.target.value)} onBlur={() => title !== n.title && void updateNote(id, { title })} aria-label="제목" />
        <input type="date" value={n.date} onChange={(e) => e.target.value && void updateNote(id, { date: e.target.value })} aria-label="날짜" />
      </div>

      {mode === 'edit' ? (
        <textarea className="note-body" value={body} onChange={(e) => onBody(e.target.value)} placeholder={'마크다운으로 적을 수 있습니다.\n- [ ] 할 일은 이렇게 적으면 하위 업무로 바꿀 수 있습니다.'} aria-label="본문" />
      ) : (
        <div className="card md" dangerouslySetInnerHTML={{ __html: renderMarkdown(body) || '<p class="muted">내용 없음</p>' }} />
      )}

      {actions.length > 0 && task && (
        <div className="action-bar">
          <span>
            아직 업무로 등록하지 않은 할 일 <b>{actions.length}</b>개
          </span>
          <button className="btn small primary" onClick={() => void convert()}>
            하위 업무로 등록
          </button>
        </div>
      )}
      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
