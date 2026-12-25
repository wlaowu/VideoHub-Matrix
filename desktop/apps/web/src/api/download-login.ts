import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';

export type LoginAction =
  | 'status'
  | 'choose_firefox'
  | 'reset_firefox'
  | 'open_firefox'
  | 'use_firefox'
  | 'import'
  | 'clear';

const status = z.strictObject({
  mode: z.enum(['anonymous', 'firefox', 'file']),
  available: z.boolean(),
  cancelled: z.boolean(),
  firefox_path: z.string().min(1).nullable(),
  firefox_available: z.boolean(),
  custom_path: z.boolean(),
});

export type LoginStatus = z.infer<typeof status>;

export async function downloadLogin(sessionScope: string, action: LoginAction) {
  return status.parse(await invoke<unknown>('publisher_download_login', { sessionScope, action }));
}
