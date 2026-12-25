import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {
  safeRelative,
  copyFile,
  digest,
  fileManifest,
  frontendDirectory,
} from '../scripts/package-resources.mjs';
import { root } from '../scripts/environment.mjs';
import { identifier, installerMode } from '../scripts/package-release.mjs';

test('packaged frontend is a relative directory that resolves to the staged files', () => {
  const stage = path.join(root, 'artifacts/packages/发布 空格');
  const relative = frontendDirectory(stage);
  assert(relative.startsWith('./'));
  assert.equal(path.isAbsolute(relative), false);
  assert.throws(() => new URL(relative));
  assert.equal(path.resolve(root, 'crates/desktop-shell', relative), path.join(stage, 'web-dist'));
});

test('YouTube packaging embeds the application protocol and checks the installed channel identity and updater', async () => {
  const source = await fs.readFile(
    new URL('../scripts/package-windows.mjs', import.meta.url),
    'utf8',
  );
  const config = JSON.parse(
    await fs.readFile(new URL('../crates/desktop-shell/tauri.conf.json', import.meta.url), 'utf8'),
  );
  const windowSource = await fs.readFile(
    new URL('../crates/desktop-shell/src/window.rs', import.meta.url),
    'utf8',
  );
  const mainWindow = config.app.windows.find((item) => item.label === 'main');
  assert.ok(mainWindow);
  assert.equal(config.productName, 'VideoHub');
  assert.equal(mainWindow.title, config.productName);
  assert.match(source, /const productName = 'VideoHub'/u);
  assert.equal(mainWindow.width, 480);
  assert.equal(mainWindow.height, 460);
  assert.equal(mainWindow.minWidth, 480);
  assert.equal(mainWindow.minHeight, 460);
  assert.equal(mainWindow.maxWidth, 480);
  assert.equal(mainWindow.maxHeight, 460);
  assert.equal(mainWindow.resizable, false);
  assert.equal(mainWindow.maximizable, false);
  assert.match(
    windowSource,
    /WindowMode::Auth => \(480\.0_f64, 460\.0_f64, 480\.0_f64, 460\.0_f64, true\)/u,
  );
  assert.match(windowSource, /window\.set_resizable\(!fixed\)\?;/u);
  assert.match(windowSource, /window\.set_maximizable\(!fixed\)\?;/u);
  assert.equal(identifier, 'io.github.wlaowu.videobuddy-youtube');
  assert.match(source, /embeddedFrontend\.identifier !== identifier/u);
  assert.equal(config.identifier, 'io.github.wlaowu.videobuddy-youtube.dev');
  assert.equal(config.plugins?.updater, undefined);
  assert.match(source, /features = 'custom-protocol,qa-installation'/u);
  assert.match(source, /'build',\s*'--features',\s*features/u);
  assert.match(source, /createUpdaterArtifacts: false/u);
  assert.match(source, /embeddedFrontend\.updateEnabled !== Boolean\(release\)/u);
  assert.match(source, /\.\.\.release\?\.buildEnv/u);
  assert.match(source, /'--locked'/u);
  assert.match(source, /workspaceSchema,/u);
  assert.match(source, /frontendDist: frontendDirectory\(stage\)/u);
  assert.match(source, /'--verify-frontend'/u);
  assert.match(source, /embeddedFrontend.files !== frontend.length/u);
});

test('packaged input paths reject traversal, absolute and drive-relative names', () => {
  for (const name of [
    '../private.json',
    '/private.json',
    'C:private.json',
    'a\\b',
    'a//b',
    './file',
  ])
    assert.throws(() => safeRelative(name));
  assert.equal(safeRelative('vendor/bin/tool.exe'), 'vendor/bin/tool.exe');
});

test('tampered tool is never staged; valid payload is hashed and not overwritten', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'publisher-package-'));
  try {
    const source = path.join(root, 'tool.exe');
    const output = path.join(root, 'package/tool.exe');
    await fs.writeFile(source, 'original');
    await assert.rejects(copyFile(source, output, digest(Buffer.from('other'))));
    await assert.rejects(fs.access(output));
    await copyFile(source, output, digest(Buffer.from('original')));
    await assert.rejects(copyFile(source, output));
    assert.deepEqual(await fileManifest(path.dirname(output)), [
      { path: 'tool.exe', bytes: 8, sha256: digest(Buffer.from('original')) },
    ]);
  } finally {
    assert.equal(path.dirname(root), path.resolve(os.tmpdir()));
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('installer preserves application data and has no process termination call', async () => {
  const template = await fs.readFile(
    new URL('../packaging/nsis/installer.nsi', import.meta.url),
    'utf8',
  );
  const hook = await fs.readFile(
    new URL('../packaging/nsis/publisher.nsh', import.meta.url),
    'utf8',
  );
  assert.match(template, /Uninstall\\\$\{BUNDLEID\}/u);
  assert.match(template, /\$LOCALAPPDATA\\Programs\\\$\{BUNDLEID\}/u);
  assert.doesNotMatch(
    template,
    /!insertmacro CheckIfAppIsRunning|RmDir \/r "\$(?:APPDATA|LOCALAPPDATA)|DeleteAppDataCheckbox/u,
  );
  for (const macro of ['PREINSTALL', 'PREUNINSTALL']) {
    const body = hook.split(`!macro NSIS_HOOK_${macro}`)[1].split('!macroend')[0];
    assert.match(body, /Desktop\.Instance\.v1/u);
    assert.match(body, /LocalAI\.Instance\.v1/u);
  }
});

test('maintenance uses the installed version, an exclusive cover-first choice, and a shared downgrade check', async () => {
  const template = (
    await fs.readFile(new URL('../packaging/nsis/installer.nsi', import.meta.url), 'utf8')
  ).replaceAll('\r\n', '\n');
  const page = template.split('Function PageReinstall\n')[1].split('FunctionEnd')[0];
  const decision = template.split('Function PageLeaveReinstall\n')[1].split('FunctionEnd')[0];
  assert.match(template, /ReadRegStr \$InstalledVersion SHCTX "\$\{UNINSTKEY\}" "DisplayVersion"/u);
  assert.match(
    template,
    /LangString maintenanceVersionChange \$\{LANG_SIMPCHINESE\} "当前版本 \$InstalledVersion[^\n]*目标版本 \$\{VERSION\}/u,
  );
  assert.match(
    page,
    /\$\{If\} \$PassiveMode = 1\s+Abort\s+\$\{EndIf\}\s+Call ReadInstalledVersion/u,
  );
  assert.match(
    page,
    /\$\{NSD_CreateFirstRadioButton\}[\s\S]+\$\{NSD_CreateAdditionalRadioButton\}/u,
  );
  assert.match(page, /\$\{NSD_Uncheck\} \$MaintenanceSecond\s+\$\{NSD_Check\} \$MaintenanceFirst/u);
  assert.match(
    decision,
    /\$\{NSD_GetState\} \$MaintenanceSecond \$0\s+\$\{If\} \$MaintenanceOrder >= 0\s+\$\{If\} \$0 != \$\{BST_CHECKED\}\s+Goto reinst_done/u,
  );
  assert.match(
    template,
    /Call ReadInstalledVersion\s+; If downgrading\s+\$\{If\} \$MaintenanceOrder < 0/u,
  );
  assert.doesNotMatch(page, /olderOrUnknownVersionInstalled|dontUninstall/u);
});

test('daily releases isolate compressed files and default to the WebView bootstrapper', async () => {
  const template = await fs.readFile(
    new URL('../packaging/nsis/installer.nsi', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(template, /SetCompressor\s+\/SOLID/iu);
  assert.match(template, /SetCompressor\s+"\{\{compression\}\}"/u);
  assert.equal(installerMode(['--release']), 'online');
  assert.equal(installerMode(['--release', '--offline']), 'offline');
  assert.equal(installerMode(['--release', '--updater-only']), 'online');
  assert.equal(installerMode([]), 'offline');
  assert.equal(installerMode(['--qa', '--online']), 'online');
});
