// Exercise the actual development route on loopback with a read-only IPC fixture.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const desktop = createRequire(new URL('../../desktop/package.json', import.meta.url));
const { expect } = createRequire(new URL('../../server/package.json', import.meta.url))(
  'playwright/test',
);

export async function verifyWorkstation(browser, output, audit) {
  const server = await desktop('vite').createServer({
    configFile: fileURLToPath(new URL('../../desktop/apps/web/vite.config.ts', import.meta.url)),
    envDir: false,
    define: { __WORKSTATION_DEV_SERVER__: true },
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 0, strictPort: false, watch: null, hmr: false, ws: false },
  });
  try {
    await server.listen();
    const base = server.resolvedUrls.local[0];
    const page = await browser.newPage({
      locale: 'zh-CN',
      reducedMotion: 'reduce',
      colorScheme: 'light',
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/*', (route) => {
      if (route.request().url().startsWith(base)) return route.continue();
      errors.push('非本地请求');
      return route.abort();
    });
    await page.addInitScript(() => {
      window.isTauri = true;
      window.disconnected = false;
      window.writes = 0;
      const tasks = Array.from({ length: 100 }, (_, i) => ({
        id: 'test-' + String(i).padStart(3, '0') + '-' + 'x'.repeat(55),
        revision: 1,
        total: 600,
        completed: [599, 0, 88][i] ?? 600,
        status: ['running', 'queued', 'paused'][i] ?? 'completed',
        ...(i === 1 ? { ahead: 1 } : {}),
      }));
      window.tasks = tasks;
      window.__TAURI_INTERNALS__ = {
        async invoke(name, { command }) {
          if (name !== 'workstation' || command.type !== 'snapshot') {
            window.writes++;
            throw 'unexpected command';
          }
          if (window.disconnected) throw 'unavailable';
          return structuredClone({
            version: 1,
            instanceId: '623acbb1-2fa3-43d3-9305-ff56f588d1a6',
            workspaceId: 'a8cab3cf-e737-4cd1-928e-a5c383a0cc08',
            tasks,
          });
        },
      };
    });
    await page.goto(base + '#workstation');
    await expect(page.getByRole('progressbar')).toHaveCount(10);
    await expect(page.locator('.job-metric strong')).toHaveText('99%');
    await page.evaluate(() => document.fonts.ready);
    for (const [width, height] of [
      [2560, 1392],
      [1280, 900],
      [960, 640],
      [959, 640],
      [760, 560],
      [480, 360],
      [320, 640],
    ]) {
      await page.setViewportSize({ width, height });
      const dimensions = await page.evaluate(() => {
        const position = (selector) => document.querySelector(selector).getBoundingClientRect();
        return {
          page: document.documentElement.scrollWidth,
          column: position('td').width,
          list: position('.job-list').right,
          detail: position('.job-details').left,
        };
      });
      assert.ok(dimensions.page <= width, '工作站横向溢出 ' + width);
      assert.equal(dimensions.detail >= dimensions.list, width >= 960, '工作站换栏 ' + width);
      if (width >= 960) assert.ok(dimensions.column <= 341, '并排时任务编号列过宽 ' + width);
      if (width === 2560 || width === 760)
        await page.screenshot({
          path: join(output, 'workstation-' + width + '.png'),
          fullPage: true,
        });
    }
    await page.setViewportSize({ width: 760, height: 560 });
    const queued = page.getByRole('button', { name: /查看任务 02 / });
    await queued.press('Enter');
    await expect(page.locator('.job-details')).toBeFocused();
    await expect(page.locator('.job-summary')).toContainText('前方有 1 个任务');
    await page.getByRole('button', { name: '返回列表' }).press('Enter');
    await expect(queued).toBeFocused();
    await page.setViewportSize({ width: 1280, height: 900 });
    await audit(page, '工作站四态');
    const announcement = page.locator('.job-workspace .sr-only[role="status"]');
    await expect(announcement).toContainText('任务 02 排队中');
    await page.evaluate(() => {
      const queued = window.tasks[1];
      queued.status = 'paused';
      delete queued.ahead;
      queued.revision++;
    });
    await expect(announcement).toContainText('任务 02 已暂停');
    await expect(queued).toBeFocused();
    const pager = page.getByRole('navigation', { name: '任务分页' });
    await pager.getByRole('button', { name: /下一页/ }).press('Enter');
    await expect(pager.locator('[aria-current="page"]')).toHaveText('2');
    const search = page.getByRole('searchbox');
    await search.fill('test-0');
    await expect(pager.locator('[aria-current="page"]')).toHaveText('1');
    await search.fill('missing');
    await expect(page.getByText('没有匹配的任务')).toBeVisible();
    await page.getByRole('button', { name: '清除筛选' }).click();
    await expect(search).toBeFocused();
    const exit = page.getByRole('button', { name: '退出后台', exact: true });
    await exit.press('Enter');
    const dialog = page.getByRole('dialog', { name: '退出本机后台？' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(dialog).toHaveAccessibleDescription(/进度会保留/);
    for (const key of ['Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab', 'Shift+Tab']) {
      await page.keyboard.press(key);
      assert.ok(
        await dialog.evaluate((el) => el.contains(document.activeElement)),
        key + ' 离开了弹窗',
      );
    }
    await audit(page, '退出确认');
    await page.keyboard.press('Escape');
    await expect(exit).toBeFocused();
    await page.evaluate(() => {
      window.disconnected = true;
    });
    await expect(page.getByRole('heading', { name: '后台未连接' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: '开始模拟' })).toBeDisabled();
    await expect(page.locator('.task-status[data-stale="true"]')).toHaveCount(10);
    await expect(page.getByRole('progressbar', { name: /上次记录/ })).toHaveCount(10);
    await audit(page, '断连只读');
    await page.evaluate(() => {
      window.disconnected = false;
    });
    await page.getByRole('button', { name: '重新连接' }).click();
    await expect(page.getByText('后台已连接')).toBeVisible();
    assert.equal(await page.evaluate(() => window.writes), 0);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('开发工作站宽窄布局、分页筛选、弹窗、断连与恢复通过');
  } finally {
    await server.close();
  }
}
