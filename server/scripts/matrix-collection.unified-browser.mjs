import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { device } from './matrix-workstation.cases.mjs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { navigate, shot, button, workspaceLink } from './matrix-workspace.browser.mjs';

const require = createRequire(import.meta.url);
export async function verifyCollection({
  base,
  origin,
  password,
  admin,
  db,
  pair,
  expect,
  accountId,
}) {
  await admin('browser');
  await admin('restricted');
  await db.userOrganization.updateMany({
    where: { user: { email: 'restricted@example.test' } },
    data: { role: 'USER', matrixOperator: true },
  });
  const next = spawn(
    process.execPath,
    [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', new URL(origin).port],
    {
      cwd: fileURLToPath(new URL('../apps/frontend', import.meta.url)),
      stdio: 'ignore',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NEXT_TELEMETRY_DISABLED: '1',
        NODE_ENV: 'production',
        NOT_SECURED: 'true',
        FRONTEND_URL: origin,
        NEXT_PUBLIC_BACKEND_URL: base,
        BACKEND_INTERNAL_URL: base,
      },
    },
  );
  const stop = () => next.kill();
  process.once('exit', stop);
  let browser;
  try {
    for (let i = 0; ; i++) {
      try {
        if ((await fetch(origin + '/auth/login')).ok) break;
      } catch {}
      if (i > 80) throw new Error('local Next unavailable');
      await wait(180);
    }
    browser = await require('playwright').chromium.launch({
      executablePath: '/usr/bin/chromium',
      headless: true,
    });
    const errors = [],
      foreign = [],
      writes = [];
    async function login(name) {
      const page = await browser.newPage({
        locale: 'zh-CN',
        viewport: { width: 1440, height: 900 },
        serviceWorkers: 'block',
      });
      page.setDefaultTimeout(9000);
      await page.route('**/*', (r) => {
        const req = r.request(),
          u = new URL(req.url());
        if (![origin, base].includes(u.origin)) {
          foreign.push(u.hostname);
          return r.abort();
        }
        if (req.method() === 'POST' && u.pathname !== '/auth/login') writes.push(u.pathname);
        return r.continue();
      });
      page.on('pageerror', (e) => errors.push(e.name));
      await page.goto(origin + '/auth/login', { waitUntil: 'networkidle' });
      await page.locator('input[type=email]').fill(name + '@example.test');
      await page.locator('input[type=password]').fill(password);
      await page.locator('button[type=submit]').click();
      await page.waitForURL(name === 'restricted' ? '**/launches' : '**/overview');
      if (name !== 'restricted') await navigate(page, '发布日历', 'launches');
      await page.getByRole('heading', { name: '发布日历' }).waitFor();
      return page;
    }
    const restricted = await login('restricted');
    assert.equal(await button(restricted, '采集原单').count(), 0);
    assert.equal(await workspaceLink(restricted, '采集原单').count(), 0);
    let reads = 0;
    restricted.on('request', (r) => {
      if (new URL(r.url()).pathname.startsWith('/matrix/collection')) reads++;
    });
    for (const suffix of ['', '/settings', '/usage', '/issues']) {
      await restricted.goto(origin + '/collection' + suffix);
      await restricted.getByText('该页面仅限矩阵管理员访问。').waitFor();
    }
    await restricted.goto(origin + '/resources');
    await restricted.getByText('该页面仅限矩阵管理员访问。').waitFor();
    assert.equal(reads, 0);
    const page = await login('browser');
    await shot(page, 'calendar', 1440);
    await button(page, '切换为深色').click();
    await shot(page, 'calendar-dark', 960);
    await button(page, '切换为浅色').click();
    await navigate(page, '采集原单', 'collection');
    await page.getByText('模拟数据源', { exact: true }).waitFor();
    await page.getByText('余额严重不足').waitFor();
    await page.getByText('等待回执超时').waitFor();
    const totals = page.locator('.vh-source .vh-fact strong');
    assert.equal(await totals.nth(0).innerText(), '5');
    assert.equal(await totals.nth(1).innerText(), '$0.00004');
    assert.equal(await totals.nth(2).innerText(), '—');
    const pending = page.locator('.vh-source .vh-entry').filter({ hasText: '处理中' }).first();
    await pending.locator('summary').click();
    assert.ok((await pending.innerText()).includes('预计—'));
    await pending.locator('summary').click();
    assert.doesNotMatch(
      await page.locator('main').innerText(),
      /mock\.|人工核销|模拟充值|模拟故障|采集演练|API_KEY/,
    );
    for (const w of [1440, 960, 320]) await shot(page, 'orders', w);
    const faults = page.waitForResponse((r) => {
      const url = new URL(r.url());
      return (
        r.request().method() === 'GET' &&
        url.pathname === '/matrix/collection/history' &&
        url.searchParams.get('state') === 'fault'
      );
    });
    await page.getByLabel('原单状态').selectOption('fault');
    assert.equal((await faults).status(), 200);
    await page.waitForFunction(() => document.querySelectorAll('main .vh-entry').length === 1);
    await page.getByText('等待回执超时', { exact: true }).waitFor();
    assert.equal(
      await page.locator('main .vh-entry').getByText('已确认', { exact: true }).count(),
      0,
    );
    await page.locator('main summary').first().click();
    await page.getByText(/请求 /).first().waitFor();
    assert.ok((await page.locator('main .vh-entry').first().innerText()).includes('预计—'));
    await shot(page, 'exceptions', 320);
    await navigate(page, '博主归属', 'creators');
    const row = page.getByRole('article', {
      name: '博主 0012345678901234567890123456789',
    });
    await row.getByText('示例作者').waitFor();
    await row.locator('summary').click();
    await row.getByText('街角茶社 第 3 集').waitFor();
    assert.equal(await row.locator('.vh-work-item').count(), 3);
    for (const w of [320, 960, 1440]) await shot(page, 'creators', w);
    await button(page, '切换为深色').click();
    await shot(page, 'creators-dark', 1440);
    await navigate(page, '作品资源库', 'resources');
    const table = page.getByRole('table', { name: '矩阵作品记录' });
    await table.getByText('街角茶社 第 3 集', { exact: true }).waitFor();
    const lookup = page.getByLabel('搜索作品');
    await lookup.fill('https://www.douyin.com/video/00123456789012345678');
    await page.getByText('共 1 条作品', { exact: true }).waitFor();
    assert.equal(await table.locator('tbody tr').count(), 1);
    await table.getByText('00123456789012345678', { exact: true }).waitFor();
    for (const width of [1440, 320]) await shot(page, 'resources-dark', width);
    await button(page, '查看作品 00123456789012345678').click();
    const panel = page.getByRole('region', { name: '作品详情' });
    await panel.getByText('发现历程', { exact: true }).waitFor();
    await panel.getByText('主页目录', { exact: true }).waitFor();
    assert.equal(await panel.getByRole('alert').count(), 0);
    assert.ok((await panel.locator('time').first().getAttribute('datetime'))?.length);
    await panel.getByText('下载与成片入库', { exact: true }).waitFor();
    await panel.getByText('暂无可核验记录', { exact: true }).waitFor();
    for (const width of [1440, 320]) await shot(page, 'resource-detail', width);
    await button(panel, '收起详情').click();
    await panel.waitFor({ state: 'detached' });
    await lookup.fill('无匹配样例');
    await page.getByText('没有匹配的作品，请调整筛选条件。').waitFor();
    await button(page, '清除筛选').click();
    await table.getByText('街角茶社 第 3 集', { exact: true }).waitFor();
    await button(page, '切换为浅色').click();
    await shot(page, 'resources-light', 1440);
    await button(page, '切换为深色').click();
    console.log('PASS 权限、作品链接反查、空态、清除筛选与资源库明暗两色');
    await navigate(page, '采集原单', 'collection');
    await page.getByLabel('原单状态').waitFor();
    await shot(page, 'orders-dark', 960);
    assert.deepEqual(writes, []);
    assert.deepEqual(foreign, []);
    assert.deepEqual(errors, []);
    const candidate = device('审批后立即转派');
    const pendingStation = await pair('apply', candidate.apply);
    await navigate(page, '工作站管理', 'workstations');
    const tile = page.getByRole('article', {
      name: '待批 审批后立即转派',
      exact: true,
    });
    await tile.getByLabel('现场核对码').fill(pendingStation.code);
    await button(tile, '批准').click();
    await page.getByText('批准已完成。', { exact: true }).waitFor();
    const proof = await pair('challenge', {
      ...candidate.identity,
      loginId: randomUUID(),
    });
    const target = await pair('complete', candidate.proof(proof));
    await navigate(page, '博主归属', 'creators');
    const detail = page.locator('details.vh-entry').filter({ hasText: '000432' }).first();
    await detail.locator('summary').click();
    await detail.getByLabel('接收工作站').selectOption(target.workstationId, { timeout: 5500 });
    await button(detail, '转派').click();
    await button(page, '确认转派').click();
    await page.getByText('转派已完成。', { exact: true }).waitFor();
    await page
      .getByRole('article', { name: '博主 000432', exact: true })
      .getByText('审批后立即转派', { exact: true })
      .waitFor();
    const roster = await expect(
      '/api/account/v1/workstations/assignments',
      { version: 1 },
      { authorization: 'Bearer ' + target.accessToken },
    );
    assert.equal(roster.assignments[0].creatorUid, '000432');
    assert.deepEqual(writes, ['/matrix/workstations/approve', '/matrix/workstations/transfer']);
    await verifyControls(page, base, origin, writes, db, accountId);
    await verifyDiscovery(page, writes, db);
    assert.deepEqual(errors, []);
    assert.deepEqual(foreign, []);
    console.log(
      'PASS 未发和超时金额为未知；新站批准并真实绑定后立即切页无需手动刷新，名单、归属及新站一致',
    );
    console.log(
      'PASS 真实管理台登录、运营不触发管理读、归属目录、异常筛选、金额与配置、明暗日历及 320/960/1440；额外写入和外联为零',
    );
  } catch (error) {
    console.error(
      '浏览器分项',
      error.name,
      error.stack
        .split('\n')
        .filter((line) => line.includes('matrix-collection.unified-browser.mjs'))
        .map((line) => line.split('/').at(-1)),
    );
    throw error;
  } finally {
    await browser?.close();
    stop();
    process.off('exit', stop);
  }
}

async function verifyControls(page, base, origin, writes, db, accountId) {
  await page.goto(origin + '/');
  await page.waitForURL('**/overview');
  await page.getByRole('heading', { name: '运营总览', exact: true }).waitFor();
  await page.locator('main .vh-ring strong').waitFor();
  const counts = (await (await page.request.get(base + '/matrix/collection/history')).json())
    .counts;
  assert.equal(await page.locator('.vh-ring strong').innerText(), String(counts.total));
  assert.equal(await page.locator('.vh-fault-count strong').innerText(), String(counts.fault));
  const keys = ['confirmed', 'pending', 'review', 'failed'];
  for (const key of keys) {
    const segment = page.locator(`.vh-ring circle[data-kind="${key}"]`);
    assert.equal(
      await page.locator(`.vh-split-counts [data-kind="${key}"] strong`).innerText(),
      String(counts[key]),
    );
    if (counts[key]) {
      const arc = await segment.getAttribute('stroke-dasharray');
      assert.ok(Math.abs(parseFloat(arc) - (100 * counts[key]) / counts.total) < 0.001);
    } else assert.equal(await segment.count(), 0);
  }
  await shot(page, 'overview-orders-dark', 1440);
  await button(page, '切换为浅色').click();
  await page.locator('body.light').waitFor();
  await shot(page, 'overview-orders', 1440);
  await button(page, '切换为深色').click();
  await page.locator('body.dark').waitFor();
  await navigate(page, '异常原单', 'collection/issues');
  const first = page.locator('main details[aria-label^="执行 "]').first();
  await first.getByText('等待回执超时').waitFor();
  const lookup = await page.request.get(base + '/matrix/collection/history?state=fault');
  assert.equal(lookup.status(), 200);
  const history = await lookup.json();
  assert.equal(history.total, 1);
  const fault = history.items[0];
  assert.equal(await first.getAttribute('aria-label'), '执行 ' + fault.executionId);
  await page.getByLabel('执行工作站').selectOption(fault.workstationId);
  await page.waitForURL((url) => url.searchParams.get('stationId') === fault.workstationId);
  const stationFilter = page.getByLabel('执行工作站');
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width === 1440 ? 900 : 740 });
    await stationFilter.click();
    await page.waitForFunction(() =>
      document.querySelector('select[name="stationId"]')?.matches(':open'),
    );
    const picker = await stationFilter.evaluate((el) => {
      const panel = getComputedStyle(el, '::picker(select)');
      const selected = el.selectedOptions[0];
      const rect = selected.getBoundingClientRect();
      return {
        appearance: panel.appearance,
        radius: panel.borderRadius,
        selected: getComputedStyle(selected).backgroundColor,
        mark: getComputedStyle(selected, '::checkmark').borderRightWidth,
        x: rect.left,
        right: rect.right,
        height: rect.height,
      };
    });
    assert.equal(picker.appearance, 'base-select');
    assert.equal(picker.radius, '12px');
    assert.equal(picker.mark, '2px');
    assert.ok(
      picker.height >= 36 && picker.x >= 0 && picker.right <= width,
      JSON.stringify(picker),
    );
    await page.keyboard.press('Home');
    await shot(page, 'station-picker', width, width === 1440 ? 900 : 740);
    if (width === 1440) {
      await page.keyboard.press('Escape');
      await button(page, '切换为浅色').click();
      await page.locator('body.light').waitFor();
      await stationFilter.click();
      await stationFilter.locator('option').first().hover();
      await shot(page, 'station-picker-light', 1440);
      await page.keyboard.press('Escape');
      await button(page, '切换为深色').click();
      await page.locator('body.dark').waitFor();
      await stationFilter.click();
    }
    await page.keyboard.press('Escape');
    assert.equal(await stationFilter.inputValue(), fault.workstationId);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const input = page.getByLabel('查找编号');
  await input.fill(fault.orderId);
  await button(page, '查询').click();
  const filtered = () =>
    page.waitForURL(
      (url) =>
        url.searchParams.get('query') === fault.orderId &&
        url.searchParams.get('stationId') === fault.workstationId,
    );
  await filtered();
  await first.locator('summary').click();
  for (const value of [fault.receiptId, fault.orderId, fault.id, fault.executionId]) {
    assert(value && (await first.innerText()).includes(value));
  }
  await shot(page, 'issues-expanded', 1440);
  await button(page, '清空筛选').click();
  await page.waitForURL('**/collection/issues');
  await page.goBack();
  await filtered();
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await input.inputValue(), fault.orderId);
  assert.equal(await page.getByLabel('执行工作站').inputValue(), fault.workstationId);
  await navigate(page, '消费统计', 'collection/usage');
  await page.getByRole('heading', { name: /消费明细/ }).waitFor();
  await first.waitFor();
  await page.getByLabel('查找编号').fill(fault.executionId);
  await button(page, '查询').click();
  await page.waitForURL((url) => url.searchParams.get('query') === fault.executionId);
  await page.waitForFunction(() => document.querySelectorAll('main .vh-order-item').length === 1);
  assert.equal(await first.getAttribute('aria-label'), '执行 ' + fault.executionId);
  for (const width of [1440, 960, 320]) await shot(page, 'usage', width);
  await navigate(page, '采集设置', 'collection/settings');
  const field = page.getByLabel('账号限流（次/秒）');
  const policy = page.getByLabel('接口限流（次/秒）');
  const save = button(page, '保存采集设置');
  const initial = await db.matrixSourceAccount.findUniqueOrThrow({
    where: { id: accountId },
  });
  assert.equal(await field.inputValue(), String(initial.accountRate));
  const before = writes.length;
  await field.fill('0');
  assert.equal(await save.isEnabled(), false);
  await field.fill('17');
  await policy.fill('11');
  await save.click();
  await page.getByRole('region', { name: '核对采集设置' }).waitFor();
  await button(page, '取消').click();
  assert.equal(writes.length, before);
  assert.equal(await field.inputValue(), '17');
  const apply = async (name, action) => {
    const response = page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url() === base + '/matrix/collection/settings',
    );
    await button(page, '确认' + action).click();
    const saved = await response;
    assert.equal(saved.status(), 200);
    assert.equal(saved.request().headers()['x-matrix-csrf'], '1');
    await page.getByText(name, { exact: true }).waitFor();
  };
  await save.click();
  await shot(page, 'settings-review', 1440);
  await apply('采集设置已保存。', '保存');
  await page.reload({ waitUntil: 'networkidle' });
  assert.equal(await field.inputValue(), '17');
  assert.equal(await policy.inputValue(), '11');
  await button(page, '暂停采集').click();
  await apply('已暂停新增采集请求。', '暂停');
  const account = () => db.matrixSourceAccount.findUniqueOrThrow({ where: { id: accountId } });
  assert.equal((await account()).paused, true);
  // The dark preference set on the creator page must survive navigation and reload.
  await button(page, '切换为浅色').waitFor();
  assert.equal(
    await page.locator('body').evaluate((body) => body.classList.contains('dark')),
    true,
  );
  for (const width of [1440, 960, 320]) await shot(page, 'settings-paused', width);
  await button(page, '恢复采集').click();
  await apply('已恢复新增采集请求的核验。', '恢复');
  assert.equal((await account()).paused, false);
  await field.fill('40');
  await save.click();
  // A separate committed change between confirmation and submit invalidates this form.
  await db.matrixSourceAccount.update({
    where: { id: accountId },
    data: { accountRate: 31 },
  });
  await button(page, '确认保存').click();
  await page.getByText('设置已变化，本次未生效。请载入最新设置。', { exact: true }).waitFor();
  assert.equal((await account()).accountRate, 31);
  assert.equal(await save.isEnabled(), false);
  await button(page, '载入最新设置').click();
  await page.getByText('已载入最新设置。', { exact: true }).waitFor();
  assert.equal(await field.inputValue(), '31');
  assert.deepEqual(writes.slice(before), Array(4).fill('/matrix/collection/settings'));
  console.log(
    'PASS 首页、异常复查、原单编号与工作站过滤、后退和刷新、消费明细、设置确认与取消、重载、暂停恢复及旧版本冲突',
  );
}

async function verifyDiscovery(page, writes, db) {
  const before = writes.length;
  await page.setViewportSize({ width: 1440, height: 900 });
  await navigate(page, '博主归属', 'creators');
  await button(page, '发现成效与策略').click();
  await page.getByLabel('统计范围').selectOption('all');
  await page.getByText('后续命中', { exact: true }).first().waitFor();
  await page.getByLabel('搜索关键词', { exact: true }).fill('古装、家庭');
  await page.getByLabel('增量周期（天）').fill('45');
  await button(page, '保存发现策略').click();
  await page.getByText('发现策略已保存。').waitFor();
  assert.equal((await db.matrixDiscoverySettings.findFirstOrThrow()).config.days, 45);
  await shot(page, 'discovery-management', 1440);
  await shot(page, 'discovery-narrow', 320);
  await page.setViewportSize({ width: 960, height: 640 });
  const row = page.getByRole('article', { name: '博主 000432', exact: true });
  await row.locator('summary').click();
  await button(row, '加入黑名单').click();
  await button(row, '取消').click();
  assert.equal(writes.length, before + 1);
  await button(row, '加入黑名单').click();
  await button(row, '确认加入黑名单').click();
  await row.getByText('已加入黑名单', { exact: true }).waitFor();
  await button(row, '恢复采集').click();
  await button(row, '确认恢复采集').click();
  await button(row, '加入黑名单').waitFor();
  assert.deepEqual(writes.slice(before), [
    '/matrix/collection/strategy',
    '/matrix/collection/moderation',
    '/matrix/collection/moderation',
  ]);
  console.log('PASS .15/.21/.22 真实管理台来源统计、策略读回、取消、黑名单、恢复及窄屏');
}
