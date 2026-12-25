import type { Job, JobEdit, PublishPreflight } from '../../../../contracts/publisher';
import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import {
  taskPublishGuardSchema,
  taskPublishPreviewSchema,
  type TaskPublishGuard,
} from '../../../../contracts/task-publish';
export type { ReadyTaskPublish, TaskPublishGuard } from '../../../../contracts/task-publish';
import { publisherApi } from './publisher';

export async function restoreLegacyTasks(jobs: Job[]) {
  const ids = jobs.filter((job) => job.archived).map((job) => job.id);
  if (ids.length) await publisherApi.archiveJobs(ids, false);
}

export async function saveTaskDraft(job: Job, edit: JobEdit) {
  await restoreLegacyTasks([job]);
  return publisherApi.saveJob(job.id, edit);
}

const scope = z.string().min(1, '请刷新账号授权后重新检查当前任务。').max(256);
const guards = z.array(taskPublishGuardSchema).min(1).max(50);

export async function previewTaskPublish(id: string, sessionScope: string | undefined) {
  return taskPublishPreviewSchema.parse(
    await invoke<unknown>('preview_task_publish', { id, sessionScope: scope.parse(sessionScope) }),
  );
}

export async function confirmTaskPublish(
  jobs: TaskPublishGuard[],
  sessionScope: string | undefined,
) {
  return z
    .number()
    .int()
    .positive()
    .parse(
      await invoke<unknown>('confirm_task_publish', {
        jobs: guards.parse(jobs),
        sessionScope: scope.parse(sessionScope),
      }),
    );
}

export async function publishManualTasks(ids: string[], sessionScope: string | undefined) {
  return z
    .number()
    .int()
    .positive()
    .parse(
      await invoke<unknown>('publish_manual_tasks', {
        ids: z.array(z.string().min(1)).min(1).max(50).parse(ids),
        sessionScope: scope.parse(sessionScope),
      }),
    );
}

export function publishErrorCode(cause: unknown): string {
  if (typeof cause !== 'object' || cause === null) return '';
  const code: unknown = Reflect.get(cause, 'code');
  return typeof code === 'string' ? code : '';
}

export type TaskUploadBlocker = Extract<PublishPreflight, { ready: false }>['blocker'];
