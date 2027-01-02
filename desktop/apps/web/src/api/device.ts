import { invoke } from '@tauri-apps/api/core';
import { z } from 'zod';

const id = z.string().regex(/^[\w-]{1,256}$/);
const instant = z.string().datetime();
const revision = z.string().regex(/^(0|[1-9]\d*)$/);
// Count Unicode code points rather than UTF-16 code units. Do not silently
// truncate an alias, even when it contains non-BMP characters.
export const stationName = z
  .string()
  .refine(
    (s) =>
      [...s].length <= 80 &&
      !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u061c\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/u.test(
        s,
      ) &&
      /[^\p{Cf}\s]/u.test(s.normalize('NFKC')),
  );
export const deviceView = z
  .strictObject({
    instance: z.string().uuid(),
    stamp: z.string().uuid(),
    phase: z.enum([
      'STARTING',
      'NAMING',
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
    displayName: stationName.nullish(),
    displayNameSource: z.enum(['AUTO', 'USER', 'ADMIN']).nullish(),
    machineName: stationName.nullish(),
    profileStatus: z
      .enum(['READY', 'TAKEN', 'INVALID_PROFILE', 'UNSUPPORTED', 'UNAVAILABLE', 'LIMITED'])
      .nullish(),
    profileRevision: revision.nullish(),
    autoApplyAt: instant.nullish(),
    firstBoundAt: instant.nullish(),
    // Older daemons omit this flag. Only an explicit true means the date was lost.
    firstBoundAtUnknown: z.boolean().default(false),
    lastBoundAt: instant.nullish(),
    approvedAt: instant.nullish(),
    boundAt: instant.nullish(),
    workstationId: id.nullable(),
    code: z
      .string()
      .regex(/^\d{6}$/)
      .nullable(),
    expiresAt: instant.nullable(),
    revision: revision.nullable(),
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
    if (v.phase === 'NAMING') {
      if (
        !v.displayName ||
        !v.displayNameSource ||
        v.canLogout ||
        v.events ||
        (v.profileStatus &&
          (!['TAKEN', 'INVALID_PROFILE'].includes(v.profileStatus) || v.autoApplyAt))
      )
        return false;
    } else if (
      v.autoApplyAt ||
      v.profileStatus === 'TAKEN' ||
      v.profileStatus === 'INVALID_PROFILE'
    )
      return false;
    if (
      v.profileStatus === 'READY' &&
      (!v.workstationId || !v.displayName || !v.displayNameSource || !v.profileRevision)
    )
      return false;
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

const profileCommand = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('edit') }),
  z.strictObject({ type: z.literal('apply'), displayName: stationName }),
  z.strictObject({
    type: z.literal('rename'),
    displayName: stationName,
    profileRevision: revision,
  }),
]);
export type ProfileCommand = z.infer<typeof profileCommand>;
export type SaveProfile = (command: ProfileCommand) => Promise<string | undefined>;
export function stationLabel(snapshot: DeviceView) {
  return snapshot.displayName ?? snapshot.deviceName;
}
export function canRename(v: DeviceView) {
  return (
    v.phase === 'CONNECTED' && v.canLogout && v.profileStatus === 'READY' && !!v.profileRevision
  );
}
export async function profileRequest(view: DeviceView, input: ProfileCommand) {
  const parsed = profileCommand.safeParse(input);
  if (!parsed.success) throw 'invalidName';
  const command = parsed.data;
  if (command.type === 'rename') {
    if (!canRename(view)) throw 'stale';
    if (command.profileRevision !== view.profileRevision) throw 'revisionConflict';
  } else if (view.phase !== 'NAMING') throw 'stale';
  const answer = deviceView.safeParse(
    await invoke<unknown>('station_profile', { stamp: view.stamp, command }),
  );
  if (!answer.success) throw 'unconfirmed';
  const current = answer.data;
  if (
    current.instance !== view.instance ||
    current.organizationId !== view.organizationId ||
    current.workstationId !== view.workstationId
  )
    throw 'stale';
  if (command.type === 'rename') {
    if (
      !canRename(current) ||
      !current.profileRevision ||
      BigInt(current.profileRevision) <= BigInt(command.profileRevision) ||
      current.displayNameSource !== 'USER' ||
      current.displayName !== command.displayName.trim()
    )
      throw 'unconfirmed';
  } else if (
    command.type === 'edit'
      ? current.phase !== 'NAMING' || current.autoApplyAt !== null
      : current.phase !== 'STARTING' || current.displayName !== command.displayName.trim()
  )
    throw 'unconfirmed';
  return current;
}
