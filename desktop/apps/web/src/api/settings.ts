import { invoke, isTauri } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { z } from 'zod';
import { settingsSchema, type Settings } from '../../../../contracts/settings';

export const nativeAvailable = isTauri();

export async function loadAppVersion(): Promise<string> {
  return z
    .string()
    .min(1)
    .max(100)
    .parse(await getVersion());
}

export async function loadSettings(): Promise<Settings> {
  return settingsSchema.parse(await invoke<unknown>('load_settings'));
}

export async function saveTheme(theme: Settings['theme']): Promise<Settings> {
  return settingsSchema.parse(
    await invoke<unknown>('save_theme', { theme: settingsSchema.shape.theme.parse(theme) }),
  );
}

export function readableError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
  switch (code) {
    case 'INVALID_SETTINGS':
      return '本地设置未通过校验，请重试读取设置。';
    case 'SETTINGS_READ_FAILED':
      return '无法读取本地设置。请检查文件是否可用后重试。';
    case 'SETTINGS_SAVE_FAILED':
      return '设置未能保存。请检查磁盘空间和目录权限后重试。';
    default:
      return '操作未完成，请重试。';
  }
}
