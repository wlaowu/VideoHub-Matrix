// Optional Chromium coverage within matrix-access.postgres.mjs's throwaway database.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { checkPicker, workspaceLink } from './matrix-workspace.browser.mjs';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as delay } from 'node:timers/promises';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

export async function verifyWeb({ root, origin, base, initial, db, org }) {
  const next = spawn(
    process.execPath,
    [
      require.resolve('next/dist/bin/next'),
      'start',
      '--hostname',
      '127.0.0.1',
      '--port',
      new URL(origin).port,
    ],
    {
      cwd: root + 'apps/frontend',
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: 'production',
        NEXT_TELEMETRY_DISABLED: '1',
        NOT_SECURED: 'true',
        FRONTEND_URL: origin,
        NEXT_PUBLIC_BACKEND_URL: base,
        BACKEND_INTERNAL_URL: base,
      },
      stdio: 'ignore',
    },
  );
  // A signal can terminate the harness before its asynchronous finally runs.
  const stopNext = () => {
    if (next.exitCode === null && next.signalCode === null && !next.killed) next.kill();
  };
  process.once('exit', stopNext);
  let browser;
  try {
    for (let i = 0; i < 80; i++) {
      try {
        if ((await fetch(origin + '/auth/login')).ok) break;
      } catch {}
      await delay(200);
    }
    browser = await chromium.launch({
      executablePath: '/usr/bin/chromium',
      headless: true,
    });
    const errors = [],
      foreign = [];
    async function pageFor(width) {
      const page = await browser.newPage({
        locale: 'zh-CN',
        viewport: { width, height: 920 },
      });
      page.setDefaultTimeout(10000);
      await page.route('**/*', (route) => {
        const u = new URL(route.request().url());
        if ([origin, base].includes(u.origin)) return route.continue();
        foreign.push(u.hostname);
        return route.abort();
      });
      page.on('pageerror', (e) => errors.push(e.name));
      return page;
    }
    async function login(page, email, password) {
      await page.goto(origin + '/auth/login', { waitUntil: 'networkidle' });
      await page.locator('input[type=email]').fill(email);
      await page.locator('input[type=password]').fill(password);
      await page.locator('button[type=submit]').click();
    }
    const email = 'mobile@example.test';
    const password = randomBytes(24).toString('hex');
    const admin = await pageFor(1366);
    await login(admin, 'admin@example.test', initial);
    await admin.waitForURL('**/overview');
    await workspaceLink(admin, '发布日历').click();
    await admin.waitForURL('**/launches');
    await workspaceLink(admin, '成员与频道管理').click();
    await admin.getByLabel('运营人员邮箱').fill(email);
    await admin.getByLabel(/初始密码/).fill(initial);
    await admin.getByText('创建运营账号', { exact: true }).click();
    await admin.getByText(/已创建运营账号/).waitFor();
    assert.ok(
      (await admin.getByLabel(/初始密码/).inputValue()) === '',
      '创建成功时必须立即清空初始密码',
    );
    const operator = await pageFor(390);
    await login(operator, email, initial);
    await operator.waitForURL('**/auth/change-password');
    await operator.goto(origin + '/launches');
    await operator.waitForURL('**/auth/change-password');
    await operator.getByLabel('初始密码', { exact: true }).fill(initial);
    await operator.getByLabel('新密码', { exact: true }).fill(password);
    await operator.getByLabel('确认新密码', { exact: true }).fill(password);
    await operator.getByText('保存并重新登录').click();
    await operator.waitForURL('**/auth/login');
    await login(operator, email, password);
    await operator.waitForURL('**/launches');
    await operator.locator('[data-matrix-theme="emerald"]').first().waitFor();
    assert.equal(await operator.getByText('成员与频道管理').count(), 0);
    const target = await db.integration.findFirstOrThrow({
      where: { organizationId: org.id, internalId: 'UC-R' },
    });
    const member = await db.userOrganization.findFirstOrThrow({
      where: { organizationId: org.id, user: { email } },
    });
    await admin.setViewportSize({ width: 390, height: 920 });
    const select = admin.getByLabel('YouTube 频道', { exact: true });
    await checkPicker(admin, select, 'channel-picker');
    await select.selectOption(target.id);
    await checkPicker(admin, admin.getByLabel('接任运营人员'), 'successor-picker');
    await admin.getByLabel('接任运营人员').selectOption(member.id);
    const submit = admin.getByText('确认分配或交接', { exact: true });
    const bounds = await submit.boundingBox();
    assert.ok(
      bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390,
      '交接操作必须在窄屏可见范围内',
    );
    const saved = admin.waitForResponse(
      (r) => r.url() === base + '/matrix/channels/transfer' && r.request().method() === 'POST',
    );
    await submit.click();
    assert.equal((await saved).status(), 201);
    // The operator's existing tab must discard its cached empty list on access revision change.
    await operator
      .getByText(/演示频道 UC-R/)
      .first()
      .waitFor({ timeout: 25000 });
    assert.equal(await operator.getByText(/演示频道 UC-A/).count(), 0);
    await admin.reload({ waitUntil: 'networkidle' });
    await admin.getByRole('button', { name: '打开导航' }).click();
    await workspaceLink(admin, '成员与频道管理').click();
    await admin.waitForURL('**/members');
    await checkPicker(admin, admin.getByLabel('要停用的运营账号'), 'disable-picker');
    await admin.getByLabel('要停用的运营账号').selectOption(member.id);
    const disabled = admin.waitForResponse(
      (r) => r.url() === base + '/matrix/members/disable' && r.request().method() === 'POST',
    );
    await admin.getByText('确认停用账号', { exact: true }).click();
    assert.equal((await disabled).status(), 201);
    await operator.waitForURL('**/auth/login', { timeout: 25000 });
    assert.equal(await db.post.count({ where: { integrationId: target.id } }), 1);
    assert.deepEqual(errors, []);
    assert.deepEqual(foreign, []);
    console.log('PASS · Chromium 管理员建号、首次改密与跳转、窄屏交接、运营窗口权限刷新和停用退出');
  } finally {
    try {
      await browser?.close();
    } finally {
      process.off('exit', stopNext);
      stopNext();
    }
  }
}
