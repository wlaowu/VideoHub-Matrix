import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('桌面程序、窗口、开发启动器和本地 Rust 包使用同一产品及版本', () => {
  const config = JSON.parse(read('crates/desktop-shell/tauri.conf.json'));
  const manifest = JSON.parse(read('package.json'));
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(config.identifier, 'app.videohub.matrix');
  assert.equal(config.productName, 'VideoHub Matrix');
  assert.equal(config.app.windows[0].title, config.productName);
  assert.equal(manifest.name, 'videohub-matrix');
  assert.match(manifest.version, /^3\.\d+\.\d+(?:-[\w.-]+)?$/);
  assert.equal(config.version, manifest.version);
  for (const entry of [lock, lock.packages['']]) {
    assert.equal(entry.name, manifest.name);
    assert.equal(entry.version, manifest.version);
  }
  const packages = read('Cargo.lock').replaceAll('\r\n', '\n').split('[[package]]\n');
  for (const name of [manifest.name, manifest.name + '-core', manifest.name + '-daemon']) {
    const entry = packages.find((pkg) => pkg.startsWith(`name = "${name}"\n`));
    assert.ok(entry, name);
    assert.equal(entry.match(/^version = "([^"]+)"/m)?.[1], manifest.version);
  }
});

test('the default shell exposes no business commands or remote permissions', () => {
  const shell = 'crates/desktop-shell/';
  const capability = JSON.parse(read(shell + 'capabilities/main.json'));
  assert.deepEqual(capability.windows, ['main']);
  assert.equal(capability.remote, undefined);
  assert.deepEqual(capability.permissions, []);
  const config = JSON.parse(read(shell + 'tauri.conf.json'));
  assert.equal(config.app.windows[0].decorations, true);
  assert.equal(config.bundle.active, false);
  assert.doesNotMatch(config.app.security.csp, /https:\/\//);
  assert.doesNotMatch(read(shell + 'src/main.rs'), /invoke_handler|PublisherState|start_automatic/);
});

test('desktop startup needs no external media tools, credentials or update service', () => {
  assert.doesNotMatch(read('scripts/desktop.mjs'), /prepareTools|prepareNode/);
  assert.doesNotMatch(read('crates/desktop-shell/Cargo.toml'), /tauri-plugin-updater/);
  assert.doesNotMatch(read('crates/app-core/src/lib.rs'), /mod (?:publisher|updates)\b/);
});

test('the legacy workstation is test-only even in a debug shell', () => {
  const { scripts } = JSON.parse(read('package.json'));
  assert.doesNotMatch(scripts.dev, /daemon|workstation-lab/);
  assert.doesNotMatch(scripts['build:desktop'], /daemon|workstation-lab/);
  assert.equal(scripts['dev:workstation'], undefined);
  assert.match(
    scripts['check:workstation'],
    /test --locked --workspace --features workstation-lab/,
  );
  assert.match(
    read('crates/desktop-shell/src/single_instance.rs'),
    /cfg!\(all\(test, debug_assertions, feature = "workstation-lab"\)\)/,
  );
  assert.match(read('scripts/desktop.mjs'), /await prepareDevelopment\(args\)/);
  assert.match(read('scripts/desktop.mjs'), /args\.push\('--no-watch'\)/);
  const shell = read('crates/desktop-shell/Cargo.toml');
  assert.match(shell, /^videohub-matrix-daemon = \{[^}]+optional = true/m);
  assert.doesNotMatch(shell, /^default\s*=.*workstation-lab/m);
  const main = read('crates/desktop-shell/src/main.rs');
  assert.match(
    main,
    /#\[cfg\(all\(test, debug_assertions, feature = "workstation-lab"\)\)\]\s+mod workstation;/,
  );
});
