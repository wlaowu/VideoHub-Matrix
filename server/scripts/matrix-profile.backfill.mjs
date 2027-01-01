// Explicit step AFTER matrix-workstation-profile.sql, with writers stopped. Never infer a
// historical alias or first date from a current name, a recent login or a heartbeat.
import { createRequire } from 'node:module';
const { automaticName } = createRequire(import.meta.url)(
  '../apps/backend/dist/libraries/nestjs-libraries/src/matrix/devices/name.js',
);
export async function backfillProfiles(tx) {
  let cursor,
    count = 0;
  for (;;) {
    const rows = await tx.matrixWorkstation.findMany({
      where: { displayNameKey: null, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' },
      take: 200,
      select: {
        id: true,
        organizationId: true,
        firstBoundAt: true,
        lastSeenAt: true,
        binding: { select: { deviceName: true, state: true } },
      },
    });
    if (!rows.length) return count;
    for (const { id, organizationId, firstBoundAt, lastSeenAt, binding } of rows) {
      const base = binding?.deviceName ?? null;
      let name = automaticName(base, id),
        attempt = 0;
      while (
        await tx.matrixWorkstation.findUnique({
          where: {
            organizationId_displayNameKey: { organizationId, displayNameKey: name.displayNameKey },
          },
          select: { id: true },
        })
      )
        name = automaticName(base, id, ++attempt);
      // An untouched first approval can still record its first successful proof. All
      // other pre-upgrade rows are conservative: null does not mean never bound.
      const firstBoundAtUnknown = !firstBoundAt && (binding?.state !== 'APPROVED' || !!lastSeenAt);
      await tx.matrixWorkstation.update({
        where: { id, displayNameKey: null },
        data: { ...name, displayNameSource: 'AUTO', firstBoundAtUnknown },
      });
      count++;
      cursor = id;
    }
  }
}
