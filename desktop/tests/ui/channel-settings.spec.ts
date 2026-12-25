import { expect, test } from '@playwright/test';
import { openChannelPolicy } from './channel-policy-fixture';

for (const colorScheme of ['light', 'dark'] as const) {
  test(`频道身份和策略为同一页面，${colorScheme} 宽窄视口保留完整操作`, async ({ page }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await openChannelPolicy(page);
    await expect(page.getByRole('region', { name: '管理台状态同步' })).toHaveCount(0);
    await expect(page.getByRole('region', { name: '频道形象' })).toHaveCount(0);
    for (const width of [1280, 760]) {
      await page.setViewportSize({ width, height: width === 1280 ? 900 : 560 });
      const fields = page.locator('.channel-rule-card');
      await expect(fields).toHaveCount(2);
      for (const field of await fields.all()) {
        const rect = await field.boundingBox();
        expect(rect).not.toBeNull();
        expect(rect!.x + rect!.width).toBeLessThanOrEqual(width);
      }
      await page.getByRole('button', { name: '保存频道配置' }).scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        width,
      );
    }
  });
}
