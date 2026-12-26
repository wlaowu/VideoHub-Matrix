import { z } from 'zod';
import { episodeCountSchema } from '../../../../contracts/workstation.ts';

// One unfinished simulation submission per workspace. The worker instance changes
// on restart, so it must never be part of the storage key.
const requestSchema = z.strictObject({ id: z.uuidv4(), total: episodeCountSchema });
export type StartRequest = z.infer<typeof requestSchema>;
const key = (workspaceId: string) =>
  'videohub-matrix.workstation-lab.pending-start.v1.' + workspaceId;
const changed = '本机提交记录已变化，请刷新窗口核对原任务。';

export function readPendingStart(workspaceId: string): { request?: StartRequest; error?: string } {
  try {
    const raw = window.localStorage.getItem(key(workspaceId));
    if (raw === null) return {};
    const parsed = requestSchema.safeParse(JSON.parse(raw));
    if (parsed.success) return { request: parsed.data };
    return { error: '本机提交记录格式异常，请保留原记录并核对任务。' };
  } catch {
    return { error: '无法读取本机提交记录，请检查本地存储并刷新窗口。' };
  }
}

// Compare before either write. A late acknowledgement cannot clear another request.
export function updatePendingStart(
  workspaceId: string,
  request: StartRequest,
  action: 'save' | 'confirm',
): string | undefined {
  if (action === 'save' && !requestSchema.safeParse(request).success) {
    return '任务编号或集数无效，任务未发送。';
  }
  const current = readPendingStart(workspaceId);
  if (current.error) return current.error;
  const pending = current.request;
  if (pending && (pending.id !== request.id || pending.total !== request.total)) return changed;
  try {
    const name = key(workspaceId);
    if (action === 'confirm') {
      if (pending) window.localStorage.removeItem(name);
      if (window.localStorage.getItem(name) !== null) return changed;
    } else if (!pending) {
      const raw = JSON.stringify({ id: request.id, total: request.total });
      window.localStorage.setItem(name, raw);
      if (window.localStorage.getItem(name) !== raw) return changed;
    }
  } catch {
    return action === 'save'
      ? '无法保存本机提交记录，任务未发送。请检查浏览器存储权限和可用空间后重试。'
      : '未能更新本机提交记录，请恢复存储权限后再次核对。';
  }
}
