import assert from 'node:assert/strict';
import test from 'node:test';
import {
  publicationCommandSchema,
  sourceKeywordPlanSchema,
} from '../contracts/publication-copy.ts';

test('keyword cleanup IPC accepts the bounded server plan and rejects forged content or malformed replies', () => {
  const fingerprint = 'a'.repeat(64);
  const plan = {
    fingerprint,
    original_count: 3,
    original_length: 990,
    upload_length: 32,
    limit: 500,
    kept: ['剧情'],
    removed: [
      { keyword: 'x'.repeat(800), reason: 'limit' },
      { keyword: '剧情', reason: 'duplicate' },
    ],
  };
  assert(sourceKeywordPlanSchema.safeParse(plan).success);
  for (const changed of [
    { ...plan, original_count: 4 },
    { ...plan, upload_length: 501 },
    { ...plan, limit: 501 },
    { ...plan, fingerprint: 'invalid' },
    { ...plan, removed: [{ keyword: 'x', reason: 'unknown' }] },
  ])
    assert.equal(sourceKeywordPlanSchema.safeParse(changed).success, false);
  assert(
    publicationCommandSchema.safeParse({ kind: 'preview_keywords', job: 'synthetic' }).success,
  );
  assert(
    publicationCommandSchema.safeParse({
      kind: 'apply_keywords',
      job: 'synthetic',
      regenerate: false,
      fingerprint,
    }).success,
  );
  assert.equal(
    publicationCommandSchema.safeParse({
      kind: 'apply_keywords',
      job: 'synthetic',
      regenerate: false,
      fingerprint,
      kept: ['forged'],
    }).success,
    false,
  );
  assert(
    publicationCommandSchema.safeParse({ kind: 'apply', job: 'synthetic', regenerate: false })
      .success,
  );
});
