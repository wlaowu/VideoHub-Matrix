import test from 'node:test';
import assert from 'node:assert/strict';
import { pathOverlaps, validateManifests, validateQueue } from './check-coordination.mjs';

test('path overlap treats parent and child paths as conflict', () => {
  assert.equal(pathOverlaps('desktop/apps/web', 'desktop/apps/web/src/App.tsx'), true);
  assert.equal(pathOverlaps('server/apps', 'desktop/apps'), false);
});

test('manifest validation rejects active overlapping exclusive paths', () => {
  const errors = validateManifests({
    version: 1,
    tasks: [
      { pm: 'PM-20270102-001', branch: 'task/PM-20270102-001-a', baseSha: 'a'.repeat(40), status: 'active', allowedPaths: ['desktop'], exclusivePaths: ['desktop'] },
      { pm: 'PM-20270102-002', branch: 'task/PM-20270102-002-b', baseSha: 'b'.repeat(40), status: 'active', allowedPaths: ['desktop/apps'], exclusivePaths: ['desktop/apps'] }
    ]
  });
  assert.match(errors.join('\n'), /路径冲突/);
});

test('queue validation requires registered matching branches and dependency order', () => {
  const manifests = { version: 1, tasks: [{ pm: 'PM-20270102-001', branch: 'task/PM-20270102-001-a' }, { pm: 'PM-20270102-002', branch: 'task/PM-20270102-002-b' }] };
  const errors = validateQueue({ version: 1, entries: [
    { order: 2, pm: 'PM-20270102-002', branch: 'task/PM-20270102-002-b', submittedSha: 'b'.repeat(40), dependsOn: ['PM-20270102-001'], status: 'ready' },
    { order: 1, pm: 'PM-20270102-001', branch: 'task/PM-20270102-001-a', submittedSha: 'a'.repeat(40), status: 'ready' }
  ] }, manifests);
  assert.equal(errors.length, 0);
});

test('acceptance manifests may use a detached worktree but must lock candidateSha', () => {
  const errors = validateManifests({
    version: 1,
    tasks: [{
      pm: 'PM-20270102-009',
      kind: 'acceptance',
      ownerSession: 9,
      baseSha: 'a'.repeat(40),
      candidateSha: 'b'.repeat(40),
      branch: null,
      worktree: '/tmp/acceptance',
      allowedPaths: ['docs/08-测试与验收'],
      exclusivePaths: ['docs/08-测试与验收'],
      status: 'acceptance'
    }]
  });
  assert.deepEqual(errors, []);
});
