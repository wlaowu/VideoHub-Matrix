import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { checkDocumentLink, evidenceIdentity } from '../../scripts/document-evidence.mjs';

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

test('central reports and registered server artifacts retain byte and path protections', (t) => {
  const mono = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'matrix-docs-')));
  t.after(() => fs.rmSync(mono, { recursive: true, force: true }));
  const desktopDir = path.join(mono, 'desktop');
  const desktopDoc = path.join(desktopDir, 'README.md');
  const reportKey = 'docs/08-测试与验收/report.md';
  const report = path.join(mono, reportKey);
  const artifactKey = 'server/artifacts/qa/run.log';
  const serverArtifact = path.join(mono, artifactKey);
  fs.mkdirSync(desktopDir);
  fs.mkdirSync(path.dirname(report), { recursive: true });
  fs.mkdirSync(path.dirname(serverArtifact), { recursive: true });
  fs.writeFileSync(path.join(mono, 'server/package.json'), '{}');
  fs.writeFileSync(desktopDoc, '# Desktop');
  fs.writeFileSync(report, '# Server Report\n');
  fs.writeFileSync(serverArtifact, 'isolated log');

  const catalog = { entries: { [artifactKey]: evidenceIdentity(serverArtifact) } };
  const check = (link) => checkDocumentLink(mono, desktopDoc, link, catalog);
  const checkReport = () => check('../' + reportKey);
  assert.equal(checkReport(), 'cross-domain-local');
  assert.equal(check('../' + encodeURI(reportKey)), 'cross-domain-local');
  assert.equal(
    checkDocumentLink(mono, report, '../../desktop/README.md', catalog),
    'cross-domain-local',
  );
  assert.equal(
    checkDocumentLink(mono, report, '../../server/package.json', catalog),
    'cross-domain-local',
  );
  assert.equal(check('../' + artifactKey), 'external-verified');
  catalog.entries[reportKey] = evidenceIdentity(report);
  assert.equal(checkReport(), 'external-verified');
  fs.unlinkSync(report);
  assert.equal(checkReport(), 'external-unavailable');
  fs.writeFileSync(report, '# Changed report');
  assert.throws(checkReport, /changed/);
  fs.unlinkSync(serverArtifact);
  assert.equal(check('../' + artifactKey), 'external-unavailable');
  assert.throws(() => check('../../outside.md'), /boundary/);
  assert.throws(() => check('../server/package.json'), /shared docs/);
  assert.throws(() => check('artifacts/run.log'), /registered/);

  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'matrix-outside-link-'));
  t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(outsideDir, 'secret.md'), 'secret');
  fs.symlinkSync(
    outsideDir,
    path.join(desktopDir, 'escaped'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  assert.throws(() => check('escaped/secret.md'), /symlink|boundary/);
});

test('offline navigation, cross-project guides and historical evidence are checked from either cwd', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'matrix-doc-check-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function write(file, text) {
    const target = path.join(root, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text);
  }
  for (const script of ['check-docs.mjs', 'document-evidence.mjs']) {
    write(
      'scripts/' + script,
      fs.readFileSync(path.resolve(import.meta.dirname, '../../scripts', script)),
    );
  }
  write('README.md', '[文档](docs/README.md)');
  write('AGENTS.md', '[入口](docs/index.html)');
  write('desktop/AGENTS.md', '[工作规范](../docs/规范.md)');
  write('server/AGENTS.md', '[工作规范](../docs/规范.md)');
  write('docs/README.md', '[历史](../artifacts/test.log)');
  write('docs/规范.md', '[客户端](../desktop/AGENTS.md)');
  write('docs/index.html', '<a href="#guide">目录</a><a id="guide" href="规范.md">规范</a>');
  write('artifacts/test.log', 'original');
  const artifact = path.join(root, 'artifacts/test.log');
  const entries = { 'artifacts/test.log': evidenceIdentity(artifact) };
  write('docs/08-测试与验收/evidence/catalog.json', JSON.stringify({ schemaVersion: 1, entries }));
  const run = (cwd) =>
    spawnSync(process.execPath, [path.join(root, 'scripts/check-docs.mjs')], {
      cwd,
      encoding: 'utf8',
    });
  const present = run(root);
  assert.equal(present.status, 0, present.stderr);
  assert.match(present.stdout, /已核验 1 处/);
  fs.unlinkSync(artifact);
  const absent = run(path.join(root, 'desktop'));
  assert.equal(absent.status, 0, absent.stderr);
  assert.match(absent.stdout, /不可用的历史证据共 1 处/);

  fs.unlinkSync(path.join(root, 'docs/规范.md'));
  write('docs/index.html', '<a href="#gone">旧锚点</a><a href="旧版.md">旧页面</a>');
  write('docs/README.md', '[错误](../desktop/missing.md)');
  const broken = run(root);
  assert.equal(broken.status, 1);
  for (const expected of [
    'missing navigation anchor',
    '旧版.md',
    'desktop/missing.md',
    'server/AGENTS.md',
    'desktop/AGENTS.md',
  ]) {
    assert.ok(broken.stderr.replaceAll('\\', '/').includes(expected), broken.stderr);
  }
});
