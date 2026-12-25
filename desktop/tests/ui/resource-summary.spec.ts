import { test, expect, type Page } from '@playwright/test';
import summaryFixture from '../../contracts/fixtures/resource-summary-v2.json' with { type: 'json' };
import fixture from '../../contracts/fixtures/resource-library.json' with { type: 'json' };
import { installBridge } from './bridge';
import { chooseOption } from '../controls';

declare global {
  interface Window {
    __summaryTest?: {
      error: string;
      ttl: number;
      hold: boolean;
      releases: (() => void)[];
      calls: string[];
      theaters: string[];
      catalogVisible: boolean;
      catalogHold: boolean;
      catalogTtl: number;
      counts: typeof summaryFixture.data.counts;
    };
  }
}

async function install(
  page: Page,
  supported = true,
  initialError = '',
  options: {
    hold?: boolean;
    ttl?: number;
    youtube?: boolean;
    switchable?: boolean;
    catalog?: boolean;
    catalogHold?: boolean;
    catalogTtl?: number;
    discovery?: boolean;
  } = {},
) {
  await installBridge(page, true, (snapshot) => {
    snapshot.account.session_scope = 'summary-scope';
    if (options.youtube) snapshot.account.workspace_provider = 'youtube';
    if (supported) snapshot.workspace_features.push('resource_summary_v2');
  });
  await page.goto('/');
  await page.evaluate(
    ({ summary, catalog, initialError, options }) => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw Error('bridge');
      const invoke: unknown = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw Error('invoke');
      window.__summaryTest = {
        error: initialError,
        ttl: options.ttl ?? 60000,
        hold: options.hold ?? false,
        releases: [],
        calls: [],
        theaters: [],
        catalogVisible: options.catalog ?? false,
        catalogHold: options.catalogHold ?? false,
        catalogTtl: options.catalogTtl ?? 6 * 86400000,
        counts: {
          total: '3829',
          today: '125',
          week: '3790',
          liveAction: '2900',
          animation: '900',
          aiAnimation: '29',
          unknownListing: '3',
        },
      };
      Reflect.set(bridge, 'invoke', async (command: string, args: Record<string, unknown> = {}) => {
        const youtubeCommand = args.command;
        const youtubeQuery =
          options.youtube &&
          command === 'youtube_access' &&
          youtubeCommand &&
          typeof youtubeCommand === 'object' &&
          Reflect.get(youtubeCommand, 'action') === 'resource_query'
            ? Reflect.get(youtubeCommand, 'params')
            : undefined;
        if (command !== 'publisher_resource_query' && !youtubeQuery)
          return Reflect.apply(invoke, bridge, [command, args]);
        const query = youtubeQuery ?? args.query;
        if (!query || typeof query !== 'object' || !window.__summaryTest) throw Error('query');
        if (youtubeQuery && !options.switchable && Reflect.get(query, 'theater') !== 'zh')
          throw Error('缺少中文剧场参数');
        const state = window.__summaryTest;
        const kind = String(Reflect.get(query, 'kind'));
        state.calls.push(kind === 'videos' && Reflect.get(query, 'videoId') ? 'visibility' : kind);
        if (kind === 'discovery' && !options.discovery) {
          if (youtubeQuery) return { error_code: 'resource_discovery_unsupported' };
          throw { code: 'resource_discovery_unsupported' };
        }
        if (kind === 'summary') {
          state.theaters.push(String(Reflect.get(query, 'theater')));
          const captured = { error: state.error, ttl: state.ttl, counts: { ...state.counts } };
          if (state.hold) await new Promise<void>((resolve) => state.releases.push(resolve));
          if (captured.error) throw { code: captured.error };
          const wire = {
            ...summary.data,
            counts: captured.counts,
            validUntil: new Date(Date.parse(summary.data.asOf) + captured.ttl).toISOString(),
          };
          if (youtubeQuery) return { ...summary, data: wire };
          const data = { ...wire, validForMs: captured.ttl };
          return { scope: args.scope, request_id: args.request, result: { kind, data } };
        }
        const filters: unknown = Reflect.get(query, 'filters');
        if (youtubeQuery) {
          if (kind === 'video') {
            return {
              ...catalog.video,
              data: {
                ...catalog.video.data,
                items: catalog.video.data.items.map((row) => ({ ...row, durationSeconds: 2401 })),
              },
            };
          }
          const visible = state.catalogVisible;
          if (kind === 'videos' && state.catalogHold)
            await new Promise<void>((resolve) => state.releases.push(resolve));
          const now = Date.now();
          const serverTime = new Date(now).toISOString();
          const expires = new Date(now + state.catalogTtl).toISOString();
          const items = visible
            ? catalog.videos.data.items.map((row) => ({
                ...row,
                durationSeconds: 2401,
                thumbnail: null,
                catalogPublishedAt: new Date(now).toISOString(),
                firstIngestedAt: new Date(now + state.catalogTtl - 7 * 86400000).toISOString(),
                expiresAt: expires,
              }))
            : [];
          return {
            ...catalog.videos,
            data: { items, page: 1, pageSize: 20, total: items.length },
            serverTime,
            validUntil: items.length ? expires : serverTime,
            ...(kind === 'discovery' && {
              discovery: {
                board: Reflect.get(query, 'board'),
                version: 1,
                asOf: serverTime,
                windowStart: new Date(now - 7 * 86400000).toISOString(),
                metrics: items.map(({ id }, i) => ({
                  id,
                  rank: i + 1,
                  growth: null,
                  observedFrom: null,
                  observedTo: null,
                  checkedAt: serverTime,
                })),
              },
            }),
          };
        }
        const pageNo =
          filters && typeof filters === 'object' ? Number(Reflect.get(filters, 'page')) : 1;
        const now = Date.now(),
          expires = now + 6 * 86400000;
        const data = {
          ...catalog.videos.data,
          page: pageNo,
          total: 3829,
          serverTime: new Date(now).toISOString(),
          validUntil: new Date(expires).toISOString(),
          validForMs: 6 * 86400000,
          items: catalog.videos.data.items.map((row) => ({
            ...row,
            thumbnail: null,
            catalogPublishedAt: new Date(now).toISOString(),
            firstIngestedAt: new Date(now - 86400000).toISOString(),
            expiresAt: new Date(expires).toISOString(),
          })),
        };
        return { scope: args.scope, request_id: args.request, result: { kind, data } };
      });
    },
    { summary: summaryFixture, catalog: fixture, initialError, options },
  );
  await page.getByRole('button', { name: '资源库', exact: true }).click();
}
const overview = (page: Page) => page.getByRole('region', { name: '资源概览', exact: true });
const count = (page: Page, label: string) =>
  overview(page)
    .locator('dl > div')
    .filter({ has: page.locator('dt', { hasText: label }) })
    .locator('dd');

const summaryCalls = (page: Page) =>
  page.evaluate(() => window.__summaryTest!.calls.filter((kind) => kind === 'summary').length);
const releaseSummary = (page: Page) =>
  page.evaluate(() => {
    window.__summaryTest!.hold = false;
    window.__summaryTest!.releases.splice(0).forEach((release) => release());
  });

for (const [width, theme] of [
  [1280, 'light'],
  [608, 'dark'],
] as const) {
  test(`summary loading skeleton reserves metrics at ${width}px ${theme}`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 650 });
    await install(page, true, '', { hold: true });
    await page.evaluate((value) => {
      document.documentElement.dataset.theme = value;
    }, theme);
    const panel = overview(page);
    await expect(panel.locator('.resource-summary-skeleton')).toHaveCount(6);
    await expect(panel.getByRole('status')).toHaveText('正在读取统计…');
    await expect(panel.locator('dl')).toHaveAttribute('aria-busy', 'true');
    expect(await panel.locator('dd').allTextContents()).not.toContain('—');
    const height = (await panel.locator('dl').boundingBox())!.height;
    const animation = await panel
      .locator('.resource-summary-skeleton')
      .first()
      .evaluate((node) => getComputedStyle(node).animationName);
    expect(animation).not.toBe('none');
    await panel.screenshot({ path: info.outputPath(`loading-${width}-${theme}.png`) });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    expect(
      await panel
        .locator('.resource-summary-skeleton')
        .first()
        .evaluate((node) => getComputedStyle(node).animationName),
    ).toBe('none');
    await releaseSummary(page);
    await expect(count(page, '今日新增')).toHaveText('125');
    await expect(panel.locator('.resource-summary-skeleton')).toHaveCount(0);
    await expect(panel.getByRole('status')).toHaveCount(0);
    expect(
      Math.abs((await panel.locator('dl').boundingBox())!.height - height),
    ).toBeLessThanOrEqual(1);
  });
}

test('summary refreshes before expiry and lets one pending renewal finish after the old deadline', async ({
  page,
}) => {
  await page.clock.install();
  await install(page);
  await expect(count(page, '今日新增')).toHaveText('125');
  await page.evaluate(() => {
    window.__summaryTest!.hold = true;
    window.__summaryTest!.counts = {
      total: '3832',
      today: '126',
      week: '3791',
      liveAction: '2901',
      animation: '901',
      aiAnimation: '30',
      unknownListing: '3',
    };
  });
  await page.clock.runFor(48000);
  expect(await summaryCalls(page)).toBe(1);
  await page.clock.runFor(2500);
  await expect.poll(() => summaryCalls(page)).toBe(2);
  await expect(overview(page).getByRole('status')).toHaveText('更新中');
  await expect(count(page, '今日新增')).toHaveText('125');
  await expect(overview(page).locator('.resource-summary-skeleton')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  expect(await summaryCalls(page)).toBe(2);
  await page.clock.runFor(12000);
  await expect(overview(page).locator('.resource-summary-skeleton')).toHaveCount(6);
  expect(await summaryCalls(page)).toBe(2);
  await releaseSummary(page);
  await expect(overview(page).locator('dd')).toHaveText([
    '126',
    '3,791',
    '3,832',
    '2,901',
    '901',
    '30',
  ]);
  await expect(overview(page).getByRole('alert')).toHaveCount(0);
});

test('summary expiry keeps loading during the conservative wait and recovers from going offline', async ({
  page,
  context,
}) => {
  await page.clock.install();
  await install(page, true, '', { hold: true, ttl: 8000 });
  await expect.poll(() => page.evaluate(() => window.__summaryTest!.releases.length)).toBe(1);
  await page.clock.runFor(1500);
  await releaseSummary(page);
  await expect(count(page, '今日新增')).toHaveText('125');
  await page.evaluate(() => {
    window.__summaryTest!.hold = true;
  });
  await page.clock.runFor(6600);
  await expect(overview(page).locator('.resource-summary-skeleton')).toHaveCount(6);
  await expect(overview(page).getByRole('status')).toHaveText('正在读取统计…');
  expect(await summaryCalls(page)).toBe(1);
  await context.setOffline(true);
  await page.clock.runFor(1600);
  expect(await summaryCalls(page)).toBe(1);
  await expect(overview(page).getByRole('status')).toHaveCount(0);
  await expect(overview(page).getByRole('alert')).toContainText('暂时无法连接资源服务');
  await context.setOffline(false);
  await expect.poll(() => summaryCalls(page)).toBe(2);
  await releaseSummary(page);
  await expect(count(page, '今日新增')).toHaveText('125');
});

test('summary short leases revalidate only at expiry and failures stop showing loading', async ({
  page,
}) => {
  const time = new Date('2026-11-03T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await install(page, true, '', { ttl: 15000 });
  await expect(count(page, '今日新增')).toHaveText('125');
  await page.evaluate(() => {
    window.__summaryTest!.error = 'resource_timeout';
  });
  await page.clock.runFor(14999);
  expect(await summaryCalls(page)).toBe(1);
  await page.clock.runFor(2);
  await expect(overview(page).getByRole('alert')).toContainText('读取资源超时');
  await expect(count(page, '今日新增')).toHaveText('—');
  await expect(overview(page).getByRole('status')).toHaveCount(0);
  await expect(overview(page).locator('.resource-summary-skeleton')).toHaveCount(0);
  expect(await summaryCalls(page)).toBe(2);
  await page.evaluate(() => {
    window.__summaryTest!.ttl = 60000;
    window.__summaryTest!.error = '';
  });
  await overview(page).getByRole('button', { name: '重试统计' }).click();
  await expect(count(page, '今日新增')).toHaveText('125');
});

test('summary does not renew offline or hidden and clears expired hidden values before returning', async ({
  page,
  context,
}) => {
  await page.clock.install();
  await install(page);
  await expect(count(page, '今日新增')).toHaveText('125');
  await context.setOffline(true);
  await page.clock.runFor(55000);
  expect(await summaryCalls(page)).toBe(1);
  await context.setOffline(false);
  await expect.poll(() => summaryCalls(page)).toBe(2);
  await expect(overview(page).locator('dl')).toHaveAttribute('aria-busy', 'false');
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.clock.runFor(65000);
  expect(await summaryCalls(page)).toBe(2);
  await page.evaluate(() => {
    window.__summaryTest!.hold = true;
    window.dispatchEvent(new Event('focus'));
  });
  await expect(overview(page).locator('.resource-summary-skeleton')).toHaveCount(6);
  await releaseSummary(page);
  await expect(count(page, '今日新增')).toHaveText('125');
});

for (const theme of [
  { name: 'soft-light', scheme: 'light', rail: 'soft' },
  { name: 'blue-contrast', scheme: 'light', rail: 'contrast' },
  { name: 'obsidian', scheme: 'dark', rail: 'soft' },
] as const) {
  for (const { width, height, scale } of [
    { width: 2560, height: 1392, scale: 1 },
    { width: 1280, height: 900, scale: 2 },
    { width: 760, height: 560, scale: 2 },
  ]) {
    test.describe(`第二批统计失焦像素 ${theme.name} ${width}`, () => {
      test.use({
        viewport: { width, height },
        deviceScaleFactor: scale,
        colorScheme: theme.scheme,
        reducedMotion: 'reduce',
      });
      test('服务端租期到期时统计静默撤显，回焦自动恢复', async ({ page }, info) => {
        await page.addInitScript(
          (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
          theme.rail,
        );
        await page.clock.install();
        await install(page, true, '', { youtube: true, ttl: 8200, discovery: true, catalog: true });
        const panel = overview(page);
        await expect(count(page, '今日新增')).toHaveText('125');
        await page.evaluate(() => window.dispatchEvent(new Event('blur')));
        await page.clock.runFor(9000);
        await expect(panel.getByText('—', { exact: true })).toHaveCount(6);
        await expect(panel.getByRole('alert')).toHaveCount(0);
        expect(await summaryCalls(page)).toBe(1);
        await page.evaluate(() => document.fonts.ready);
        await expect(panel).toBeInViewport();
        await page.screenshot({
          path: info.outputPath(
            `pm011-summary-idle-${theme.name}-${width}x${height}@${scale}x.png`,
          ),
          animations: 'disabled',
        });
        await page.evaluate(() => window.dispatchEvent(new Event('focus')));
        await expect(count(page, '今日新增')).toHaveText('125');
        expect(await summaryCalls(page)).toBe(2);
      });
    });
  }
}

test('summary failed renewal retains only the original lease and authorization denial clears it', async ({
  page,
}) => {
  await page.clock.install();
  await install(page);
  await expect(count(page, '今日新增')).toHaveText('125');
  await page.evaluate(() => {
    window.__summaryTest!.error = 'resource_network';
  });
  await page.clock.runFor(50500);
  await expect(overview(page).getByRole('alert')).toContainText('当前显示上次统计结果');
  await expect(count(page, '今日新增')).toHaveText('125');
  await expect(overview(page).getByRole('status')).toHaveCount(0);
  expect(await summaryCalls(page)).toBe(2);
  await page.clock.runFor(10000);
  await expect(count(page, '今日新增')).toHaveText('—');
  await expect(overview(page).getByRole('alert')).toContainText('暂时无法连接资源服务');
  expect(await summaryCalls(page)).toBe(3);
  await page.evaluate(() => {
    window.__summaryTest!.error = '';
  });
  await overview(page).getByRole('button', { name: '重试统计' }).click();
  await expect(count(page, '今日新增')).toHaveText('125');
  await page.evaluate(() => {
    window.__summaryTest!.error = 'resource_access';
  });
  await page.getByRole('button', { name: '刷新资源', exact: true }).click();
  await expect(overview(page)).toHaveCount(0);
  await expect(page.locator('.resource-card')).toHaveCount(0);
});

test('summary ignores a held response from an account scope that has been replaced', async ({
  page,
}) => {
  await page.clock.install();
  await install(page, true, '', { hold: true });
  await expect(overview(page).locator('.resource-summary-skeleton')).toHaveCount(6);
  await page.evaluate(() => {
    window.__publisherTest!.snapshot.account.session_scope = 'replacement-summary-scope';
    window.__summaryTest!.counts.today = '128';
    window.__summaryTest!.hold = false;
  });
  await page.clock.runFor(2500);
  await expect(count(page, '今日新增')).toHaveText('128');
  await releaseSummary(page);
  await expect(count(page, '今日新增')).toHaveText('128');
  await expect(overview(page).getByRole('alert')).toHaveCount(0);
});

for (const width of [2560, 1280, 760, 608]) {
  for (const theme of ['light', 'dark']) {
    test(`resource overview shows authoritative counts at ${width}px ${theme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: width < 1000 ? 560 : 900 });
      await install(page);
      await page.evaluate((value) => {
        document.documentElement.dataset.theme = value;
      }, theme);
      await expect(count(page, '今日新增')).toHaveText('125');
      await expect(count(page, '近 7 天新增')).toHaveText('3,790');
      await expect(count(page, '当前可用视频')).toHaveText('3,829');
      await expect(count(page, '漫剧 / 动画')).toHaveText('900');
      await expect(overview(page)).toContainText('3 项上架时间未记录，未计入新增');
      const bounds = await overview(page).evaluate((node) => ({
        width: node.clientWidth,
        scroll: node.scrollWidth,
      }));
      expect(bounds.scroll).toBeLessThanOrEqual(bounds.width + 1);
      await page.screenshot({ path: info.outputPath(`summary-${width}-${theme}.png`) });
    });
  }
}

test('summary is independent of filters and refresh failures retain valid previous values for retry', async ({
  page,
}) => {
  await install(page);
  await expect(count(page, '今日新增')).toHaveText('125');
  const initial = await page.evaluate(
    () => window.__summaryTest!.calls.filter((kind) => kind === 'summary').length,
  );
  await chooseOption(page.getByLabel('资源类型', { exact: true }), 'animation');
  await expect(count(page, '当前可用视频')).toHaveText('3,829');
  expect(
    await page.evaluate(
      () => window.__summaryTest!.calls.filter((kind) => kind === 'summary').length,
    ),
  ).toBe(initial);
  await page.evaluate(() => {
    window.__summaryTest!.error = 'resource_network';
  });
  await page.getByRole('button', { name: '刷新资源', exact: true }).click();
  await expect(overview(page).getByRole('alert')).toContainText('当前显示上次统计结果');
  await expect(count(page, '今日新增')).toHaveText('125');
  await page.evaluate(() => {
    window.__summaryTest!.error = '';
    window.__summaryTest!.counts.today = '126';
  });
  await overview(page).getByRole('button', { name: '重试统计' }).click();
  await expect(count(page, '今日新增')).toHaveText('126');
  await expect(page.getByLabel('资源类型', { exact: true })).toContainText('漫剧 / 动画');
});

test('summary expires using server TTL and reads a fresh snapshot automatically', async ({
  page,
}) => {
  const time = new Date();
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await install(page);
  await expect(count(page, '今日新增')).toHaveText('125');
  await page.evaluate(() => {
    window.__summaryTest!.ttl = 350;
  });
  await page.getByRole('button', { name: '刷新资源', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(() => window.__summaryTest!.calls.filter((kind) => kind === 'summary').length),
    )
    .toBe(2);
  await page.evaluate(() => {
    window.__summaryTest!.ttl = 60000;
    window.__summaryTest!.counts.today = '127';
  });
  await page.clock.runFor(349);
  await expect(count(page, '今日新增')).toHaveText('125');
  await page.clock.runFor(2);
  await expect(count(page, '今日新增')).toHaveText('127');
});

test('unsupported statistics stays separate from the catalogue and unknown counts are never zero', async ({
  page,
}) => {
  await install(page);
  await page.evaluate(() => {
    window.__summaryTest!.error = 'resource_summary_unsupported';
  });
  await page.getByRole('button', { name: '刷新资源', exact: true }).click();
  await expect(overview(page).getByRole('alert')).toContainText('平台统计服务待更新');
  await expect(count(page, '今日新增')).toHaveText('—');
  await page.getByLabel('搜索资源', { exact: true }).scrollIntoViewIfNeeded();
  await expect(page.locator('.resource-card')).toHaveCount(1);
  await page.evaluate(() => {
    window.__summaryTest!.error = 'resource_access';
  });
  await overview(page).getByRole('button', { name: '重试统计' }).click();
  await expect(overview(page)).toHaveCount(0);
  await expect(page.locator('.resource-card')).toHaveCount(0);
});

test('legacy native versions do not send an unsupported summary query', async ({ page }) => {
  await install(page, false);
  await expect(overview(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.__summaryTest!.calls.includes('summary'))).toBe(false);
});

test('initial unavailable statistics remain unknown and precise large values fit a narrow window', async ({
  page,
}) => {
  await page.setViewportSize({ width: 608, height: 560 });
  await install(page, true, 'resource_summary_unsupported');
  await expect(overview(page).getByRole('alert')).toContainText('平台统计服务待更新');
  await expect(count(page, '今日新增')).toHaveText('—');
  await page.evaluate(() => {
    window.__summaryTest!.error = '';
    window.__summaryTest!.counts = {
      total: '99999999999999999999',
      liveAction: '99999999999999999999',
      today: '0',
      week: '0',
      animation: '0',
      aiAnimation: '0',
      unknownListing: '0',
    };
  });
  await overview(page).getByRole('button', { name: '重试统计' }).click();
  await expect(count(page, '当前可用视频')).toHaveText('99,999,999,999,999,999,999');
  const sizes = await overview(page).evaluate((node) => ({
    width: node.clientWidth,
    scroll: node.scrollWidth,
  }));
  expect(sizes.scroll).toBeLessThanOrEqual(sizes.width + 1);
  await expect(count(page, '今日新增')).toHaveText('0');
});

test('YouTube overview adapts server timestamps and rejects a summary lease beyond one minute', async ({
  page,
}) => {
  await install(page, true, '', { youtube: true });
  await expect(count(page, '当前可用视频')).toHaveText('3,829');
  await expect(overview(page).getByRole('alert')).toHaveCount(0);
  await page.evaluate(() => {
    window.__summaryTest!.ttl = 60_001;
  });
  await page.getByRole('button', { name: '刷新资源', exact: true }).click();
  await expect(overview(page).getByRole('alert')).toContainText('资料格式不兼容');
  await expect(count(page, '当前可用视频')).toHaveText('3,829');
});

test('active YouTube catalog revalidates while open and drops withdrawn items', async ({
  page,
}) => {
  await page.clock.install();
  await install(page, true, '', { youtube: true, catalog: true });
  const cards = page.locator('.resource-card');
  await expect(cards).toHaveCount(1);
  const calls = () =>
    page.evaluate(() => window.__summaryTest!.calls.filter((kind) => kind === 'videos').length);
  const initial = await calls();
  await page.evaluate(() => {
    window.__summaryTest!.catalogVisible = false;
  });
  await page.clock.runFor(30_000);
  await expect(cards).toHaveCount(1);
  expect(await calls()).toBe(initial);
  await page.clock.runFor(30_100);
  await expect(cards).toHaveCount(0);
  expect(await calls()).toBe(initial + 1);
});

async function catalogActivity(page: Page) {
  return page.evaluate(() => {
    const { calls } = window.__summaryTest!;
    return ['summary', 'discovery', 'videos', 'visibility'].map(
      (kind) => calls.filter((request) => request === kind).length,
    );
  });
}

test('YouTube visible blur keeps initial loading and drawer, pauses polling and rechecks on focus', async ({
  page,
}, info) => {
  await page.clock.install();
  await install(page, true, '', {
    youtube: true,
    catalog: true,
    catalogHold: true,
    discovery: true,
  });
  const catalog = page.getByRole('list', { name: '视频资源', exact: true });
  const drawer = page.getByRole('dialog', { name: '资源详情' });
  await expect.poll(() => page.evaluate(() => window.__summaryTest!.releases.length)).toBe(1);
  await page.evaluate(() => {
    if (document.visibilityState !== 'visible') throw Error('Expected visible window');
    window.dispatchEvent(new Event('blur'));
    window.__summaryTest!.catalogHold = false;
  });
  await expect(page.getByText('正在读取资源…', { exact: true })).toBeVisible();
  await releaseSummary(page);
  await expect(catalog.locator('.resource-card')).toHaveCount(1);
  await catalog.getByRole('button', { name: /查看详情：/ }).click();
  await expect(drawer.getByRole('region', { name: '资源概况' })).toBeVisible();
  const initial = await catalogActivity(page);
  await page.clock.runFor(61_000);
  expect(await catalogActivity(page)).toEqual(initial);
  await expect(catalog.locator('.resource-card')).toHaveCount(1);
  await expect(drawer).toBeVisible();
  for (const [width, height] of [
    [2560, 1392],
    [1280, 900],
  ]) {
    await page.setViewportSize({ width, height });
    for (const [name, theme, rail] of [
      ['soft', 'light', 'soft'],
      ['contrast', 'light', 'contrast'],
      ['obsidian', 'dark', 'soft'],
    ]) {
      await page.evaluate(
        ({ theme, rail }) => {
          document.documentElement.dataset.theme = theme;
          const shell = document.querySelector<HTMLElement>('.app-shell');
          if (shell) shell.dataset.rail = rail;
        },
        { theme, rail },
      );
      const bounds = await drawer.boundingBox();
      expect(bounds && bounds.x + bounds.width).toBeLessThanOrEqual(width);
      await page.screenshot({ path: info.outputPath(`resource-blur-${name}-${width}.png`) });
    }
  }
  expect(await catalogActivity(page)).toEqual(initial);

  await page.evaluate(() => {
    Object.assign(window.__summaryTest!, { catalogHold: true, catalogVisible: false });
    window.dispatchEvent(new Event('focus'));
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect
    .poll(() => catalogActivity(page))
    .toEqual(initial.map((n, i) => n + (i === 1 ? 0 : 1)));
  await expect(catalog.locator('.resource-card')).toHaveCount(1);
  await expect(drawer).toBeVisible();
  await releaseSummary(page);
  await expect(drawer).toHaveCount(0);
  await expect(catalog).toHaveCount(0);
  await expect(page.getByText('该资源已不可见，已移出当前列表。', { exact: false })).toBeVisible();
});

test('YouTube background expiry retracts leased cards and restores once on visibility', async ({
  page,
}) => {
  await page.clock.install();
  await install(page, true, '', {
    youtube: true,
    catalog: true,
    catalogTtl: 15_000,
    ttl: 12_000,
    discovery: true,
  });
  const catalog = page.getByRole('list', { name: '视频资源', exact: true });
  const latest = page.getByRole('tabpanel', { name: '最新上架', exact: true });
  const drawer = page.getByRole('dialog', { name: '资源详情' });
  await expect(catalog.getByRole('listitem')).toHaveCount(1);
  await page.getByRole('tab', { name: '最新上架', exact: true }).click();
  await latest.getByRole('button', { name: /查看详情：/ }).click();
  await expect(drawer.getByRole('region', { name: '资源概况' })).toBeVisible();
  const initial = await catalogActivity(page);
  await page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.runFor(16_000);
  await expect(drawer).toHaveCount(0);
  await expect(catalog).toHaveCount(0);
  await expect(latest.getByRole('listitem')).toHaveCount(0);
  await expect(count(page, '今日新增')).toHaveText('—');
  expect(await catalogActivity(page)).toEqual(initial);

  await page.evaluate(() => {
    window.__summaryTest!.catalogVisible = false;
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('focus'));
  });
  await expect(count(page, '今日新增')).toHaveText('125');
  await expect
    .poll(() => catalogActivity(page))
    .toEqual([initial[0] + 1, initial[1] + 1, initial[2], initial[3]]);
  await expect(latest.getByText('暂无可展示资源。')).toBeVisible();
  await page.getByRole('tab', { name: '全部片源', exact: true }).click();
  await expect(page.getByText('暂无符合条件的资源')).toBeVisible();
});

test('unbound theater preview discards late responses across zh en zh', async ({ page }) => {
  await install(page, true, '', { youtube: true, hold: true, switchable: true });
  const selector = page.getByLabel('预览剧场', { exact: true });
  const history = () => page.evaluate(() => window.__summaryTest!.theaters);
  await expect.poll(history).toEqual(['zh']);
  await page.evaluate(() => {
    window.__summaryTest!.counts.today = '126';
  });
  await chooseOption(selector, 'en');
  await expect.poll(history).toEqual(['zh', 'en']);
  await page.evaluate(() => {
    window.__summaryTest!.counts.today = '127';
  });
  await chooseOption(selector, 'zh');
  await expect.poll(history).toEqual(['zh', 'en', 'zh']);
  await page.evaluate(() => window.__summaryTest!.releases.pop()?.());
  await expect(count(page, '今日新增')).toHaveText('127');
  await releaseSummary(page);
  await expect(count(page, '今日新增')).toHaveText('127');
});
