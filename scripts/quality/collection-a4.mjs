// Run from the repository root after the Linux build and contract checks.
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { assigned, discover, creator, claim, sample, respond, lab } from './collection-lab.mjs';
import { wire } from '../../server/scripts/matrix-collection.fixture.mjs';
import { verifyLimits } from './collection-limits.mjs';
import { verifyRecovery } from './collection-recovery.mjs';

const { scenario, close } = await lab();
const authorize = 'collection/authorize';
const receipts = 'collection/receipts';
const end = (items = [sample]) => ({
  providerRequestId: 'local-1',
  items,
  hasMore: false,
  nextPosition: null,
});
const sync = { version: 1 };
const proof = { localMissing: true, cacheMissing: true, chargeUnknown: true };
const intent = (owner, requestId = 'req-a', cursor = '0') => ({
  ...assigned,
  requestId,
  assignmentId: owner.assignmentId,
  position: { cursor },
});
const done = (s, id) => s.job(id)?.page;
try {
  await scenario('A4-01', async ({ station, call, devices, id, packets, until, db }) => {
    const a = await station('ws-a');
    const concurrent = await Promise.all([a.register(), a.register()]);
    assert.equal(concurrent[0].workstationId, concurrent[1].workstationId);
    assert.notEqual(concurrent[0].sessionId, concurrent[1].sessionId);
    await a.start();
    await until(
      () => a.trace.find((h) => h.route === 'workstations/sync' && h.status === 200),
      'heartbeat',
    );
    await a.stop();
    for (const old of concurrent) {
      assert.equal((await call(old, 'workstations/sync', sync, 401)).code, 'SESSION_INVALID');
      await call(old, 'workstations/logout', sync, 401);
    }
    await call(a.actor, 'workstations/sync', sync);
    await devices.disable(id, a.actor.workstationId);
    const stamp = async () =>
      (await db.matrixWorkstation.findUniqueOrThrow({ where: { id: a.actor.workstationId } }))
        .disabledAt;
    const disabled = await stamp();
    assert(disabled);
    await assert.rejects(devices.disable(id, a.actor.workstationId), (e) => e.status === 403);
    assert.deepEqual(await stamp(), disabled);
    await a.start({ requests: [discover] });
    await until(() => a.trace.some((h) => h.status === 403), 'disabled');
    assert.equal(packets.length, 0);
  });

  await scenario('A4-02', async ({ station, db, call, until, packets, attempts, history, id }) => {
    const a = await station('ws-a'),
      b = await station('ws-b');
    const org = await db.organization.create({ data: { name: 'isolated' } });
    await db.matrixSourcePolicy.create({
      data: { accountId: id, organizationId: org.id, version: 'p1', batchId: 'batch-1' },
    });
    const c = await station('ws-c', org.id);
    await c.register();
    let send;
    a.serve = b.serve = (_p, res) => {
      send = () => respond(res, 200, end());
    };
    const boot = [
      a.start({ requests: [discover] }),
      b.start({ requests: [wire.discovery.concurrent.request] }),
    ];
    await Promise.all(boot);
    await until(() => send && history.some((h) => h.value?.decision === 'WAIT'), 'concurrent wait');
    const winner = history.find((h) => h.status === 201);
    assert.equal((await attempts()).length, 1);
    assert.equal((await attempts())[0].reserved, 2000n);
    assert.equal(
      (await call(c.actor, 'collection/requests/' + winner.body.requestId, undefined, 403)).code,
      'STATION_DENIED',
    );
    assert.equal(packets.length, 1);
    send();
    const [win, wait] = a.packets.length ? [a, b] : [b, a];
    await until(() => done(win, winner.body.requestId), 'winner ACK');
    const loserId = wait.trace.find((h) => h.route === authorize).body.requestId;
    await wait.stop();
    await wait.start();
    await until(() => done(wait, loserId), 'second station reuses page');
    assert.equal(packets.length, 1);
    assert.equal((await attempts()).length, 1);
    const lookup = async (s) =>
      (await call(s.actor, 'creators/lookup', wire.creators.lookup.request)).creators[0].state;
    assert.equal(await lookup(b), 'UNASSIGNED');
    assert.equal(await lookup(c), 'NEW');
    assert.equal(await db.matrixAssignment.count({ where: { organizationId: id } }), 0);
    const responses = await Promise.all([a, b].map((s) => call(s.actor, 'creators/claim', claim)));
    assert.deepEqual(responses.map((r) => r.result).sort(), ['OWNED_ELSEWHERE', 'OWNED_HERE']);
    const i = responses.findIndex((r) => r.assignment);
    assert.deepEqual(await call([a, b][i].actor, 'creators/claim', claim), responses[i]);
    const sources = await db.matrixCreatorSource.findMany({ where: { organizationId: id } });
    assert.deepEqual(sources.map((r) => r.source).sort(), ['IMPORT', 'IMPORT', 'SEARCH']);
    assert.equal(await db.matrixAssignment.count({ where: { organizationId: id } }), 1);
    assert.equal(packets.length, 1);
  });

  await scenario('A4-03', async ({ station, call, devices, id, until, attempts, packets }) => {
    const a = await station('ws-a'),
      b = await station('ws-b');
    const owner = await a.own();
    const spare = await a.own({ ...creator, creatorUid: '0017' });
    await b.start({ claim });
    await until(() => b.read('SELECT * FROM other_owners').length, 'duplicate hint');
    assert.equal(b.read('SELECT count(*) AS n FROM jobs')[0].n, 0);
    assert.equal(b.packets.length, 0);
    assert.equal((await call(b.actor, 'creators/claim', claim)).result, 'OWNED_ELSEWHERE');
    await call(b.actor, authorize, intent(owner, 'old'), 409);
    a.serve = (_p, res) => respond(res, 200, end([{ workId: '0001' }]));
    a.before = (h, res) => {
      if (h.route === receipts) {
        res.destroy();
        return true;
      }
    };
    await a.start({ assignments: [owner, spare], requests: [intent(owner)] });
    await until(() => a.trace.some((h) => h.route === receipts), 'lost receipt');
    await a.stop();
    const moved = await devices.assign(id, creator, b.actor.workstationId, owner.assignmentId);
    await call(a.actor, authorize, intent(owner, 'stale'), 409);
    a.before = null;
    await a.start();
    await until(() => a.job('req-a')?.evidence === 1, 'old evidence only');
    assert.equal(a.job('req-a').page, null);
    assert.equal(
      a.read('SELECT ready FROM assignments WHERE id=?', spare.assignmentId)[0].ready,
      1,
    );
    const bOrder = await call(
      b.actor,
      authorize,
      intent({ ...owner, assignmentId: moved.assignmentId }, 'new'),
    );
    assert.notEqual(bOrder.decision, 'GRANTED');
    assert.equal((await attempts()).length, 1);
    assert.equal(packets.length, 1);
  });

  for (const drop of ['permit', 'before-send']) {
    await scenario('A4-04-' + drop, async ({ station, until, packets, attempts }) => {
      const a = await station('ws-a');
      let grant,
        cut = false;
      a.after = (h, res) => {
        if (h.status === 201) grant = h.value;
        if (grant && (drop === 'permit' || h.route === 'workstations/sync')) {
          cut = true;
          res.destroy();
          return true;
        }
      };
      await a.start({ requests: [discover] });
      await until(() => cut, 'interruption before provider');
      await a.stop();
      if (drop === 'before-send') assert.equal(a.read('SELECT sent FROM executions')[0].sent, 0);
      a.after = null;
      await a.start();
      await until(
        () =>
          a.trace.find(
            (h) => h.route.startsWith('collection/requests/') && h.value?.decision === 'WAIT',
          ),
        'query original request',
      );
      assert.equal(packets.length, 0);
      assert.equal((await attempts())[0].reserved, 2000n);
      assert.equal((await attempts()).length, 1);
    });
  }

  // Cut between durable send intent and the upstream HTTP handler. TCP may
  // already have buffered bytes, so the daemon must still assume an unknown fee.
  await scenario('A4-04-marked', async ({ station, until, packets, attempts }) => {
    const a = await station('ws-a');
    let socket;
    const sink = createServer({ pauseOnConnect: true }, (peer) => {
      socket = peer;
      peer.on('error', () => {});
    });
    sink.listen(0, '127.0.0.1');
    await once(sink, 'listening');
    try {
      await a.start({ requests: [discover], provider: '127.0.0.1:' + sink.address().port });
      await until(
        () => socket && a.read('SELECT sent FROM executions')[0]?.sent,
        'durable send mark',
      );
      await a.stop();
      assert.equal(a.read('SELECT receipt FROM executions')[0].receipt, null);
    } finally {
      socket?.destroy();
      sink.close();
    }
    await a.start({ keyVersion: 'k2' });
    await until(
      () =>
        a.trace.some(
          (h) => h.route.endsWith('/' + discover.requestId) && h.value?.decision === 'WAIT',
        ),
      'unknown send',
    );
    assert.equal(packets.length, 0);
    const rows = await attempts();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].reserved, 2000n);
  });

  for (const late of [false, true]) {
    await scenario(
      late ? 'A4-04-double-timeout' : 'A4-04-recovered',
      async ({ station, until, billing, attempts, id, packets, call }) => {
        const now = Date.parse('2026-12-31T15:59:00Z');
        mock.timers.enable({ apis: ['Date'], now });
        try {
          const a = await station('ws-a');
          a.serve = (_p, res) => {
            if (a.packets.length === 2 && !late) respond(res, 200, end());
          };
          await a.start({ requests: [discover], nowMs: now });
          await until(() => a.read('SELECT reported FROM executions')[0]?.reported, 'timeout ACK');
          await a.stop();
          const original = (await attempts())[0];
          assert.equal(original.reserved, 2000n);
          assert.equal(original.state, 'TIMEOUT_UNKNOWN');
          assert.equal(
            (await call(a.actor, 'collection/requests/' + discover.requestId)).decision,
            'REVIEW',
          );
          await billing.verifyMissing(id, original.executionId, proof);
          mock.timers.setTime(now + 299999);
          await a.start({ nowMs: now + 299999 });
          await until(
            () => a.trace.find((h) => h.value?.decision === 'WAIT'),
            'wait before threshold',
          );
          await a.stop();
          assert.equal(packets.length, 1);
          mock.timers.setTime(now + 300000);
          await billing.verifyMissing(id, original.executionId, proof);
          await a.start({ nowMs: now + 300000 });
          await until(
            () =>
              late
                ? a.read('SELECT * FROM executions WHERE reported=1').length === 2
                : done(a, discover.requestId),
            'single recovery',
          );
          await a.stop();
          const rows = await attempts();
          assert.equal(rows.length, 2);
          assert.equal(rows[0].orderId, rows[1].orderId);
          assert.equal(rows[0].reserved, 2000n);
          assert.equal(rows[1].reserved, late ? 2000n : 0n);
          assert.equal(rows[1].estimate, late ? null : 1800n);
          if (late) {
            mock.timers.setTime(now + 86400000);
            await a.start({ nowMs: now + 86400000, keyVersion: 'k2' });
            await until(
              () => a.trace.find((h) => h.route.endsWith('/' + rows[1].requestId) && h.status),
              'check second execution',
            );
          }
          assert.equal(packets.length, 2);
        } finally {
          mock.timers.reset();
        }
      },
    );
  }
  await verifyLimits(scenario);
  await verifyRecovery(scenario);
} finally {
  await close();
}
