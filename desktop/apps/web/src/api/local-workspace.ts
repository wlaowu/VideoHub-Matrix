import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import { jobSchema } from '../../../../contracts/publisher';
import {
  localIdsSchema,
  localVideoInboxSchema,
  localImportSchema,
  deletePreviewSchema,
  deletedJobSchema,
  deleteRequestSchema,
  deleteResultSchema,
  retainedUploadDeleteRequestSchema,
  type LocalImportRequest,
  type DeletePreview,
} from '../../../../contracts/local-workspace';

export async function previewDeletionSelection(ids: string[], signal: AbortSignal) {
  const blocked: { id: string; message: string }[] = [];
  let preview: DeletePreview | null = null;
  try {
    preview = await localWorkspaceApi.previewDeletion(ids);
  } catch (cause) {
    if (!z.object({ code: z.literal('delete_locked') }).safeParse(cause).success) throw cause;
    const available: string[] = [];
    for (const id of ids) {
      signal.throwIfAborted();
      try {
        await localWorkspaceApi.previewDeletion([id]);
        available.push(id);
      } catch (cause) {
        const locked = z
          .object({ code: z.literal('delete_locked'), message: z.string().max(2000) })
          .safeParse(cause);
        if (!locked.success) throw cause;
        blocked.push({ id, message: locked.data.message });
      }
    }
    signal.throwIfAborted();
    // Recheck the combined file references and obtain one atomic deletion token.
    if (available.length) preview = await localWorkspaceApi.previewDeletion(available);
  }
  signal.throwIfAborted();
  return { preview, blocked };
}

export const localWorkspaceApi = {
  inbox: async (refresh = false) =>
    localVideoInboxSchema.parse(await invoke<unknown>('local_video_inbox', { refresh })),
  chooseDirectory: async () =>
    localVideoInboxSchema.nullable().parse(await invoke<unknown>('choose_local_video_directory')),
  import: async (request: LocalImportRequest) =>
    z.array(jobSchema).parse(
      await invoke<unknown>('import_local_candidates', {
        request: localImportSchema.parse(request),
      }),
    ),
  ignore: async (ids: string[]) =>
    z
      .null()
      .parse(await invoke<unknown>('ignore_local_videos', { ids: localIdsSchema.parse(ids) })),
  previewDeletion: async (ids: string[]) =>
    deletePreviewSchema.parse(
      await invoke<unknown>('deletion_preview', { ids: localIdsSchema.parse(ids) }),
    ),
  previewRetainedUploadDeletion: async (ids: string[]) =>
    deletePreviewSchema.parse(
      await invoke<unknown>('retained_upload_deletion_preview', { ids: localIdsSchema.parse(ids) }),
    ),
  deleteRetainingUpload: async (ids: string[], token: string) =>
    deleteResultSchema.parse(
      await invoke<unknown>(
        'delete_jobs_retaining_upload',
        retainedUploadDeleteRequestSchema.parse({ ids, token }),
      ),
    ),
  delete: async (ids: string[], token: string, cleanup: boolean) =>
    deleteResultSchema.parse(
      await invoke<unknown>('delete_jobs', deleteRequestSchema.parse({ ids, token, cleanup })),
    ),
  deleted: async () => z.array(deletedJobSchema).parse(await invoke<unknown>('deleted_jobs')),
  retryCleanup: async (id: string) =>
    deletedJobSchema.parse(
      await invoke<unknown>('retry_deleted_cleanup', {
        id: z
          .string()
          .regex(/^[a-fA-F0-9]{32}$/)
          .parse(id),
      }),
    ),
  reselectVideo: async (id: string) =>
    jobSchema.nullable().parse(await invoke<unknown>('reselect_video', { id })),
};
