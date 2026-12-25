import test from 'node:test';
import assert from 'node:assert/strict';
import { automationBatchProgress } from '../apps/web/src/domain/automation-member.ts';

const oldError = 'AI 服务检测未通过：所选模型不可用或未声明对应能力。';
function fixture(returnState = 'paused') {
  const member = {
    id: 'selected',
    job_id: 'original-job',
    state: 'pending',
    message: '已加入手动重试，将从原检查点继续。',
    target: { account_id: 'account', channel_id: 'channel' },
  };
  return {
    batch: {
      state: 'running',
      message: '已安排1条任务手动重试。',
      members: [member],
      manual_retry: { members: [member.id], return_state: returnState },
    },
    job: { id: 'original-job', state: 'error', message: oldError },
  };
}

test('accepted manual retry masks only the previous failure while waiting to execute', () => {
  for (const returnState of ['paused', 'ended', 'running']) {
    const { batch, job } = fixture(returnState);
    const progress = automationBatchProgress(batch, [job], true);
    assert.equal(progress.members[0].state, 'pending');
    assert.equal(progress.members[0].retryPending, true);
    assert.equal(progress.members[0].message, batch.members[0].message);
    assert.equal(progress.counts.pending, 1);
    assert.equal(progress.counts.attention, 0);
    assert.equal(job.message, oldError);
    assert.equal(
      automationBatchProgress(structuredClone(batch), [job], false).members[0].state,
      'pending',
    );
  }
});

test('real queue, execution and completion supersede the waiting retry overlay', () => {
  const { batch, job } = fixture();
  for (const [state, expected] of [
    ['queued', 'queued'],
    ['running', 'running'],
    ['waiting', 'running'],
    ['done', 'done'],
  ]) {
    const current = { ...job, state, message: `当前${state}` };
    const progress = automationBatchProgress(batch, [current], true);
    assert.equal(progress.members[0].state, expected);
    assert.equal(progress.members[0].retryPending, false);
    assert.equal(progress.members[0].message, current.message);
  }
});

test('a new settled failure displays its own reason even while other retries remain', () => {
  const { batch, job } = fixture();
  batch.members[0].state = 'attention';
  const current = { ...job, message: '本次网络连接中断。' };
  const progress = automationBatchProgress(batch, [current], true);
  assert.equal(progress.members[0].state, 'attention');
  assert.equal(progress.members[0].retryPending, false);
  assert.equal(progress.members[0].message, current.message);
});

test('unselected failures, completed members and deleted tasks retain their own states', () => {
  const { batch, job } = fixture();
  batch.members.push(
    { ...batch.members[0], id: 'unselected', job_id: 'other', state: 'attention' },
    { ...batch.members[0], id: 'done', job_id: 'completed', state: 'done' },
    {
      ...batch.members[0],
      id: 'deleted',
      job_id: 'deleted-job',
      state: 'attention',
      message: '任务已删除，原发布记录保留',
    },
  );
  const progress = automationBatchProgress(batch, [job, { ...job, id: 'other' }], true);
  assert.equal(progress.members[1].message, oldError);
  assert.equal(progress.members[1].state, 'attention');
  assert.equal(progress.members[2].state, 'done');
  assert.equal(progress.members[3].message, '任务已删除，原发布记录保留');
  assert.equal(progress.members[3].retryPending, false);
});
