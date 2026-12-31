// Imported only by the disposable Nest/PostgreSQL --discovery --scope18 suite.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { wire, station } from './matrix-collection.fixture.mjs';
const organizationId = station.organizationId;
const platform = 'douyin';
const v = { version: 1 };
export async function verifyCatalogSafety(ctx) {
  const {
    db,
    call,
    grant,
    issue,
    body,
    save,
    send,
    a,
    b,
    accountId,
    profile,
    search,
    web,
    restart,
  } = ctx;
  const start = async (n) => {
    const creatorUid = '00888' + n,
      secUserId = 'catalog_0' + n;
    await profile(creatorUid, secUserId, '验证博主' + n, 'test_' + n);
    const assignment = await call('creators/claim', {
      ...wire.creators.claim.request,
      creatorUid,
      source: 'IMPORT',
      manual: true,
    });
    await web('moderation', { ...v, uid: creatorUid, revision: 0, action: 'PASS' });
    return (cursor = '0', batchId = 'batch-1') => ({
      ...wire.catalog.first.intent,
      batchId,
      params: { platform, creatorUid, secUserId },
      assignmentId: assignment.assignment.assignmentId,
      requestId: randomUUID(),
      position: { cursor },
    });
  };
  const batch = async (batchId) =>
    db.matrixSourcePolicy.update({ where: { organizationId }, data: { batchId } });
  await batch('batch-1');
  const q = await start(1);
  const other = '000833'; // A previous recommendation established a different author.
  const mixed = await issue(q());
  const ack = await save(
    body(
      mixed,
      [{ workId: '1133' }, { workId: other }, { workId: '1134', creatorUid: '000wrong' }],
      { cursor: '0012' },
    ),
  );
  assert.deepEqual(ack.isolated, [
    { itemIndex: 1, reason: 'IDENTITY_CONFLICT' },
    { itemIndex: 2, reason: 'IDENTITY_CONFLICT' },
  ]);
  assert.equal(ack.accepted, 1);
  const saved = await db.matrixDiscoveryWork.findFirstOrThrow({
    where: { organizationId, workId: '1133' },
  });
  assert.equal(saved.firstStationId, a.workstationId);
  assert.equal(saved.source, 'CATALOG');
  await call(
    'creators/focus',
    { ...v, creatorUid: saved.creatorUid, workId: saved.workId },
    200,
    b,
  );
  assert.equal(
    (
      await db.matrixDiscoveryWork.findFirstOrThrow({
        where: { organizationId, workId: saved.workId },
      })
    ).firstStationId,
    a.workstationId,
  );
  assert.equal(await db.matrixCatalogWork.count({ where: { organizationId, workId: other } }), 0);
  console.log('PASS 已核实的作品归属不可被其他作者的目录改写；跨站关注不抢首次贡献');
  const gapQuery = await start(2);
  const state = () =>
    db.matrixCatalogProfile.findFirstOrThrow({
      where: { organizationId, creatorUid: gapQuery().params.creatorUid },
    });
  const g = await issue(gapQuery());
  const next = { cursor: '020' };
  await save(body(g, [], next));
  await db.matrixSourceAttempt.update({
    where: { executionId: g.executionId },
    data: { timedOutAt: new Date(Date.now() - 5500) },
  });
  const r = await call('collection/requests/' + g.requestId);
  assert.equal(r.decision, 'RECOVERY_ELIGIBLE');
  const retry = await issue({
    ...v,
    requestId: randomUUID(),
    orderId: r.orderId,
    previousExecutionId: r.previousExecutionId,
    recoveryCheck: r.recoveryCheck,
    reason: r.reason,
    proof: {
      ended: true,
      localMissing: true,
      pendingMissing: true,
      cacheMissing: true,
      chargeUnknown: true,
    },
  });
  const gapRequest = body(retry, [], next);
  const gapConfirmation = await save(gapRequest);
  assert.equal(gapConfirmation.gap, true);
  // Original POST (and replay) keep the 01-02 envelope. Only the GET
  // lookup adds the digest of the originally reported page.
  assert.equal(Object.hasOwn(gapConfirmation, 'pageSha256'), false);
  assert.deepEqual(await save(gapRequest), gapConfirmation);
  assert.deepEqual(await call('collection/receipts/' + gapRequest.receiptId), {
    ...gapConfirmation,
    pageSha256: wire.scope18.gap.lookup.pageSha256,
  });
  await save(body(await issue(gapQuery(next.cursor)), [{ workId: '9002' }]));
  await restart();
  assert.equal((await state()).hasGap, true);
  assert.equal((await state()).lastCheckedAt, null);
  const same = (await call('creators/directory?query=' + gapQuery().params.creatorUid)).items[0];
  assert.equal(same.catalog.status, 'INCOMPLETE');
  await batch('batch-fill');
  await save(body(await issue(gapQuery('0', 'batch-fill')), []));
  assert.equal((await state()).hasGap, true);
  assert.equal((await state()).lastCheckedAt, null);
  await batch('batch-fixed');
  await save(body(await issue(gapQuery('0', 'batch-fixed')), [{ workId: '9091' }], next));
  assert.equal((await state()).hasGap, false);
  assert.equal((await state()).lastCheckedAt, null);
  await save(body(await issue(gapQuery(next.cursor, 'batch-fixed')), [{ workId: '9002' }]));
  assert.equal((await state()).completion, 'COMPLETE');
  assert.ok((await state()).lastCheckedAt);
  assert.equal(
    await db.matrixCatalogWork.count({
      where: { organizationId, creatorUid: gapQuery().params.creatorUid },
    }),
    2,
  );
  assert.equal(
    (await db.matrixSourceOrder.findFirstOrThrow({ where: { id: g.orderId } })).page.gap,
    true,
  );
  console.log('PASS 缺口跨重启保留，空末页不消缺，原位置和原后继覆盖后才更新完整时间');
  await batch('batch-1');
  const tasks = [];
  for (let n = 3; n <= 9; n++) tasks.push(await start(n));
  const zone = { accountId, scope: 'mock.catalog.page', reason: 'CATALOG_FORMAT' };
  const held = () => db.matrixSourceAlert.findFirst({ where: { ...zone, resolvedAt: null } });
  const late = await issue(tasks[6]());
  for (const [i, task] of tasks.slice(0, 3).entries()) {
    const raw = body(await issue(task()), [{ title: '无身份' }]);
    const empty = await save(raw);
    assert.equal(empty.reason, 'ALL_IDENTITIES_INVALID');
    const jobs = (await call('collection/workspace')).jobs;
    assert.equal(jobs.find((j) => j.id === raw.requestId).fault, empty.reason);
    assert.deepEqual(await save(raw), empty);
    if (i < 2) assert.equal(await held(), null);
  }
  assert.ok((await held())?.until);
  const before = await db.matrixSourceAttempt.count();
  await grant(tasks[3](), 429);
  const limited = await ctx.request('/api/account/v1/collection/authorize', tasks[3](), {
    authorization: 'Bearer ' + a.accessToken,
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('x-ratelimit-scope'), 'endpoint');
  assert.ok(+limited.headers.get('retry-after') > 0);
  assert.equal(await db.matrixSourceAttempt.count(), before);
  await save(body(late, [{ workId: '9012' }]));
  assert.ok(await held());
  const independent = await issue(search('异常期间搜索'), b);
  await save(body(independent, [{ platform, creatorUid: '001275', source: 'SEARCH' }]), 200, b);
  await db.matrixSourceAlert.updateMany({
    where: zone,
    data: { until: new Date(Date.now() - 5000) },
  });
  const trial = await grant(tasks[3]());
  const follower = await grant(tasks[4]());
  await send(trial);
  await send(follower, 429);
  await save(body(trial, [{ workId: '9016' }]));
  assert.equal(await held(), null);
  await send(follower);
  await save(body(follower, [{ workId: '9017' }]));
  console.log(
    'PASS 三位不同博主全页异常仅暂停目录、旧回执不解封、只放行一个原任务试采、成功后恢复',
  );
}

export async function verifyFileParts({ call, db, b }) {
  const creatorUid = wire.scope18.hits[0].creatorUid;
  const prefix = `file-${'a'.repeat(64)}-DISCOVER-`;
  const part = (number, line) => ({
    ...v,
    format: 'ROWS',
    mode: 'DISCOVER',
    batchId: prefix + number,
    rows: [{ line, raw: '@0007', type: 'HANDLE' }],
  });
  const one = await call('creators/imports', part(1, 17));
  assert.equal(one.rows[0].state, 'READY');
  const next = await call('creators/imports', part(2, 512));
  assert.equal(next.rows[0].duplicateOf, 17);
  assert.equal(next.rows[0].state, 'DUPLICATE');
  const remote = await call('creators/imports', part(1, 17), 200, b);
  assert.equal(remote.rows[0].duplicateOf, null);
  const select = (number, line) =>
    call('creators/confirm', { ...v, batchId: prefix + number, line, creatorUid });
  const count = () =>
    db.matrixCreatorSource.count({ where: { organizationId, creatorUid, source: 'IMPORT' } });
  const n = await count();
  await select(2, 512);
  await select(1, 17);
  assert.equal(await count(), n + 1);
  const replay = await call('creators/imports', part(2, 512));
  assert.equal(replay.rows[0].selectedUid, creatorUid);
  assert.equal((await call('creators/imports', part(1, 17), 200, b)).rows[0].selectedUid, null);
  console.log('PASS 共享文件分片保留首行和原始行、确认一次、不同站点互不借用导入记录');
}
