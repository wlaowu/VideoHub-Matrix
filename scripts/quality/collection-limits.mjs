import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { wire } from '../../server/scripts/matrix-collection.fixture.mjs';
import { sampleIds } from './identifiers.mjs';
import { assigned, discover, respond, sample } from './collection-lab.mjs';
const receipts = 'collection/receipts';
const auth = 'collection/authorize';
const end = { providerRequestId: 'local-2', items: [sample], hasMore: false, nextPosition: null };
const other = (id) => ({ ...discover, requestId: id, params: { ...discover.params, query: id } });
const completed = (s, id) => s.job(id)?.page;
export async function verifyLimits(scenario) {
  for (const point of ['before', 'after']) {
    await scenario('A4-05-' + point, async ({ station, until, packets, attempts, call }) => {
      const a = await station('ws-a');
      const owner = await a.own();
      const cursor = (n) => (n ? String(n).padStart(5, '0') : '0');
      const requests = Array.from({ length: 30 }, (_, i) => ({
        ...assigned,
        assignmentId: owner.assignmentId,
        requestId: 'page-' + (i + 1),
        position: { cursor: cursor(i) },
      }));
      const records = sampleIds();
      assert.equal(new Set(records).size, 26);
      const items = [...records, '000001234567890123456789'].map((workId) => ({ workId }));
      a.serve = (p, res) => {
        const n = Number(p.position.cursor) + 1;
        respond(res, 200, {
          providerRequestId: 'provider-' + n,
          items: n === 30 ? items : [{ workId: String(n) }],
          hasMore: true,
          nextPosition: { cursor: cursor(n) },
        });
      };
      let lost;
      a[point] = (h, res) => {
        if (h.route === receipts && h.body.requestId === 'page-30') {
          lost = h.body;
          res.destroy();
          return true;
        }
      };
      await a.start({ assignments: [owner], requests });
      await until(() => lost, 'page 30 failure injection');
      await a.stop();
      assert.equal(a.read('SELECT count(*) AS n FROM jobs WHERE page IS NOT NULL')[0].n, 29);
      assert.equal(JSON.parse(a.job('page-30').position).cursor, '00029');
      assert.equal(packets.length, 30);
      a[point] = null;
      const offset = a.trace.length;
      await a.start();
      await until(() => completed(a, 'page-30'), 'recovered page');
      const actions = a.trace.slice(offset).filter((h) => h.route.startsWith('collection/'));
      assert.equal(actions[0].route, receipts + '/' + lost.receiptId);
      assert.equal(actions[0].status, point === 'before' ? 404 : 200);
      assert.equal(actions.length, point === 'before' ? 2 : 1);
      if (point === 'before') assert.deepEqual(actions[1].body, lost);
      assert.equal(packets.length, 30);
      assert.equal((await attempts()).length, 30);
      const row = a.job('page-30');
      assert.equal(JSON.parse(row.position).cursor, '00030');
      assert.deepEqual(JSON.parse(row.page).items, items);
      const remote = await call(a.actor, 'collection/requests/page-30');
      assert.deepEqual(remote.items, items);
      assert.equal(remote.nextPosition.cursor, '00030');
    });
  }
  await scenario('A4-06-V5', async ({ station, until, packets, call }) => {
    const a = await station('ws-a');
    const { request, page } = wire.edge.v5;
    const next = { ...request, requestId: 'v5-next', position: page.nextPosition };
    a.serve = (p, res) => {
      assert.equal(p.position.page, packets.length);
      if (p.position.page === 1)
        respond(res, 200, {
          ...page,
          providerRequestId: 'v5-1',
          nextPosition: { ...page.nextPosition, page: 2 },
        });
      else respond(res, 200, { ...end, nextPosition: { ...p.position } });
    };
    await a.start({ requests: [request, next] });
    await until(() => completed(a, next.requestId), 'V5 terminal page');
    assert.equal(packets.length, 2);
    assert.deepEqual({ ...packets[1].position, page: '2' }, page.nextPosition);
    assert.deepEqual(JSON.parse(a.job(request.requestId).page).nextPosition, page.nextPosition);
    assert.equal(JSON.parse(a.job(next.requestId).page).nextPosition, null);
    const final = await call(a.actor, 'collection/requests/' + next.requestId);
    assert.equal(final.hasMore, false);
    assert.equal(final.nextPosition, null);
    await call(
      a.actor,
      auth,
      { ...next, requestId: 'past-end', position: { ...next.position, page: '3', offset: '0021' } },
      409,
    );
  });
  await scenario('A4-06-opaque', async ({ station, until, packets, attempts }) => {
    const a = await station('ws-a');
    const start = {
      ...wire.edge.v5.request,
      position: { offset: '0000', search_id: '', backtrace: '', page: '1' },
    };
    const tuple = { offset: '0000', search_id: '00012', backtrace: 'A'.repeat(300), page: '2' };
    const next = { ...start, requestId: 'opaque-next', position: tuple };
    a.serve = (p, res) => {
      if (p.position.page === 1)
        respond(res, 200, { ...end, hasMore: true, nextPosition: { ...tuple, page: 2 } });
      else respond(res, 200, { ...end, hasMore: true, nextPosition: { ...tuple, page: 3 } });
    };
    await a.start({ requests: [start, next] });
    await until(
      () => a.read('SELECT * FROM executions WHERE reported=1').length === 2,
      'repeated cursor refused',
    );
    assert.equal(packets.length, 2);
    assert.deepEqual({ ...packets[1].position, page: '2' }, tuple);
    assert.equal(a.job(next.requestId).page, null);
    assert.equal(a.trace.filter((h) => h.route === receipts).at(-1).body.error, 'INVALID_PAGE');
    assert.equal((await attempts()).find((r) => r.requestId === next.requestId).reserved, 2000n);
  });
  await scenario('A4-07', async ({ station, until, attempts, packets, call, billing, id }) => {
    const a = await station('ws-a');
    a.serve = (_p, res) => respond(res, 200, end);
    await a.start({ requests: [discover] });
    await until(() => completed(a, discover.requestId), 'ACK');
    const packet = a.trace.find((h) => h.route === receipts);
    const replay = await Promise.all(
      Array.from({ length: 20 }, () => call(a.actor, receipts, packet.body)),
    );
    assert(replay.every((x) => x.result === 'ACK'));
    const grants = await Promise.all(
      Array.from({ length: 20 }, () => call(a.actor, auth, discover)),
    );
    assert(grants.every((x) => x.decision === 'REUSE'));
    assert.equal(packets.length, 1);
    assert.equal((await attempts()).length, 1);
    const [row] = await attempts();
    assert.deepEqual(
      [row.reserved, row.estimate, row.occupied, row.actual],
      [0n, 1800n, 2000n, null],
    );
    await call(a.actor, receipts, { ...packet.body, items: [] }, 409);
    await call(a.actor, auth, { ...discover, params: other('changed').params }, 409);
    for (let i = 0; i < 2; i++) await billing.charge(id, row.executionId, 'line-one', 1500n);
    assert.equal(
      (await billing.charge(id, row.executionId, 'line-one', 1700n)).code,
      'CHARGE_CONFLICT',
    );
    const [updated] = await attempts();
    assert.deepEqual([updated.actual, updated.occupied], [1500n, 1500n]);
  });
  for (const reason of ['DAILY', 'MONTHLY']) {
    await scenario(
      'A4-08-' + reason,
      async ({ station, until, attempts, history, packets, policy }) => {
        const a = await station('ws-a'),
          b = await station('ws-b');
        await policy(
          reason === 'DAILY' ? { daily: 3000n, monthly: 5000n } : { daily: 5000n, monthly: 3000n },
        );
        a.serve = b.serve = (_p, res) => respond(res, 200, end);
        await Promise.all([
          a.start({ requests: [other('page-a')] }),
          b.start({ requests: [other('page-b')] }),
        ]);
        await until(
          () =>
            history.some((h) => h.value?.reason === reason) &&
            history.some((h) => h.value?.result === 'ACK'),
          'budget race',
        );
        assert.equal(packets.length, 1);
        assert.equal((await attempts()).length, 1);
      },
    );
  }
  for (const collision of [false, true]) {
    await scenario(
      collision ? 'A4-09-redis-collision' : 'A4-09-redis',
      async ({ station, until, data, attempts, packets, db, call }) => {
        const discover = other(collision ? 'same-redis-id' : 'unique-redis');
        const a = await station('ws-a');
        const path = 'collection/requests/' + discover.requestId;
        let foreign;
        if (collision) {
          const org = await db.organization.create({ data: { name: 'independent' } });
          await db.matrixSourceAccount.create({
            data: {
              id: org.id,
              keyVersion: 'k1',
              upper: 2000n,
              price: 1800n,
              balance: 20000000n,
              accountRate: 1000,
              endpointRate: 500,
              policies: { create: { organizationId: org.id, version: 'p1', batchId: 'batch-1' } },
            },
          });
          const proof = { organizationId: org.id, identityRef: 'ws-foreign' };
          const actor = {
            ...proof,
            ...(await call(proof, 'workstations/register', { version: 1 })),
          };
          const grant = await call(actor, auth, discover, 201);
          foreign = { actor, grant };
          await a.register();
          assert.equal((await call(a.actor, path, undefined, 403)).code, 'STATION_DENIED');
        }
        a.before = (h) => {
          if (h.route === auth) assert.equal(data.redis('CLIENT', 'PAUSE', '1800', 'ALL'), 'OK');
        };
        await a.start({ requests: [discover] });
        await until(
          () => a.trace.some((h) => h.status === 503 && h.value.code === 'LIMIT_UNAVAILABLE'),
          'isolated Redis timeout',
        );
        await a.stop();
        assert.equal((await attempts()).length, 0);
        assert.equal(packets.length, 0);
        a.before = null;
        assert.equal(data.redis('PING'), 'PONG');
        a.serve = (_p, res) => respond(res, 200, end);
        await a.start();
        await until(() => completed(a, discover.requestId), 'limit service restored');
        assert.equal(packets.length, 1);
        const own = a.trace.find((h) => h.route === path);
        assert.equal(own.status, 404);
        assert.equal(own.value.code, 'NOT_FOUND');
        assert.equal((await attempts()).length, 1);
        if (foreign) {
          const here = await call(a.actor, path);
          assert.notEqual(here.orderId, foreign.grant.orderId);
          const there = await call(foreign.actor, path);
          assert.equal(there.decision, 'WAIT');
          assert.equal(there.orderId, foreign.grant.orderId);
        }
      },
    );
  }
  for (const fault of [503, 409, 'version', 'timeout']) {
    await scenario('A4-09-' + fault, async ({ station, until, attempts, packets }) => {
      const a = await station('ws-a');
      const owner = await a.own();
      let injected = false;
      a.after = (h, res) => {
        if (h.body?.assignmentId && h.route === 'workstations/sync') {
          assert.equal(h.status, 200);
          if (fault === 'timeout') {
            injected = true;
            return true;
          }
          if (fault === 'version') respond(res, 200, { ...h.value, version: 2 });
          else
            respond(res, fault, {
              version: 1,
              code: fault === 503 ? 'AUTH_UNAVAILABLE' : 'ASSIGNMENT_CHANGED',
            });
          injected = true;
          return true;
        }
      };
      await a.start({
        assignments: [owner],
        requests: [{ ...assigned, assignmentId: owner.assignmentId }],
      });
      await until(
        () =>
          injected &&
          a.trace.filter((h) => h.route === 'workstations/sync' && h.body.assignmentId).length >= 2,
        'blocked sync',
      );
      await a.stop();
      assert.equal((await attempts()).length, 0);
      assert.equal(packets.length, 0);
      a.after = null;
      a.serve = (_p, res) => respond(res, 200, { ...end, items: [{ workId: '0008' }] });
      await a.start();
      await until(() => completed(a, assigned.requestId), 'resumed original binding');
      assert.equal(packets.length, 1);
    });
  }
  await scenario('A4-10-deadline', async ({ station, until, packets, attempts }) => {
    const now = Date.parse('2026-12-31T15:00:00Z');
    mock.timers.enable({ apis: ['Date'], now });
    try {
      const a = await station('ws-a');
      const next = other('after-cooldown');
      a.serve = (_p, res) => {
        res.setHeader('retry-after', '60');
        res.setHeader('x-ratelimit-scope', 'endpoint');
        respond(res, 429, {});
      };
      await a.start({ requests: [discover], nowMs: now });
      await until(() => a.read('SELECT reported FROM executions')[0]?.reported, 'throttle ACK');
      await a.stop();
      const receipt = a.trace.find((h) => h.route === receipts).body;
      assert.equal(receipt.scope, 'endpoint');
      assert.equal(Date.parse(receipt.retryAt), now + 60000);
      mock.timers.setTime(now + 59999);
      await a.start({ requests: [next], nowMs: now + 59999 });
      await until(() => a.trace.some((h) => h.value?.decision === 'REVIEW'), 'check during hold');
      await until(
        () =>
          a.trace.filter((h) => h.route === 'workstations/sync' && h.status === 200).length >= 4,
        'next heartbeat',
      );
      await a.stop();
      assert.equal(a.job(next.requestId).started, 0);
      assert.equal(packets.length, 1);
      a.serve = (_p, res) => respond(res, 200, end);
      mock.timers.setTime(now + 60000);
      await a.start({ nowMs: now + 60000 });
      await until(() => completed(a, next.requestId), 'different query after hold');
      assert.equal(packets.length, 2);
      assert.equal(packets[1].params.query, next.params.query);
      assert.equal(a.job(discover.requestId).page, null);
      assert.equal(
        (await attempts()).find((t) => t.requestId === discover.requestId).reserved,
        2000n,
      );
    } finally {
      mock.timers.reset();
    }
  });
  for (const status of [401, 402, 403, 404, 429, 500, 302, 'disconnect', 'unknown-source']) {
    await scenario('A4-10-' + status, async ({ station, until, packets, attempts, db, id }) => {
      const a = await station('ws-a');
      a.serve = (_p, res) => {
        if (status === 'unknown-source') {
          respond(res, 200, { ...end, items: [{ ...sample, source: 'UNKNOWN' }] });
          return;
        }
        if (status === 'disconnect') {
          res.destroy();
          return;
        }
        if (status === 302) res.setHeader('location', 'http://' + a.provider + '/mock/page');
        if (status === 429) res.setHeader('retry-after', '60');
        respond(res, status, {});
      };
      await a.start({ requests: [discover] });
      await until(() => a.read('SELECT reported FROM executions')[0]?.reported, 'fault ' + status);
      await a.stop();
      const packet = a.trace.find((h) => h.route === receipts);
      assert.equal(packet.value.billing, 'REVIEW');
      assert.equal(
        packet.body.error,
        status === 'unknown-source'
          ? 'INVALID_PAGE'
          : status === 'disconnect'
          ? 'DISCONNECTED'
          : status === 302
          ? 'UNEXPECTED_RESPONSE'
          : String(status),
      );
      const alerts = await db.matrixSourceAlert.findMany({ where: { accountId: id } });
      const alert = alerts.find((x) => x.reason === packet.body.error);
      assert(alert);
      assert.equal(
        alert.scope,
        [401, 402, 403, 429].includes(status)
          ? 'account'
          : status === 404
          ? discover.endpoint
          : packet.body.orderId,
      );
      assert.equal(alert.blocking, [401, 402, 403, 429].includes(status));
      if (status === 429) {
        assert(Date.parse(packet.body.retryAt) > Date.now());
        assert.equal(alert.until.toISOString(), packet.body.retryAt);
      }
      await a.start();
      await until(
        () =>
          a.trace.some(
            (h) => h.route.startsWith('collection/requests/') && h.value?.decision === 'REVIEW',
          ),
        'reconcile ' + status,
      );
      assert.equal(packets.length, 1);
      assert.equal(a.job(discover.requestId).page, null);
      assert.equal((await attempts())[0].reserved, 2000n);
    });
  }
}
