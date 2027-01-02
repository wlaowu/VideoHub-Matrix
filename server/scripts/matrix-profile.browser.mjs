// Called only by the isolated Matrix root-app test. Never use a persistent browser context.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
export async function profileBrowser({ base, origin, admin, password, expect, prefix, db }, actor) {
  const { chromium } = require('playwright');
  const who = await admin('profile-browser');
  const roster = await expect('/matrix/workstations', undefined, who);
  const other = roster.stations.find((s) => s.workstationId !== actor.workstationId);
  await db.matrixWorkstation.update({
    where: { id: actor.workstationId },
    data: { lastSeenAt: new Date(0) },
  });
  const child = spawn(
    process.execPath,
    [require.resolve('next/dist/bin/next'), 'start', '-H', '127.0.0.1', '-p', new URL(origin).port],
    {
      cwd: fileURLToPath(new URL('../apps/frontend', import.meta.url)),
      stdio: 'ignore',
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
    },
  );
  let browser;
  try {
    for (let n = 0; ; n++) {
      if (
        await fetch(origin + '/auth/login').then(
          (r) => r.ok,
          () => false,
        )
      )
        break;
      if (n > 70) throw Error('local Next not ready');
      await wait(180);
    }
    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    });
    const page = await browser.newPage({
      viewport: { width: 1366, height: 920 },
      locale: 'zh-CN',
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(8000);
    await page.route('**/*', (r) =>
      [base, origin].includes(new URL(r.request().url()).origin) ? r.continue() : r.abort(),
    );
    await page.goto(origin + '/auth/login', { waitUntil: 'networkidle' });
    await page.locator('input[type=email]').fill('profile-browser@example.test');
    await page.locator('input[type=password]').fill(password);
    const [login] = await Promise.all([
      page.waitForRequest(
        (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/auth/login',
      ),
      page.locator('button[type=submit]').click(),
    ]);
    assert.equal(new URL(login.url()).origin, base, '登录请求未指向本次隔离 API');
    await page.waitForURL('**/overview');
    await page.goto(origin + '/workstations', { waitUntil: 'networkidle' });
    const byName = (name) => page.getByRole('article', { name: '工作站 ' + name, exact: true });
    const click = (root, name) => root.getByRole('button', { name, exact: true }).click();
    const row = byName('现名');
    await row.getByText('离线', { exact: true }).waitFor();
    await click(row, '详情');
    await row.getByText(/首次加入/).waitFor();
    await row.getByText(/windows.*x64.*3\.0\.0/).waitFor();
    const short = actor.workstationId.slice(0, 6) + '…' + actor.workstationId.slice(-5);
    assert.ok((await row.innerText()).includes(short));
    const saves = [];
    page.on('response', (r) => {
      if (
        new URL(r.url()).pathname === '/matrix/workstations/rename' &&
        r.request().method() === 'POST'
      )
        saves.push(r.status());
    });
    await click(row, '重命名');
    const input = row.getByRole('textbox', { name: '工作站别名' });
    for (const bad of ['   ', '\u200b', '机\u202e器', '\u2060', 'H'.repeat(81)]) {
      await input.fill(bad);
      assert.ok(
        await row.getByRole('button', { name: '保存别名' }).isDisabled(),
        'invalid label accepted by form',
      );
    }
    await input.fill('制作👨‍👩‍👧‍👦');
    assert.ok(await row.getByRole('button', { name: '保存别名' }).isEnabled());
    async function commit(name) {
      await input.fill(name);
      await click(row, '保存别名');
      await click(page, '确认重命名');
    }
    await commit(other.displayName);
    await page.getByRole('alert').filter({ hasText: '名称已存在' }).waitFor();
    assert.equal(await input.inputValue(), other.displayName);
    const read = () =>
      expect(prefix + 'profile', { version: 1 }, { authorization: 'Bearer ' + actor.accessToken });
    const old = await read();
    await expect(
      prefix + 'profile',
      { version: 1, displayName: '原机已改', profileRevision: old.profileRevision },
      { authorization: 'Bearer ' + actor.accessToken },
    );
    await commit('旧表单提交');
    await page.getByRole('alert').filter({ hasText: '别名已变更' }).waitFor();
    assert.equal((await read()).displayName, '原机已改');
    const fresh = byName('原机已改');
    await click(fresh, '重新编辑');
    await fresh.getByRole('textbox', { name: '工作站别名' }).fill('完成重命名');
    await click(fresh, '保存别名');
    await click(page, '确认重命名');
    const final = byName('完成重命名');
    await final.waitFor();
    assert.equal((await read()).displayName, '完成重命名');
    assert.deepEqual(saves, [409, 409, 200]);
    for (const width of [1366, 320]) {
      await page.setViewportSize({ width, height: 900 });
      await final.waitFor();
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1),
        'horizontal overflow ' + width,
      );
    }
    await page.goto(origin + '/events', { waitUntil: 'networkidle' });
    await page.getByText('原名 原机已改', { exact: true }).first().waitFor({ state: 'attached' });
    const changed = page.locator('details').filter({ hasText: '原分配' }).first();
    await changed.waitFor();
    const text = await changed.innerText();
    assert.ok(text.includes('现名') && !text.includes('完成重命名'));
    console.log(
      'PASS Next/Chromium 离线站、短 ID、诊断信息、空名、占用名、过期表单、原机读回、历史、320/1366',
    );
  } finally {
    await browser?.close();
    child.kill();
  }
}
