import assert from 'node:assert/strict';
import { setImmediate as nextTick } from 'node:timers/promises';
import test from 'node:test';
import { withMemberHashSlot } from '../../src/modules/account/hash-slot.ts';

const busy = { status: 429, message: 'MEMBER_HASH_BUSY' };

test('the third member hash waits and gets the slot when an active job fails', async () => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const a = withMemberHashSlot(() => first.promise);
  const b = withMemberHashSlot(() => second.promise);
  let started = false;
  const c = withMemberHashSlot(async () => {
    started = true;
    return 'third';
  });
  const results = Promise.allSettled([a, b, c]);
  try {
    await nextTick();
    assert.equal(started, false);
    const failure = new Error('first hash failed');
    first.reject(failure);
    await assert.rejects(a, failure);
    assert.equal(await c, 'third');
  } finally {
    first.resolve();
    second.resolve();
    await results;
  }
});

test('32 member hashes can wait in order and the next is rejected', async () => {
  const gate = Promise.withResolvers();
  const started = [];
  const run = (id) =>
    withMemberHashSlot(async () => {
      started.push(id);
      await gate.promise;
      return id;
    });
  const ids = Array.from({ length: 34 }, (_, id) => id);
  const results = Promise.allSettled(ids.map(run));
  try {
    assert.deepEqual(started, [0, 1]);
    await assert.rejects(run(34), busy);
  } finally {
    gate.resolve();
  }
  assert.deepEqual(
    await results,
    ids.map((value) => ({ status: 'fulfilled', value })),
  );
  assert.deepEqual(started, ids);
});

test('a member hash expires after five seconds and frees a queue position', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const gate = Promise.withResolvers();
  const active = Array.from({ length: 2 }, () => withMemberHashSlot(() => gate.promise));
  let expiredStarted = false;
  let expiredResult;
  const expired = withMemberHashSlot(async () => {
    expiredStarted = true;
  }).then(
    () => {
      expiredResult = 'ran';
    },
    (error) => {
      expiredResult = error;
    },
  );
  t.mock.timers.tick(1);
  const waiting = Promise.allSettled(
    Array.from({ length: 31 }, () => withMemberHashSlot(async () => 'waiting')),
  );
  try {
    t.mock.timers.tick(4998);
    await nextTick();
    assert.equal(expiredResult, undefined);
    t.mock.timers.tick(1);
    await nextTick();
    assert.equal(expiredResult?.status, busy.status);
    assert.equal(expiredResult?.message, busy.message);
    const replacement = withMemberHashSlot(async () => 'replacement');
    gate.resolve();
    assert.equal(await replacement, 'replacement');
  } finally {
    gate.resolve();
    await Promise.allSettled([...active, expired, waiting]);
  }
  assert.ok((await waiting).every((result) => result.status === 'fulfilled'));
  assert.equal(expiredStarted, false);
});
