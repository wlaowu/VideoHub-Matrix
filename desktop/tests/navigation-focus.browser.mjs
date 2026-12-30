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
