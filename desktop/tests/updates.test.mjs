import test from 'node:test';
import assert from 'node:assert/strict';
import { releaseManifest } from '../scripts/release-manifest.mjs';
import fs from 'node:fs';
import { updateActionSchema } from '../contracts/updates.ts';

test('public update IPC rejects retired development import actions', () => {
  assert.equal(updateActionSchema.safeParse('import_development').success, false);
  for (const action of ['status', 'check', 'automatic', 'download', 'cancel', 'install'])
    assert.equal(updateActionSchema.safeParse(action).success, true);
});

const receipt = {
  status: 'update_signed_candidate',
  identifier: 'publisher.test',
  version: '0.1.2',
  sha256: 'a'.repeat(64),
  updateSignature: 'signed',
  bytes: 100,
  workspaceSchema: 21,
  installer: 'Publisher_0.1.2.exe',
};
const config = {
  product: 'publisher',
  identifier: 'publisher.test',
  endpoint: 'https://43.128.202.6/publisher/desktop/updates/stable/latest.json',
};

test('YouTube desktop has no updater endpoint or key from the legacy release contract', () => {
  const release = JSON.parse(
    fs.readFileSync(new URL('../packaging/release.json', import.meta.url), 'utf8'),
  );
  const tauri = JSON.parse(
    fs.readFileSync(new URL('../crates/desktop-shell/tauri.conf.json', import.meta.url), 'utf8'),
  );
  assert.equal(tauri.plugins?.updater, undefined);
  assert.equal(tauri.identifier, 'io.github.wlaowu.videobuddy-youtube.dev');
  assert.notEqual(tauri.identifier, release.identifier);
});

test('release manifest binds exact signed candidate bytes and schema', () => {
  const value = releaseManifest(receipt, config, '说明', new Date('2026-11-08T00:00:00Z'));
  assert.equal(value.platforms['windows-x86_64'].sha256, receipt.sha256);
  assert.equal(
    value.platforms['windows-x86_64'].url,
    `https://43.128.202.6/publisher/desktop/releases/0.1.2/${receipt.sha256}/Publisher_0.1.2.exe`,
  );
  assert.equal(value.schema_max, 21);
});

test('release manifest rejects unsigned, foreign, oversized and unsafe candidates', () => {
  for (const change of [
    { status: 'old' },
    { identifier: 'other' },
    { updateSignature: '' },
    { bytes: 900 * 1024 * 1024 },
    { installer: '../secret.exe' },
    { version: '0.1.2-beta.1' },
  ])
    assert.throws(() => releaseManifest({ ...receipt, ...change }, config, ''));
});
