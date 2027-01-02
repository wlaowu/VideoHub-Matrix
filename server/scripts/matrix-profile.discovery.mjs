import assert from 'node:assert/strict';
import { wire } from './matrix-collection.fixture.mjs';

// Real 01-03 handlers, on the same isolated stack as the scope-18 suite.
export async function profileDiscovery({
  call,
  web,
  issue,
  profile,
  search,
  body,
  save,
  a,
  b,
  db,
  operator,
  expect,
}) {
  const hits = wire.scope18.hits,
    first = hits[0];
  const who = async (station, name) => {
    const current = await call('workstations/profile', { version: 1 }, 200, station);
    return call(
      'workstations/profile',
      { version: 1, displayName: name, profileRevision: current.profileRevision },
      200,
      station,
    );
  };
  const grant = await issue(search('跨时点'));
  await who(a, '甲-发现时');
  const receipt = body(grant, hits);
  await save(receipt);
  await who(a, '甲-领取');
  await save(receipt);
  const ticket = { version: 1, kind: 'CREATOR', requestId: 'take-a' };
  const assignment = (await call('creators/next', ticket)).assignment;
  assert.ok(assignment);
  const resource = async () => (await web('resources?query=' + first.workId)).items[0];
  const events = async () => (await web('resource-events?workId=' + first.workId)).items;
  const current = await resource();
  const alias = await who(a, '甲-退回');
  const filter = '?query=' + encodeURIComponent(alias.displayName);
  const mine = await call('creators/directory' + filter);
  const observed = (await web('creators' + filter)).items[0];
  const released = await call('creators/release', {
    version: 1,
    assignments: [{ creatorUid: assignment.creatorUid, assignmentId: assignment.assignmentId }],
  });
  assert.equal(released.results[0].state, 'RELEASED');
  await call('creators/next', ticket, 409);
  await who(a, '甲-归还后');
  await who(b, '乙-领取');
  const next = await call('creators/next', { ...ticket, requestId: 'take-b' }, 200, b);
  assert.equal(next.assignment.creatorUid, assignment.creatorUid);
  assert.notEqual(next.assignment.assignmentId, assignment.assignmentId);
  await who(b, '乙-当前');
  assert.deepEqual(await call('creators/next', { ...ticket, requestId: 'take-b' }, 200, b), next);
  const history = (await expect('/matrix/workstations', undefined, operator)).history;
  const release = history.find((x) => x.action === 'release');
  assert.equal(release.targetId, assignment.creatorUid);
  assert.equal(release.targetDisplayNameSnapshot, null);
  const old = await db.matrixDiscoveryReservation.findFirstOrThrow({
    where: { requestId: 'take-a' },
  });
  const second = await db.matrixDiscoveryReservation.findFirstOrThrow({
    where: { requestId: 'take-b' },
  });
  const facts = await events(),
    now = await resource();
  assert.ok(facts.length > 0);
  assert.deepEqual(
    {
      owner: current.owner,
      first: current.firstDisplayNameSnapshot,
      source: facts[0].station,
      found: mine.total,
      managedOwner: observed?.owner,
      ownerNow: now.owner,
      firstId: now.firstStationId,
      firstName: now.firstDisplayNameSnapshot,
      ticketA: old.displayNameSnapshot,
      ticketB: second.displayNameSnapshot,
      released: release.displayNameSnapshot,
    },
    {
      owner: '甲-领取',
      first: '甲-发现时',
      source: '甲-发现时',
      found: 1,
      managedOwner: '甲-退回',
      ownerNow: '乙-当前',
      firstId: a.workstationId,
      firstName: '甲-发现时',
      ticketA: '甲-领取',
      ticketB: '乙-领取',
      released: '甲-退回',
    },
  );
  assert.equal(observed.control.firstDisplayNameSnapshot, '甲-发现时');
  assert.equal('firstDisplayNameSnapshot' in mine.items[0].control, false);
  assert.equal('ownerMachineName' in mine.items[0], false);
  const read = await web('history');
  assert.equal(read.items[0].station, '发现甲');
  assert.equal(read.events.find((e) => e.kind === 'PAGE').station, '甲-发现时');
  console.log(
    'PASS R2 同一作品跨时点：授权、发现、回执重放、双站领退与抢占、历史来源及当前归属分离',
  );

  await verifyCatalogSnapshot({ db, web, profile, issue, body, save, who, a, b }, next.assignment);
}

async function verifyCatalogSnapshot(
  { db, web, profile, issue, body, save, who, a, b },
  assignment,
) {
  const first = wire.scope18.hits[0];
  // B owns this creator, but A discovered the search hit. A catalog page must not
  // replace that evidence, or invent a missing name on a pre-upgrade lead.
  const { platform, creatorUid, secUserId } = first;
  const key = { organizationId: b.organizationId, platform, creatorUid };
  await profile(creatorUid, secUserId, '目录博主', '001019');
  const intent = {
    ...wire.catalog.first.intent,
    assignmentId: assignment.assignmentId,
    params: { platform, creatorUid, secUserId },
  };
  const catalog = await issue(intent, b);
  const nextPosition = { cursor: '020' };
  const freshId = '00088902';
  const legacy = await db.matrixDiscoveryWork.create({
    data: { ...key, workId: '00088901', source: 'CATALOG', firstStationId: a.workstationId },
  });
  const lead = (workId) => db.matrixDiscoveryWork.findFirst({ where: { ...key, workId } });
  const original = await lead(first.workId);
  assert.equal(legacy.firstDisplayNameSnapshot, null);
  assert.equal(original.source, 'SEARCH');
  const page = {
    ...body(
      catalog,
      [freshId, legacy.workId, first.workId].map((workId) => ({ workId })),
      nextPosition,
    ),
    receiptId: 'cert9-catalog',
  };
  const where = { organizationId: key.organizationId, executionId: catalog.executionId };
  const orderState = () =>
    db.matrixSourceOrder.findUniqueOrThrow({
      where: { id: catalog.orderId },
      select: { acceptedExecution: true, pageHash: true },
    });
  const attemptState = () =>
    db.matrixSourceAttempt.findFirstOrThrow({
      where,
      select: { state: true, pageHash: true, estimate: true },
    });
  const beforeOrder = await orderState();
  const beforeAttempt = await attemptState();
  await who(b, '乙-回滚时');
  // Fail the last insert, after both projections have been written in this transaction.
  await db.$executeRaw`ALTER TABLE "MatrixSourceReceipt" ADD CONSTRAINT cert9_fault CHECK ("receiptId" <> 'cert9-catalog')`;
  try {
    await save(page, 503, b);
    assert.deepEqual(await orderState(), beforeOrder);
    assert.deepEqual(await attemptState(), beforeAttempt);
    assert.equal(await lead(freshId), null);
    assert.equal(await db.matrixCatalogWork.count({ where: key }), 0);
    assert.equal(await db.matrixSourceReceipt.count({ where }), 0);
    assert.equal(
      (await db.matrixCatalogProfile.findFirstOrThrow({ where: key })).catalogCursor,
      '0',
    );
  } finally {
    await db.$executeRaw`ALTER TABLE "MatrixSourceReceipt" DROP CONSTRAINT cert9_fault`;
  }

  console.log('PASS CERT9-C393-02A 回执落库故障，原单、执行、目录、游标、首次来源及回执整笔回滚');
  await who(b, '乙-目录首收');
  const accepted = await save(page, 200, b);
  assert.equal(accepted.result, 'ACK');
  assert.equal((await orderState()).acceptedExecution, catalog.executionId);
  const saved = await lead(freshId);
  const evidence = await db.matrixSourceReceipt.findFirstOrThrow({ where });
  assert.equal(saved.source, 'CATALOG');
  assert.equal(saved.firstStationId, b.workstationId);
  assert.equal(evidence.workstationId, b.workstationId);
  assert.equal(evidence.displayNameSnapshot, '乙-目录首收');
  assert.equal(saved.firstDisplayNameSnapshot, evidence.displayNameSnapshot, '目录首收别名缺失');

  console.log('PASS CERT9-C393-02A 首次成功收件的站点 ID 和当时别名一致');

  // On the next page the name stays the same from authorization to acceptance.
  // Re-observing the first work must not create another origin.
  await web('moderation', { version: 1, uid: creatorUid, revision: 0, action: 'PASS' });
  const secondPage = await issue({ ...intent, requestId: 'cert9-next', position: nextPosition }, b);
  const lastId = '00088903';
  const lastPage = body(secondPage, [{ workId: freshId }, { workId: lastId }]);
  const lastAck = await save(lastPage, 200, b);
  assert.equal(lastAck.result, 'ACK');

  await who(b, '乙-目录重放');
  assert.deepEqual(await save(page, 200, b), accepted);
  assert.deepEqual(await save(lastPage, 200, b), lastAck);
  assert.deepEqual(await db.matrixSourceReceipt.findFirstOrThrow({ where }), evidence);
  assert.deepEqual(await lead(freshId), saved);
  assert.deepEqual(await lead(legacy.workId), legacy);
  assert.deepEqual(await lead(first.workId), original);
  assert.equal(await db.matrixSourceReceipt.count({ where }), 1);
  assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: catalog.orderId } }), 1);
  console.log('PASS CERT9-C393-02A 改名后两页重放不重复执行，不覆盖首收、旧空名或搜索来源');
  const history = await web('history');
  for (const [grant, name] of [
    [catalog, '乙-当前'],
    [secondPage, '乙-目录首收'],
  ]) {
    const job = history.items.find((item) => item.executionId === grant.executionId);
    assert.equal(job.orderId, grant.orderId);
    assert.equal(job.orderWorkstationId, b.workstationId);
    assert.equal(job.orderDisplayNameSnapshot, name);
    assert.equal(job.requestDisplayNameSnapshot, name);
    assert.equal(job.displayNameSnapshot, name);
    const event = history.events.find(
      (item) => item.executionId === grant.executionId && item.kind === 'PAGE',
    );
    assert.equal(event.workstationId, b.workstationId);
    assert.equal(event.displayNameSnapshot, '乙-目录首收');
  }
  const last = await lead(lastId);
  assert.equal(last.firstDisplayNameSnapshot, '乙-目录首收');
  assert.equal(last.firstStationId, b.workstationId);
  console.log('PASS CERT9-C393-02A 原单、请求、执行、回执按各自时点读回，同名期一致');
  const [work] = (await web('resources?query=' + freshId)).items;
  assert.equal(work.workstationId, b.workstationId);
  assert.equal(work.owner, '乙-目录重放');
  assert.equal(work.firstStationId, b.workstationId);
  assert.equal(work.firstDisplayNameSnapshot, '乙-目录首收');
  for (const item of [saved, last, legacy]) {
    const [event] = (await web('resource-events?workId=' + item.workId)).items;
    assert.equal(event.workstationId, item.firstStationId);
    assert.equal(event.station, item.firstDisplayNameSnapshot);
  }
  console.log('PASS CERT9-C393-02A 作品当前归属与首次贡献分离，历史事件不回填旧空名');
}
