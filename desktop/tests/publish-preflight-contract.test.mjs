import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  publishPreflightSchema,
  publishPreflightInputSchema,
} from '../contracts/publish-preflight.ts';

test('publish preflight accepts only coherent typed read-only responses', () => {
  assert.equal(publishPreflightSchema.parse({ ready: true, blocker: null }).ready, true);
  for (const target of ['content', 'publish', 'account', 'recovery']) {
    assert.equal(
      publishPreflightSchema.parse({
        ready: false,
        blocker: { code: 'blocked', message: '请检查', target },
      }).ready,
      false,
    );
  }
  for (const reply of [
    { ready: true, blocker: {} },
    { ready: false, blocker: null },
    { ready: true, blocker: null, url: 'https://example.test' },
  ]) {
    assert.equal(publishPreflightSchema.safeParse(reply).success, false);
  }
  assert.equal(
    publishPreflightInputSchema.safeParse({ id: 'a'.repeat(32), sessionScope: 'scope' }).success,
    true,
  );
  assert.equal(
    publishPreflightInputSchema.safeParse({ id: '../other', sessionScope: '' }).success,
    false,
  );
});
