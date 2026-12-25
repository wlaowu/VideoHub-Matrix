import { expect, test, type Page } from '@playwright/test';
import catalog from '../../contracts/fixtures/resource-library.json' with { type: 'json' };
import { chooseOption, expectChoice } from '../controls';
import { openChannelPolicy } from './channel-policy-fixture';

const zh = ['AUTO', 'HOT', 'VIRAL_ZH', 'ONGOING_ZH', 'COMPLETE_ZH', 'TOP_1', 'NEW_ZH', 'NONE'];
const en = ['AUTO', 'HOT', 'FULL', 'FULL_EP', 'TOP_1', 'NEW', 'NONE'];

const badge = (page: Page) => page.getByLabel('封面左上角标', { exact: true });
const save = (page: Page) => page.getByRole('button', { name: '保存频道配置', exact: true });

async function mockCatalog(page: Page) {
  await page.evaluate((fixture) => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    Reflect.set(
      bridge,
      'invoke',
      (
        command: string,
        args?: { command?: { action: string; params: { kind: string; board?: string } } },
      ) => {
        const request = args?.command;
        if (command === 'youtube_access' && request?.action === 'resource_query') {
          const { kind, board } = request.params;
          return Promise.resolve({
            ...fixture,
            validUntil: fixture.serverTime,
            data: { ...fixture.data, items: [], total: 0 },
            discovery: {
              version: 1,
              board: kind === 'discovery' ? board : undefined,
              asOf: fixture.serverTime,
              windowStart: new Date(Date.parse(fixture.serverTime) - 7 * 86400000).toISOString(),
              metrics: [],
            },
          });
        }
        return Reflect.apply(invoke, bridge, [command, args]);
      },
    );
  }, catalog.videos);
}

async function badgeOptions(page: Page) {
  const list = page.getByRole('listbox');
  await expect(list).toBeVisible();
  return list
    .getByRole('option')
    .evaluateAll((options) => options.map((el) => el.getAttribute('data-value')));
}

test('频道封面角标按剧场保存，刷新回读并在资源库显示生效策略', async ({ page }) => {
  await openChannelPolicy(page);
  const control = badge(page);
  const theater = page.getByLabel('内容剧场', { exact: true });
  await expectChoice(control, 'AUTO');
  await control.focus();
  await page.keyboard.press('ArrowDown');
  expect(await badgeOptions(page)).toEqual(zh);
  await page.keyboard.press('Escape');
  await expect(control).toBeFocused();
  await expect(save(page)).toBeDisabled();

  for (const [policy, label] of [
    ['VIRAL_ZH', '🔥 爆款'],
    ['ONGOING_ZH', '🎬 全集連載'],
    ['NONE', '无'],
  ] as const) {
    await chooseOption(control, policy);
    await save(page).click();
    await expect(save(page)).toBeDisabled();
    await page.getByRole('button', { name: '资源库', exact: true }).click();
    await expect(page.getByLabel('当前频道生效规则')).toContainText(`角标：${label}`);
    await page.getByRole('button', { name: '发布频道', exact: true }).click();
    await expectChoice(control, policy);
  }

  await chooseOption(theater, 'en');
  await expectChoice(control, 'AUTO');
  await control.click();
  expect(await badgeOptions(page)).toEqual(en);
  await page.keyboard.press('Escape');
  await chooseOption(control, 'FULL_EP');
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  await chooseOption(theater, 'zh');
  await expectChoice(control, 'NONE');
  await save(page).click();
  await expect(save(page)).toBeDisabled();
  await page.reload();
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await expectChoice(control, 'NONE');
  await chooseOption(theater, 'en');
  await expectChoice(control, 'FULL_EP');
});

const themes = [
  { name: 'soft', colorScheme: 'light', rail: 'soft' },
  { name: 'contrast', colorScheme: 'light', rail: 'contrast' },
  { name: 'obsidian', colorScheme: 'dark', rail: 'soft' },
] as const;
const viewports = [
  { width: 2560, height: 1392, scale: 1 },
  { width: 1280, height: 900, scale: 2 },
  { width: 760, height: 560, scale: 2 },
];

for (const theme of themes) {
  for (const { width, height, scale } of viewports) {
    test.describe(`${theme.name} ${width}px`, () => {
      test.use({
        viewport: { width, height },
        deviceScaleFactor: scale,
        colorScheme: theme.colorScheme,
        reducedMotion: 'reduce',
      });
      test('频道角标下拉和资源库摘要保持紧凑可操作', async ({ page }, info) => {
        await page.addInitScript(
          (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
          theme.rail,
        );
        await openChannelPolicy(page);
        const control = badge(page);
        const suffix = `${theme.name}-${width}@${scale}x.png`;
        await expect(control).toHaveCSS('height', '32px');
        await expect(page.getByLabel('标题前缀', { exact: true })).toHaveCSS('height', '32px');
        await expect(control).toHaveAttribute('translate', 'no');
        await chooseOption(control, 'ONGOING_ZH');
        await save(page).click();
        await expect(save(page)).toBeDisabled();
        await control.evaluate((element) => element.scrollIntoView({ block: 'center' }));
        await expect(control).toBeInViewport();
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({ path: info.outputPath(`badge-selected-${suffix}`) });
        await control.click();
        expect(await badgeOptions(page)).toEqual(zh);
        const menu = await page.getByRole('listbox').boundingBox();
        expect(menu).not.toBeNull();
        expect(menu!.y).toBeGreaterThanOrEqual(0);
        expect(menu!.y + menu!.height).toBeLessThanOrEqual(height + 1);
        await expect(
          page.getByRole('option', { name: '🎬 全集連載' }).locator('svg.lucide-clapperboard'),
        ).toBeVisible();
        await page.screenshot({ path: info.outputPath(`badge-options-${suffix}`) });
        await page.keyboard.press('Escape');
        await expect(control).toBeFocused();
        await mockCatalog(page);
        await page.getByRole('button', { name: '资源库', exact: true }).click();
        const summary = page.getByLabel('当前频道生效规则');
        await expect(summary).toContainText('角标：🎬 全集連載');
        await expect(summary.locator('[translate="no"]').last()).toHaveText('🎬 全集連載');
        await expect(
          page.getByRole('tabpanel', { name: '全部片源' }).getByText('暂无符合条件的资源'),
        ).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({ path: info.outputPath(`badge-resource-${suffix}`) });
      });
    });
  }
}
