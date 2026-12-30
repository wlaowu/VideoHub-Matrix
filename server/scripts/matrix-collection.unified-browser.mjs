import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { device } from './matrix-workstation.cases.mjs';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { navigate, shot, button } from './matrix-workspace.browser.mjs';

const require = createRequire(import.meta.url);
export async function verifyCollection({ base, origin, password, admin, db, pair, expect }) {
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
      await page.waitForURL('**/launches');
      await page.getByRole('heading', { name: '发布日历' }).waitFor();
      return page;
    }
    const restricted = await login('restricted');
    assert.equal(await button(restricted, '采集原单').count(), 0);
    let reads = 0;
    restricted.on('request', (r) => {
      if (new URL(r.url()).pathname === '/matrix/collection') reads++;
    });
    await restricted.goto(origin + '/collection');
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
    await page.getByLabel('原单状态').selectOption('fault');
    assert.equal(
      await page.locator('main .vh-entry').getByText('已确认', { exact: true }).count(),
      0,
    );
    await page.locator('main summary').first().click();
    await page.getByText(/请求 /).first().waitFor();
    assert.ok((await page.locator('main .vh-entry').first().innerText()).includes('预计—'));
    await shot(page, 'exceptions', 320);
    await navigate(page, '博主归属', 'creators');
    const row = page.getByRole('article', { name: '博主 0012345678901234567890123456789' });
    await row.getByText('示例作者').waitFor();
    await row.locator('summary').click();
    await row.getByText('街角茶社 第 3 集').waitFor();
    assert.equal(await row.locator('.vh-work-item').count(), 3);
    for (const w of [320, 960, 1440]) await shot(page, 'creators', w);
    await button(page, '切换为深色').click();
    await shot(page, 'creators-dark', 1440);
    await navigate(page, '采集原单', 'collection');
    await page.getByLabel('原单状态').waitFor();
    await shot(page, 'orders-dark', 960);
    assert.deepEqual(writes, []);
    assert.deepEqual(foreign, []);
    assert.deepEqual(errors, []);
    const candidate = device('审批后立即转派');
    const pendingStation = await pair('apply', candidate.apply);
    await navigate(page, '工作站管理', 'workstations');
    const tile = page.getByRole('article', { name: '待批 审批后立即转派', exact: true });
    await tile.getByLabel('现场核对码').fill(pendingStation.code);
    await button(tile, '批准').click();
    await page.getByText('批准已完成。', { exact: true }).waitFor();
    const proof = await pair('challenge', { ...candidate.identity, loginId: randomUUID() });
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
    assert.deepEqual(errors, []);
    assert.deepEqual(foreign, []);
    console.log(
      'PASS 未发和超时金额为未知；新站批准并真实绑定后立即切页无需手动刷新，名单、归属及新站一致',
    );
    console.log(
      'PASS 真实管理台登录、运营不触发管理读、归属目录、异常筛选、金额与配置、明暗日历及 320/960/1440；额外写入和外联为零',
    );
  } finally {
    await browser?.close();
    stop();
    process.off('exit', stop);
  }
}
