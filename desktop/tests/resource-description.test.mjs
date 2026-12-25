import cases from '../contracts/fixtures/resource-description.json' with { type: 'json' };
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanResourceDescription } from '../apps/web/src/domain/resource-description.ts';

test('resource descriptions remove only YouTube URLs while preserving text, punctuation and line breaks', () => {
  for (const [input, expected] of cases)
    assert.equal(cleanResourceDescription(input), expected, input);
});
