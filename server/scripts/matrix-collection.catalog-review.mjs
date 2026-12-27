import assert from 'node:assert/strict';
import { test } from 'node:test';
import { api, domain, wire } from './matrix-collection.fixture.mjs';
const { profile, first, last } = wire.catalog;
const [known, unknown] = first.page.items;
const more = (items, cursor) => ({ items, hasMore: true, nextPosition: { cursor } });
const next = (end, requestId, cursor) => ({ ...end, requestId, position: { cursor } });

export function catalogReview({
  db,
  app,
  devices,
  call,
  authorize,
  assignedPreview,
  attempts,
  read,
  save,
  snapshot,
  setPolicy,
  pageFor,
  key,
}) {
  const ledger = app.get(domain('collection').SourceBilling);
  const account = (grant) =>
    db.matrixSourceAttempt.findUniqueOrThrow({ where: { executionId: grant.executionId } });
  const receipt = (actor, id, status = 200) =>
    call(actor, 'collection/receipts/' + id, undefined, status);
  const changeBatch = (organizationId) =>
    db.matrixSourcePolicy.update({ where: { organizationId }, data: { batchId: 'batch-2' } });
  const again = { ...profile.intent, requestId: 'next-profile', batchId: 'batch-2' };
  const started = async () => {
    const ctx = await assignedPreview();
    const { a, start } = ctx;
    await save(a, await authorize(a, start), first.page);
    await setPolicy(a, { screening: 'PASSED' });
    return ctx;
  };
  test('verified profiles reuse across batches without a second reservation. Catalog batches stay separate', async () => {
    const { a, b, organizationId, start, end } = await started();
    const original = await read(a, profile.intent.requestId);
    await changeBatch(organizationId);
    const results = await Promise.all([a, b].map((actor) => authorize(actor, again, 200)));
    for (const result of results) assert.deepEqual(result, original);
    assert.deepEqual(await read(b, again.requestId), original);
    await authorize(a, { ...start, batchId: again.batchId, requestId: 'start2' }, 409);
    await authorize(a, { ...end, batchId: again.batchId, requestId: 'end2' }, 409);
    await authorize(a, start, 409);
    assert.equal(await attempts(a), 2);
    await setPolicy(a, { blocked: true });
    await read(b, again.requestId, 403);
    await authorize(b, { ...again, requestId: 'blocked' }, 403);
    await setPolicy(a, { blocked: false });
    await db.matrixSourceOrder.update({
      where: { id: original.orderId },
      data: { pageHash: 'bad' },
    });
    const unsafe = await authorize(b, { ...again, requestId: 'bad' }, 200);
    assert.deepEqual(unsafe, { version: 1, orderId: original.orderId, decision: 'REVIEW' });
    assert.equal(await attempts(a), 2);
  });
  test('known identity without verifiable history must not be billed again', async () => {
    const { a, b, organizationId } = await assignedPreview();
    await changeBatch(organizationId);
    await db.matrixSourceOrder.updateMany({
      where: { organizationId },
      data: { queryKey: 'no-match' },
    });
    await authorize(b, again, 409);
    assert.equal(await attempts(a), 1);
  });
  test('T08 changed cursor with same whole page is a durable order hold, never a new fee', async () => {
    const { a, b, end, organizationId } = await started();
    const run = await authorize(a, end);
    const refused = more(first.page.items, '00021');
    const expected = { version: 1, code: 'CATALOG_NO_PROGRESS' };
    const before = await snapshot(a);
    for (const result of await Promise.all([1, 2].map(() => save(a, run, refused, 409))))
      assert.deepEqual(result, expected);
    const evidence = pageFor(run, refused);
    assert.deepEqual(await receipt(a, evidence.receiptId, 409), expected);
    await receipt(b, evidence.receiptId, 403);
    const stored = await db.matrixSourceReceipt.findUniqueOrThrow({
      where: { organizationId_receiptId: { organizationId, receiptId: evidence.receiptId } },
    });
    assert.deepEqual(stored.evidence, evidence);
    assert.equal(stored.pageHash, domain('collection/input').digest(refused));
    const reopened = await api();
    try {
      const result = await reopened.call(
        a,
        wire.assigned.receipt.path,
        { ...pageFor(run, last.page), receiptId: 'altered' },
        409,
      );
      assert.deepEqual(result, expected);
      const review = await reopened.call(a, 'collection/requests/' + end.requestId);
      assert.equal(review.decision, 'REVIEW');
    } finally {
      await reopened.app.close();
    }
    assert.equal((await authorize(a, { ...end, requestId: 'repeat' }, 200)).decision, 'REVIEW');
    await authorize(a, next(end, 'skip', '00021'), 409);
    assert.notEqual(
      (
        await authorize(
          a,
          { ...wire.recovery.request, orderId: run.orderId, previousExecutionId: run.executionId },
          200,
        )
      ).decision,
      'GRANTED',
    );
    const attempt = await account(run);
    assert.equal(attempt.state, 'REVIEW');
    assert.equal(attempt.reserved, 2000n);
    assert.equal(attempt.estimate, null);
    assert.equal(attempt.actual, null);
    assert.equal(
      (await db.matrixSourceOrder.findUniqueOrThrow({ where: { id: run.orderId } }))
        .acceptedExecution,
      null,
    );
    for (let i = 0; i < 2; i++)
      assert.equal(
        (await ledger.charge(organizationId, run.executionId, 'bill-once', 1500n)).code,
        'RECORDED',
      );
    assert.equal((await account(run)).occupied, 1500n);
    assert.equal((await authorize(a, end, 200)).decision, 'REVIEW');
    assert.equal(await attempts(a), 3);
    assert.deepEqual(await snapshot(a), before);
  });
  test('reordered non-adjacent set repeats stop, partial overlap and single pinned items pass', async () => {
    const { a, end } = await started();
    await save(a, await authorize(a, end), more([known], '21'));
    await save(a, await authorize(a, next(end, 'p3', '21')), more(last.page.items, '22'));
    const run = await authorize(a, next(end, 'p4', '22'));
    const repeat = more([{ ...unknown, episode: 12 }, known, unknown], '23');
    assert.equal((await save(a, run, repeat, 409)).code, 'CATALOG_NO_PROGRESS');
    assert.equal((await snapshot(a))[0].catalog.pages, 3);
  });
  test('first whole record wins within and across pages. Terminal repeats preserve each original and hash', async () => {
    const { a, start, end } = await assignedPreview();
    const changed = [
      { ...unknown, title: '修订', episode: 12, mixId: '0042' },
      { ...known, title: '后版', episode: null, durationMs: 1 },
    ];
    const one = more([...first.page.items, ...changed], '00020');
    const two = { ...last.page, items: changed };
    for (const [intent, page] of [
      [start, one],
      [end, two],
    ]) {
      const run = await authorize(a, intent);
      const ack = await save(a, run, page);
      assert.deepEqual(await save(a, run, page), ack);
      assert.equal(
        (await receipt(a, ack.receiptId)).pageSha256,
        domain('collection/input').digest(page),
      );
      assert.deepEqual((await read(a, intent.requestId)).items, page.items);
      await setPolicy(a, { screening: 'PASSED' });
    }
    const [{ catalog }] = await snapshot(a);
    assert.deepEqual(catalog.items, first.page.items);
    assert.equal(catalog.status, 'COMPLETE');
  });
  test('T05 transfer after two pages: new station can replay each approved original before continuing', async () => {
    const { a, b, start, end, assignmentId, organizationId } = await started();
    const page = more(last.page.items, '00042');
    await save(a, await authorize(a, end), page);
    const moved = await devices.assign(organizationId, key, b.workstationId, assignmentId);
    await authorize(a, start, 409);
    await read(a, end.requestId, 409);
    for (const [intent, raw] of [
      [start, first.page],
      [end, page],
    ]) {
      const reuse = await authorize(b, { ...intent, assignmentId: moved.assignmentId }, 200);
      assert.equal(reuse.decision, 'REUSE');
      assert.deepEqual(reuse.items, raw.items);
      assert.deepEqual(reuse.nextPosition, raw.nextPosition);
      assert.equal(reuse.executionId, undefined);
    }
    assert.equal(await attempts(a), 3);
    const run = await authorize(
      b,
      next({ ...end, assignmentId: moved.assignmentId }, 'finish', '00042'),
    );
    await save(b, run, last.page);
    assert.equal(await attempts(a), 4);
    assert.equal((await snapshot(a))[0].catalog.pages, 3);
  });
  test('invalid stored PAGE is absent, same execution accepts UNKNOWN INVALID_PAGE once without release', async () => {
    const { a, start } = await assignedPreview();
    const run = await authorize(a, start);
    const invalid = pageFor(run, { ...first.page, items: [{ ...known, title: '　 ' }] });
    await call(a, wire.assigned.receipt.path, invalid, 400);
    await receipt(a, invalid.receiptId, 404);
    const { orderId, executionId, requestId, receiptId } = invalid;
    const fault = {
      version: 1,
      orderId,
      executionId,
      requestId,
      receiptId,
      outcome: 'UNKNOWN',
      error: 'INVALID_PAGE',
    };
    const ack = await call(a, wire.assigned.receipt.path, fault);
    assert.equal(ack.billing, 'REVIEW');
    assert.deepEqual(await receipt(a, receiptId), ack);
    assert.deepEqual(await call(a, wire.assigned.receipt.path, fault), ack);
    assert.equal((await account(run)).reserved, 2000n);
    assert.equal((await authorize(a, start, 200)).decision, 'REVIEW');
    assert.equal(await attempts(a), 2);
    assert.equal((await snapshot(a))[0].catalog.pages, 0);
  });

  test('T08 same-set cursor cycle is held. A transfer and late receipt cannot release the hold', async () => {
    const { a, b, end, organizationId, assignmentId } = await started();
    const run = await authorize(a, end);
    const code = 'CATALOG_NO_PROGRESS';
    assert.equal((await save(a, run, more(first.page.items, '0'), 409)).code, code);
    const moved = await devices.assign(organizationId, key, b.workstationId, assignmentId);
    const revised = { ...pageFor(run, last.page), receiptId: 'late-revision' };
    assert.equal((await call(a, wire.assigned.receipt.path, revised, 409)).code, code);
    await read(a, end.requestId, 409);
    assert.equal(
      (await authorize(b, { ...end, assignmentId: moved.assignmentId }, 200)).decision,
      'REVIEW',
    );
    assert.equal((await account(run)).reserved, 2000n);
    assert.equal((await account(run)).state, 'REVIEW');
    assert.equal((await snapshot(a))[0].catalog.pages, 1);
  });
  test('T03 original station can query its conflict, unrelated work and budget remain available', async () => {
    const { a, b, start, organizationId } = await assignedPreview();
    const alternate = {
      ...profile.intent,
      requestId: 'collide',
      params: { ...profile.intent.params, secUserId: 'other-id' },
    };
    const grant = await authorize(a, alternate);
    const clash = { ...profile.page, items: [{ ...profile.page.items[0], secUserId: 'other-id' }] };
    const denied = { version: 1, code: 'IDENTITY_CONFLICT' };
    assert.deepEqual(await save(a, grant, clash, 409), denied);
    assert.deepEqual(await receipt(a, pageFor(grant, clash).receiptId, 409), denied);
    await receipt(b, pageFor(grant, clash).receiptId, 403);
    assert.equal((await read(a, alternate.requestId)).decision, 'REVIEW');
    await authorize(a, start, 409);
    const nextProfile = await authorize(b, {
      ...profile.intent,
      requestId: 'other',
      params: { ...profile.intent.params, secUserId: 'independent' },
    });
    const item = { ...profile.page.items[0], creatorUid: '555', secUserId: 'independent' };
    assert.equal((await save(b, nextProfile, { ...profile.page, items: [item] })).result, 'ACK');
    assert.equal(
      await db.matrixSourceAlert.count({ where: { accountId: organizationId, blocking: true } }),
      0,
    );
    assert.equal((await account(grant)).reserved, 2000n);
  });

  async function timedOut(a, end) {
    const grant = await authorize(a, end);
    const { orderId, executionId, requestId } = grant;
    await call(a, wire.assigned.receipt.path, {
      ...wire.edge.timeout.request,
      orderId,
      executionId,
      requestId,
    });
    await db.matrixSourceAttempt.update({
      where: { executionId },
      data: { timedOutAt: new Date(Date.now() - 360000) },
    });
    await ledger.verifyMissing(a.organizationId, executionId, {
      localMissing: true,
      cacheMissing: true,
      chargeUnknown: true,
    });
    return {
      grant,
      retry: { ...wire.recovery.request, orderId, previousExecutionId: executionId },
    };
  }
  test('T10 a refused recovery also holds the original timeout, its late page and both reservations', async () => {
    const { a, end } = await started();
    const { grant, retry } = await timedOut(a, end);
    const second = await authorize(a, retry);
    const refusal = { version: 1, code: 'CATALOG_NO_PROGRESS' };
    assert.deepEqual(await save(a, second, more(first.page.items, '100'), 409), refusal);
    assert.deepEqual(await save(a, grant, last.page, 409), refusal);
    for (const execution of [grant, second]) {
      const row = await account(execution);
      assert.equal(row.reserved, 2000n);
      assert.equal(row.state, 'REVIEW');
      assert.equal(row.estimate, null);
      assert.equal((await read(a, execution.requestId)).decision, 'REVIEW');
    }
    assert.notEqual((await authorize(a, retry, 200)).decision, 'GRANTED');
    assert.equal(await attempts(a), 4);
    assert.equal((await snapshot(a))[0].catalog.pages, 1);
  });
  test('T10 an expired batch cannot get a second execution or continue a different catalog', async () => {
    const { a, end, organizationId } = await started();
    const { retry } = await timedOut(a, end);
    await changeBatch(organizationId);
    assert.equal((await authorize(a, retry, 409)).code, 'POLICY_CHANGED');
    await authorize(a, { ...end, requestId: 'new-batch', batchId: again.batchId }, 409);
    assert.equal(await attempts(a), 3);
  });
  test('T04 valid Unicode and int32 boundaries survive postgres. Legacy blank catalog text cannot be reused', async () => {
    const { a, start } = await assignedPreview();
    const run = await authorize(a, start);
    const item = {
      ...known,
      title: '\uFEFF　中文 🧩  \u0085',
      episode: 2147483647,
      durationMs: 2147483647,
    };
    const page = more([item], '00020');
    for (const invalid of [
      { episode: 2147483648 },
      { durationMs: 2147483648 },
      { title: 'x\u0000y' },
      { title: '\uFEFF\u0085' },
    ])
      await save(a, run, more([{ ...item, ...invalid }], '00020'), 400);
    await save(a, run, page);
    assert.deepEqual((await read(a, start.requestId)).items, [item]);
    assert.deepEqual((await snapshot(a))[0].catalog.items, [item]);
    // Restore the shape of a previously accepted page and matching execution hash.
    const old = more([{ ...item, title: '　 ' }], '00020');
    const pageHash = domain('collection/input').digest(old);
    await db.matrixSourceOrder.update({
      where: { id: run.orderId },
      data: { page: old, pageHash },
    });
    await db.matrixSourceAttempt.update({
      where: { executionId: run.executionId },
      data: { pageHash },
    });
    assert.equal((await authorize(a, start, 200)).decision, 'REVIEW');
    assert.equal(await attempts(a), 2);
  });
  test('T02 blank profile never binds an identity. Valid text survives reuse across batches', async () => {
    const { a, b, organizationId } = await assignedPreview();
    const secUserId = 'new-profile';
    const intent = {
      ...profile.intent,
      requestId: 'new-profile',
      params: { ...profile.intent.params, secUserId },
    };
    const run = await authorize(a, intent);
    const page = (displayName) => ({
      ...profile.page,
      items: [{ ...profile.page.items[0], creatorUid: '0085', secUserId, displayName }],
    });
    for (const blank of ['\uFEFF', '\u0085', '\u0085 \uFEFF']) await save(a, run, page(blank), 400);
    assert.equal((await snapshot(a)).length, 1);
    assert.equal((await account(run)).reserved, 2000n);
    const valid = page('\u0085中文 \uFEFF');
    await save(a, run, valid);
    await changeBatch(organizationId);
    const reused = await authorize(b, { ...intent, batchId: again.batchId }, 200);
    assert.equal(reused.decision, 'REUSE');
    assert.deepEqual(reused.items, valid.items);
    assert.equal(await attempts(a), 2);
  });
}
