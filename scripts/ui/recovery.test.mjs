// Start an independent environment. Never drive the developer's active workstation.
import { checkFonts, checkNavigation } from './recovery-navigation.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { runLab } from '../quality/recovery-dev.mjs';
const server = createRequire(new URL('../../server/package.json', import.meta.url));
const { chromium } = server('playwright');
const { expect } = server('playwright/test');
await runLab(5399, async (origin) => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err));
    const url = origin + '/__recovery/';
    assert.equal(
      (
        await fetch(url + '402', {
          method: 'POST',
          headers: { origin: 'https://example.invalid', 'x-matrix-lab': '1' },
        })
      ).status,
      403,
    );
    await page.goto(origin + '/#recovery');
    const click = (name) =>
      page.getByRole('button', { name, exact: true }).click({ timeout: 8000 });
    const count = (n) =>
      expect(page.getByTestId('packets')).toHaveText(String(n), { timeout: 12000 });
    await count(0);
    await click('模拟余额不足');
    await count(1);
    await page.reload();
    await expect(page.getByText('余额不足 · 402', { exact: true })).toBeVisible();
    await click('模拟充值到账');
    await count(2);
    await expect(page.getByText('等待核账', { exact: true })).toBeVisible();
    await click('模拟断网');
    await expect(page.getByText('心跳中断', { exact: true })).toBeVisible();
    await click('恢复网络');
    await expect(page.getByText('心跳正常', { exact: true })).toBeVisible();
    await click('重启工作站');
    await count(2);
    await click('新建采集');
    await count(3);
    await click('模拟接口受限');
    await count(4);
    await click('恢复接口权限');
    await count(5);
    await click('模拟限流 10 秒');
    await count(6);
    await expect(page.getByText('请求限流 · 429', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '新建采集' })).toBeDisabled();
    await count(7);
    await expect(page.getByText('等待核账', { exact: true })).toHaveCount(3);
    // The packet counter advances on send. The status cell can still be an
    // em dash until the final resumed request has a locally confirmed ACK.
    const resumed = page.getByRole('row').filter({ hasText: 'DEV-007' });
    await expect(resumed.getByRole('cell').nth(1)).toHaveText('200');
    await expect(resumed).toContainText('回执确认');
    await checkFonts(page);
    const go = await checkNavigation(page, expect, '总工作台');
    const fullWidth = async () => {
      const box = await page.locator('.rc-jobs').boundingBox();
      const station = await page.getByRole('region', { name: '工作站与服务端' }).boundingBox();
      assert(
        box && station && Math.abs(box.width - station.width) < 2,
        'Task list should fill the content area',
      );
    };
    await go('采集任务');
    await fullWidth();
    await expect(page.getByRole('row')).toHaveCount(8);
    await go('异常任务');
    await expect(page.getByRole('row')).toHaveCount(4);
    await go('采集记录');
    await fullWidth();
    await expect(page.getByRole('row')).toHaveCount(5);
    await page.goBack();
    await expect(page.locator('nav [aria-current]')).toHaveText('异常任务');
    await page.reload();
    await expect(page.getByRole('row')).toHaveCount(4);
    await count(7);
    await go('总工作台');
    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await expect(
      page.getByRole('navigation').getByRole('group', { name: '采集中心', exact: true }),
    ).toBeVisible();
    await expect(page.getByRole('navigation').getByRole('group')).toHaveCount(1);
    await go('异常任务');
    await page.setViewportSize({ width: 320, height: 740 });
    await go('发现博主');
    await go('采集设置');
    await page.reload();
    await expect(
      page.getByRole('group', { name: '采集中心' }).getByRole('link', { name: '采集设置' }),
    ).toHaveAttribute('aria-current', 'page');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    console.log('PASS recovery UI');
  } finally {
    await browser.close();
  }
});
