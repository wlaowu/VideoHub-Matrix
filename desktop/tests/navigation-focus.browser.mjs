// Browser-only regression. After building the desktop web app, run
// node --test desktop/tests/navigation-focus.browser.mjs on a UI test workstation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Use the same local Playwright installation as scripts/ui/visual.mjs.
const { chromium, expect } = createRequire(new URL('../../server/package.json', import.meta.url))(
  'playwright/test',
);
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const origin = 'https://station.invalid';

async function workstation(t) {
  const executablePath = [
    process.env.CHROMIUM_PATH,
    process.env.CHROME_PATH,
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
    chromium.executablePath(),
  ].find((p) => p && existsSync(p));
  const browser = await chromium.launch({ headless: true, executablePath });
  t.after(() => browser.close());
  const page = await browser.newPage({
    viewport: { width: 320, height: 640 },
    serviceWorkers: 'block',
  });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    const file = resolve(dist, url.pathname.slice(1) || 'index.html');
    if (url.origin !== origin || !file.startsWith(resolve(dist) + sep)) return route.abort();
    return route.fulfill({ path: file });
  });
  await page.addInitScript(() => {
    window.__MATRIX_STATION__ = true;
    window.__TAURI_INTERNALS__ = {
      invoke: async (name, { action }) => {
        if (name !== 'device_status' || action !== 'snapshot') throw Error('unexpected action');
        return {
          instance: 'ef87eb8e-1f95-4f91-8c1a-fb2c3346f26d',
          stamp: '050b2bc4-a638-449f-87b7-30808db6e1b4',
          phase: 'CONNECTED',
          organizationId: 'matrix-a',
          deviceName: '测试站',
          workstationId: 'station-a',
          code: null,
          expiresAt: null,
          revision: '1',
          assignments: [
            {
              assignmentId: 'assignment-42',
              platform: 'douyin',
              creatorUid: '00123456789012345678901234567890',
            },
          ],
          retired: 0,
          holds: [],
          lastHeartbeat: '2026-12-30T00:00:00.000Z',
          events: true,
          canLogout: true,
        };
      },
    };
  });
  await page.goto(origin + '/#station/mine');
  t.after(() => assert.deepEqual(errors, []));
  return page;
}

test('工作站抽屉关闭后归还焦点，切换页面聚焦内容，切换宽度解除遮罩', async (t) => {
  const page = await workstation(t);
  const button = (name) => page.getByRole('button', { name, exact: true });
  const trigger = button('打开导航');
  const nav = page.getByRole('navigation', { name: '工作站导航' });
  const main = page.getByRole('main');
  const open = async () => {
    await trigger.click();
    await expect(nav.locator('[aria-current="page"]')).toBeFocused();
    await expect(page.locator('.station-body')).toHaveJSProperty('inert', true);
  };
  for (const close of [
    () => page.keyboard.press('Escape'),
    () => button('关闭导航').click(),
    () => page.mouse.click(310, 180),
  ]) {
    await open();
    await close();
    await expect(nav).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(main).toBeVisible();
  }
  await open();
  await nav.getByRole('link', { name: '工作站信息', exact: true }).click();
  await expect(page.getByRole('heading', { name: '工作站信息', exact: true })).toBeVisible();
  await expect(main).toBeFocused();
  await open();
  await page.goBack();
  await expect(page.getByRole('heading', { name: '我的博主', exact: true })).toBeVisible();
  await expect(main).toBeFocused();
  await page.setViewportSize({ width: 390, height: 720 });
  await open();
  await page.setViewportSize({ width: 960, height: 640 });
  await expect(nav).toBeVisible();
  await expect(page.locator('.station-shade')).toHaveCount(0);
  await expect(page.locator('.station-body')).toHaveJSProperty('inert', false);
  await expect(button('收起导航')).toBeEnabled();
  await expect(nav.getByRole('link', { name: '我的博主', exact: true })).toBeFocused();
});

test('分配详情跨越实际可见列，展开和窗口缩放不挤压 UID 或移动操作列', async (t) => {
  const page = await workstation(t);
  const table = page.getByRole('table');
  const button = page.getByRole('button', { name: /分配详情 001/ });
  const measure = () =>
    table.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      const cells = el.rows[1].cells;
      return {
        uid: Math.round(cells[0].getBoundingClientRect().width),
        operation: Math.round(cells[cells.length - 1].getBoundingClientRect().left),
        gap: Math.round(rect.right - cells[cells.length - 1].getBoundingClientRect().right),
      };
    });
  const widths = [
    [320, 2],
    [480, 2],
    [760, 3],
    [960, 4],
  ];
  for (const [width, count] of widths) {
    await page.setViewportSize({ width, height: 640 });
    await expect(table.getByRole('columnheader')).toHaveCount(count);
    const before = await measure();
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'true');
    await expect(table.locator('td[colspan]')).toHaveAttribute('colspan', String(count));
    assert.deepEqual(await measure(), before);
    assert.equal(before.gap, 0);
    await expect(page.getByText('assignment-42', { exact: true })).toBeVisible();
    await button.click();
    await expect(button).toHaveAttribute('aria-expanded', 'false');
    assert.deepEqual(await measure(), before);
  }
  await button.click();
  for (const [width, count] of widths) {
    await page.setViewportSize({ width, height: 640 });
    await expect(table.locator('td[colspan]')).toHaveAttribute('colspan', String(count));
    await expect(table.getByRole('columnheader')).toHaveCount(count);
    await expect(button).toBeFocused();
    const id = await button.getAttribute('aria-controls');
    assert(id && (await table.locator('td[colspan]').getAttribute('id')) === id);
    assert.equal((await measure()).gap, 0);
  }
});

test('跳过导航保留当前路由和筛选，抽屉内键盘可循环并返回当前页', async (t) => {
  const page = await workstation(t);
  const main = page.getByRole('main');
  const search = page.getByRole('searchbox');
  await search.fill('001');
  const original = page.url();
  const skip = page.getByRole('link', { name: '跳到主要内容' });
  await skip.press('Enter');
  await expect(main).toBeFocused();
  assert.equal(page.url(), original);
  await expect(search).toHaveValue('001');
  const nav = page.getByRole('navigation', { name: '工作站导航' });
  await page.getByRole('button', { name: '打开导航' }).press('Enter');
  await expect(nav.locator('[aria-current="page"]')).toBeFocused();
  const close = nav.getByRole('button', { name: '关闭导航' });
  const last = nav.getByRole('button', { name: '退出登录' });
  await last.press('Tab');
  await expect(close).toBeFocused();
  await close.press('Shift+Tab');
  await expect(last).toBeFocused();
  await nav.locator('[aria-current="page"]').press('Enter');
  await expect(main).toBeFocused();
  await expect(search).toHaveValue('001');
  assert.equal(page.url(), original);
});

test('筛选空态恢复焦点，主题选项可用键盘切换并在刷新后保留', async (t) => {
  const page = await workstation(t);
  await page.setViewportSize({ width: 1366, height: 768 });
  const search = page.getByRole('searchbox');
  await search.fill('no-such-assignment');
  await page.getByRole('button', { name: '清空搜索' }).press('Enter');
  await expect(search).toBeFocused();
  await expect(search).toHaveValue('');
  await page.getByRole('link', { name: '工作站信息', exact: true }).click();
  const theme = page.getByRole('combobox', { name: '界面主题' });
  await theme.press('Enter');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
  await page.reload();
  await expect(theme).toContainText('深海蓝高对比');
  await expect(page.locator('html')).toHaveAttribute('data-contrast', 'high');
});

test('退出工作站确认默认聚焦取消，深浅主题与窄窗双向 Tab 不进入背景，取消后归还焦点', async (t) => {
  const page = await workstation(t);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.getByRole('link', { name: '工作站信息', exact: true }).click();
  const nav = page.getByRole('navigation', { name: '工作站导航' });
  const trigger = nav.getByRole('button', { name: '退出登录' });
  await expect(page.getByRole('main').getByRole('button', { name: '退出登录' })).toHaveCount(0);
  const theme = page.getByRole('combobox', { name: '界面主题' });
  const dialog = page.getByRole('dialog', { name: '退出本机登录？' });
  for (const label of ['浅色柔和', '深色曜石', '深海蓝高对比']) {
    await theme.click();
    await page.getByRole('option', { name: label }).click();
    await expect(theme).toContainText(label);
    for (const width of [390, 1366]) {
      await page.setViewportSize({ width, height: 768 });
      const open = page.getByRole('button', { name: '打开导航' });
      if (width === 390) await open.press('Enter');
      await trigger.press('Enter');
      await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused();
      for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
        await page.keyboard.press(key);
        assert.ok(
          await dialog.evaluate((el) => el.contains(document.activeElement)),
          `${label} ${width} ${key}`,
        );
      }
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(trigger).toBeFocused();
      if (width === 390) {
        await expect(nav).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(open).toBeFocused();
      }
    }
  }
});

test('侧栏常驻退出入口，收起和取消均保留当前页面、查询值和焦点', async (t) => {
  const page = await workstation(t);
  await page.setViewportSize({ width: 1366, height: 768 });
  const search = page.getByRole('searchbox');
  await search.fill('001');
  const original = page.url();
  const nav = page.getByRole('navigation', { name: '工作站导航' });
  const logout = nav.getByRole('button', { name: '退出登录' });
  for (const action of ['收起导航', '展开导航']) {
    await page.getByRole('button', { name: action }).press('Enter');
    await expect(logout).toBeInViewport();
    await logout.press('Enter');
    const dialog = page.getByRole('dialog', { name: '退出本机登录？' });
    await expect(dialog.getByRole('button', { name: '取消' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(logout).toBeFocused();
    await expect(search).toHaveValue('001');
    assert.equal(page.url(), original);
  }
});
