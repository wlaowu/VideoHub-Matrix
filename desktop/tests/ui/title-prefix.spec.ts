import { expect, test } from '@playwright/test';
import { chooseOption, expectChoice } from '../controls';
import { openChannelPolicy } from './channel-policy-fixture';

test('英文电影表情前缀保存后在频道和资源库逐字回显', async ({ page }) => {
  await openChannelPolicy(page);
  const prefix = page.getByLabel('标题前缀', { exact: true });
  const save = page.getByRole('button', { name: '保存频道配置' });
  await chooseOption(page.getByLabel('内容剧场', { exact: true }), 'en');
  await expectChoice(prefix, '[FULL MOVIE]');
  for (const text of ['»FULL MOVIE« 💤', '»FULL MOVIE« 🏍', '»FULL MOVIE« 💍']) {
    await chooseOption(prefix, text);
    await save.click();
    await expect(save).toBeDisabled();
    await page.getByRole('button', { name: '资源库', exact: true }).click();
    const summaryPrefix = page.getByLabel('当前频道生效规则').getByText(text, { exact: true });
    await expect(summaryPrefix).toBeVisible();
    await page.setViewportSize({ width: 760, height: 560 });
    await page.evaluate(() => document.fonts.ready);
    expect(await summaryPrefix.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('button', { name: '修改频道规则' }).click();
    await expectChoice(prefix, text);
    await expect(page.getByLabel('自定义前缀')).toHaveCount(0);
  }
  await chooseOption(prefix, 'custom');
  await page.getByLabel('自定义前缀', { exact: true }).fill('Movie 💍');
  await expect(save).toBeDisabled();
});

for (const { colorScheme, youtube } of [
  { colorScheme: 'light', youtube: false },
  { colorScheme: 'dark', youtube: false },
  { colorScheme: 'light', youtube: true },
] as const) {
  test(`频道标题前缀可保存、回读并保留失败草稿 · ${youtube ? '2.0' : '1.0'} ${colorScheme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await openChannelPolicy(page, true, false, youtube);
    const prefix = page.getByLabel('标题前缀', { exact: true });
    const theater = page.getByLabel('内容剧场', { exact: true });
    const save = page.getByRole('button', { name: '保存频道配置' });
    await expectChoice(prefix, '【全集搶先看】');
    await chooseOption(prefix, '【精選全集短劇】');
    await chooseOption(prefix, 'custom');
    const custom = page.getByLabel('自定义前缀', { exact: true });
    await custom.fill('不允许#前缀');
    await expect(save).toBeDisabled();
    await custom.fill('【全集抢先看】');
    await page.evaluate(() => Reflect.set(window, '__failChannelPolicySave', true));
    await save.click();
    await expect(page.getByRole('alert')).toContainText('合成频道配置保存失败');
    await expectChoice(prefix, 'custom');
    await expect(custom).toHaveValue('【全集抢先看】');
    await expect(save).toBeEnabled();
    await page.evaluate(() => Reflect.set(window, '__failChannelPolicySave', false));
    await save.click();
    await expectChoice(prefix, '【全集搶先看】');
    await chooseOption(theater, 'en');
    await expectChoice(prefix, '[FULL MOVIE]');
    const warning = page.getByText(/解说片源也会添加此前缀/);
    await expect(warning).toHaveCount(youtube ? 1 : 0);
    await chooseOption(prefix, '[COMPLETE SERIES]');
    await save.click();
    await expectChoice(prefix, '[COMPLETE SERIES]');
    await chooseOption(prefix, 'none');
    await save.click();
    await expect(save).toBeDisabled();
    await page.getByRole('button', { name: '资源库', exact: true }).click();
    await page.getByRole('button', { name: '发布频道', exact: true }).click();
    await expectChoice(theater, 'en');
    await expectChoice(prefix, 'none');
    await expect(warning).toHaveCount(0);
    for (const width of [1280, 760]) {
      await page.setViewportSize({ width, height: width === 1280 ? 900 : 560 });
      await expect(prefix).toBeVisible();
      const box = await prefix.boundingBox();
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
    }
  });
}
