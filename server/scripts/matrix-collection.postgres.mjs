import assert from 'node:assert/strict';
import { api, database, prisma, schema, station, wire } from './matrix-collection.fixture.mjs';

await database();
prisma('db', 'push', '--skip-generate', '--schema', schema);
const { app, call, db, devices } = await api();
const w = wire.workstation;
try {
  const { id: organizationId } = await db.organization.create({ data: { name: 'matrix-a' } });
  const other = await db.organization.create({ data: { name: 'matrix-c' } });
  const proof = { organizationId, identityRef: station.identityRef };
  const register = async (actor, status = 200) =>
    call(actor, w.register.path, w.register.request, status);
  const sync = (actor, assignmentId, status = 200) =>
    call(actor, w.sync.path, { version: 1, assignmentId }, status);
  const logout = (actor, status = 200) => call(actor, w.logout.path, w.logout.request, status);
  const error = (status) => w.errors.find((e) => e.status === status).response;
  const [one, two, b, c] = await Promise.all([
    register(proof),
    register(proof),
    register({ ...proof, identityRef: 'b' }),
    register({ ...proof, organizationId: other.id }),
  ]);
  assert.equal(one.workstationId, two.workstationId);
  assert.notEqual(one.sessionId, two.sessionId);
  assert.notEqual(one.workstationId, c.workstationId);
  assert.equal(await db.matrixWorkstation.count(), 3);
  const row = () => db.matrixWorkstation.findUniqueOrThrow({ where: { id: one.workstationId } });
  const latest = (await row()).sessionId;
  const active = latest === one.sessionId ? one : two;
  const old = { ...proof, ...(active === one ? two : one) };
  const a = { ...proof, ...active };
  const second = { ...proof, identityRef: 'b', ...b };
  assert.deepEqual(await sync(old, undefined, 401), error(401));
  assert.deepEqual(await logout(old, 401), error(401));
  assert.deepEqual(await sync(a), active);
  assert.ok((await row()).lastSeenAt instanceof Date);
  assert.deepEqual(await sync({ ...a, organizationId: other.id }, undefined, 403), error(403));
  assert.deepEqual(await sync({ ...a, identityRef: 'b' }, undefined, 403), error(403));
  const key = wire.creators.lookup.request.creators[0];
  const task = await devices.assign(organizationId, key, a.workstationId);
  const keep = await devices.assign(
    organizationId,
    { ...key, creatorUid: '00022' },
    a.workstationId,
  );
  assert.deepEqual(await sync(a, task.assignmentId), {
    ...active,
    assignment: { ...key, assignmentId: task.assignmentId },
  });
  const moved = await devices.assign(organizationId, key, b.workstationId, task.assignmentId);
  assert.notEqual(moved.assignmentId, task.assignmentId);
  assert.deepEqual(await sync(a, task.assignmentId, 409), error(409));
  assert.equal((await sync(a, keep.assignmentId)).assignment.creatorUid, '00022');
  assert.equal(
    (await sync(second, moved.assignmentId)).assignment.creatorUid,
    station.assignment.creatorUid,
  );
  assert.deepEqual(await logout(a), w.logout.response);
  assert.deepEqual(await sync(a, undefined, 401), error(401));
  const fresh = { ...proof, ...(await register(proof)) };
  assert.equal((await sync(fresh, keep.assignmentId)).assignment.creatorUid, '00022');
  await devices.disable(organizationId, a.workstationId);
  for (let i = 0; i < 2; i++) assert.deepEqual(await register(proof, 403), error(403));
  assert.deepEqual(await sync(fresh, undefined, 403), error(403));
  assert.equal((await sync(second, moved.assignmentId)).assignment.creatorUid, key.creatorUid);
  assert.deepEqual(await call(proof, w.register.path, { version: 1, organizationId }, 400), {
    version: 1,
    code: 'INVALID_INPUT',
  });
  assert.deepEqual(await call(second, w.sync.path, { version: 2 }, 400), {
    version: 1,
    code: 'INVALID_INPUT',
  });
  console.log(
    'PASS T01/T05 · 两矩阵、同机并发、心跳、旧会话退出 401、转派旧机 409、无关分配、持续禁用 403',
  );
  const denied = await api(false);
  try {
    assert.deepEqual(
      await denied.call(proof, w.register.path, w.register.request, 403, { 'X-Test-Device': 'b' }),
      error(403),
    );
    assert.equal(await db.matrixWorkstation.count(), 3);
  } finally {
    await denied.app.close();
  }
  console.log('PASS 无证明拒绝登记，测试头无效');
  const { verifyRecovery } = await import('./matrix-recovery.postgres.mjs');
  await verifyRecovery(app, db, devices, { id: organizationId }, other);
} finally {
  await app.close();
}
