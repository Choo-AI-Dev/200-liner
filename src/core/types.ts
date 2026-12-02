export const APP_ID = '200liner'; // 동기화·백업 파일 식별자
export const APP_NAME = '200 라이너';
export const LINE_LIMIT = 200; // '모든 업무를 200줄 안에'

// 데이터 모델. 모든 레코드는 하나의 저장소에 kind로 구분해 저장하고, 통째로 동기화한다.

export type ID = string;
export type DateStr = string; // 'YYYY-MM-DD' (현지 날짜)

export interface Base {
  id: ID;
  createdAt: number;
  updatedAt: number;
  deletedAt: number | null; // 삭제 표시(다른 기기로 삭제를 전달하기 위해 지우지 않음)
  deviceId: string; // 마지막으로 수정한 기기
}

export interface Project extends Base {
  kind: 'project';
  name: string;
  color: string;
  archived: boolean;
  order: number;
}

export type TaskStatus = 'todo' | 'doing' | 'done' | 'hold';

export interface Baseline {
  startDate: DateStr | null;
  dueDate: DateStr | null;
  savedAt: number;
}

export interface Task extends Base {
  kind: 'task';
  projectId: ID;
  parentId: ID | null; // 하위 업무면 부모 업무 id
  title: string;
  description: string;
  status: TaskStatus;
  priority: 0 | 1 | 2 | 3; // 0 없음, 1 낮음, 2 보통, 3 높음
  tags: string[];
  startDate: DateStr | null;
  dueDate: DateStr | null;
  progressManual: number | null; // 0~100, 하위 업무가 없을 때만 사용
  completedAt: number | null;
  order: number;
  baseline: Baseline | null; // 기준 일정
}

export type NoteType = 'general' | 'meeting';

export interface Note extends Base {
  kind: 'note';
  taskId: ID;
  type: NoteType;
  date: DateStr;
  title: string;
  body: string; // 마크다운
  attendees: string[];
  conflictOf: ID | null; // 동기화 충돌로 생긴 사본이면 원본 id
}

export type Rec = Project | Task | Note;

export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: '예정',
  doing: '진행',
  done: '완료',
  hold: '보류',
};

export const PRIORITY_LABEL = ['없음', '낮음', '보통', '높음'] as const;

export const PROJECT_COLORS = ['#2f6fdb', '#0f9d76', '#c2410c', '#7c3aed', '#be185d', '#0e7490', '#a16207'];
