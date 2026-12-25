import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  automationCommandSchema,
  automationBatchSchema,
} from '../contracts/resource-automation.ts';
import { publicationInputSchema } from '../contracts/publication-copy.ts';

const fixture = JSON.parse(
  fs.readFileSync(
    new URL('../contracts/fixtures/automation-pipeline-v2.json', import.meta.url),
    'utf8',
  ),
);

test('automatic pipeline shared fixture preserves explicit versions and legacy defaults', () => {
  assert.equal(automationCommandSchema.parse(fixture.prepare).pipeline_version, 2);
  assert.equal(automationBatchSchema.parse(fixture.batch).pipeline.version, 2);
  assert.equal(publicationInputSchema.parse(fixture.automaticInput).automation_policy, 1);
  const { pipeline_version, ...legacy } = fixture.prepare;
  assert.equal(automationCommandSchema.parse(legacy).pipeline_version, undefined);
  assert.equal(
    automationCommandSchema.safeParse({ ...legacy, pipeline_version: 4 }).success,
    false,
  );
  assert.equal(
    publicationInputSchema.safeParse({ ...fixture.automaticInput, automation_policy: 2 }).success,
    false,
  );
  assert.equal(
    automationCommandSchema.safeParse({ ...fixture.prepare, forward_url: 'https://example.test' })
      .success,
    false,
  );
});

test('pipeline retries, history and future formats are bounded independently from publication slots', () => {
  const batch = structuredClone(fixture.batch);
  batch.pipeline.retries['synthetic-job'] = 3;
  assert.equal(automationBatchSchema.safeParse(batch).success, false);
  batch.pipeline.retries = {};
  batch.pipeline.version = 4;
  assert.equal(automationBatchSchema.safeParse(batch).success, false);
  batch.pipeline.version = 2;
  batch.pipeline.attempts = Array.from({ length: 1001 }, () => ({
    slot: 'synthetic-slot',
    resource: 'AAAAAAAAAAA',
    job: null,
    code: 'source_unavailable',
    message: '合成阻塞',
  }));
  assert.equal(automationBatchSchema.safeParse(batch).success, false);
});

test('continuous selection is explicitly negotiated while old pipeline fixtures remain valid', () => {
  const continuous = JSON.parse(
    fs.readFileSync(
      new URL('../contracts/fixtures/automation-pipeline-v3.json', import.meta.url),
      'utf8',
    ),
  );
  assert.equal(automationCommandSchema.parse(continuous.prepare).pipeline_version, 3);
  assert.equal(automationBatchSchema.parse(continuous.batch).pipeline.version, 3);
  assert.equal(automationBatchSchema.parse(fixture.batch).pipeline.version, 2);
});

test('continuous retry counters survive long outages without accepting invalid or legacy counts', () => {
  const { batch } = JSON.parse(
    fs.readFileSync(
      new URL('../contracts/fixtures/automation-pipeline-v3.json', import.meta.url),
      'utf8',
    ),
  );
  for (const count of [3, 5, 255]) {
    batch.pipeline.retries['synthetic-job'] = count;
    assert.equal(automationBatchSchema.parse(batch).pipeline.retries['synthetic-job'], count);
  }
  for (const count of [-1, 0.5, 256]) {
    batch.pipeline.retries['synthetic-job'] = count;
    assert.equal(automationBatchSchema.safeParse(batch).success, false);
  }
  batch.pipeline.version = 2;
  batch.pipeline.retries['synthetic-job'] = 3;
  assert.equal(automationBatchSchema.safeParse(batch).success, false);
});
