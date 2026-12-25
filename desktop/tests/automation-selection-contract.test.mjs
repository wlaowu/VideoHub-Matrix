import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { automationCommandSchema } from '../contracts/resource-automation.ts';
import { automationBatchSchema } from '../contracts/resource-automation.ts';

test('selection settings accept global duration bounds and complete channel overrides', () => {
  const command = {
    kind: 'save',
    config: {
      selection_defaults: {
        hot_percent: 75,
        min_duration_seconds: 1800,
        max_duration_seconds: 7200,
      },
      channels: [
        {
          account_id: 'account',
          channel_id: 'channel',
          target: 10,
          genre: null,
          visibility: 'private',
          audience: 'general',
          selection_override: {
            hot_percent: 0,
            min_duration_seconds: null,
            max_duration_seconds: 3600,
          },
        },
      ],
    },
  };
  const parsed = automationCommandSchema.parse(command);
  assert.equal(parsed.config.selection_defaults.hot_percent, 75);
  assert.equal(parsed.config.channels[0].selection_override.hot_percent, 0);
  assert.equal(parsed.config.channels[0].selection_override.min_duration_seconds, null);
  assert.equal(
    automationCommandSchema.safeParse({ kind: 'save', config: { channels: [] } }).success,
    true,
  );
});

test('selection configuration rejects invalid percentages and non-minute or reversed bounds', () => {
  const policy = { hot_percent: 60, min_duration_seconds: null, max_duration_seconds: null };
  for (const patch of [
    { hot_percent: -1 },
    { hot_percent: 101 },
    { hot_percent: 0.5 },
    { min_duration_seconds: 0 },
    { min_duration_seconds: 61 },
    { max_duration_seconds: 86460 },
    { min_duration_seconds: 7200, max_duration_seconds: 1800 },
    { version: 2 },
  ]) {
    assert.equal(
      automationCommandSchema.safeParse({
        kind: 'save',
        config: { selection_defaults: { ...policy, ...patch }, channels: [] },
      }).success,
      false,
    );
  }
});

test('selection v1 shared fixture freezes the policy and rejects forged evidence', () => {
  const fixture = JSON.parse(
    fs.readFileSync(
      new URL('../contracts/fixtures/automation-selection-v1.json', import.meta.url),
      'utf8',
    ),
  );
  assert.equal(
    automationCommandSchema.parse(fixture.configured).config.selection_defaults.hot_percent,
    70,
  );
  const batch = automationBatchSchema.parse(fixture.batch);
  assert.equal(batch.members[0].selection.policy.max_duration_seconds, 7200);
  for (const patch of [
    { version: 2 },
    { phase: 100 },
    { duration_seconds: null },
    { duration_seconds: 7201 },
  ]) {
    const wrong = structuredClone(fixture.batch);
    Object.assign(wrong.members[0].selection, patch);
    assert.equal(automationBatchSchema.safeParse(wrong).success, false);
  }
});
