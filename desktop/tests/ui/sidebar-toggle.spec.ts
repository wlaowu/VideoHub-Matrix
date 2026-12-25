import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

for (const theme of ['light', 'dark'] as const) {
  test(`icon-only navigation toggle stays in the sidebar brand header ${theme}`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (s) => {
      s.jobs = [previewJob('a'.repeat(32), '合成验收：小狐狸归还旧书')];
    });
    await page.goto('/');
    for (const width of [1280, 760]) {
      await page.setViewportSize({ width, height: 760 });
      if (await page.getByRole('button', { name: '展开导航', exact: true }).isVisible())
        await page.getByRole('button', { name: '展开导航', exact: true }).click();
      const toggle = page.getByRole('button', { name: '收起导航', exact: true });
      await expect(toggle).toBeInViewport({ ratio: 1 });
      expect(await toggle.textContent()).toBe('');
      await expect(page).toHaveTitle('VideoHub');
      const brand = page.locator('.sidebar .brand-label');
      await expect(brand.locator('strong')).toHaveText('VideoHub');
      await expect(brand.locator('small')).toHaveText('视频创作与发布');
      const name = (await brand.locator('.brand-wordmark-svg').boundingBox())!;
      const tagline = (await brand.locator('small').boundingBox())!;
      expect(tagline.y).toBeGreaterThanOrEqual(name.y + name.height);
      expect(tagline.x).toBeCloseTo(name.x, 0);
      const toggleLeft = (await toggle.boundingBox())!.x;
      expect(Math.max(name.x + name.width, tagline.x + tagline.width)).toBeLessThanOrEqual(
        toggleLeft - 4,
      );
      const geometry = await toggle.evaluate((e) => {
        const parent = e.closest('.sidebar .brand');
        const lockup = parent?.querySelector('.brand-lockup');
        if (!parent || !lockup) throw Error('toggle and brand lockup must share sidebar header');
        const a = e.getBoundingClientRect(),
          b = lockup.getBoundingClientRect();
        return {
          width: a.width,
          height: a.height,
          gap: a.left - b.right,
          centerDelta: Math.abs(a.top + a.height / 2 - b.top - b.height / 2),
        };
      });
      expect(geometry.width).toBe(32);
      expect(geometry.height).toBe(32);
      expect(geometry.gap).toBeGreaterThanOrEqual(4);
      expect(geometry.centerDelta).toBeLessThan(2);
      await expect(
        page.locator('.sidebar-bottom').getByRole('button', { name: /收起导航|展开导航/ }),
      ).toHaveCount(0);
      await toggle.focus();
      await page.keyboard.press('Enter');
      const expanded = page.getByRole('button', { name: '展开导航', exact: true });
      await expect(expanded).toBeFocused();
      await expect(expanded).toHaveAttribute('aria-expanded', 'false');
      await page.screenshot({ path: info.outputPath(`${theme}-${width}-collapsed.png`) });
      await page.keyboard.press('Enter');
      await expect(toggle).toBeFocused();
      await page.mouse.move(600, 400);
      await toggle.blur();
      await page.screenshot({ path: info.outputPath(`${theme}-${width}-expanded.png`) });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
  });
}
