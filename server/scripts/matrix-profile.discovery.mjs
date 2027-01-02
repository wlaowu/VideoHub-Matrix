import assert from 'node:assert/strict';
import { wire } from './matrix-collection.fixture.mjs';

// Real 01-03 handlers, on the same isolated stack as the scope-18 suite.
export async function profileDiscovery({
  call,
  web,
  issue,
  search,
  profile,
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

  // The catalog batch contains both an existing search lead and a new work.
  await profile(first.creatorUid, first.secUserId, '目录博主', 'catalog_d02');
  const page = await issue(
    { ...wire.catalog.first.intent, assignmentId: next.assignment.assignmentId },
    b,
  );
  const workId = '000200123456789012345678';
  const catalog = body(page, [{ workId: first.workId }, { workId }]);
  const where = { platform: first.platform, creatorUid: first.creatorUid, workId };
  await db.$executeRaw`ALTER TABLE "MatrixSourceReceipt" ADD CONSTRAINT d02_fault CHECK ("receiptId" <> 'd02-rollback')`;
  await save({ ...catalog, receiptId: 'd02-rollback' }, 503, b);
  assert.equal(await db.matrixCatalogWork.count({ where }), 0);
  assert.equal(await db.matrixDiscoveryWork.count({ where }), 0);
  await db.$executeRaw`ALTER TABLE "MatrixSourceReceipt" DROP CONSTRAINT d02_fault`;
  await who(b, '乙-目录首次入库');
  const ack = await save(catalog, 200, b);
  assert.equal(ack.result, 'ACK');
  await who(b, '乙-改名后');
  assert.deepEqual(await save(catalog, 200, b), ack);
  const lead = await db.matrixDiscoveryWork.findFirstOrThrow({ where });
  assert.equal(lead.firstStationId, b.workstationId);
  assert.equal(lead.firstDisplayNameSnapshot, '乙-目录首次入库', 'D02 catalog name at receipt');
  const result = (await web('resources?query=' + workId)).items[0];
  assert.equal(result.owner, '乙-改名后');
  assert.equal(result.firstDisplayNameSnapshot, '乙-目录首次入库');
  const historyPage = await web('resource-events?workId=' + workId);
  assert.equal(historyPage.total, 1);
  assert.equal(historyPage.items[0].source, 'CATALOG');
  assert.equal(historyPage.items[0].station, '乙-目录首次入库');
  assert.equal((await resource()).firstDisplayNameSnapshot, '甲-发现时');
  console.log('PASS D02 目录回执失败整笔回滚，首次名称随回执写入，改名和重报不覆盖来源');
}
