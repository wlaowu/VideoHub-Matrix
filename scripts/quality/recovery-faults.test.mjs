// Isolated legacy recovery regressions. No product UI, user profile or real supplier.
import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { withRecoveryFixture } from './recovery-fixture.mjs';

const a = 'WS-01';
const b = 'WS-02';
const id = (n) => 'DEV-' + String(n).padStart(3, '0');
const job = (s, n) => s.jobs.find((j) => j.id === id(n));
const order = (s, n) => s.orders.find((o) => o.requestId === id(n));
const pending = (s) => s.orders.filter((o) => o.state === 'REVIEW' && o.actual === null);
const review = (s) => s.jobs.filter((j) => j.fault && !j.done && j.reported && !j.settled);

// Sending the packet and persisting its acknowledgement are separate transitions.
async function observe(desktop, condition, label, timeout = 10000) {
  const end = performance.now() + timeout;
  do {
    const state = await desktop(a);
    if (condition(state)) return state;
    await delay(100);
  } while (performance.now() < end);
  assert.fail('Timed out waiting for ' + label);
}

async function recover({ desktop, admin }, fault, first) {
  const started = Date.now();
  const next = first + 1;
  const blocked = await desktop(a, fault);
  assert.equal(blocked.packets, first);
  assert.equal(job(blocked, first).fault, fault);
  assert.equal(job(blocked, first).reported, 1);
  assert.equal(job(blocked, next).sent, null);
  const before = await admin();
  const original = order(before, first);
  assert.equal(original.state, 'REVIEW');
  assert.equal(order(before, next), undefined);
  const hold = before.holds.find((h) => h.reason === fault);
  assert.equal(hold.scope, fault === '402' ? 'account' : original.endpoint);
  // admin() returns a Prisma Date. Date.parse(Date) stringifies it and loses milliseconds.
  const deadline = hold.until?.getTime();
  const held = await observe(desktop, (s) => s.holds.some((h) => h.reason === fault), fault);
  assert.equal(held.packets, first);
  assert.equal(job(held, next).sent, null);

  if (fault === '429') {
    // The fixture's Retry-After is 10 s. The server cannot clear it manually.
    assert.ok(deadline >= started + 10000);
    assert.equal(Date.parse(held.holds.find((h) => h.reason === fault).until), deadline);
    await admin('restore', {}, 409);
    await desktop(a, 'collect', undefined, 409);
    assert.equal((await admin()).packets, first);
  } else {
    assert.equal(hold.until, null);
    const release = fault === '402' ? 'balance' : 'restore';
    await desktop(a, release, {}, 403);
    await admin(fault === '402' ? 'restore' : 'balance', {}, 409);
    assert.equal((await admin()).packets, first);
    await admin(release);
  }
  const resumed = await observe(
    desktop,
    (s) => s.packets === next && job(s, next)?.done && job(s, next).reported,
    id(next) + ' acknowledged',
    fault === '429' ? 12000 : 10000,
  );
  assert.equal(job(resumed, next).fault, null);
  assert.equal(job(resumed, next).sent, 1);
  assert.equal(job(resumed, first).done, 0);
  assert.equal(resumed.holds.length, 0);
  const after = await admin();
  assert.deepEqual(order(after, first), original);
  assert.equal(order(after, next).state, 'PAGE');
  assert.equal(order(after, next).estimate, '1800');
  assert.equal(after.orders.length, next);
  assert.equal(after.packets, next);
  if (fault === '429') assert.ok(order(after, next).createdAt >= deadline);
  console.log(
    fault,
    id(first),
    'REVIEW →',
    id(next),
    'PAGE, packets',
    after.packets,
    ...(fault === '429' ? ['ms after deadline', order(after, next).createdAt - deadline] : []),
  );
}

test('402/403/429 preserve the failed order, resume only the queued ID and keep acknowledged pages', async () => {
  await withRecoveryFixture(async (fixture) => {
    const { origin, desktop, admin } = fixture;
    const denied = await fetch(origin + '/402?station=' + a, {
      method: 'POST',
      headers: { origin: 'https://example.invalid', 'x-matrix-lab': '1' },
    });
    assert.equal(denied.status, 403);
    assert.equal((await desktop(a)).packets, 0);
    await recover(fixture, '402', 1);
    const offline = await desktop(a, 'disconnect');
    assert(offline.offline);
    assert((await admin()).stations.find((s) => s.name === a).offline);
    const before = await admin();
    await desktop(a, 'connect');
    await observe(desktop, (s) => !s.offline && s.beat > offline.beat, 'fresh heartbeat');
    const restarted = await desktop(a, 'restart');
    assert.equal(restarted.packets, 2);
    assert.deepEqual(restarted.jobs, offline.jobs);
    assert.deepEqual((await admin()).orders, before.orders);
    assert.equal((await desktop(a, 'collect')).packets, 3);
    await recover(fixture, '403', 4);
    await recover(fixture, '429', 6);
    const view = await desktop(a);
    assert.equal(view.packets, 7);
    assert.equal(view.jobs.length, 7);
    assert.equal(review(view).length, 3);
    assert.equal(view.jobs.filter((j) => j.done && j.reported).length, 4);
    assert.equal(pending(await admin()).length, 3);
    assert.equal((await desktop(b)).packets, 0);
    assert.equal((await admin()).stations.find((s) => s.name === a).offline, false);
  });
});

test('admin recovery reconciles one execution without resending or creating a successful page', async () => {
  await withRecoveryFixture(async (fixture) => {
    const { desktop, admin } = fixture;
    await recover(fixture, '402', 1);
    await recover(fixture, '403', 3);
    const before = await admin();
    assert.equal(before.orders.length, 4);
    assert.equal(pending(before).length, 2);
    assert.equal(review(await desktop(a)).length, 2);
    const { executionId } = order(before, 3);
    const evidence = { executionId, amount: '1', evidence: 'lab-evidence-1' };
    await admin('charge', evidence);
    await admin('charge', evidence);
    await admin('charge', { ...evidence, amount: '2' }, 409);
    const after = await admin();
    assert.equal(after.orders.length, 4);
    assert.equal(after.packets, 4);
    assert.equal(pending(after).length, 1);
    assert.equal(order(after, 3).actual, '1');
    assert.equal(order(after, 3).executionId, executionId);
    assert.deepEqual(order(after, 1), order(before, 1));
    for (const view of [after, await desktop(a)]) {
      assert.equal(review(view).length, 1);
      assert.equal(view.jobs.filter((j) => j.settled).length, 1);
      assert.equal(job(view, 3).settled, true);
      assert.equal(job(view, 3).done, 0);
      assert.equal(job(view, 3).fault, '403');
      assert.equal(view.packets, 4);
    }
  });
});
