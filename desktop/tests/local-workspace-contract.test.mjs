import test from 'node:test';
import assert from 'node:assert/strict';
import {
  localIdsSchema,
  localImportSchema,
  deleteRequestSchema,
  localVideoCandidateSchema,
} from '../contracts/local-workspace.ts';

test('local workspace commands validate identities, batch size and explicit deletion scope', () => {
  const id = 'a'.repeat(32);
  assert.ok(localImportSchema.safeParse({ ids: [id], channel_id: '', reimport: false }).success);
  assert.equal(
    localImportSchema.safeParse({
      ids: [id],
      channel_id: '',
      reimport: false,
      path: 'C:\\outside.mp4',
    }).success,
    false,
  );
  assert.equal(localIdsSchema.safeParse([id, id]).success, false);
  assert.equal(localIdsSchema.safeParse(['../outside']).success, false);
  assert.equal(localIdsSchema.safeParse([]).success, false);
  assert.equal(
    localIdsSchema.safeParse(
      Array.from({ length: 51 }, (_, index) => index.toString(16).padStart(32, '0')),
    ).success,
    false,
  );
  assert.equal(
    deleteRequestSchema.safeParse({ ids: [id], token: '', cleanup: true }).success,
    false,
  );
  assert.equal(deleteRequestSchema.safeParse({ ids: [id], token: 'approved' }).success, false);
  assert.ok(
    deleteRequestSchema.safeParse({ ids: [id], token: 'approved', cleanup: false }).success,
  );
  assert.equal(localVideoCandidateSchema.safeParse({ id }).success, false);
});
