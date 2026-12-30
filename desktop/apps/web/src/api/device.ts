import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';

const id = z.string().regex(/^[\w-]{1,256}$/);
const instant = z.string().datetime();
export const deviceView = z
  .strictObject({
    instance: z.string().uuid(),
    stamp: z.string().uuid(),
    phase: z.enum([
      'STARTING',
      'PENDING',
      'CHECKING',
      'CONNECTED',
      'OFFLINE',
      'LIMITED',
      'DISABLED',
      'UNBOUND',
      'INVALID',
      'CONFLICT',
      'LOGGED_OUT',
      'LOGOUT_PENDING',
      'REJECTED',
      'EXPIRED',
      'LOST',
      'STORAGE',
      'DENIED',
    ]),
    organizationId: id,
    deviceName: z.string().min(1).max(160),
    workstationId: id.nullable(),
    code: z
      .string()
      .regex(/^\d{6}$/)
      .nullable(),
    expiresAt: instant.nullable(),
    revision: z
      .string()
      .regex(/^(0|[1-9]\d*)$/)
      .nullable(),
    assignments: z.array(
      z.strictObject({
        assignmentId: id,
        platform: z.literal('douyin'),
        creatorUid: z.string().regex(/^\d+$/),
      }),
    ),
    retired: z.number().int().nonnegative(),
    holds: z.array(z.string()),
    policyUnavailable: z.boolean().optional(),
    lastHeartbeat: instant.nullable(),
    events: z.boolean(),
    canLogout: z.boolean(),
  })
  .refine((v) => {
    if (v.phase === 'PENDING' ? !v.code || !v.expiresAt : v.code !== null || v.expiresAt !== null)
      return false;
    if (v.phase === 'CONNECTED' && (!v.workstationId || !v.lastHeartbeat || !v.revision))
      return false;
    if (v.policyUnavailable && (!v.workstationId || !v.revision || v.holds.length)) return false;
    if (
      !['CONNECTED', 'CHECKING', 'OFFLINE', 'LIMITED'].includes(v.phase) &&
      (v.assignments.length ||
        v.policyUnavailable ||
        v.holds.length ||
        v.revision !== null ||
        (v.canLogout && v.phase !== 'LOGOUT_PENDING'))
    )
      return false;
    return (
      new Set(v.assignments.map((a) => a.assignmentId)).size === v.assignments.length &&
      new Set(v.assignments.map((a) => a.creatorUid)).size === v.assignments.length
    );
  });

export type DeviceView = z.infer<typeof deviceView>;
export type DeviceAction = 'retry' | 'signIn' | 'reapply' | 'logout';
export async function deviceRequest(action: DeviceAction | 'snapshot', stamp?: string) {
  return deviceView.parse(await invoke<unknown>('device_status', { action, stamp: stamp ?? null }));
}
