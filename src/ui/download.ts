import { buildWorkbook } from '../core/export.ts';
import type { Snapshot } from '../data/store.ts';

export function saveBlob(blob: Blob, filename: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** 업무·프로젝트·회의록을 엑셀(.xlsx)로 내려받는다. 파일은 브라우저 안에서 만들어지고 어디에도 올라가지 않는다. */
export async function downloadExcel(s: Snapshot): Promise<void> {
  const bytes = await buildWorkbook({ today: s.today, projects: s.projects, tasks: s.tasks, notes: s.notes, evals: s.evals, projectEvals: s.projectEvals });
  saveBlob(new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `200라이너_${s.today}.xlsx`);
}
