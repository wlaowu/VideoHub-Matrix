/** Test only. Reuse the baseline A4 trusted connection, real desk + API and synthetic data. */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import {
  lab,
  discover,
  sample,
  respond,
  assigned,
  creator,
  claim,
} from './scripts/quality/collection-lab.mjs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
assert.equal(process.env.DATABASE_URL, undefined);
assert.equal(process.env.REDIS_URL, undefined);
assert.equal(process.env.TMPDIR, process.cwd());
assert.equal(process.env.HOME, process.cwd());
const record = (review, fields) =>
  console.log(JSON.stringify({ review, ...fields }, (_, v) => (typeof v === 'bigint' ? String(v) : v)));
const { scenario, close } = await lab();
assert.equal(new URL(process.env.DATABASE_URL).hostname, '127.0.0.1');
assert.equal(new URL(process.env.REDIS_URL).hostname, '127.0.0.1');
const proof = { localMissing: true, cacheMissing: true, chargeUnknown: true };
const end = (key = 'original') => ({
  providerRequestId: 'sim-' + key,
  items: [sample],
  hasMore: false,
  nextPosition: null,
});
try {
  for (const position of [
    'before-authorize',
    'after-commit',
    'before-sync',
    'no-late-page',
    'after-send',
    'budget-denied',
  ]) {
    await scenario(
      'review-' + position,
      async ({ station, billing, until, packets, attempts, id, call, policy, db }) => {
        const now = Date.parse('2026-12-31T04:00:00Z');
        mock.timers.enable({ apis: ['Date'], now });
        try {
          const a = await station('a');
          const seen = [];
          let original,
            permit,
            ack,
            eligible,
            recovers,
            confirmed = false;
          const lookup = () => call(a.actor, 'collection/requests/' + discover.requestId);
          const late = async () => {
            assert.equal(confirmed, false);
            const { requestId, orderId, executionId } = original;
            const input = {
              version: 1,
              requestId,
              orderId,
              executionId,
              receiptId: 'late-cache',
              outcome: 'PAGE',
              ...end(),
            };
            ack = await call(a.actor, 'collection/receipts', input);
            assert.equal(ack.result, 'ACK');
            recovers = (await lookup()).decision;
            assert.equal(recovers, 'REUSE');
            seen.push('original-ACK-REUSE');
            confirmed = true;
          };
          a.serve = async (p, res) => {
            if (packets.length === 1) return;
            assert.equal(packets.length, 2);
            seen.push('send-2');
            if (position === 'after-send') await late();
            respond(res, 200, end('replacement'));
          };
          await a.start({ recoverySync: true, requests: [discover], nowMs: now });
          await until(() => a.read('SELECT reported FROM executions')[0]?.reported, 'timeout');
          await a.stop();
          [original] = await attempts();
          assert.equal(original.state, 'TIMEOUT_UNKNOWN');
          assert.equal(packets.length, 1);
          await billing.verifyMissing(id, original.executionId, proof);
          mock.timers.setTime(now + 300000);
          await billing.verifyMissing(id, original.executionId, proof);
          eligible = (await lookup()).decision;
          assert.equal(eligible, 'RECOVERY_ELIGIBLE');
          if (position === 'budget-denied') await policy({ daily: 2000n });
          a.before = async (h) => {
            if (h.route === 'collection/authorize' && h.body.reason === 'READ_TIMEOUT') {
              if (position === 'before-authorize') await late();
              seen.push('authorize');
            } else if (permit && h.route === 'workstations/sync' && !h.body.recovery) {
              if (position === 'before-sync' && !confirmed) {
                assert.equal(packets.length, 1);
                assert.equal(a.read('SELECT sent FROM executions WHERE attempt=1')[0].sent, 0);
                await late();
              }
              seen.push('station-check');
            } else if (permit && h.route.startsWith('collection/requests/'))
              seen.push(h.route.endsWith(discover.requestId) ? 'read-original' : 'read-new');
          };
          a.after = async (h) => {
            if (h.route === 'collection/authorize' && h.body.reason === 'READ_TIMEOUT') {
              permit = h.value.decision;
              seen.push(permit);
              if (position === 'after-commit' || position === 'budget-denied') {
                assert.equal(packets.length, 1);
                assert.equal(a.read('SELECT count(*) AS n FROM executions WHERE sent=1')[0].n, 1);
                await late();
                if (position === 'after-commit') {
                  const retry = await call(a.actor, 'collection/requests/' + h.body.requestId);
                  assert.equal(retry.decision, 'REUSE');
                }
              }
            }
          };
          await a.start({ recoverySync: true, nowMs: now + 300001 });
          if (position === 'budget-denied') {
            // The balance cap itself would hold the job at heartbeat; release, then change at the edge.
            await until(
              () => a.trace.some((h) => h.value?.recovery?.holds.some((t) => t.reason === 'DAILY')),
              'daily pause',
            );
            const before = a.before;
            a.before = async (h) => {
              if (h.route === 'collection/authorize' && h.body.reason === 'READ_TIMEOUT')
                await policy({ daily: 2000n });
              await before(h);
            };
            await policy({ daily: null });
            await until(() => confirmed, 'late ACK after refusal');
            await a.stop();
            await policy({ daily: null });
            for (let j = 0; j < 2; j++) {
              const n = a.trace.length;
              await a.start({ recoverySync: true, nowMs: now + 300010 });
              await until(
                () =>
                  a.trace
                    .slice(n)
                    .some((h) => h.route.startsWith('collection/requests/') && h.status === 404),
                'miss',
              );
              await a.stop();
            }
          } else {
            await until(
              () => a.job(discover.requestId)?.page || a.job(discover.requestId)?.evidence,
              'terminal job',
            );
            await a.stop();
          }
          let afterRestart = null;
          if (['after-commit', 'after-send', 'before-sync'].includes(position)) {
            const n = a.trace.length;
            await a.start({ recoverySync: true, nowMs: now + 300010, requests: [discover] });
            await until(() => a.trace.slice(n).filter((h) => h.value?.recovery).length >= 2, 'restart');
            await a.stop();
            const routes = a.trace.slice(n).filter((h) => h.route.startsWith('collection/')).length;
            assert.equal(routes, 0);
            afterRestart = { collectionCalls: routes };
          }
          const all = await attempts();
          const accepted = await db.matrixSourceOrder.findUniqueOrThrow({
            where: { id: original.orderId },
          });
          const local = a.read('SELECT evidence,page IS NOT NULL AS complete FROM jobs')[0];
          const states = all.map((r) => r.state);
          const final = (await lookup()).decision;
          record('R01-' + position, {
            eligible,
            permit,
            seen,
            afterRestart,
            packets: packets.length,
            states,
            estimates: all.map((r) => r.estimate),
            local,
            originalWon: accepted.acceptedExecution === original.executionId,
            final,
          });
          assert.equal(final, 'REUSE');
          assert.equal(packets.length, ['before-authorize', 'budget-denied'].includes(position) ? 1 : 2);
          assert.equal(accepted.acceptedExecution === original.executionId, position !== 'no-late-page');
          if (['after-commit', 'before-sync'].includes(position)) {
            assert.deepEqual(seen, [
              'authorize',
              'GRANTED',
              'original-ACK-REUSE',
              'station-check',
              'send-2',
            ]);
            assert.deepEqual(states, ['PAGE', 'EVIDENCE']);
            assert.deepEqual(
              all.map((r) => r.estimate),
              [1800n, 1800n],
            );
            assert.equal(local.evidence, 1);
            assert.equal(local.complete, 0);
          }
          if (position === 'budget-denied')
            assert.deepEqual(seen, [
              'authorize',
              'REVIEW',
              'original-ACK-REUSE',
              'read-new',
              'read-new',
            ]);
        } finally {
          mock.timers.reset();
        }
      },
    );
  }

  for (const change of ['pause', 'rotation', 'disable']) {
    await scenario(
      'review-' + change,
      async ({ station, id, devices, until, packets, attempts, call, policy }) => {
        const a = await station('a');
        let grant,
          events = [],
          oldVersion,
          accountPaused = false,
          latestVersion;
        a.before = async (h) => {
          if (!grant || events.length || h.route !== 'workstations/sync') return;
          assert.equal(a.read('SELECT sent FROM executions')[0].sent, 0);
          if (change === 'disable') await devices.disable(id, a.actor.workstationId);
          else {
            await policy(change === 'pause' ? { paused: true } : { keyVersion: 'k2' });
            const current = await call(a.actor, 'workstations/sync', { version: 1, recovery: true });
            latestVersion = current.recovery.keyVersion;
            accountPaused = current.recovery.holds.some((t) => t.reason === 'POLICY');
          }
          events.push(change);
        };
        a.after = (h) => {
          if (h.status === 201) {
            grant = h.value;
            oldVersion = h.value.keyVersion;
          } else if (grant && h.route === 'workstations/sync') events.push('preflight-' + h.status);
        };
        a.serve = (p, res) => {
          events.push('send');
          respond(res, 200, end());
        };
        await a.start({ recoverySync: true, requests: [discover] });
        await until(
          () =>
            change === 'disable' ? events.includes('preflight-403') : a.job(discover.requestId)?.page,
          'post approval',
        );
        await a.stop();
        const state = (await attempts())[0].state;
        record('R02-' + change, {
          events,
          packets: packets.length,
          state,
          accountPaused,
          versionDiff: latestVersion !== undefined && latestVersion !== oldVersion,
        });
        assert.equal(packets.length, change === 'disable' ? 0 : 1);
      },
    );
  }
  const profile = {
    ...discover,
    requestId: 'profile',
    endpoint: 'mock.creator.profile',
    params: { platform: 'douyin', secUserId: 'sample' },
  };
  const profileData = (name = '示例') => ({
    ...end(),
    items: [{ ...creator, source: 'IMPORT', secUserId: 'sample', displayName: name }],
  });
  await scenario('review-hold', async ({ station, billing, id, until, packets }) => {
    const a = await station('a');
    a.serve = (p, res) => {
      if (p.endpoint === profile.endpoint) {
        res.setHeader('x-ratelimit-scope', 'endpoint');
        respond(res, 403, {});
      } else respond(res, 200, end());
    };
    await a.start({ recoverySync: true, requests: [profile, discover] });
    await until(
      () =>
        a.trace.filter((h) => h.value?.recovery?.holds.some((t) => t.scope === profile.endpoint))
          .length >= 2,
      'held',
    );
    const before = a.job(discover.requestId).started;
    await billing.restore(id, profile.endpoint, '403', 'k1');
    await until(() => a.job(discover.requestId).page, 'resumed');
    await a.stop();
    record('R03-D01', { before, after: a.job(discover.requestId).started, packets: packets.length });
    assert.equal(before, 0);
    assert.equal(packets.length, 2);
  });
  for (const code of [402, 500]) {
    await scenario('review-transfer-' + code, async ({ station, devices, id, until, packets, call }) => {
      const a = await station('a'),
        b = await station('b');
      const owner = await a.own();
      await b.register();
      a.serve = async (p, res) => {
        if (packets.length === 1) {
          await devices.assign(id, creator, b.actor.workstationId, owner.assignmentId);
          return respond(res, code, {});
        }
        respond(res, 200, end());
      };
      const r = { ...assigned, assignmentId: owner.assignmentId };
      await a.start({ recoverySync: true, assignments: [owner], requests: [r, discover] });
      await until(
        () => a.job(r.requestId)?.evidence && a.trace.filter((h) => h.value?.recovery).length >= 2,
        'evidence',
      );
      await a.stop();
      const n = a.trace.length;
      await a.start({ recoverySync: true });
      await until(() => a.trace.slice(n).filter((h) => h.value?.recovery).length >= 2, 'restart');
      await a.stop();
      const old = a.job(r.requestId).evidence;
      const started = a.job(discover.requestId).started;
      const holds = (await call(a.actor, 'workstations/sync', { version: 1, recovery: true })).recovery
        .holds.length;
      record('R04-D02-' + code, { old, started, holds, packets: packets.length });
      assert.equal(old, 1);
      assert.equal(holds, 0);
      assert.equal(started, code === 402 ? 0 : 1);
    });
  }
  await scenario('review-excluded', async ({ station, id, until, packets, call, db, attempts }) => {
    const a = await station('a'),
      b = await station('b');
    await b.own();
    await db.matrixSourceCreator.updateMany({
      where: { organizationId: id, creatorUid: creator.creatorUid },
      data: { blocked: true },
    });
    a.serve = async (p, res) => respond(res, 200, profileData());
    await a.start({ recoverySync: true, requests: [profile, discover] });
    await until(() => a.trace.some((h) => h.value?.code === 'CREATOR_BLOCKED'), 'refusal');
    await a.stop();
    const n = a.trace.length;
    await a.start({ recoverySync: true });
    await until(
      () => a.trace.slice(n).some((h) => h.value?.code === 'CREATOR_BLOCKED'),
      'second refusal',
    );
    await a.stop();
    const state = (await attempts())[0].state;
    const wait = (await call(a.actor, 'collection/requests/' + profile.requestId)).decision;
    const blocked = a.trace.filter((h) => h.value?.code === 'CREATOR_BLOCKED').length;
    const started = a.job(discover.requestId).started;
    const saved = await db.matrixSourceReceipt.count({ where: { organizationId: id } });
    record('R05-D03-S07', { blocked, started, state, wait, saved, packets: packets.length });
    assert.equal(blocked, 2);
    assert.equal(started, 0);
    assert.equal(saved, 0);
    assert.equal(wait, 'WAIT');
  });
  await scenario('review-new-assignment', async ({ station, id, until, devices, packets }) => {
    const a = await station('a'),
      b = await station('b');
    const owner = await a.own();
    await b.register();
    const r = { ...assigned, assignmentId: owner.assignmentId };
    await a.start({ recoverySync: true, assignments: [owner], requests: [r], paused: true });
    await until(() => a.trace.some((h) => h.value?.assignment), 'assigned');
    const second = await devices.assign(id, creator, b.actor.workstationId, owner.assignmentId);
    await until(() => a.trace.some((h) => h.value?.code === 'ASSIGNMENT_CHANGED'), 'transfer');
    await a.stop();
    const third = await devices.assign(id, creator, a.actor.workstationId, second.assignmentId);
    const n = a.trace.length;
    await a.start({
      recoverySync: true,
      claim,
      requests: [{ ...r, assignmentId: third.assignmentId, requestId: 'new' }],
    });
    await until(
      () =>
        a.trace.slice(n).filter((h) => h.value?.assignment?.assignmentId === third.assignmentId)
          .length >= 2,
      'reassigned',
    );
    await a.stop();
    const ready = a.read('SELECT ready FROM assignments WHERE id=?', third.assignmentId)[0].ready;
    const started = a.job(r.requestId).started,
      added = !!a.job('new');
    record('R06-D04', {
      changed: third.assignmentId !== owner.assignmentId,
      ready,
      started,
      added,
      packets: packets.length,
    });
    assert.equal(ready, 1);
    assert.equal(started, 0);
    assert.equal(added, false);
  });
  await scenario('review-size', async ({ app, station, until, packets, attempts }) => {
    app.useLogger(false);
    const a = await station('a');
    a.serve = (p, res) => respond(res, 200, profileData('甲'.repeat(35000)));
    await a.start({ recoverySync: true, requests: [profile] });
    await until(() => a.trace.some((h) => h.status === 413), 'body');
    await a.stop();
    const n = a.trace.length;
    await a.start({ recoverySync: true });
    await until(() => a.trace.slice(n).some((h) => h.status === 413), 'body replay');
    await a.stop();
    const status = a.trace.filter((h) => h.route.startsWith('collection/receipts')).map((h) => h.status);
    const state = (await attempts())[0].state;
    record('R07-S08', { status, state, packets: packets.length });
    assert.deepEqual(status, [413, 404, 413]);
    assert.equal(packets.length, 1);
  });
  await scenario('review-empty', async ({ app, station, until, packets, attempts }) => {
    const a = await station('a');
    const rows = Array.from({ length: 5 }, (_, i) => ({
      ...discover,
      requestId: 'page-' + i,
      position: { cursor: '' + i },
    }));
    a.serve = (p, res) =>
      respond(res, 200, {
        ...end(),
        items: [],
        hasMore: true,
        nextPosition: { cursor: String(packets.length) },
      });
    await a.start({ recoverySync: true, requests: rows });
    await until(() => a.job(rows.at(-1).requestId)?.page, 'empty chain');
    await a.stop();
    const list = await attempts();
    const confirmed = list.filter((x) => x.state === 'PAGE').length;
    record('R08-S11', { packets: packets.length, confirmed, estimates: list.map((x) => x.estimate) });
    assert.equal(packets.length, 5);
    assert.equal(confirmed, 5);
  });
  const testTime = Date.parse('2026-12-31T04:00:00Z');
  const query = (i) => ({
    ...discover,
    requestId: 'q-' + i,
    params: { platform: 'douyin', query: 'test-' + i },
  });
  const fault = ({ orderId, requestId, executionId }, error, more = {}) => ({
    version: 1,
    orderId,
    requestId,
    executionId,
    receiptId: 'r-' + requestId,
    outcome: 'UNKNOWN',
    error,
    ...more,
  });
  await scenario('review-checktime', async ({ station, id, billing, call, attempts }) => {
    const a = await station('a');
    await a.register();
    mock.timers.enable({ apis: ['Date'], now: testTime });
    try {
      const start = await call(a.actor, 'collection/authorize', query('timeout'), 201);
      await call(a.actor, 'collection/receipts', fault(start, 'READ_TIMEOUT'));
      const retry = {
        version: 1,
        orderId: start.orderId,
        previousExecutionId: start.executionId,
        requestId: 'retry',
        reason: 'READ_TIMEOUT',
      };
      mock.timers.setTime(testTime + 299999);
      const pending = billing.verifyMissing(id, start.executionId, proof);
      mock.timers.setTime(testTime + 300001);
      await pending;
      const elig = await call(a.actor, 'collection/requests/' + start.requestId);
      const res = await call(a.actor, 'collection/authorize', retry, 0);
      const rows = await attempts();
      const markedAt = rows[0].checkedAt - rows[0].timedOutAt;
      record('R09-S12', {
        evidenceStarted: 299999,
        markedAt,
        lookup: elig.decision,
        reply: res.value.decision,
        attempts: rows.length,
      });
      assert.equal(elig.decision, 'RECOVERY_ELIGIBLE');
      assert.equal(res.value.decision, 'GRANTED');
      assert.equal(markedAt, 300001);
    } finally {
      mock.timers.reset();
    }
  });
  for (const cap of ['none', 'daily', 'monthly']) {
    await scenario('review-balance-' + cap, async ({ station, id, call, billing, attempts, policy }) => {
      const a = await station('a');
      await a.register();
      await policy({ balance: 2000n, ...(cap === 'none' ? {} : { [cap]: 2000n }) });
      mock.timers.enable({ apis: ['Date'], now: testTime });
      try {
        const decisions = [];
        for (let i = 0; i < 3; i++) {
          if (i) {
            mock.timers.setTime(testTime + i * 600000);
            await billing.balance(id, 2000n);
          }
          const r = await call(a.actor, 'collection/authorize', query(i), 0);
          decisions.push(r.value.reason ?? r.value.decision);
          if (r.status === 201)
            await call(a.actor, 'collection/receipts', fault(r.value, 'READ_TIMEOUT'));
        }
        const rows = await attempts(),
          reserved = rows.reduce((n, r) => n + r.reserved, 0n);
        record('R10-S01-' + cap, {
          decisions,
          balance: 2000,
          reserved,
          unknown: rows.filter((x) => x.state === 'TIMEOUT_UNKNOWN').length,
        });
        assert.equal(reserved, cap === 'none' ? 6000n : 2000n);
      } finally {
        mock.timers.reset();
      }
    });
  }
  await scenario('review-rounds', async ({ station, id, call, billing, db }) => {
    const a = await station('a');
    await a.register();
    const endpoint = discover.endpoint;
    const block = async (r, end) =>
      call(
        a.actor,
        'collection/receipts',
        fault(r, '429', { scope: 'endpoint', retryAt: new Date(end).toISOString() }),
      );
    const old = Date.now() + 60000;
    const first = await call(a.actor, 'collection/authorize', query('rate-old'), 201);
    await block(first, old);
    await billing.restore(id, endpoint, '429', 'k1');
    const next = await call(a.actor, 'collection/authorize', query('rate-new'), 201);
    const shorter = old - 30000;
    await block(next, shorter);
    const row = await db.matrixSourceAlert.findFirstOrThrow({ where: { accountId: id, reason: '429' } });
    record('R11-S03', { hits: row.hits, waitBeyondNewMs: row.until - shorter });
    assert.equal(row.until - shorter, 30000);
  });
  await scenario('review-list-cursor', async ({ db, id }) => {
    const require = createRequire(resolve('server/package.json'));
    const dist = './apps/backend/dist/libraries/nestjs-libraries/src/database/prisma/';
    const { PrismaRepository } = require(dist + 'prisma.service.js');
    const { PostsReadRepository } = require(dist + 'posts/posts.read.repository.js');
    const repo = new PostsReadRepository(new PrismaRepository(db));
    const channel = await db.integration.create({
      data: {
        organizationId: id,
        internalId: 'mock',
        name: 'Synthetic',
        providerIdentifier: 'youtube',
        type: 'social',
        token: '',
      },
    });
    await db.post.createMany({
      data: Array.from({ length: 102 }, (_, i) => ({
        id: 'unique-' + i,
        integrationId: channel.id,
        organizationId: id,
        publishDate: new Date(testTime + (i + 1) * 1000),
        content: 'synthetic',
        group: 'g' + i,
      })),
    });
    mock.timers.enable({ apis: ['Date'], now: testTime });
    try {
      const page = (n) =>
        repo.getPostsList(id, { page: n, limit: 100 }, { providerIdentifier: 'youtube' });
      const first = await page(0);
      const control = await page(1);
      mock.timers.setTime(testTime + 1500);
      const second = await page(1);
      const lost = control.posts.filter((x) => !second.posts.some((y) => x.id === y.id));
      record('R12-S14', {
        uniqueTimes: 102,
        oneTotal: first.total,
        sameTimeTail: control.posts.length,
        laterTotal: second.total,
        laterTail: second.posts.length,
        unseenFuture: lost.length,
        futureMs: lost[0].publishDate - Date.now(),
      });
      assert.equal(lost.length, 1);
      assert.equal(lost[0].publishDate - Date.now(), 99500);
    } finally {
      mock.timers.reset();
    }
  });
  await scenario('review-recoverable-queues', async ({ station, id, billing, call }) => {
    const a = await station('a');
    await a.register();
    const t = { taskId: 'task', workstationId: a.actor.workstationId };
    const batches = [];
    for (const i of [0, 1]) {
      await call(
        a.actor,
        'collection/receipts',
        fault(await call(a.actor, 'collection/authorize', query(i), 201), '402'),
      );
      await billing.affected(id, '402', [t]);
      await billing.affected(id, '402', [{ ...t, state: 'UNSETTLED' }]);
      await billing.balance(id, 20000000n);
      batches.push((await billing.resumeBatch(id, '402', 10)).length);
    }
    record('R13-S02', { stateAfter: 'UNSETTLED', candidateCounts: batches });
    assert.deepEqual(batches, [1, 0]);
  });
  for (const delayed of [false, true]) {
    await scenario(
      'review-late-proof-' + delayed,
      async ({ station, billing, until, packets, attempts, id, call }) => {
        mock.timers.enable({ apis: ['Date'], now: testTime });
        try {
          const a = await station('a');
          a.serve = async (_p, res) => {
            if (packets.length === 2) respond(res, 200, end('retry'));
          };
          await a.start({ recoverySync: true, requests: [discover], nowMs: testTime });
          await until(() => a.read('SELECT reported FROM executions')[0]?.reported, 'timeout');
          await a.stop();
          const [original] = await attempts();
          assert.equal(original.state, 'TIMEOUT_UNKNOWN');
          assert.equal(packets.length, 1);
          await billing.verifyMissing(id, original.executionId, proof);
          mock.timers.setTime(testTime + 299999);
          const pending = billing.verifyMissing(id, original.executionId, proof);
          if (!delayed) await pending;
          mock.timers.setTime(testTime + 300001);
          if (delayed) await pending;
          const marked = (await attempts())[0].checkedAt - original.timedOutAt;
          const n = a.trace.length;
          await a.start({ recoverySync: true, nowMs: testTime + 300001 });
          await until(
            () =>
              a.trace
                .slice(n)
                .some((h) => h.route.startsWith('collection/requests/') && h.status === 200),
            'query first',
          );
          if (delayed) await until(() => a.job(discover.requestId)?.page, 'recovered');
          else await until(() => a.trace.slice(n).filter((h) => h.value?.recovery).length >= 2, 'held');
          await a.stop();
          const trace = a.trace.slice(n);
          const lookup = trace.find((h) => h.route.startsWith('collection/requests/')).value.decision;
          const grants = trace.filter((h) => h.status === 201).length;
          record('R14-S12-' + (delayed ? 'delayed' : 'immediate'), {
            evidenceStarted: 299999,
            marked,
            lookup,
            grants,
            packets: packets.length,
          });
          assert.equal(packets.length, delayed ? 2 : 1);
          assert.equal(grants, delayed ? 1 : 0);
          assert.equal(lookup, delayed ? 'RECOVERY_ELIGIBLE' : 'REVIEW');
        } finally {
          mock.timers.reset();
        }
      },
    );
  }
} finally {
  await close();
}
