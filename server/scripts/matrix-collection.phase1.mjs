// Disposable Nest + PostgreSQL + Redis + Temporal only. See matrix-workstation.postgres.mjs.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { device } from './matrix-workstation.cases.mjs';
import { wire, station } from './matrix-collection.fixture.mjs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const prefix = '/api/account/v1/collection/';
const ref = ({ requestId, orderId, executionId }) => ({
  version: 1,
  requestId,
  orderId,
  executionId,
});
const bearer = (s) => ({ authorization: 'Bearer ' + s.accessToken });
const timeout = { outcome: 'UNKNOWN', error: 'READ_TIMEOUT' };
const proof = {
  ended: true,
  localMissing: true,
  pendingMissing: true,
  cacheMissing: true,
  chargeUnknown: true,
};
const page = {
  outcome: 'PAGE',
  items: [{ platform: 'douyin', creatorUid: '000001', source: 'SEARCH' }],
  hasMore: false,
  nextPosition: null,
};
const term = (name) => ({
  ...wire.discovery.authorize.request,
  requestId: randomUUID(),
  params: { platform: 'douyin', query: name },
});
const empty = { outcome: 'PAGE', items: [], hasMore: true, nextPosition: { cursor: '000011' } };
export async function verifyPhase1(lab) {
  const { db, accountId, request, enroll, expect } = lab;
  const first = device('配对一'),
    a = await enroll(first),
    b = await enroll(device('配对二'));
  const cfg = (data) => db.matrixSourceAccount.update({ where: { id: accountId }, data });
  await cfg({
    accountRate: 500,
    endpointRate: 400,
    upper: null,
    price: null,
    daily: 0n,
    monthly: 0n,
  });
  function client(s) {
    const call = (path, body, code = 200) => expect(prefix + path, body, bearer(s), code);
    const send = (g, code = 200) =>
      call('dispatch', { ...ref(g), provider: 'mock', keyVersion: g.keyVersion }, code);
    const grant = (q, code = 201) => call('authorize', q, code);
    return {
      call,
      send,
      grant,
      async issue(q) {
        const g = await grant(q);
        await send(g);
        return g;
      },
      report: (g, body, receiptId = randomUUID(), code = 200) =>
        call('receipts', { ...ref(g), receiptId, ...body }, code),
      lookup: (g, status = 200) => call('requests/' + g.requestId, undefined, status),
    };
  }
  const api = client(a);
  const failures = [];
  async function group(name, fn) {
    try {
      await fn();
      console.log('PASS', name);
    } catch (e) {
      failures.push(name);
      console.log(
        'FAIL',
        name,
        e.code ?? e.name,
        e.stack
          .split('\n')
          .filter((l) => l.includes('matrix-'))
          .slice(0, 2)
          .join(' '),
      );
    }
  }
  const ctx = { ...lab, first, a, b, client, api, cfg };
  await group('01-02.14/15 HTTP contract', async () => {
    const { recoveryContract } = await import('./matrix-collection.recovery-contract.mjs');
    await recoveryContract(ctx);
  });
  await group('01-02.05', async () => {
    const q = term('无单价'),
      g = await api.issue(q),
      id = randomUUID();
    const ack = await api.report(g, page, id);
    assert.equal(ack.estimatedUsdMicros, null);
    await lab.restart();
    const lookup = await api.lookup(g);
    assert.equal(lookup.decision, 'REUSE');
    assert.equal((await api.call('receipts/' + id)).estimatedUsdMicros, null);
    assert.deepEqual(await api.report(g, page, id), ack);
    assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: g.orderId } }), 1);
    assert.equal((await api.grant(q, 200)).decision, 'REUSE');
    console.log('unpriced lookup amount', lookup.estimatedUsdMicros);
    assert.equal(lookup.estimatedUsdMicros, null);
  });
  await group('01-02.06', async () => {
    const { profile, first } = wire.catalog;
    await api.report(await api.issue(profile.intent), { outcome: 'PAGE', ...profile.page });
    const job = await lab.claim(a, profile.page.items[0].creatorUid);
    const g = await api.issue({ ...first.intent, assignmentId: job.assignmentId });
    const { boundary } = await import('./matrix-collection.boundary.mjs');
    await boundary(lab, a, g, api);
  });
  await group('01-02.14/15', async () => {
    const g = await api.issue(term('重查'));
    await api.report(g, timeout);
    assert.equal((await api.lookup(g)).decision, 'REVIEW');
    await age(db, g, 300001);
    const lookup = await api.lookup(g);
    console.log('due lookup', lookup.decision);
    assert.equal(lookup.decision, 'RECOVERY_ELIGIBLE');
    await recoveries(ctx, g, lookup);
    const c = await enroll(device('目录验证'));
    await catalogEdges({ ...ctx, a: c, api: client(c) });
  });
  await group('01-02.12/13', async () => {
    const availability = await request(prefix + 'availability', undefined, bearer(a));
    console.log('availability', availability.status);
    assert.equal(availability.status, 200);
    const { balanceCases } = await import('./matrix-collection.balance-check.mjs');
    await balanceCases(ctx);
  });
  await group('01-02.16', async () => {
    const probe = await request(
      '/api/account/v1/powertokens/grant',
      { version: 1, requestId: randomUUID() },
      bearer(b),
    );
    console.log('unconfigured model session', probe.status);
    assert.equal(probe.status, 403);
    const { modelCases } = await import('./matrix-powertokens.postgres.mjs');
    await modelCases(ctx);
  });
  assert.deepEqual(failures, []);
}
async function age(db, g, ms) {
  await db.matrixSourceAttempt.update({
    where: { executionId: g.executionId },
    data: { timedOutAt: new Date(Date.now() - ms) },
  });
}
const retry = (q) => ({
  version: 1,
  orderId: q.orderId,
  requestId: randomUUID(),
  reason: q.reason,
  previousExecutionId: q.previousExecutionId,
  recoveryCheck: q.recoveryCheck,
  proof,
});
async function recoveries(
  { db, accountId, api, client, a, b, cfg, claimFixture, change, restart, request },
  g,
  lookup,
) {
  assert.equal(lookup.reason, 'READ_TIMEOUT');
  assert.equal(lookup.previousExecutionId, g.executionId);
  const tryAgain = retry(lookup);
  for (const key of Object.keys(proof))
    await api.grant({ ...tryAgain, proof: { ...proof, [key]: false } }, 400);
  await api.grant({ ...tryAgain, recoveryCheck: randomUUID() }, 409);
  await client(b).grant(tryAgain, 409);
  await cfg({ paused: true });
  assert.equal((await api.grant(tryAgain, 200)).decision, 'PAUSED');
  await cfg({ paused: false, price: 50000n });
  const raced = await Promise.all(
    [tryAgain, retry(lookup)].map((body) => request(prefix + 'authorize', body, bearer(a))),
  );
  assert.deepEqual(raced.map((r) => r.status).sort(), [200, 201]);
  const second = raced.find((r) => r.status === 201).data;
  assert.equal(second.reservedUsdMicros, '0');
  assert.equal(second.recoveryNumber, 1);
  await api.send(second);
  const ack = await api.report(second, page);
  assert.equal(ack.result, 'ACK');
  assert.equal(ack.estimatedUsdMicros, '50000');
  assert.equal((await api.report(g, page)).result, 'EVIDENCE_ONLY');
  assert.equal((await api.lookup(g)).decision, 'REUSE');
  assert.equal(await db.matrixTikHubRecoveryDay.count(), 0);
  assert.equal(await db.matrixTikHubRecovery.count({ where: { orderId: g.orderId } }), 1);
  assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: g.orderId } }), 2);
  const late = await api.issue(term('发送前找回'));
  await api.report(late, timeout);
  await age(db, late, 301000);
  const ready = await api.grant(retry(await api.lookup(late)));
  await api.report(late, page);
  await api.send(ready, 409);
  const charged = await api.issue(term('两份有效原页'));
  await api.report(charged, timeout);
  await age(db, charged, 300001);
  const supplement = await api.grant(retry(await api.lookup(charged)));
  await api.send(supplement);
  const both = await Promise.all([api.report(charged, page), api.report(supplement, page)]);
  assert.deepEqual(both.map((r) => r.result).sort(), ['ACK', 'EVIDENCE_ONLY']);
  const amounts = await db.matrixSourceAttempt.findMany({ where: { orderId: charged.orderId } });
  assert.equal(amounts.filter((t) => t.state === 'PAGE').length, 1);
  assert.equal(amounts.filter((t) => t.estimate === 50000n).length, 2);
  assert.equal((await api.lookup(charged)).decision, 'REUSE');
  const short = await api.issue(term('299秒'));
  await api.report(short, timeout);
  await age(db, short, 295000);
  assert.equal((await api.lookup(short)).decision, 'REVIEW');
  await age(db, short, 300001);
  const due = await api.lookup(short);
  await cfg({ keyVersion: 'rotated' });
  await api.grant(retry(due), 409);
  const next = await api.grant(retry(await api.lookup(short)));
  await api.send(next);
  await api.report(next, timeout);
  await age(db, next, 600000);
  await restart();
  assert.equal((await api.lookup(short)).decision, 'REVIEW');
  assert.notEqual((await api.grant(retry(due), 200)).decision, 'GRANTED');
  assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: short.orderId } }), 2);
  const setup = async (uid) => {
    const original = await claimFixture(a, uid);
    const q = {
      ...wire.assigned.authorize.request,
      requestId: randomUUID(),
      params: { platform: 'douyin', creatorUid: uid },
      assignmentId: original.assignmentId,
    };
    return { q, g: await api.issue(q) };
  };
  const lost = await setup('00123');
  await api.report(lost.g, timeout);
  await age(db, lost.g, 301000);
  const check = await api.lookup(lost.g);
  const moved = await change('transfer', {
    workstationId: a.workstationId,
    targetWorkstationId: b.workstationId,
    assignmentId: lost.q.assignmentId,
  });
  await api.grant(retry(check), 409);
  const other = client(b),
    alias = { ...lost.q, requestId: randomUUID(), assignmentId: moved.assignmentId };
  assert.equal((await other.grant(alias, 200)).orderId, lost.g.orderId);
  const after = await other.grant(retry(await other.lookup(alias)));
  await other.send(after);
  const works = {
    outcome: 'PAGE',
    items: [{ workId: '000000123' }],
    hasMore: false,
    nextPosition: null,
  };
  assert.equal((await api.report(lost.g, works)).result, 'EVIDENCE_ONLY');
  assert.equal((await other.report(after, works)).result, 'ACK');
  await api.lookup(lost.g, 409);
  for (const [i, first, second] of [
    [0, empty, timeout],
    [1, timeout, empty],
    [2, empty, { ...empty, nextPosition: { cursor: '000012' } }],
    [3, empty, empty],
  ]) {
    const active = (await setup('0030' + i)).g;
    assert.equal((await api.report(active, first)).billing, 'REVIEW');
    assert.equal((await api.lookup(active)).decision, 'REVIEW');
    await age(db, active, first === empty ? 5001 : 300001);
    const candidate = await api.lookup(active);
    assert.equal(candidate.reason, first === empty ? 'EMPTY_PAGE' : 'READ_TIMEOUT');
    const repeat = await api.grant(retry(candidate));
    await api.send(repeat);
    const result = await api.report(repeat, second);
    assert.equal(result.billing, 'REVIEW');
    await age(db, repeat, 601000);
    assert.equal((await api.lookup(active)).decision, 'REVIEW');
    assert.equal(await db.matrixSourceAttempt.count({ where: { orderId: active.orderId } }), 2);
    assert.equal(
      await db.matrixSourceReceipt.count({
        where: { executionId: { in: [active.executionId, repeat.executionId] } },
      }),
      2,
    );
    const original = await db.matrixSourceOrder.findUniqueOrThrow({
      where: { id: active.orderId },
    });
    assert.equal(original.acceptedExecution, null);
    if (i === 3) assert.equal(original.page.gap, true);
    else assert.equal(original.page, null);
  }
  const untouched = await api.issue(term('无关可执行'));
  await api.report(untouched, page);
  assert.equal(
    await db.matrixSourceAttempt.count({ where: { accountId, reserved: { gt: 0n } } }),
    0,
  );
  console.log('PASS 到期重查、并发、转派、迟到、两次失败、混合空页、冲突、无第三包');
}

async function catalogEdges({ api, db, claimFixture, a, request, restart }) {
  const make = async (uid) => {
    const { assignmentId } = await claimFixture(a, uid);
    const key = { organizationId: station.organizationId, platform: 'douyin', creatorUid: uid };
    const secUserId = 'profile-' + uid;
    await db.matrixCatalogProfile.create({ data: { ...key, secUserId, displayName: '隔离验证' } });
    await db.matrixSourceCreator.updateMany({ where: key, data: { screening: 'PASSED' } });
    return (cursor) => ({
      ...wire.catalog.first.intent,
      assignmentId,
      requestId: randomUUID(),
      params: { platform: 'douyin', creatorUid: uid, secUserId },
      position: { cursor },
    });
  };
  const retryEmpty = async (q, after) => {
    const g = await api.issue(q);
    const body = { ...empty, nextPosition: { cursor: after } };
    const id = randomUUID();
    const blocked = await api.report(g, body, id);
    assert.equal(blocked.billing, 'REVIEW');
    assert.deepEqual(await api.report(g, body, id), blocked);
    await age(db, g, 5001);
    const q2 = retry(await api.lookup(g));
    const granted = await api.grant(q2);
    await api.send(granted);
    return granted;
  };
  const q = await make('010001');
  for (const [cursor, next] of [
    ['0', '000011'],
    ['000011', '000012'],
  ]) {
    const retry = await retryEmpty(q(cursor), next);
    const response = await api.report(retry, { ...empty, nextPosition: { cursor: next } });
    assert.equal(response.gap, true);
    assert.deepEqual(response.nextPosition, cursor === '0' ? { cursor: next } : null);
  }
  await restart();
  await api.grant(q('000012'), 409);
  const t = await make('010002');
  const terminal = await api.issue(t('0'));
  assert.equal(
    (await api.report(terminal, { outcome: 'PAGE', items: [], hasMore: false, nextPosition: null }))
      .result,
    'ACK',
  );
  assert.equal((await api.lookup(terminal)).decision, 'REUSE');
  const x = await make('010003');
  const conflict = await retryEmpty(x('0'), '000011');
  const off = await api.report(conflict, {
    outcome: 'PAGE',
    ...wire.catalog.first.page,
    items: [{ ...wire.catalog.first.page.items[0], title: '冲突作品', workId: '99001234' }],
  });
  console.log('empty and different successor', off.billing);
  assert.equal(off.billing, 'REVIEW');
  await api.grant(x('00020'), 409);
  assert.equal((await api.lookup(conflict)).decision, 'REVIEW');
  const hold = await api.issue(term('等待锁前到达'));
  await api.report(hold, timeout);
  await age(db, hold, 299200);
  let pending;
  await db.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Organization" WHERE id=${station.organizationId} FOR UPDATE`;
    pending = request(prefix + 'requests/' + hold.requestId, undefined, bearer(a));
    await new Promise((done) => setTimeout(done, 1100));
  });
  assert.equal((await pending).data.decision, 'REVIEW');
  assert.equal((await api.lookup(hold)).decision, 'RECOVERY_ELIGIBLE');
  console.log('PASS 空末页、双缺口、后继冲突、锁前核查不算到期复查');
}
