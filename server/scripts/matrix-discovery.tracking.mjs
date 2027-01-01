// Disposable root app, two paired stations. Run --discovery --tracking independently of scope18.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { station, wire } from './matrix-collection.fixture.mjs';
const { organizationId } = station;
const platform = 'douyin';
const v = { version: 1 };
const interval = 60 * 86400000;

export async function verifyTracking(ctx) {
  const { db, profile, call, web, grant, send, save, body, issue, a, b, change, restart } = ctx;
  const batch = (batchId) =>
    db.matrixSourcePolicy.update({ where: { organizationId }, data: { batchId } });
  const uid = '001900000000000000000019';
  const secUserId = 'tracking_19';
  const tracking = async () => (await web('creators?query=' + uid)).items[0].control.tracking;
  const claim = (creatorUid, manual) => ({ ...wire.creators.claim.request, creatorUid, manual });
  const count = () => db.matrixSourceAttempt.count({ where: { organizationId } });
  const pausedUid = '001900000000000000000020';
  await profile(pausedUid, 'tracking_20', '暂停测试', 'tracking20');
  const next = { ...v, kind: 'CREATOR', requestId: randomUUID() };
  const auto = await call('creators/next', next);
  assert.deepEqual(await call('creators/next', next), auto);
  assert.equal(auto.assignment.creatorUid, pausedUid);
  await db.matrixSourceCreator.update({
    where: {
      organizationId_platform_creatorUid: { organizationId, platform, creatorUid: pausedUid },
    },
    data: { trackingPaused: true },
  });
  assert.equal(
    (await call('creators/next', next)).state,
    'EMPTY',
    'paused reservation must not requeue',
  );
  assert.equal(
    (await call('creators/claim', claim(pausedUid, false), 409)).code,
    'SCREENING_REQUIRED',
  );
  assert.equal(await count(), 1, 'paused automatic replay created no additional attempt');
  assert.equal(
    (
      await call('creators/release', {
        ...v,
        assignments: [{ creatorUid: pausedUid, assignmentId: auto.assignment.assignmentId }],
      })
    ).results[0].state,
    'RELEASED',
  );
  assert.equal((await call('creators/next', { ...next, requestId: randomUUID() })).state, 'EMPTY');
  assert.equal(
    (await call('creators/claim', claim(pausedUid, false), 409)).code,
    'SCREENING_REQUIRED',
  );
  const manual = await call('creators/claim', claim(pausedUid, true));
  assert.equal(manual.result, 'OWNED_HERE');
  const pausedQuery = () => ({
    ...wire.catalog.first.intent,
    requestId: randomUUID(),
    assignmentId: manual.assignment.assignmentId,
    params: { platform, creatorUid: pausedUid, secUserId: 'tracking_20' },
  });
  await grant({ ...pausedQuery(), assignmentId: auto.assignment.assignmentId }, 409);
  await call('creators/next', next, 409);
  await grant(pausedQuery(), 409, b);
  const pending = await grant(pausedQuery());
  const moved = await change('transfer', {
    workstationId: a.workstationId,
    targetWorkstationId: b.workstationId,
    assignmentId: manual.assignment.assignmentId,
  });
  await send(pending, 409);
  assert.equal(
    (await web('creators?query=' + pausedUid)).items[0].control.tracking.currentRunId,
    null,
    'transferred READY execution is stale',
  );
  await grant(pausedQuery(), 409);
  const fresh = await issue({ ...pausedQuery(), assignmentId: moved.assignmentId }, b);
  assert.equal(fresh.orderId, pending.orderId);
  await save(body(fresh, [{ workId: '9020' }]), 200, b);
  const paused = (await web('creators?query=' + pausedUid)).items[0];
  assert.equal(paused.control.trackingPaused, true);
  assert.equal(paused.catalog.total, 1);
  console.log('PASS 暂停后新旧自动领取均不可用，退回转派阻断旧分配，手动仍受原单核验');

  await profile(uid, secUserId, '持续跟踪测试', 'tracking19');
  const ticket = { ...next, requestId: randomUUID() };
  const assigned = await call('creators/next', ticket);
  assert.equal(assigned.assignment.creatorUid, uid);
  const {
    assignment: { assignmentId },
  } = await call('creators/claim', claim(uid, true));
  assert.equal(assignmentId, assigned.assignment.assignmentId);
  await web('moderation', { ...v, uid, revision: 0, action: 'PASS' });
  const q = (batchId, cursor = '0') => ({
    ...wire.catalog.first.intent,
    requestId: randomUUID(),
    batchId,
    assignmentId,
    params: { platform, creatorUid: uid, secUserId },
    position: { cursor },
  });
  const firstBatch = 'tracking-success';
  await batch(firstBatch);
  const before = await count();
  await grant({ ...q(firstBatch), endpoint: 'mock.download' }, 400);
  await grant({ ...q(firstBatch), params: { ...q(firstBatch).params, download: true } }, 400);
  assert.equal(await count(), before);
  const concurrent = () =>
    ctx.request('/api/account/v1/collection/authorize', q(firstBatch), {
      authorization: 'Bearer ' + a.accessToken,
    });
  const replies = await Promise.all([concurrent(), concurrent()]);
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 201]);
  const successAttempt = replies.find((r) => r.status === 201).data;
  const duplicate = replies.find((r) => r.status === 200).data;
  assert.equal(duplicate.decision, 'WAIT');
  assert.equal(duplicate.orderId, successAttempt.orderId);
  assert.equal(await count(), before + 1);
  assert.equal((await call('creators/next', ticket)).state, 'EMPTY', 'READY is outstanding');
  await send(successAttempt);
  assert.equal((await call('creators/next', ticket)).state, 'EMPTY', 'IN_FLIGHT is outstanding');
  const running = await tracking();
  assert.ok(running, 'creator control must expose tracking');
  assert.equal(typeof running.lastAttemptAt, 'number');
  assert.equal(running.lastSuccessfulCheckAt, null);
  assert.equal(running.nextCheckAt, null);
  assert.equal(running.currentRunId, successAttempt.executionId);
  const directory = async (s) =>
    (await call('creators/directory?query=' + uid, undefined, 200, s)).items[0];
  assert.deepEqual((await directory(a)).control.tracking, running);
  assert.equal(
    (await directory(b)).control.tracking,
    undefined,
    'other station must not see execution details',
  );
  const forms = [
    'STANDALONE',
    'COLLECTION_ITEM',
    'PLATFORM_SERIES',
    'SERIES_EPISODE',
    'CLIP',
    'EXPLAINER',
    'UNKNOWN',
    'REVIEW_REQUIRED',
  ];
  const works = forms.map((contentForm, index) => ({
    workId: index === 0 ? '9019' : '0019' + index,
    title: null,
    episode: null,
    publishedAt: null,
    durationMs: null,
    mixId: null,
    workType: contentForm,
    contentForm,
    classificationStatus: 'OBSERVED',
    classificationRevision: 2,
    classificationReason: '目录分类依据 ' + index,
  }));
  works[0].classificationHistory = [
    {
      contentForm: 'UNKNOWN',
      classificationStatus: 'MANUAL',
      classificationRevision: 1,
      classificationReason: '人工核对前一版',
    },
  ];
  const received = body(successAttempt, works, { cursor: '091' });
  await save(body(successAttempt, [{ ...works[0], contentForm: 'DOWNLOADED' }]), 400);
  const ack = await save(received);
  assert.deepEqual(await save(received), ack);
  const preserved = await web('works?uid=' + uid);
  assert.deepEqual(
    preserved.items,
    works,
    'all classification facts and original order must survive',
  );
  assert.equal((await tracking()).lastSuccessfulCheckAt, null);
  const last = await issue(q(firstBatch, '091'));
  const done = body(last, [{ workId: '9019', workType: 'VIDEO' }]);
  await save(done);
  await restart();
  assert.deepEqual((await web('works?uid=' + uid)).items, works);
  assert.deepEqual((await call('collection/requests/' + successAttempt.requestId)).items, works);
  assert.equal(await db.matrixAssignment.count({ where: { organizationId, releasedAt: null } }), 2);
  assert.equal(await count(), before + 2);
  assert.deepEqual(await call('creators/next', ticket), assigned);
  const complete = await tracking();
  assert.equal(complete.currentRunId, null);
  assert.equal(complete.failureReason, null);
  assert.equal(typeof complete.lastSuccessfulCheckAt, 'number');
  assert.equal(complete.nextCheckAt, complete.lastSuccessfulCheckAt + interval);
  await save(done);
  assert.deepEqual(await tracking(), complete);
  console.log(
    'PASS 同页并发只授权一次，目录保留八类作品和人工修正历史，重启、重报不追加任务或刷新时间',
  );

  await batch('manual');
  const manualCheck = await issue(q('manual'));
  await save(body(manualCheck, []));
  const success = await tracking();
  assert.ok(success.lastSuccessfulCheckAt > complete.lastSuccessfulCheckAt);
  assert.equal(success.nextCheckAt, success.lastSuccessfulCheckAt + interval);
  const unchanged = async () => {
    const current = await tracking();
    assert.ok(current.lastAttemptAt > success.lastAttemptAt);
    assert.equal(current.lastSuccessfulCheckAt, success.lastSuccessfulCheckAt);
    assert.equal(current.nextCheckAt, success.nextCheckAt);
    return current;
  };
  await batch('gap');
  const gap = await issue(q('gap'));
  await unchanged();
  const cursor = { cursor: '090' };
  await save(body(gap, [], cursor));
  await db.matrixSourceAttempt.update({
    where: { executionId: gap.executionId },
    data: { timedOutAt: new Date(Date.now() - 5500) },
  });
  const r = await call('collection/requests/' + gap.requestId);
  assert.equal(r.decision, 'RECOVERY_ELIGIBLE');
  const retry = await issue({
    ...v,
    requestId: randomUUID(),
    orderId: r.orderId,
    previousExecutionId: r.previousExecutionId,
    recoveryCheck: r.recoveryCheck,
    reason: r.reason,
    proof: {
      ended: true,
      localMissing: true,
      pendingMissing: true,
      cacheMissing: true,
      chargeUnknown: true,
    },
  });
  assert.equal((await save(body(retry, [], cursor))).gap, true);
  assert.equal((await unchanged()).hasGap, true);
  await save(body(await issue(q('gap', cursor.cursor)), [{ workId: '9019' }]));
  assert.equal((await unchanged()).hasGap, true);
  await batch('failure');
  const failedAttempt = await issue(q('failure'));
  const failure = await save(body(failedAttempt, [{ title: '无身份' }]));
  assert.equal(failure.reason, 'ALL_IDENTITIES_INVALID');
  const failed = await unchanged();
  assert.equal(failed.failureReason, 'ALL_IDENTITIES_INVALID');
  assert.equal(failed.currentRunId, null);
  console.log('PASS 手动完整成功重算 60 天，未决、空页缺口、末页未补齐和全页异常都不推进成功时间');
}
