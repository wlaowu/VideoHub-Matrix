import { expect, test } from '@playwright/test';
import { activeAccount, navigation, openYouTube } from './youtube-account-fixture';

test('浅色点阵跟随主题，切换时保留操作和设置布局', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await openYouTube(page, { youtubeAccount: activeAccount }, true);
  await page.goto('/');
  await navigation(page).getByRole('button', { name: '应用设置' }).click();
  const panel = page.locator('.main-content');
  const controls = page.getByRole('group', { name: '外观', exact: true });
  const layout = await controls.boundingBox();
  const expectDotPaper = async () => {
    const pattern = await panel.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        hasIllustration: style.backgroundImage.includes('url('),
        tiles: style.backgroundSize.split(', ').filter((size) => size !== 'auto'),
        gradients: style.backgroundImage.match(/linear-gradient\(/g)?.length,
      };
    });
    expect(pattern).toEqual({ hasIllustration: false, tiles: ['10px 10px'], gradients: 1 });
  };
  await expectDotPaper();
  await expect(page.locator('.settings-bento-card').first()).toHaveCSS('background-image', 'none');
  await controls.getByRole('button', { name: '深色', exact: true }).click();
  await expect(panel).toHaveCSS('background-image', 'none');
  expect(await controls.boundingBox()).toEqual(layout);
  await controls.getByRole('button', { name: '浅色', exact: true }).click();
  await expectDotPaper();
  await navigation(page).getByRole('button', { name: '任务工作台' }).click();
  await expectDotPaper();
  await page.emulateMedia({ forcedColors: 'active' });
  await expect(panel).toHaveCSS('background-image', 'none');
});
