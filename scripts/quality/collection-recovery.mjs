import assert from 'node:assert/strict';
import { assigned, discover, respond, sample } from './collection-lab.mjs';
import { wire } from '../../server/scripts/matrix-collection.fixture.mjs';

export async function verifyRecovery(scenario) {
  await scenario('A4-11-heartbeat', async ({ station, call }) => {
    const a = await station('ws-a');
    await a.register();
    const route = 'workstations/sync';
    await call(a.actor, route, { version: 1, recovery: false }, 400);
    await call(a.actor, route, { version: 1, recovery: true, assignmentId: 'x' }, 400);
    const result = await call(a.actor, route, { version: 1, recovery: true });
    assert.deepEqual(result.recovery, wire.workstation.recovery.response.recovery);
    assert(!('recovery' in (await call(a.actor, route, { version: 1 }))));
  });
  await scenario('A4-11-offline', async ({ station, until, packets, devices, id }) => {
    const a = await station('ws-a');
    let down = true;
    a.before = (h, res) => {
      if (down && h.body?.recovery) {
        res.destroy();
        return true;
      }
    };
    a.serve = (_, res) =>
      respond(res, 200, {
        providerRequestId: 'local',
        items: [sample],
        hasMore: false,
        nextPosition: null,
      });
    await a.start({ recoverySync: true, requests: [discover] });
    await until(() => a.trace.filter((h) => h.body?.recovery).length >= 2, 'offline');
    assert.equal(packets.length, 0);
    down = false;
    await until(() => a.job(discover.requestId)?.page, 'reconnected');
    await devices.disable(id, a.actor.workstationId);
    await until(() => a.trace.some((h) => h.body?.recovery && h.status === 403), 'disabled');
    await devices.enable(id, a.actor.workstationId);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(a.trace.filter((h) => h.route === 'workstations/register').length, 1);
    assert.equal(packets.length, 1);
  });
  await scenario('A4-11-guard', async ({ station, until, policy, packets }) => {
    const a = await station('ws-a');
    await policy({ paused: true });
    await a.start({ recoverySync: true, requests: [discover] });
    await until(
      () => a.trace.some((h) => h.value?.recovery?.holds.some((r) => r.reason === 'POLICY')),
      'manual hold',
    );
    await policy({ paused: false, keyVersion: 'k2' });
    await until(() => a.trace.some((h) => h.value?.recovery?.keyVersion === 'k2'), 'rotated');
    await until(
      () => a.trace.filter((h) => h.value?.recovery?.keyVersion === 'k2').length >= 2,
      'still rotated',
    );
    assert.equal(a.job(discover.requestId).started, 0);
    assert.equal(packets.length, 0);
    assert(!a.trace.some((h) => h.route === 'collection/authorize'));
  });
  for (const code of [402, 403, 429]) {
    await scenario('A4-11-' + code, async ({ station, until, billing, id, packets, attempts }) => {
      const a = await station('ws-a');
      const owner = await a.own();
      const next = { ...discover, requestId: 'next', params: { ...discover.params, query: 'new' } };
      const other = { ...assigned, requestId: 'catalog', assignmentId: owner.assignmentId };
      a.serve = (_, res) => {
        if (packets.length === 1) {
          if (code !== 402) res.setHeader('x-ratelimit-scope', 'endpoint');
          if (code === 429) res.setHeader('retry-after', '3');
          return respond(res, code, {});
        }
        respond(res, 200, {
          providerRequestId: 'sample-' + packets.length,
          items: packets.length === 2 ? [{ workId: '0001' }] : [sample],
          hasMore: false,
          nextPosition: null,
        });
      };
      await a.start({
        recoverySync: true,
        assignments: [owner],
        requests: [discover, other, next],
      });
      await until(
        () => a.trace.some((h) => h.value?.recovery?.holds.some((r) => r.reason === String(code))),
        'server hold',
      );
      if (code === 402) {
        assert.equal(packets.length, 1);
        await billing.balance(id, 20000000n);
      } else {
        await until(() => a.job('catalog')?.page, 'unaffected endpoint');
        assert.equal(packets.length, 2);
        assert.equal(a.job('next').started, 0);
        if (code === 403) await billing.restore(id, discover.endpoint, '403', 'k1');
      }
      await until(() => a.job('next')?.page && a.job('catalog')?.page, 'eligible without restart');
      assert.equal(packets.length, 3);
      assert.equal(a.job(discover.requestId).page, null);
      assert.equal((await attempts()).filter((x) => x.requestId === discover.requestId).length, 1);
    });
  }
}
