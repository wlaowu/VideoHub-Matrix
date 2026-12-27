// Test process only. Never expose this helper through a browser action.
import assert from 'node:assert/strict';

export async function setCatalogPolicy(db, organizationId, creatorUid, changes) {
  const url = new URL(process.env.DATABASE_URL);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.pathname, '/collection');
  assert(Object.keys(changes).length > 0);
  for (const [key, value] of Object.entries(changes)) {
    if (key === 'blocked') assert.equal(typeof value, 'boolean');
    else {
      assert.equal(key, 'screening');
      assert(['PASSED', 'PENDING'].includes(value));
    }
  }
  const key = { organizationId, platform: 'douyin', creatorUid };
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${organizationId} FOR UPDATE`;
    const where = { organizationId_platform_creatorUid: key };
    const { lastSeen } = await tx.matrixSourceCreator.findUniqueOrThrow({ where });
    await tx.matrixSourceCreator.update({
      where,
      data: { ...changes, lastSeen },
    });
  });
}
