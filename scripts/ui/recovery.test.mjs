// One production-shaped stack on throwaway ports. No user profile is opened.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { approve, verifyAdmin } from './recovery-admin.test.mjs';
import { button, checkFonts, checkNavigation, chromium, expect } from './recovery-navigation.mjs';
import { verifyDiscovery } from './discovery-scope.mjs';
import { workstation } from './paired-workstation.mjs';

const home = mkdtempSync('/tmp/vhm-');
const tools = resolve('scripts/postiz-tools/node_modules/.bin');
const runtime = fork(resolve('scripts/quality/matrix-runtime.mjs'), ['--test'], {
  execPath: join(tools, 'node'),
  env: {
    HOME: home,
    TMPDIR: home,
    PATH: tools + ':/usr/local/bin:/usr/bin:/bin',
    MATRIX_PROFILE_DIR: home,
    MATRIX_VITE_NODE: process.execPath,
    MATRIX_COLLECTION_PROVIDER: 'mock',
    CHECKPOINT_DISABLE: '1',
    NEXT_TELEMETRY_DISABLED: '1',
    MATRIX_TEST_TEMPORAL:
      process.env.MATRIX_TEST_TEMPORAL || resolve('artifacts/postiz-local/temporal'),
  },
});
const exited = once(runtime, 'exit');
let station, browser;
const faults = [];
async function waitFor(url) {
  for (let i = 0; i < 120; i++) {
    try {
      if ((await fetch(url, { signal: AbortSignal.timeout(2000) })).ok) return;
    } catch {}
    await sleep(150);
  }
  throw Error('not ready ' + new URL(url).origin);
}
async function open(origins) {
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 900 } });
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => faults.push(e.name));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (origins.includes(url.origin)) return route.continue();
    faults.push(url.hostname);
    return route.abort();
  });
  return page;
}
try {
  const [{ web, api, desktop }] = await Promise.race([
    once(runtime, 'message', { signal: AbortSignal.timeout(60000) }),
    exited.then(() => {
      throw Error('local stack exited before startup');
    }),
  ]);
  await Promise.all([waitFor(web + '/auth/login'), waitFor(desktop)]);
  const read = (file) => JSON.parse(readFileSync(join(home, file), 'utf8'));
  const account = read('workbench.json');
  const config = read('station.json');
  assert.equal(api, config.root);
  assert.equal(config.organizationId, account.organizationId);
  assert.equal((await fetch(api + '/matrix/collection')).status, 403);
  assert.equal((await fetch(api + '/api/account/v1/collection/workspace')).status, 403);
  station = workstation(home, config, 'Matrix-QA');
  await station.start();
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  });
  const page = await open([desktop]);
  const admin = await open([web, api]);
  await station.view('PENDING');
  await station.bridge(page, desktop);
  await expect(page.getByText('等待管理员核准')).toBeVisible({ timeout: 18000 });
  await expect(page.getByRole('navigation')).toHaveCount(0);
  const id = await approve(admin, web, account, station);
  await expect(page.getByRole('heading', { name: '总工作台' })).toBeVisible();
  await expect(page.getByText('模拟数据源')).toBeVisible();
  await checkFonts(page);
  console.log('PASS 配对审批 · 登录 · 原生后台 · 统一导航和离线字体');
  const go = await checkNavigation(page);
  await go('发现博主');
  const field = page.getByLabel('搜索关键词', { exact: true });
  await field.fill('短剧');
  const click = (name) => button(page, name).click();
  await click('搜索博主');
  const add = page.getByRole('button', { name: /^添加采集 / });
  await expect(add).toHaveCount(3);
  await click('搜索博主');
  await expect(button(page, '搜索博主')).toBeEnabled();
  await add.first().click();
  const mine = page.getByText('本机已添加', { exact: true });
  await expect(mine).toHaveCount(1);
  await field.fill('https://example.invalid/user/wrong');
  await expect(page.getByText(/无法解析链接/)).toBeVisible();
  await expect(button(page, '搜索博主')).toBeDisabled();
  await field.fill('https://www.douyin.com/user/matrix_demo_01');
  await click('预览博主');
  await expect(page.getByText('确认账号后添加到本机。')).toBeVisible();
  await click('添加采集');
  await expect(mine).toHaveCount(2);
  await go('我的博主');
  await expect(page.getByRole('button', { name: /^查看分配详情 / })).toHaveCount(2);
  const catalog = page.getByRole('button', { name: /^作品目录 / });
  const uid = (await catalog.getAttribute('aria-label')).split(' ').at(-1);
  assert.match(uid, /^00\d+$/);
  await catalog.click();
  await click('读取首屏 ' + uid);
  await expect(page.getByText('示例短剧 第3集')).toBeVisible();
  await expect(button(page, '继续采集 ' + uid)).toHaveCount(0);
  await go('采集记录');
  await expect(page.getByText('已确认', { exact: true })).toHaveCount(3);
  console.log('PASS 搜索与复用 · 主页认领 · 首屏目录 · 初筛拦截 · 3 笔回执');
  await verifyAdmin(admin, web, uid, station.name, 3, id);
  await go('采集设置');
  await page.bringToFront();
  await station.waitForSync();
  const toggle = page.getByRole('switch');
  await expect(toggle).toBeEnabled();
  await expect(toggle).not.toBeChecked();
  await page.getByRole('switch').click();
  await expect(page.getByRole('switch')).toBeChecked();
  const afterRestart = process.argv.includes('--scope18')
    ? await verifyDiscovery(station, admin, web, uid)
    : null;
  await page.close();
  await station.stop();
  await station.start();
  const fresh = await station.view('CONNECTED');
  assert.equal(fresh.workstationId, id);
  assert.equal(fresh.assignments.length, 2);
  const next = await open([desktop]);
  await station.bridge(next, desktop);
  const restored = await checkNavigation(next);
  await restored('采集设置');
  await expect(next.getByRole('switch')).toBeChecked();
  await restored('采集记录');
  await expect(next.getByText('已确认', { exact: true })).toHaveCount(3);
  if (afterRestart) await afterRestart(next, restored);
  await restored('工作站信息');
  await button(next, '退出登录').click();
  await button(next.getByRole('dialog'), '退出登录').click();
  await expect(next.getByText('已退出登录', { exact: true })).toBeVisible();
  await expect(next.getByRole('navigation')).toHaveCount(0);
  assert.deepEqual(faults, []);
  console.log('PASS 同库管理台 · 归属与明细 · 重启复用绑定和设置 · 退出');
} finally {
  await browser?.close();
  await station?.stop();
  if (runtime.connected) runtime.disconnect();
  await exited;
  rmSync(home, { recursive: true, force: true });
}
