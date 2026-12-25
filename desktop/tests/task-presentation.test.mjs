import assert from 'node:assert/strict';
import test from 'node:test';
import { taskPublicationConfig, taskTimes } from '../apps/web/src/domain/task-presentation.ts';

test('publish metadata distinguishes a missing theater from a catalog task', () => {
  const old = { theater: 'zh', visibility: 'private', actual_visibility: null, source_url: '' };
  assert.deepEqual(taskPublicationConfig(old, false), {
    theater: null,
    visibility: 'private',
    source: '本地视频',
  });
  assert.equal(
    taskPublicationConfig({ ...old, source_url: 'https://youtu.be/ABCDEFGHIJK' }, false).source,
    '视频链接',
  );
  assert.deepEqual(
    taskPublicationConfig({ ...old, theater: undefined, resource: { theater: 'en' } }, false),
    {
      theater: 'en',
      visibility: 'private',
      source: '手动',
    },
  );
  assert.deepEqual(taskPublicationConfig({ ...old, actual_visibility: 'unlisted' }, true), {
    theater: 'zh',
    visibility: 'unlisted',
    source: '自动批次',
  });
});

test('activity ignores initial drafts and uses only completion evidence for publish time', () => {
  const job = {
    created: 100,
    state: 'draft',
    history: [{ at: 101, state: 'draft', stage: '' }],
    run_started_at: 0,
    stage_started_at: 0,
  };
  assert.deepEqual(taskTimes(job), { created: 100, updated: 0, published: 0, activity: 100 });
  assert.equal(taskTimes({ ...job, created: 0, run_started_at: Infinity }).created, 0);
  assert.equal(taskTimes({ ...job, state: 'paused', stage_started_at: 113 }).updated, 113);
  const history = [
    { at: 142, state: 'error', stage: 'processing' },
    { at: 132, state: 'paused', stage: 'uploading' },
    { at: 155, state: 'done', stage: 'complete' },
    { at: 171, state: 'waiting', stage: 'publishing' },
  ];
  assert.deepEqual(taskTimes({ ...job, state: 'done', history }), {
    created: 100,
    updated: 0,
    published: 155,
    activity: 171,
  });
  assert.equal(taskTimes({ ...job, state: 'done', history: history.slice(0, 2) }).published, 0);
  assert.equal(
    taskTimes({
      ...job,
      state: 'done',
      process: { steps: [{ stage: 'complete', state: 'complete', ended_at: 180 }] },
    }).published,
    180,
  );
});
