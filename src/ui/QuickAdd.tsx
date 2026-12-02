import { useEffect, useState } from 'react';
import { addDays } from '../core/dates.ts';
import type { ID } from '../core/types.ts';
import { createProject, createTask, type Snapshot } from '../data/store.ts';
import { Modal } from './common.tsx';

/** 업무 빠른 추가. projectId/parentId를 주면 그 아래에 만든다. */
export function QuickAdd({ open, onClose, s, projectId, parentId }: { open: boolean; onClose: () => void; s: Snapshot; projectId?: ID; parentId?: ID }) {
  const [title, setTitle] = useState('');
  const [pid, setPid] = useState<string>(projectId ?? '');
  const [start, setStart] = useState('');
  const [due, setDue] = useState('');

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setPid(projectId ?? s.projects[0]?.id ?? '');
    setStart(s.today);
    setDue(addDays(s.today, 7));
  }, [open, projectId, s.today, s.projects]);

  const submit = async () => {
    let target = pid;
    if (!target) target = (await createProject('내 업무')).id;
    await createTask({ projectId: target, parentId: parentId ?? null, title, startDate: start || null, dueDate: due || null });
    onClose();
  };

  return (
    <Modal open={open} title={parentId ? '하위 업무 추가' : '업무 추가'} onClose={onClose}>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (title.trim()) void submit();
        }}
      >
        <label>
          업무 이름
          <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 검사 조건 정리" />
        </label>
        {!parentId && (
          <label>
            프로젝트
            <select value={pid} onChange={(e) => setPid(e.target.value)}>
              {s.projects.length === 0 && <option value="">내 업무 (자동 생성)</option>}
              {s.projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <div className="two">
          <label>
            시작일
            <input type="date" value={start} onChange={(e) => setStart(e.target.value)} />
          </label>
          <label>
            마감일
            <input type="date" value={due} min={start || undefined} onChange={(e) => setDue(e.target.value)} />
          </label>
        </div>
        <p className="hint">처음 넣은 마감일이 기준 일정으로 저장되어, 나중에 마감을 미루면 '+N일'로 표시됩니다.</p>
        <div className="row-gap end">
          <button type="button" className="btn" onClick={onClose}>
            취소
          </button>
          <button type="submit" className="btn primary" disabled={!title.trim()}>
            추가
          </button>
        </div>
      </form>
    </Modal>
  );
}
