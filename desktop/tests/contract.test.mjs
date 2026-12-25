import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { settingsSchema } from '../contracts/settings.ts';

test('settings contract matches shared valid and invalid fixtures', () => {
  const cases = JSON.parse(
    fs.readFileSync(new URL('./fixtures/settings.json', import.meta.url), 'utf8'),
  );
  for (const example of cases)
    assert.equal(settingsSchema.safeParse(example.value).success, example.valid);
});
