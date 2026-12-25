import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkDocumentLink, evidenceIdentity } from '../scripts/document-evidence.mjs';

test('document evidence checks exact bytes and explicitly reports unavailable external history', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-doc-evidence-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'artifacts'));
  const file = path.join(root, 'artifacts/history.json');
  fs.writeFileSync(file, '{"result":"historical"}');
  const catalog = { entries: { 'artifacts/history.json': evidenceIdentity(file) } };
  const document = path.join(root, 'README.md');
  assert.equal(
    checkDocumentLink(root, document, 'artifacts/history.json', catalog),
    'external-verified',
  );
  fs.writeFileSync(file, '{"result":"changed"}');
  assert.throws(
    () => checkDocumentLink(root, document, 'artifacts/history.json', catalog),
    /changed/,
  );
  fs.unlinkSync(file);
  assert.equal(
    checkDocumentLink(root, document, 'artifacts/history.json', catalog),
    'external-unavailable',
  );
  assert.throws(
    () => checkDocumentLink(root, document, 'artifacts/typo.json', catalog),
    /registered/,
  );
  assert.throws(() => checkDocumentLink(root, document, 'missing.md', catalog), /missing/);
});

test('registered directory links detect listing drift and malformed records remain errors', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-doc-directory-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const directory = path.join(root, 'artifacts/history');
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(path.join(directory, 'receipt.json'), '{}');
  const catalog = { entries: { 'artifacts/history': evidenceIdentity(directory) } };
  const document = path.join(root, 'README.md');
  assert.equal(
    checkDocumentLink(root, document, 'artifacts/history', catalog),
    'external-verified',
  );
  fs.writeFileSync(path.join(directory, 'additional.json'), '{}');
  assert.throws(() => checkDocumentLink(root, document, 'artifacts/history', catalog), /changed/);
  catalog.entries['artifacts/history'].sha256 = 'invalid';
  assert.throws(
    () => checkDocumentLink(root, document, 'artifacts/history', catalog),
    /registered/,
  );
});

test('monorepo layout resolves cross-domain server docs and server artifacts while rejecting symlink escapes', (t) => {
  const mono = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-monorepo-evidence-'));
  t.after(() => fs.rmSync(mono, { recursive: true, force: true }));
  const desktopDir = path.join(mono, 'desktop');
  const serverDir = path.join(mono, 'server');
  fs.mkdirSync(path.join(desktopDir, 'docs/verification'), { recursive: true });
  fs.mkdirSync(path.join(serverDir, 'docs/verification'), { recursive: true });
  fs.mkdirSync(path.join(serverDir, 'artifacts/qa'), { recursive: true });
  fs.writeFileSync(path.join(serverDir, 'package.json'), '{}');
  fs.writeFileSync(path.join(serverDir, 'docs/verification/report.md'), '# Server Report\n');
  const serverArtifact = path.join(serverDir, 'artifacts/qa/run.log');
  fs.writeFileSync(serverArtifact, 'isolated log');

  const catalog = {
    entries: {
      'server/artifacts/qa/run.log': evidenceIdentity(serverArtifact),
    },
  };
  const desktopDoc = path.join(desktopDir, 'docs/verification/VER-001.md');
  assert.equal(
    checkDocumentLink(
      desktopDir,
      desktopDoc,
      '../../../server/docs/verification/report.md',
      catalog,
      { monorepoRoot: mono },
    ),
    'cross-domain-local',
  );
  assert.equal(
    checkDocumentLink(desktopDir, desktopDoc, '../../../server/artifacts/qa/run.log', catalog, {
      monorepoRoot: mono,
    }),
    'external-verified',
  );
  const report = path.join(serverDir, 'docs/verification/report.md');
  const reportLink = '../../../server/docs/verification/report.md';
  catalog.entries['server/docs/verification/report.md'] = evidenceIdentity(report);
  const checkReport = () =>
    checkDocumentLink(desktopDir, desktopDoc, reportLink, catalog, { monorepoRoot: mono });
  assert.equal(checkReport(), 'external-verified');
  fs.unlinkSync(report);
  assert.equal(checkReport(), 'external-unavailable');
  fs.writeFileSync(report, '# Changed report');
  assert.throws(checkReport, /changed/);
  fs.unlinkSync(serverArtifact);
  assert.equal(
    checkDocumentLink(desktopDir, desktopDoc, '../../../server/artifacts/qa/run.log', catalog, {
      monorepoRoot: mono,
    }),
    'external-unavailable',
  );
  assert.throws(
    () =>
      checkDocumentLink(desktopDir, desktopDoc, '../../../../outside.md', catalog, {
        monorepoRoot: mono,
      }),
    /boundary/,
  );
  assert.throws(
    () =>
      checkDocumentLink(desktopDir, desktopDoc, '../../../server/package.json', catalog, {
        monorepoRoot: mono,
      }),
    /server docs/,
  );

  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'publisher-outside-link-'));
  t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outsideDir, 'secret.md'), 'secret');
  fs.symlinkSync(
    outsideDir,
    path.join(desktopDir, 'docs/escaped'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  assert.throws(
    () =>
      checkDocumentLink(desktopDir, desktopDoc, '../escaped/secret.md', catalog, {
        monorepoRoot: mono,
      }),
    /symlink|boundary/,
  );
});
