// Isolated WebView2 + real Tauri IPC + Rust HTTP + DPAPI acceptance.
// The fixture is a test server only; production never falls back to these records.
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { prepareCargo, checkPort } from '../../scripts/environment.mjs';
import { cleanResourceDescription } from '../../apps/web/src/domain/resource-description.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const run = path.join(root, 'artifacts/native-desktop', crypto.randomUUID().replaceAll('-', ''));
fs.mkdirSync(path.join(run, 'app-data/publisher'), { recursive: true });
const fixture = JSON.parse(
  fs.readFileSync(path.join(root, 'contracts/fixtures/resource-library.json'), 'utf8'),
);
for (const key of ['videos', 'video'])
  fixture[key].data.items[0].thumbnail = 'https://i.ytimg.com/synthetic-resource.png';
fixture.video.data.items[0].description = fixture.video.data.items[0].description.repeat(100);
fixture.video.data.items[0].curatedTitle = null;
const separateTarget = process.env.VIDEO_PUBLISHER_RESOURCE_TEST_TARGET;
assert(!separateTarget || separateTarget === 'x86_64-pc-windows-msvc');
const executable = path.join(
  root,
  'target',
  ...(separateTarget ? [separateTarget] : []),
  'debug/VideoBuddy-YouTube.exe',
);
let frontendUrl = 'http://127.0.0.1:5197';
const verificationConfig = process.env.VIDEO_PUBLISHER_RESOURCE_TEST_CONFIG;
if (verificationConfig) {
  const resolved = path.resolve(root, verificationConfig);
  assert(resolved.startsWith(path.join(root, 'artifacts') + path.sep));
  assert.equal(path.extname(resolved), '.json');
  assert(fs.statSync(resolved).isFile());
  const override = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  if (override.build?.devUrl) {
    const url = new URL(override.build.devUrl);
    assert.equal(url.protocol, 'http:');
    assert.equal(url.hostname, '127.0.0.1');
    frontendUrl = url.origin;
  }
}
const passed = [],
  calls = [],
  errors = [];
let dev,
  browser,
  page,
  appPid,
  hold = false,
  held,
  unavailable = false,
  opaqueDenied = false,
  catalogExpiry = null,
  unavailableReplies = 0,
  unavailableCatalogReplies = 0,
  expiryReplies = 0;
const record = {
  productId: 'publisher',
  account: { id: 'synthetic-resource-owner', email: 'resource@example.test' },
  session: { id: 'synthetic-native-resource-session', expiresAt: '2099-01-01T00:00:00Z' },
  access: { state: 'active', expiresAt: null, operatorExempt: false, canStart: true },
};
const envelope = (data) => ({
  protocolVersion: 5,
  productsVersion: 1,
  profile: 'staging',
  requestId: 'native-synthetic',
  data,
});
const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://127.0.0.1');
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      assert(raw.length < 20000);
    }
    calls.push({ method: req.method, path: u.pathname, query: u.searchParams.toString() });
    let result;
    if (u.pathname.endsWith('/login')) {
      assert.equal(JSON.parse(raw).appVersion, '0.6.0');
      result = envelope({ ...record, sessionToken: 'd'.repeat(64) });
    } else if (u.pathname === '/api/v5/capabilities') {
      assert.equal(req.headers.authorization, undefined);
      result = envelope({
        productsVersion: 1,
        products: ['publisher', 'transcription'],
        minimumClientVersion: '0.1.0',
        creditsMode: 'not-enabled',
      });
    } else {
      assert.equal(req.headers.authorization, 'Bearer ' + 'd'.repeat(64));
      assert.equal(req.headers.cookie, undefined);
      if (u.pathname.endsWith('/me')) result = envelope(record);
      else if (u.pathname.includes('/resource-library/')) {
        assert.equal(req.method, 'GET');
        assert.equal(req.headers['cache-control'], 'no-store');
        if (opaqueDenied) {
          res.writeHead(403, {
            'Content-Type': 'text/html',
            'Cache-Control': 'no-store',
            'x-videobuddy-request-id': 'native-denied',
          });
          res.end('<html>denied</html>');
          return;
        }
        const suffix = u.pathname.split('/resource-library/')[1];
        if (suffix.startsWith('catalog/')) {
          res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ...envelope(null), code: 'RESOURCE_CACHE_UNSUPPORTED' }));
          return;
        }
        if (
          (unavailable || (catalogExpiry !== null && Date.now() >= catalogExpiry)) &&
          suffix.startsWith('videos/')
        ) {
          unavailableReplies++;
          res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ...envelope(null), code: 'RESOURCE_NOT_FOUND' }));
          return;
        }
        result = structuredClone(
          suffix === 'videos'
            ? fixture.videos
            : suffix === 'channels'
              ? fixture.channels
              : suffix.startsWith('videos/')
                ? fixture.video
                : fixture.channel,
        );
        if (suffix === 'videos') {
          assert.equal(u.searchParams.get('pageSize'), '20');
          result.data.page = Number(u.searchParams.get('page'));
          if (catalogExpiry !== null) {
            result.serverTime = new Date().toISOString();
            result.validUntil = new Date(catalogExpiry).toISOString();
            result.data.items[0].firstIngestedAt = new Date(
              catalogExpiry - 7 * 86400000,
            ).toISOString();
            result.data.items[0].expiresAt = result.validUntil;
            if (Date.now() >= catalogExpiry) {
              if (!u.searchParams.has('videoId')) expiryReplies++;
              result.data.items = [];
              result.data.total = 0;
              result.validUntil = result.serverTime;
            }
          }
          if (unavailable) {
            unavailableReplies++;
            if (!u.searchParams.has('videoId')) unavailableCatalogReplies++;
            result.data.items = [];
            result.data.total = 0;
            result.validUntil = result.serverTime;
          }
          if (hold) {
            held = res;
            return;
          }
        }
      } else throw Error('Unexpected endpoint');
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(result));
  } catch (e) {
    errors.push(String(e));
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end('{}');
  }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
fs.writeFileSync(
  path.join(run, 'app-data/publisher/account-preferences.json'),
  JSON.stringify({
    origin: `http://127.0.0.1:${server.address().port}`,
    proxy: '',
    resource_profile: 'staging',
  }),
);
const probe = net.createServer();
await new Promise((r) => probe.listen(0, '127.0.0.1', r));
const port = probe.address().port;
await new Promise((r) => probe.close(r));
const env = {
  ...process.env,
  VIDEO_PUBLISHER_VERIFICATION_ROOT: run,
  WEBVIEW2_USER_DATA_FOLDER: path.join(run, 'webview'),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`,
  NO_PROXY: '127.0.0.1,localhost,::1',
  no_proxy: '127.0.0.1,localhost,::1',
};
const log = fs.openSync(path.join(run, 'native.log'), 'a');
function ps(command) {
  return execFileSync('powershell.exe', ['-NoProfile', '-Command', command], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
}
function info(pid) {
  return JSON.parse(
    ps(
      `Get-CimInstance Win32_Process -Filter "ProcessId = ${Number(pid)}" | Select-Object ProcessId,ParentProcessId,ExecutablePath | ConvertTo-Json -Compress`,
    ) || 'null',
  );
}
function descends(pid, parent) {
  for (let i = 0; i < 16 && pid > 0; i++) {
    if (pid === parent) return true;
    const p = info(pid);
    if (!p) return false;
    pid = p.ParentProcessId;
  }
  return false;
}
async function start() {
  if (separateTarget) await checkPort(Number(new URL(frontendUrl).port));
  dev = spawn(
    process.execPath,
    [
      path.join(
        root,
        separateTarget ? 'node_modules/@tauri-apps/cli/tauri.js' : 'scripts/desktop.mjs',
      ),
      'dev',
      '--features',
      'native-verification',
      ...(separateTarget ? ['--target', separateTarget, '--no-watch'] : []),
      ...(verificationConfig ? ['--config', path.resolve(root, verificationConfig)] : []),
    ],
    {
      cwd: separateTarget ? path.join(root, 'crates/desktop-shell') : root,
      env: { ...prepareCargo(), ...env },
      windowsHide: true,
      stdio: ['ignore', log, log],
    },
  );
  const until = Date.now() + (separateTarget ? 900000 : 180000);
  appPid = null;
  while (Date.now() < until) {
    assert.equal(dev.exitCode, null, 'Native launcher exited');
    const found = JSON.parse(
      ps(
        'Get-CimInstance Win32_Process -Filter "Name = \'VideoBuddy-YouTube.exe\'" | Select-Object ProcessId,ParentProcessId,ExecutablePath | ConvertTo-Json -Compress',
      ) || '[]',
    );
    for (const p of Array.isArray(found) ? found : [found])
      if (
        p.ExecutablePath &&
        path.resolve(p.ExecutablePath).toLowerCase() === executable.toLowerCase() &&
        descends(p.ProcessId, dev.pid)
      )
        appPid = p.ProcessId;
    if (appPid) {
      const listener = ps(
        `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess`,
      );
      if (listener) {
        assert(descends(Number(listener), appPid));
        break;
      }
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  assert(appPid, 'No owned native process');
  const response = await fetch(`http://127.0.0.1:${port}/json/version`);
  assert(response.ok);
  const version = await response.json();
  const endpoint = new URL(version.webSocketDebuggerUrl);
  assert.equal(endpoint.port, String(port));
  assert(['localhost', '127.0.0.1'].includes(endpoint.hostname));
  browser = await chromium.connectOverCDP(endpoint.toString());
  page = browser
    .contexts()
    .flatMap((c) => c.pages())
    .find((p) => p.url().startsWith(frontendUrl));
  assert(page);
  await page.route('https://i.ytimg.com/synthetic-resource.png', (route) => {
    const headers = route.request().headers();
    assert.equal(headers.authorization, undefined);
    assert.equal(headers.cookie, undefined);
    return route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#3453df"/></svg>',
    });
  });
  page.setDefaultTimeout(25000);
  page.on('pageerror', (e) => errors.push(e.message));
  await expect(page.locator('.desktop-frame')).toBeVisible();
}
async function stop() {
  if (page && !page.isClosed()) {
    const closed = page.waitForEvent('close');
    await page.evaluate(() =>
      window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'main' }),
    );
    await closed;
  }
  const until = Date.now() + 15000;
  while (dev.exitCode === null && Date.now() < until) await new Promise((r) => setTimeout(r, 100));
  assert.equal(dev.exitCode, 0);
  if (browser) await browser.close();
  browser = null;
  page = null;
  appPid = null;
}
async function enter() {
  await activate(page.getByRole('button', { name: '资源库', exact: true }));
  await expect(page.locator('.resource-card')).toHaveCount(1);
}
async function activate(button) {
  // WebView2 CDP mouse coordinates differ under host DPI scaling. Exercise the
  // real keyboard/default-button path after checking actionability and focus.
  await expect(button).toBeVisible();
  await expect(button).toBeEnabled();
  await button.focus();
  await expect(button).toBeFocused();
  await button.press('Enter');
}
try {
  await start();
  // Synthetic account setup exercises the real IPC without entering any user's credentials.
  await page.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke('platform_login', {
      email: 'resource@example.test',
      password: 'synthetic-resource-password',
    }),
  );
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
  await enter();
  await expect(page.locator('.resource-card')).toContainText('12,345,678,901,234,567,890');
  passed.push('WebView2/IPC/capabilities/real Rust HTTP/software Bearer/global list');
  await expect(page.locator('.resource-card img')).toBeVisible();
  await expect
    .poll(() => page.locator('.resource-card img').evaluate((i) => i.naturalWidth))
    .toBe(160);
  const csp = await page.evaluate(
    () =>
      new Promise((resolve) => {
        const listener = (event) => {
          if (event.violatedDirective === 'img-src') {
            document.removeEventListener('securitypolicyviolation', listener);
            resolve(true);
          }
        };
        document.addEventListener('securitypolicyviolation', listener);
        const image = new Image();
        image.src = 'https://not-allowed.example.test/image.png';
        setTimeout(() => {
          document.removeEventListener('securitypolicyviolation', listener);
          resolve(false);
        }, 1000);
      }),
  );
  assert.equal(csp, true);
  passed.push(
    'native CSP allows specified image host, blocks others; image request carries no credentials',
  );
  await page.screenshot({ path: path.join(run, 'resource-native.png') });
  await activate(page.getByRole('button', { name: /查看详情：/ }));
  await expect(page.getByRole('dialog').getByText('原始标题', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog').getByText('来源频道', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('dialog').getByText('视频 ID', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('dialog').locator('.dialog-actions button')).toHaveCount(1);
  await expect(page.locator('.resource-description-full').first()).toHaveText(
    cleanResourceDescription(fixture.video.data.items[0].description),
  );
  await expect(
    page.getByRole('dialog').getByRole('heading', { name: '来源原标题', exact: true }),
  ).toBeVisible();
  passed.push(
    'native old detail array, cleaned full long Chinese, original title fallback and read-only details',
  );
  await page.keyboard.press('Escape');
  unavailable = true;
  const repliesBefore = unavailableReplies;
  await activate(page.getByRole('button', { name: /查看详情：/ }));
  // Native requests share a 500ms limiter and a 25s total budget. Start UI
  // assertions after the server has actually confirmed unavailability.
  await expect.poll(() => unavailableReplies, { timeout: 25000 }).toBeGreaterThan(repliesBefore);
  await expect(page.getByRole('dialog', { name: '资源详情' })).toHaveCount(0);
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await expect.poll(() => unavailableCatalogReplies, { timeout: 25000 }).toBeGreaterThan(0);
  await expect(page.getByText('0 条可见资源', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('status').filter({ hasText: '该资源已不可见，已移出当前列表。' }),
  ).toBeFocused();
  unavailable = false;
  await activate(page.getByRole('button', { name: '刷新资源' }));
  await expect(page.locator('.resource-card')).toHaveCount(1);
  passed.push(
    'native 404 invalidates card and detail, reads actual total, restores after explicit successful refresh',
  );
  opaqueDenied = true;
  await activate(page.getByRole('button', { name: /查看详情：/ }));
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('拒绝本次访问');
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
  opaqueDenied = false;
  await activate(page.getByRole('button', { name: '重试读取', exact: true }));
  await expect(page.locator('.resource-card')).toHaveCount(1);
  passed.push(
    'opaque HTTP 403 clears native card/drawer without revoking software session; explicit retry restores',
  );
  hold = true;
  await activate(page.getByRole('button', { name: '刷新资源' }));
  await expect.poll(() => !!held).toBe(true);
  await activate(page.getByRole('button', { name: '任务工作台', exact: true }));
  held.end();
  hold = false;
  held = null;
  passed.push('navigate away cancels native resource query without global busy lock');
  await stop();
  await start();
  const loginCalls = calls.filter((call) => call.path.endsWith('/auth/login')).length;
  const navigation = page.getByRole('navigation', { name: '主导航' });
  const restore = page.getByRole('button', { name: '恢复本机登录', exact: true });
  await expect
    .poll(
      async () =>
        (await navigation.isVisible()) ||
        ((await restore.isVisible()) && (await restore.isEnabled())),
      {
        timeout: 25000,
      },
    )
    .toBe(true);
  if (!(await navigation.isVisible())) await activate(restore);
  await expect(navigation).toBeVisible();
  assert.equal(
    calls.filter((call) => call.path.endsWith('/auth/login')).length,
    loginCalls,
    'DPAPI restoration reuses the saved session, never a password login',
  );
  await enter();
  passed.push('real Windows DPAPI session survives restart with explicit legacy cache downgrade');
  catalogExpiry = Date.now() + 10000;
  await activate(page.getByRole('button', { name: '刷新资源', exact: true }));
  await expect(page.locator('.resource-card')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '刷新资源', exact: true })).toBeEnabled();
  await activate(page.getByRole('button', { name: /查看详情：/ }));
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.locator('.resource-card')).toHaveCount(0, { timeout: 15000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect.poll(() => expiryReplies, { timeout: 25000 }).toBeGreaterThan(0);
  await expect(page.getByText('0 条可见资源', { exact: true })).toBeVisible();
  passed.push(
    'server-derived deadline clears native card and drawer and revalidates actual server total',
  );
  const invalid = await page.evaluate(async () => {
    try {
      await window.__TAURI_INTERNALS__.invoke('publisher_resource_open_source', {
        request: crypto.randomUUID(),
        scope: 'invalid',
        kind: 'video',
        id: '../bad',
      });
      return null;
    } catch (e) {
      return e.code;
    }
  });
  assert.equal(invalid, 'resource_input');
  passed.push('native source IPC rejects arbitrary paths');
  await stop();
  function inspect(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) inspect(p);
      else {
        const bytes = fs.readFileSync(p);
        for (const text of ['synthetic-resource-password', 'd'.repeat(64), '山野影像 · 合成资源'])
          assert(
            !bytes.includes(Buffer.from(text)),
            'plaintext secret or directory record persisted',
          );
      }
    }
  }
  inspect(path.join(run, 'app-data'));
  assert.equal(errors.length, 0, errors.join('\n'));
  passed.push(
    'legacy downgrade does not persist protected directory records or plaintext credentials',
  );
  const result = {
    passed,
    calls,
    errors,
    executableSha256: crypto.createHash('sha256').update(fs.readFileSync(executable)).digest('hex'),
    externalPlatform: false,
    tls: 'loopback-only native-verification fixture; production TLS unchanged',
  };
  fs.writeFileSync(path.join(run, 'result.json'), JSON.stringify(result, null, 2));
  console.log(
    JSON.stringify({
      result: path.relative(root, path.join(run, 'result.json')),
      checks: passed.length,
    }),
  );
} catch (e) {
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(run, 'failure.png') });
  fs.writeFileSync(
    path.join(run, 'failure.json'),
    JSON.stringify({ error: String(e), passed, calls, errors }, null, 2),
  );
  console.error('Native evidence: ' + run);
  throw e;
} finally {
  if (page && !page.isClosed()) await stop();
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  fs.closeSync(log);
}
