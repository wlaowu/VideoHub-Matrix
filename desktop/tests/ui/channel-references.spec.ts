import { expect, test, type Page } from '@playwright/test';
import { chooseOption } from '../controls';
import { openChannelPolicy } from './channel-policy-fixture';

const rawDescription = '真實採集簡介\n保留原文與換行。';

async function mockReferences(page: Page, slowEnglish = false) {
  await page.evaluate(
    ({ rawDescription, slowEnglish }) => {
      const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
      const invoke = Reflect.get(bridge, 'invoke');
      Reflect.set(window, '__copiedReference', []);
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: async (value: string) => Reflect.get(window, '__copiedReference').push(value),
        },
      });
      Reflect.set(
        bridge,
        'invoke',
        async (
          name: string,
          args: {
            command?: {
              action?: string;
              query?: { theater: string; genre?: string; page?: number };
            };
          },
        ) => {
          if (name !== 'youtube_access' || args?.command?.action !== 'channel_references')
            return Reflect.apply(invoke, bridge, [name, args]);
          const query = args.command.query;
          if (!query) throw Error('Expected reference query');
          window.__publisherTest!.calls.push({ command: name, args });
          const page = query.page ?? 1;
          const items = [
            {
              channel_id: 'UC-source',
              title: query.theater === 'zh' ? `真實頻道 ${page}` : 'Real Channel',
              genre: 'live_action',
              subscriber_count: '18446744073709551615',
              description: rawDescription,
            },
          ];
          const reply = {
            total: query.genre === 'animation' ? 0 : 24,
            page,
            page_size: 12,
            items: query.genre === 'animation' ? [] : items,
          };
          if (slowEnglish && query.theater === 'en')
            return new Promise((resolve) =>
              Reflect.set(window, '__resolveReference', () => resolve(reply)),
            );
          return reply;
        },
      );
    },
    { rawDescription, slowEnglish },
  );
}

test('未绑定可查频道参考，按剧场及赛道筛选、翻页并复制原文', async ({ page }) => {
  await openChannelPolicy(page, false);
  await mockReferences(page);
  const trigger = page.getByRole('button', { name: '频道参考', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: '频道参考' });
  await expect(dialog.getByRole('button', { name: '中文剧场' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(dialog.getByText('粉丝 18,446,744,073,709,551,615')).toBeVisible();
  await dialog.getByRole('button', { name: '下一页频道参考' }).click();
  await expect(dialog.getByRole('heading', { name: '真實頻道 2' })).toBeVisible();
  await dialog.getByRole('button', { name: '复制名称' }).click();
  await dialog.getByRole('button', { name: '复制简介' }).click();
  await expect(dialog.getByRole('status')).toContainText('已复制简介');
  expect(await page.evaluate(() => Reflect.get(window, '__copiedReference'))).toEqual([
    '真實頻道 2',
    rawDescription,
  ]);
  await dialog.getByRole('button', { name: '英文剧场' }).click();
  await expect(dialog.getByRole('heading', { name: 'Real Channel' })).toBeVisible();
  await chooseOption(dialog.getByLabel('赛道', { exact: true }), 'animation');
  await expect(dialog.getByText('当前筛选下暂无频道参考。')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(
    await page.evaluate(() =>
      window
        .__publisherTest!.calls.filter(
          (call) =>
            call.command === 'youtube_access' &&
            JSON.stringify(call.args).includes('channel_references'),
        )
        .map((call) => call.args),
    ),
  ).toEqual([
    { command: { action: 'channel_references', query: { theater: 'zh', page: 1 } } },
    { command: { action: 'channel_references', query: { theater: 'zh', page: 2 } } },
    { command: { action: 'channel_references', query: { theater: 'en', page: 1 } } },
    {
      command: {
        action: 'channel_references',
        query: { theater: 'en', genre: 'animation', page: 1 },
      },
    },
  ]);
});

test('离开或切换筛选后迟到的频道参考不覆盖当前列表', async ({ page }) => {
  await openChannelPolicy(page);
  await mockReferences(page, true);
  const trigger = page.getByRole('button', { name: '频道参考', exact: true });
  const dialog = page.getByRole('dialog', { name: '频道参考' });
  await trigger.click();
  await dialog.getByRole('button', { name: '英文剧场' }).click();
  await page.waitForFunction(() => typeof Reflect.get(window, '__resolveReference') === 'function');
  await dialog.getByRole('button', { name: '中文剧场' }).click();
  await page.evaluate(() => Reflect.get(window, '__resolveReference')());
  await expect(dialog.getByRole('heading', { name: '真實頻道 1' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Real Channel' })).toHaveCount(0);
  await dialog.getByRole('button', { name: '英文剧场' }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await trigger.click();
  await page.evaluate(() => Reflect.get(window, '__resolveReference')());
  await expect(dialog.getByRole('heading', { name: '真實頻道 1' })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Real Channel' })).toHaveCount(0);
});

test('会话切换关闭旧频道参考；新会话按当前频道剧场读取', async ({ page }) => {
  await openChannelPolicy(page);
  await mockReferences(page, true);
  const trigger = page.getByRole('button', { name: '频道参考', exact: true });
  const dialog = page.getByRole('dialog', { name: '频道参考' });
  await trigger.click();
  await dialog.getByRole('button', { name: '英文剧场' }).click();
  await page.waitForFunction(() => typeof Reflect.get(window, '__resolveReference') === 'function');
  await page.evaluate(() => {
    const snapshot = window.__publisherTest!.snapshot;
    snapshot.account.session_scope = '2'.repeat(32);
    snapshot.settings!.channel_theater!.theater = 'en';
  });
  await expect(dialog).toHaveCount(0);
  await page.evaluate(() => Reflect.get(window, '__resolveReference')());
  await mockReferences(page);
  await trigger.click();
  await expect(dialog.getByRole('button', { name: '英文剧场' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(dialog.getByRole('heading', { name: 'Real Channel' })).toBeVisible();
});

for (const theme of [
  { scheme: 'light', rail: 'soft', name: 'soft-light' },
  { scheme: 'light', rail: 'contrast', name: 'blue-contrast' },
  { scheme: 'dark', rail: 'soft', name: 'obsidian' },
] as const) {
  test(`${theme.name} 频道参考 @2x 视觉和键盘焦点`, async ({ browser }, info) => {
    const context = await browser.newContext({
      deviceScaleFactor: 2,
      colorScheme: theme.scheme,
      reducedMotion: 'reduce',
      baseURL: info.project.use.baseURL,
    });
    try {
      const page = await context.newPage();
      await page.addInitScript(
        (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
        theme.rail,
      );
      await openChannelPolicy(page, false);
      await mockReferences(page);
      await page.getByRole('button', { name: '频道参考', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: '频道参考' });
      await expect(dialog.getByRole('heading', { name: '真實頻道 1' })).toBeVisible();
      for (const [width, height] of [
        [2560, 1392],
        [1280, 900],
        [760, 560],
      ]) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => document.fonts.ready);
        const box = await dialog.boundingBox();
        expect(box!.x).toBeGreaterThan(0);
        expect(box!.x + box!.width).toBeLessThan(width);
        expect(box!.y + box!.height).toBeLessThan(height);
        await page.screenshot({
          path: info.outputPath(`references-${theme.name}-${width}@2x.png`),
        });
      }
      for (const key of ['Tab', 'Shift+Tab']) {
        await page.keyboard.press(key);
        expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(
          true,
        );
      }
    } finally {
      await context.close();
    }
  });
}
