import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium, expect } from '@playwright/test';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const run = path.join(root, 'artifacts/native-desktop', crypto.randomUUID().replaceAll('-', ''));
fs.mkdirSync(run, { recursive: true });
const executable = path.join(root, 'target/debug/VideoBuddy-YouTube.exe');
const passed = [],
  failures = [],
  requests = [],
  generationKeys = [],
  imageKeys = [];
const syntheticImage = JSON.parse(
  fs.readFileSync(path.join(root, 'contracts/fixtures/image-compatibility.json'), 'utf8'),
).cases[0].jpeg_base64;
let dev,
  browser,
  page,
  appPid,
  holdFirst = true;
function ps(code) {
  return execFileSync('powershell.exe', ['-NoProfile', '-Command', code], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
}
function processInfo(pid) {
  return JSON.parse(
    ps(
      `Get-CimInstance Win32_Process -Filter "ProcessId = ${Number(pid)}" | Select-Object ProcessId,ParentProcessId,ExecutablePath | ConvertTo-Json -Compress`,
    ) || 'null',
  );
}
function descends(pid, parent) {
  for (let i = 0; i < 16 && pid > 0; i++) {
    if (pid === parent) return true;
    const info = processInfo(pid);
    if (!info) return false;
    pid = info.ParentProcessId;
  }
  return false;
}
function closeOwned() {
  if (!appPid) return;
  const info = processInfo(appPid);
  assert(info && path.resolve(info.ExecutablePath).toLowerCase() === executable.toLowerCase());
  assert(descends(appPid, dev.pid));
  ps(`[System.Diagnostics.Process]::GetProcessById(${appPid}).CloseMainWindow()`);
}
function envelope(data) {
  return { protocolVersion: 5, productsVersion: 1, profile: 'staging', data };
}
const identities = new Map([
  ['a'.repeat(64), 'one'],
  ['b'.repeat(64), 'two'],
]);
function identity(id, login = false) {
  const data = {
    productId: 'publisher',
    account: { id, email: `${id}@example.test` },
    session: { id: `session-${id}`, expiresAt: '2099-01-01T00:00:00Z' },
    access: { state: 'active', expiresAt: null, operatorExempt: false, canStart: true },
  };
  if (login) data.sessionToken = (id === 'one' ? 'a' : 'b').repeat(64);
  return data;
}
const server = http.createServer(async (req, res) => {
  try {
    let raw = '';
    for await (const chunk of req) {
      raw += chunk;
      assert(raw.length < 100000);
    }
    const multipart = req.headers['content-type']?.startsWith('multipart/form-data');
    const body = raw && !multipart ? JSON.parse(raw) : {};
    const url = req.url;
    requests.push({ method: req.method, path: url });
    let result;
    if (url === '/api/v5/auth/verification-codes') {
      assert(['register', 'password_reset'].includes(body.purpose));
      result = envelope({ sent: true });
    } else if (url === '/api/v5/auth/register' || url === '/api/v5/auth/password-reset') {
      assert.equal(body.code, '123456');
      assert(body.password);
      result = envelope({ ok: true });
    } else if (url === '/api/v5/products/publisher/auth/login') {
      if (body.password === 'wrong') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: 'LOGIN_INVALID' }));
        return;
      }
      assert.equal(body.appVersion, '0.5.0');
      assert.equal(body.platform, 'windows');
      assert(body.installationId);
      result = envelope(identity(body.email.split('@')[0], true));
    } else if (url === '/api/v5/products/publisher/me') {
      const id = identities.get(req.headers.authorization?.replace('Bearer ', ''));
      assert(id);
      result = envelope(identity(id));
    } else if (url === '/api/v5/products/publisher/auth/logout') {
      result = envelope({ productId: 'publisher', loggedOut: true });
    } else if (url === '/v1/models') {
      assert.equal(req.headers.authorization, 'Bearer synthetic-native-key');
      result = {
        data: [
          { id: 'writer-v1', capabilities: ['text'] },
          { id: 'poster-v1', capabilities: ['image'] },
        ],
      };
    } else if (url === '/v1/capabilities') {
      result = { gatewayVersion: 1, defaults: { textModel: 'writer-v1', imageModel: 'poster-v1' } };
    } else if (url === '/v1/responses') {
      assert.equal(req.headers.authorization, 'Bearer synthetic-native-key');
      assert.equal(body.store, false);
      generationKeys.push(req.headers['idempotency-key']);
      if (holdFirst) {
        holdFirst = false;
        return;
      }
      result = {
        output_text: JSON.stringify({
          title: '原生隔离验证标题',
          description: '原生隔离验证简介',
          cover_prompt: '原剧人物封面创意',
        }),
      };
    } else if (url === '/v1/images/generations' || url === '/v1/images/edits') {
      assert.equal(req.headers.authorization, 'Bearer synthetic-native-key');
      imageKeys.push(req.headers['idempotency-key']);
      if (url.endsWith('generations')) {
        assert.equal(body.model, 'poster-v1');
        assert.equal(body.size, '1024x1024');
      } else {
        assert(multipart);
        assert(raw.includes('poster-v1'));
        assert(raw.includes('2048x1152'));
        assert(raw.includes('image/jpeg'));
      }
      result = { data: [{ b64_json: syntheticImage }] };
    } else throw Error('Unexpected test endpoint ' + url);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(result));
  } catch (e) {
    failures.push(String(e));
    res.writeHead(500);
    res.end('{}');
  }
});
// The downloader fixture never forwards traffic to a public video service.
server.on('connect', (_request, socket) => {
  socket.end('HTTP/1.1 503 Synthetic proxy unavailable\r\nConnection: close\r\n\r\n');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
// Synthetic old-format data belongs only to this run. Never read the origin's data.
const legacyRoot = path.join(run, 'app-data/publisher');
fs.mkdirSync(legacyRoot, { recursive: true });
// Only this isolated verification root uses a synthetic account service.
fs.writeFileSync(
  path.join(legacyRoot, 'account-preferences.json'),
  JSON.stringify({ origin, proxy: '' }),
);
const legacyFile = path.join(legacyRoot, 'workspace.sqlite3');
const legacy = new DatabaseSync(legacyFile);
legacy.exec(
  'CREATE TABLE jobs(id TEXT PRIMARY KEY, body TEXT NOT NULL); CREATE TABLE settings(id INTEGER PRIMARY KEY, body TEXT NOT NULL); CREATE TABLE published_sources(channel_id TEXT NOT NULL, source_id TEXT NOT NULL, video_id TEXT NOT NULL, PRIMARY KEY(channel_id,source_id));',
);
legacy.prepare('INSERT INTO jobs VALUES(?,?)').run(
  'c'.repeat(32),
  JSON.stringify({
    id: 'c'.repeat(32),
    name: '隔离历史任务',
    state: 'running',
    action: 'text',
    stage: 'text',
    facts: '这是一份只用于历史认领隔离验收的剧情资料，人物在朋友帮助下找到遗失书籍并归还主人。',
  }),
);
legacy.prepare('INSERT INTO settings VALUES(1,?)').run(
  JSON.stringify({
    text_provider: 'api',
    ai_base_url: origin + '/v1',
    text_model: 'writer-v1',
    image_model: 'poster-v1',
    output_dir: path.join(run, 'output/legacy'),
    google_accounts: [
      {
        id: 'legacy-synthetic',
        label: '隔离历史账号',
        channels: [],
        state: 'disconnected',
        updated_at: 0,
      },
    ],
    google_status_sync: true,
  }),
);
legacy.close();
const legacyBytes = fs.readFileSync(legacyFile);
const probe = net.createServer();
await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve));
const cdp = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const env = {
  ...process.env,
  VIDEO_PUBLISHER_VERIFICATION_ROOT: run,
  WEBVIEW2_USER_DATA_FOLDER: path.join(run, 'webview'),
  WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${cdp} --remote-debugging-address=127.0.0.1`,
  NO_PROXY: '127.0.0.1,localhost,::1',
  no_proxy: '127.0.0.1,localhost,::1',
};
const log = fs.openSync(path.join(run, 'development.log'), 'a');
async function start() {
  dev = spawn(
    process.execPath,
    [path.join(root, 'scripts/desktop.mjs'), 'dev', '--features', 'native-verification'],
    { cwd: root, env, windowsHide: true, stdio: ['ignore', log, log] },
  );
  const until = Date.now() + 180000;
  while (Date.now() < until) {
    assert(dev.exitCode === null, 'Owned development launcher exited');
    const info = JSON.parse(
      ps(
        'Get-CimInstance Win32_Process -Filter "Name = \'VideoBuddy-YouTube.exe\'" | Select-Object ProcessId,ParentProcessId,ExecutablePath | ConvertTo-Json -Compress',
      ) || '[]',
    );
    const list = Array.isArray(info) ? info : [info];
    const own = list.find(
      (p) =>
        p.ExecutablePath &&
        path.resolve(p.ExecutablePath).toLowerCase() === executable.toLowerCase() &&
        descends(p.ProcessId, dev.pid),
    );
    if (own) {
      appPid = own.ProcessId;
      const listener = ps(
        `Get-NetTCPConnection -LocalPort ${cdp} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess`,
      );
      if (listener) {
        assert(descends(Number(listener), appPid), 'Debugging listener is not owned by this app');
        break;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  assert(appPid, 'Owned native app did not start');
  const versionResponse = await fetch(`http://127.0.0.1:${cdp}/json/version`);
  assert(versionResponse.ok, `Owned WebView2 version endpoint returned ${versionResponse.status}`);
  const version = await versionResponse.json();
  const debuggerUrl = new URL(version.webSocketDebuggerUrl);
  assert(
    ['127.0.0.1', 'localhost'].includes(debuggerUrl.hostname) && debuggerUrl.port === String(cdp),
    'Unexpected WebView2 debugger address',
  );
  browser = await chromium.connectOverCDP(debuggerUrl.toString());
  page = browser
    .contexts()
    .flatMap((c) => c.pages())
    .find((p) => p.url().startsWith('http://127.0.0.1:5197'));
  assert(page, 'Native WebView2 page not found');
  page.setDefaultTimeout(10000);
  page.on('pageerror', (e) => failures.push(e.message));
  await expect(page.locator('.desktop-frame')).toBeVisible();
  const snapshotError = await page.evaluate(async () => {
    try {
      await window.__TAURI_INTERNALS__.invoke('publisher_snapshot');
      return null;
    } catch (error) {
      return typeof error === 'string' ? error : JSON.stringify(error);
    }
  });
  assert.equal(snapshotError, null, 'Native publisher snapshot rejected: ' + snapshotError);
}
async function stop() {
  const closed = page.waitForEvent('close', { timeout: 20000 });
  closeOwned();
  await closed;
  const until = Date.now() + 20000;
  while (dev.exitCode === null && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  assert.equal(dev.exitCode, 0, 'Development launcher did not exit cleanly with owned window');
  appPid = null;
  await browser.close();
  browser = null;
}
async function login(id, password = 'synthetic-password') {
  await page.getByLabel('邮箱', { exact: true }).fill(`${id}@example.test`);
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
}
try {
  await start();
  await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
  await expect(page.getByLabel('平台基础地址')).toHaveCount(0);
  for (const mode of ['register', 'reset']) {
    await page
      .getByRole('button', { name: mode === 'register' ? '创建账号' : '忘记密码？', exact: true })
      .click();
    await page.getByLabel('邮箱', { exact: true }).fill('one@example.test');
    await page.getByRole('button', { name: '发送验证码' }).click();
    await expect(page.getByText('验证码已发送，请查看邮箱。', { exact: true })).toBeVisible();
    await page
      .getByLabel(mode === 'reset' ? '新密码' : '密码', { exact: true })
      .fill('synthetic-password');
    await page.getByLabel('邮箱验证码').fill('123456');
    await page
      .getByRole('button', { name: mode === 'reset' ? '重设密码' : '注册账号', exact: true })
      .click();
    await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
    await expect(page.getByLabel('密码', { exact: true })).toHaveValue('');
  }
  passed.push('registration/reset/verification through real Rust v5 HTTP');
  await login('one', 'wrong');
  await expect(page.getByRole('alert')).toContainText('邮箱或密码不正确');
  await expect(page.getByLabel('密码', { exact: true })).toHaveValue('');
  await login('one');
  await expect(page.getByRole('heading', { name: '添加第一部视频' })).toBeVisible();
  passed.push('signed-out gating and failed/successful native login');
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  await page.getByRole('button', { name: '粘贴管理台配置并连接' }).click();
  await page
    .getByLabel('管理台配置', { exact: true })
    .fill(JSON.stringify({ base_url: origin + '/v1', api_key: 'synthetic-native-key' }));
  await page.getByRole('button', { name: '连接并读取模型', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('文字模型', { exact: true })).toHaveValue('writer-v1');
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await page.getByRole('button', { name: '添加来源链接', exact: true }).click();
  await page.getByLabel('YouTube／哔哩哔哩链接').fill('https://youtu.be/ABCDEFGHIJK');
  await page.getByRole('button', { name: '添加到任务' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  assert.equal(generationKeys.length, 0);
  await expect(page.getByLabel('原剧剧情依据')).toBeVisible();
  await page
    .getByLabel('原剧剧情依据')
    .fill(
      '合成剧情依据：主人公从山村出发，在家人和朋友帮助下克服学习困难，经过多次训练终于实现自己的梦想。',
    );
  await page.getByRole('button', { name: '生成文案', exact: true }).click();
  await expect.poll(() => generationKeys.length).toBe(1);
  closeOwned();
  await expect(
    page.getByText('请先暂停并等待当前任务结束，再关闭窗口。', { exact: true }),
  ).toBeVisible();
  await page.getByRole('button', { name: '暂停任务', exact: true }).click();
  await expect(page.getByRole('button', { name: '继续上次步骤' })).toBeVisible();
  await page.getByRole('button', { name: '继续上次步骤' }).click();
  await expect(page.getByLabel('新标题（最多 100 字）')).toHaveValue('原生隔离验证标题', {
    timeout: 15000,
  });
  assert.equal(generationKeys.length, 2);
  assert.equal(generationKeys[0], generationKeys[1]);
  passed.push(
    'explicit import, real AI pause/resume with unchanged request identity, busy native close guard',
  );
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await page.getByRole('button', { name: '频道形象', exact: true }).click();
  await page.getByLabel('频道名称（1 至 80 字）').fill('原生合成频道');
  await page.getByLabel('频道定位、画风和配色（1 至 1000 字）').fill('自然摄影，墨绿与金色');
  await page.getByRole('button', { name: '生成头像与横幅', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认生成', exact: true }).click();
  await expect(page.getByAltText('频道头像预览')).toBeVisible({ timeout: 20000 });
  await expect(page.getByAltText('频道横幅预览')).toBeVisible({ timeout: 20000 });
  assert.equal(imageKeys.length, 2);
  assert.notEqual(imageKeys[0], imageKeys[1]);
  const branding = await page.evaluate(
    async () =>
      (await window.__TAURI_INTERNALS__.invoke('publisher_snapshot')).settings.channel_branding,
  );
  assert.equal(branding.state, 'ready');
  for (const [kind, width, height] of [
    ['avatar', 800, 800],
    ['banner', 2560, 1440],
  ]) {
    const file = path.resolve(branding[kind + '_path']);
    assert(file.startsWith(path.join(run, 'output') + path.sep));
    assert(fs.existsSync(file));
    const dimensions = await page.evaluate(
      async (data) => {
        const image = new Image();
        image.src = data;
        await image.decode();
        return [image.naturalWidth, image.naturalHeight];
      },
      'data:image/jpeg;base64,' + fs.readFileSync(file).toString('base64'),
    );
    assert.deepEqual(dimensions, [width, height]);
  }
  await page.getByRole('button', { name: '生成头像与横幅', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认生成', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('频道名称（1 至 80 字）')).toBeEnabled();
  assert.equal(imageKeys.length, 2);
  passed.push(
    'native branding pair uses avatar reference, exact dimensions, local previews and reuses completed images',
  );
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '退出登录', exact: true }).click();
  await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
  await login('two');
  await expect(page.getByRole('heading', { name: '添加第一部视频' })).toBeVisible();
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  await expect(page.getByLabel('访问密钥', { exact: true })).toHaveAttribute(
    'placeholder',
    '尚未保存密钥',
  );
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await page.getByRole('button', { name: '认领历史数据', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '确认认领', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('已认领 1 个任务，请检查后继续。', { exact: true })).toBeVisible();
  let claimed = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('publisher_snapshot'));
  assert.equal(claimed.jobs.length, 1);
  assert.equal(claimed.jobs[0].state, 'paused');
  assert.equal(claimed.jobs[0].owner_id, 'two');
  assert.equal(claimed.jobs[0].action, 'text');
  assert.equal(claimed.settings.google_status_sync, false);
  assert.equal(claimed.active, null);
  assert.deepEqual(fs.readFileSync(legacyFile), legacyBytes);
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await page.getByText('更多操作', { exact: true }).click();
  await page.getByRole('button', { name: '体验演示任务', exact: true }).click();
  await expect
    .poll(
      async () =>
        (await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('publisher_snapshot'))).jobs
          .length,
    )
    .toBe(2);
  claimed = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('publisher_snapshot'));
  assert(claimed.jobs.some((job) => job.demo && job.state === 'ready'));
  assert.equal(claimed.active, null);
  assert.equal(generationKeys.length, 2);
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await page.getByRole('button', { name: '备注', exact: true }).click();
  await page.getByLabel('账号备注（1 至 60 个字）').fill('原生备注已保存');
  await page.getByRole('dialog').getByRole('button', { name: '保存备注', exact: true }).click();
  await expect(page.getByRole('heading', { name: '原生备注已保存', exact: true })).toBeVisible();
  passed.push(
    'native legacy claim preserves source bytes, pauses interrupted task, locks owner; demo and account note persist without generation',
  );
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  await page.getByLabel('访问密钥', { exact: true }).fill('synthetic-native-key');
  await page.getByRole('button', { name: '保存 AI 配置', exact: true }).click();
  await expect(page.getByLabel('访问密钥', { exact: true })).toHaveAttribute(
    'placeholder',
    '已保存；留空保持现有密钥',
  );
  await page.getByRole('button', { name: '清除 AI 密钥', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '清除密钥', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByLabel('访问密钥', { exact: true })).toHaveAttribute(
    'placeholder',
    '尚未保存密钥',
  );
  await stop();
  await start();
  await expect
    .poll(
      async () =>
        (await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('publisher_snapshot'))).jobs
          .length,
    )
    .toBe(2);
  claimed = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('publisher_snapshot'));
  assert.equal(claimed.has_api_key, false);
  assert.equal(claimed.settings.google_accounts[0].label, '原生备注已保存');
  assert.equal(claimed.active, null);
  assert.deepEqual(fs.readFileSync(legacyFile), legacyBytes);
  passed.push('native key save/clear survives close and reopen while legacy task and note remain');
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await page.getByRole('button', { name: '退出登录', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '退出登录', exact: true }).click();
  await login('one');
  await expect(page.getByRole('button', { name: /原生隔离验证标题/ })).toBeVisible();
  const claimError = await page.evaluate(async () => {
    try {
      await window.__TAURI_INTERNALS__.invoke('claim_legacy', { confirmed: true });
      return null;
    } catch (error) {
      return error.code;
    }
  });
  assert.equal(claimError, 'legacy_already_owned');
  passed.push('account switching hides jobs and credentials; owner reopening restores own task');
  await page.screenshot({ path: path.join(run, 'native-workspace.png') });
  await stop();
  await start();
  await expect(page.getByRole('button', { name: /原生隔离验证标题/ })).toBeVisible({
    timeout: 15000,
  });
  await page.getByRole('button', { name: /原生隔离验证标题/ }).click();
  await expect(page.getByLabel('新标题（最多 100 字）')).toHaveValue('原生隔离验证标题');
  assert.equal(generationKeys.length, 2);
  assert.equal(imageKeys.length, 2);
  passed.push(
    'native close/reopen verifies saved session before workspace and does not restart queue',
  );
  const feedbackJob = await page.evaluate(async (proxy) => {
    await window.__TAURI_INTERNALS__.invoke('publisher_save_services', {
      fields: { proxy },
      apiKey: '',
    });
    const snapshot = await window.__TAURI_INTERNALS__.invoke('publisher_snapshot');
    const job = snapshot.jobs.find((candidate) => !candidate.demo);
    if (!job) throw new Error('Synthetic download task missing');
    await window.__TAURI_INTERNALS__.invoke('run_job', { id: job.id, action: 'download' });
    return job.id;
  }, origin);
  await expect
    .poll(
      async () => {
        const snapshot = await page.evaluate(() =>
          window.__TAURI_INTERNALS__.invoke('publisher_snapshot'),
        );
        return snapshot.jobs.find((job) => job.id === feedbackJob)?.error_code;
      },
      { timeout: 60000 },
    )
    .toBe('download_connection_failed');
  await expect(page.getByRole('alert', { name: '任务失败原因' })).toContainText(
    '无法连接视频来源或代理',
  );
  await expect(page.getByRole('button', { name: '继续上次步骤', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '查看处理记录', exact: true }).click();
  await expect(page.locator('.editor-history')).toContainText('正在连接来源并读取视频信息');
  await page.screenshot({ path: path.join(run, 'native-download-feedback.png') });
  await stop();
  await start();
  const reopenedFeedback = await page.evaluate(async (id) => {
    const snapshot = await window.__TAURI_INTERNALS__.invoke('publisher_snapshot');
    return { job: snapshot.jobs.find((job) => job.id === id), active: snapshot.active };
  }, feedbackJob);
  assert.equal(reopenedFeedback.job?.state, 'error');
  assert.equal(reopenedFeedback.job?.error_code, 'download_connection_failed');
  assert(reopenedFeedback.job.history.some((entry) => entry.message.includes('正在连接来源')));
  assert.equal(reopenedFeedback.active, null);
  await page.evaluate(() =>
    window.__TAURI_INTERNALS__.invoke('publisher_save_services', {
      fields: { proxy: '' },
      apiKey: '',
    }),
  );
  passed.push(
    'real downloader failure crosses Rust IPC into WebView2 with checkpoints and survives reopen',
  );
  if (process.argv.includes('--inspect-files')) {
    const inputs = path.join(run, 'inputs');
    fs.mkdirSync(inputs);
    fs.writeFileSync(path.join(inputs, 'reference.jpg'), Buffer.from(syntheticImage, 'base64'));
    fs.writeFileSync(
      path.join(inputs, 'source.info.json'),
      JSON.stringify({
        title: '本地原生导入样例',
        description:
          '这是只用于隔离验收的剧情资料，人物从村庄出发前往城市，经过学习和朋友帮助实现目标。',
        duration: 1,
      }),
    );
    execFileSync(
      path.join(root, 'tools/cache/ffmpeg-7.1.exe'),
      [
        '-nostdin',
        '-hide_banner',
        '-loglevel',
        'error',
        '-f',
        'lavfi',
        '-i',
        'color=c=green:s=320x180:r=10',
        '-t',
        '1',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        path.join(inputs, 'sample.mp4'),
      ],
      { windowsHide: true },
    );
    fs.writeFileSync(path.join(run, 'inspection-ready.json'), JSON.stringify({ appPid, inputs }));
    console.log('Native file inspection ready: ' + run);
    const until = Date.now() + 900000;
    while (!fs.existsSync(path.join(run, 'inspection-complete.json'))) {
      assert(Date.now() < until, 'Native file inspection deadline exceeded');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    await page.screenshot({ path: path.join(run, 'native-file-inspection.png') });
  }
  await stop();
  assert.deepEqual(failures, []);
  function inspect(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) inspect(file);
      else if (entry.isFile()) {
        const bytes = fs.readFileSync(file);
        for (const secret of ['synthetic-native-key', 'synthetic-password', 'a'.repeat(64)])
          assert(
            !bytes.includes(Buffer.from(secret)),
            'Plaintext synthetic credential in application files',
          );
      }
    }
  }
  inspect(path.join(run, 'app-data'));
  passed.push('no plaintext synthetic credentials in app files');
  fs.writeFileSync(
    path.join(run, 'result.json'),
    JSON.stringify(
      { passed, requests, real_external_authorization: false, real_external_generation: false },
      null,
      2,
    ) + '\n',
  );
  console.log(
    JSON.stringify({
      result: path.relative(root, path.join(run, 'result.json')),
      checks: passed.length,
    }),
  );
} catch (error) {
  if (page && !page.isClosed()) {
    fs.writeFileSync(path.join(run, 'failure-text.txt'), await page.locator('body').innerText());
    await page.screenshot({ path: path.join(run, 'failure.png') });
  }
  fs.writeFileSync(
    path.join(run, 'failure.json'),
    JSON.stringify({ passed, failures, requests, error: String(error) }, null, 2) + '\n',
  );
  console.error('Native evidence: ' + path.relative(root, run));
  throw error;
} finally {
  if (appPid && dev?.exitCode === null) {
    try {
      closeOwned();
    } catch {
      failures.push('owned window close failed');
    }
  }
  if (browser) await browser.close();
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  fs.closeSync(log);
}
