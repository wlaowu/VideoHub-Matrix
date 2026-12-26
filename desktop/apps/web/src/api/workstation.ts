import type { QueryClient } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';
import {
  commandSchema,
  instanceIdSchema,
  windowSnapshotSchema,
  type Command,
  type WindowSnapshot,
} from '../../../../contracts/workstation.ts';

export const snapshotKey = ['workstation'] as const;
export type Control = Exclude<Command, { type: 'snapshot' }>;
export type Action = { command: Control; instanceId: string };

// Mutation state changes synchronously, before React can disable the form.
export function submitControl(
  client: QueryClient,
  command: Control,
  instanceId: string,
  mutate: (action: Action) => void,
): boolean {
  if (client.isMutating({ mutationKey: snapshotKey }) > 0) return false;
  mutate({ command, instanceId });
  return true;
}

const messages = {
  unavailable: '无法连接本机后台。请从桌面验证入口启动，再重新连接。',
  protocol: '后台响应与当前窗口不兼容。请核对版本后重新连接。',
  invalid: '请求参数无效，请检查集数或刷新任务。',
  storage: '无法读写任务库。请检查权限、可用空间、文件完整性和版本，保留原始文件。',
  storageBusy: '任务库正被占用。请稍后重新连接，核对原任务进度。',
  storageMissing: '原工作区的任务库缺失。请先恢复原库，再重新连接。',
  workerMissing: '未找到后台程序。请重新构建工作站后再连接。',
  startupFailed: '后台启动失败。请检查工作区和程序版本后再试。',
  shutdownPending: '尚未确认后台退出。请重新连接，核对任务状态后再操作。',
  sessionChanged: '后台已重新启动，原操作已失效。请重新连接。',
  conflict: '任务已变更，请查看最新进度后再操作。',
  notFound: '找不到原任务，请核对当前工作区。',
  capacity: '验证工作区已满，最多保留 100 个任务。',
};

export class WorkstationError extends Error {
  readonly code: keyof typeof messages;
  constructor(code: unknown) {
    const key =
      typeof code === 'string' && Object.hasOwn(messages, code)
        ? (code as keyof typeof messages)
        : 'unavailable';
    super(messages[key]);
    this.code = key;
  }
}

async function send(command: Command, target: true | string | undefined) {
  const checked = commandSchema.safeParse(command);
  if (!checked.success) throw new WorkstationError('invalid');
  if (target === true ? command.type !== 'snapshot' : !instanceIdSchema.safeParse(target).success) {
    throw new WorkstationError('sessionChanged');
  }
  let result: unknown;
  try {
    const session = target === true ? { connect: true } : { instanceId: target };
    result = await invoke('workstation', { command: checked.data, ...session });
  } catch (error) {
    throw new WorkstationError(error);
  }
  const snapshot = windowSnapshotSchema.safeParse(result);
  if (!snapshot.success) throw new WorkstationError('protocol');
  if (target !== true && snapshot.data.instanceId !== target) {
    throw new WorkstationError('sessionChanged');
  }
  if (
    command.type === 'start' &&
    !snapshot.data.tasks.some((task) => task.id === command.id && task.total === command.total)
  ) {
    throw new WorkstationError('protocol');
  }
  return snapshot.data;
}

export function readTasks(target: true | string | undefined) {
  return send({ type: 'snapshot' }, target);
}

export async function changeTask(client: QueryClient, command: Control, instanceId: string) {
  const original = client.getQueryData<WindowSnapshot>(snapshotKey);
  const checkSession = () => {
    const state = client.getQueryState<WindowSnapshot>(snapshotKey);
    if (
      state?.status !== 'success' ||
      state.data?.instanceId !== instanceId ||
      state.data?.workspaceId !== original?.workspaceId
    ) {
      throw new WorkstationError('sessionChanged');
    }
  };
  checkSession();
  // Discard earlier polls, even if native IPC delivers the response after this write.
  await client.cancelQueries({ queryKey: snapshotKey });
  checkSession();
  const snapshot = await send(command, instanceId);
  checkSession();
  if (snapshot.workspaceId !== original?.workspaceId) throw new WorkstationError('sessionChanged');
  if (command.type === 'pause' || command.type === 'resume') {
    const before = original.tasks.find((t) => t.id === command.id);
    const after = snapshot.tasks.find((t) => t.id === command.id);
    if (
      !before ||
      !after ||
      before.total !== after.total ||
      after.completed < before.completed ||
      after.revision !== command.revision + 1
    ) {
      throw new WorkstationError('protocol');
    }
    const expected =
      command.type === 'pause'
        ? after.status === 'paused'
        : after.status === 'running' || after.status === 'queued';
    if (!expected) throw new WorkstationError('protocol');
  }
  await client.cancelQueries({ queryKey: snapshotKey });
  checkSession();
  client.setQueryData(snapshotKey, snapshot);
  return snapshot;
}
