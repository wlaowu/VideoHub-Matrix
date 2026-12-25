import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';
import { nativeAvailable } from './settings';

type FrontendEvent = 'window_error' | 'unhandled_rejection' | 'react_boundary';

let windowStarted = 0;
let reports = 0;
const encoder = new TextEncoder();
const decoder = new TextDecoder();

export function reportFrontendError(kind: FrontendEvent, error: unknown, extra = '') {
  if (!nativeAvailable) return;
  const now = performance.now();
  if (now - windowStarted >= 60_000) {
    windowStarted = now;
    reports = 0;
  }
  if (reports >= 20) return;
  reports++;
  const errorName = error instanceof Error ? error.name.slice(0, 40) : 'UnknownError';
  const stack = error instanceof Error ? (error.stack ?? '').split('\n').slice(1).join('\n') : '';
  const encoded = encoder.encode((extra + '\n' + stack).slice(0, 4096));
  const frames = decoder.decode(encoded.subarray(0, 4093));
  void invoke('log_frontend_event', { kind, errorName, frames }).catch(() => undefined);
}

export function installFrontendDiagnostics() {
  window.addEventListener('error', (event) => {
    if (event instanceof ErrorEvent)
      reportFrontendError(
        'window_error',
        event.error,
        `${event.filename}:${event.lineno}:${event.colno}`,
      );
  });
  window.addEventListener('unhandledrejection', (event) => {
    reportFrontendError('unhandled_rejection', event.reason);
  });
}

export async function openLogDirectory() {
  await invoke('open_log_directory');
}

export async function exportDiagnostics(): Promise<boolean> {
  return z.boolean().parse(await invoke<unknown>('export_diagnostics'));
}
