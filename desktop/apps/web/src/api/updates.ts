import { invoke } from '@tauri-apps/api/core';
import {
  updateActionSchema,
  updateStatusSchema,
  type UpdateAction,
} from '../../../../contracts/updates';

export async function softwareUpdate(action: UpdateAction) {
  return updateStatusSchema.parse(
    await invoke<unknown>('publisher_update', { action: updateActionSchema.parse(action) }),
  );
}
