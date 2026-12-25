import { chooseOption } from '../controls';
import { test, expect, type Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import fixture from '../../contracts/fixtures/resource-library.json' with { type: 'json' };
import { installBridge } from './bridge';
import { previewJob } from './fixtures';
import summary from '../../contracts/fixtures/resource-summary-v2.json' with { type: 'json' };

async function install(page: Page, visual = false) {
  await installBridge(page, true, (state) => {
    state.account.session_scope = 'discovery-scope';
    if (!visual || !state.settings) return;
    state.account.workspace_provider = 'youtube';
    state.workspace_features.push('resource_summary_v2', 'resource_automation_v1');
    const channel = {
      id: 'visual-channel',
      name: '海港短剧',
      account_id: 'visual-account',
      account_label: '合成账号',
    };
    state.settings.channels = [channel];
    state.settings.selected_channel = channel.id;
    state.settings.selected_google_account = channel.account_id;
    state.settings.google_accounts = [
      {
        id: channel.account_id,
        label: channel.account_label,
        updated_at: 1,
        state: 'connected',
        channels: [channel],
      },
    ];
    state.settings.channel_theater = { channel_id: channel.id, theater: 'zh' };
    state.automation = {
      config: { channels: [] },
      batch: null,
      daily: [],
      day: '2026-12-14',
      trusted_time: true,
      preparing: false,
      seconds_left: 0,
      usage: [
        {
          resource_id: 'RD000000001',
          job_id: 'visual-job',
          channel_id: channel.id,
          state: 'assigned',
          message: '已关联任务',
        },
      ],
    };
    state.jobs = [previewJob('visual-job', '已关联的资源样例')];
  });
  await page.goto('/');
  await page.evaluate(
    ({ f, visual, overview }) => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw Error('bridge');
      const invoke: unknown = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw Error('invoke');
      Reflect.set(window, '__discoveryCalls', []);
      Reflect.set(window, '__discoveryDeny', false);
      Reflect.set(bridge, 'invoke', async (command: string, args: Record<string, unknown> = {}) => {
        const api = Object(args.command);
        const direct =
          visual && command === 'youtube_access' && Reflect.get(api, 'action') === 'resource_query';
        if (visual && command === 'publisher_publication') {
          return {
            settings: { version: 1, profiles: [] },
            draft: null,
            job: null,
            description: null,
          };
        }
        if (command !== 'publisher_resource_query' && !direct)
          return Reflect.apply(invoke, bridge, [command, args]);
        const input = direct ? Reflect.get(api, 'params') : args.query;
        if (!input || typeof input !== 'object') throw Error('query');
        const calls: unknown = Reflect.get(window, '__discoveryCalls');
        if (!Array.isArray(calls)) throw Error('calls');
        calls.push(input);
        const kind = Reflect.get(input, 'kind');
        if (kind === 'summary' && direct) {
          return {
            ...overview,
            data: {
              ...overview.data,
              counts: {
                total: '18420',
                today: '125',
                week: '3790',
                liveAction: '12100',
                animation: '4200',
                aiAnimation: '2120',
                unknownListing: '0',
              },
            },
          };
        }
        if (kind === 'discovery' && Reflect.get(window, '__discoveryUnavailable')) {
          await new Promise((resolve) =>
            setTimeout(resolve, Number(Reflect.get(window, '__discoveryWait')) || 0),
          );
          throw { code: 'resource_discovery_unsupported' };
        }
        if (kind === 'discovery' && Reflect.get(window, '__discoveryNetwork'))
          throw { code: 'resource_network' };
        if (Reflect.get(window, '__discoveryDeny') && kind === 'discovery')
          throw { code: 'resource_access' };
        if (kind !== 'discovery' && kind !== 'videos') {
          const raw = kind === 'video' ? f.video : kind === 'channel' ? f.channel : f.channels;
          const data =
            kind === 'video'
              ? {
                  ...f.video.data,
                  items: f.video.data.items.map((row) => ({
                    ...row,
                    id: String(Reflect.get(input, direct ? 'videoId' : 'id')),
                    ...(visual
                      ? { thumbnail: null, curatedTitle: '【完结】山野拾光 · 雨后小城的约定' }
                      : {}),
                  })),
                }
              : raw.data;
          if (direct) return { ...f.video, data };
          return { scope: args.scope, request_id: args.request, result: { kind, data } };
        }
        const board = Reflect.get(input, 'board');
        const filters: unknown = direct ? input : Reflect.get(input, 'filters');
        const currentPage = Number(
          kind === 'discovery'
            ? Reflect.get(input, 'page')
            : filters && typeof filters === 'object'
              ? Reflect.get(filters, 'page')
              : 1,
        );
        const total = Number(Reflect.get(window, '__discoveryTotal') ?? 45);
        const items =
          (board === 'latest' && Reflect.get(window, '__discoveryEmptyLatest')) ||
          (board === 'growth7d' && Reflect.get(window, '__discoveryEmptyGrowth'))
            ? []
            : Array.from(
                { length: Math.min(20, Math.max(0, total - (currentPage - 1) * 20)) },
                (_, i) => ({
                  ...f.videos.data.items[0],
                  id: 'RD' + String((currentPage - 1) * 20 + i).padStart(9, '0'),
                  url:
                    'https://www.youtube.com/watch?v=RD' +
                    String((currentPage - 1) * 20 + i).padStart(9, '0'),
                  curatedTitle: `${kind === 'videos' ? '完整目录' : board}资源 ${i + 1}`,
                  ...(visual
                    ? {
                        curatedTitle: [
                          '【完结】山野拾光 · 雨后小城的约定',
                          '新生归途 · 城市边缘的来信',
                          '愿你乘风而来',
                          '沿着夜色找回旧日的答案',
                          '竹影深处的重逢',
                        ][i % 5],
                        genre: (['live_action', 'ai_animation', 'animation'] as const)[i % 3],
                        thumbnail: null,
                        viewCount: String(128450 - i * 5920),
                        durationSeconds: 4945 - i * 127,
                      }
                    : {}),
                  ...(Reflect.get(window, '__discoveryCompactRecords')
                    ? { viewCount: '12345' }
                    : {}),
                  ...(Reflect.get(window, '__discoveryVariedRecords')
                    ? {
                        curatedTitle: (board === 'latest' ? i % 2 === 0 : i % 2 !== 0)
                          ? '短标题'
                          : '长中文标题用于核对左右卡片的信息位置与内容行始终保持对齐'.repeat(3),
                        viewCount: i === 1 ? '12345678901234567890' : '0',
                        catalogPublishedAt:
                          i % 2 === 0 ? null : f.videos.data.items[0].catalogPublishedAt,
                      }
                    : {}),
                }),
              );
        const server = Date.parse(f.videos.serverTime);
        const data = {
          ...f.videos.data,
          items,
          total: items.length ? total : 0,
          page: currentPage,
          serverTime: f.videos.serverTime,
          validUntil: f.videos.validUntil,
          validForMs: 300000,
          cache: {
            supported: true,
            updateAvailable: false,
            stale: false,
            contentAt: f.videos.serverTime,
            checkedAt: f.videos.serverTime,
            checkAfterMs: 60000,
            unavailableIds: [],
            warning: null,
          },
          ...(kind === 'discovery'
            ? {
                discovery: {
                  version: 1,
                  board,
                  asOf: f.videos.serverTime,
                  windowStart: new Date(server - 7 * 86400000).toISOString(),
                  metrics: items.map((item, i) => ({
                    id: item.id,
                    rank: (currentPage - 1) * 20 + i + 1,
                    growth: board === 'growth7d' ? '12345' : null,
                    observedFrom:
                      board === 'growth7d'
                        ? new Date(
                            server -
                              (Number(Reflect.get(window, '__discoveryObservedMs')) ||
                                2 * 86400000),
                          ).toISOString()
                        : null,
                    observedTo: board === 'growth7d' ? f.videos.serverTime : null,
                    checkedAt: board === 'growth7d' ? f.videos.serverTime : null,
                  })),
                },
              }
            : {}),
        };
        if (direct) {
          const { discovery, items, page, pageSize, total, serverTime, validUntil } = data;
          return {
            ...f.videos,
            data: { items, page, pageSize, total },
            serverTime,
            validUntil,
            discovery,
          };
        }
        return { scope: args.scope, request_id: args.request, result: { kind, data } };
      });
    },
    { f: fixture, visual, overview: summary },
  );
  await page.getByRole('button', { name: '资源库', exact: true }).click();
}
const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
const panel = (page: Page) => page.getByRole('tabpanel');
const cards = (page: Page) => panel(page).locator('.resource-card');
const calls = (page: Page) =>
  page.evaluate(() => Reflect.get(window, '__discoveryCalls') as Record<string, unknown>[]);

for (const theme of ['light', 'dark']) {
  test(`榜单与目录 20 条分页、宽窄列数、缩放以及真实尾页 ${theme}`, async ({ page }, info) => {
    await page.addInitScript(() => Reflect.set(window, '__discoveryTotal', 49));
    await install(page);
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);

    for (const view of ['最新上架', '全部片源']) {
      await tab(page, view).click();
      await expect(cards(page)).toHaveCount(20);
      const before = (await calls(page)).length;
      for (const width of [2560, 1920, 1540, 1440, 1280, 1100, 1000, 800, 760, 420]) {
        await page.setViewportSize({ width, height: 900 });
        const layout = await panel(page)
          .locator('.resource-grid')
          .evaluate((grid) => {
            const style = getComputedStyle(grid);
            const columns = style.gridTemplateColumns.split(' ').length;
            const card = grid.firstElementChild!.getBoundingClientRect();
            const viewport = grid.getBoundingClientRect();
            const right = grid.children[columns - 1].getBoundingClientRect().right;
            return {
              columns,
              width: card.width,
              rightInset: viewport.right - right,
              overflow: grid.scrollWidth > grid.clientWidth,
              pageOverflow: document.documentElement.scrollWidth > innerWidth,
            };
          });
        if (width === 2560) expect(layout.columns).toBe(5);
        if (width === 1920 || width === 1440) expect(layout.columns).toBe(4);
        if (width === 1280) expect(layout.columns).toBe(3);
        if (width === 760) expect(layout.columns).toBe(2);
        if (width === 420) expect(layout.columns).toBe(1);
        if (layout.columns >= 3) expect(layout.width).toBeGreaterThanOrEqual(228);
        expect(layout.rightInset).toBeCloseTo(16, 0);
        expect(layout.overflow).toBe(false);
        expect(layout.pageOverflow).toBe(false);
      }
      for (const zoom of [1.25, 1.5]) {
        await page.setViewportSize({ width: 1920, height: 1080 });
        await page.evaluate((value) => (document.documentElement.style.zoom = String(value)), zoom);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await expect(cards(page)).toHaveCount(20);
      }
      await page.evaluate(() => (document.documentElement.style.zoom = ''));
      expect((await calls(page)).length).toBe(before);
      const pagination = panel(page).getByRole('navigation', {
        name: view === '全部片源' ? '资源分页' : '最新上架分页',
      });
      await expect(pagination).toContainText('本页显示 20 项，共 49 项');
      await pagination.getByRole('button', { name: /下一页/ }).click();
      await expect(pagination).toContainText('本页显示 20 项，共 49 项');
      await expect(pagination.locator('[aria-current=page]')).toHaveText('2');
      await pagination.getByRole('button', { name: /下一页/ }).click();
      await expect(cards(page)).toHaveCount(9);
      await expect(pagination).toContainText('本页显示 9 项，共 49 项');
      await expect(pagination.getByRole('button', { name: /下一页/ })).toBeDisabled();
      await pagination.getByRole('button', { name: /上一页/ }).click();
      await expect(cards(page)).toHaveCount(20);
    }
    await page.screenshot({ path: info.outputPath(`pagination-${theme}.png`) });
  });
}

test('首屏直读目录，键盘可切换且每个榜单按需读取', async ({ page }) => {
  await install(page);
  const list = page.getByRole('tablist', { name: '资源视图' });
  await expect(list.getByRole('tab')).toHaveText([
    '全部片源',
    '最新上架',
    '总播放榜',
    '近 7 天飙升',
  ]);
  await expect(tab(page, '全部片源')).toHaveAttribute('aria-selected', 'true');
  await expect(cards(page)).toHaveCount(20);
  expect(await calls(page)).toMatchObject([
    { kind: 'videos', filters: { page: 1, sort: 'listed' } },
  ]);
  await tab(page, '全部片源').press('ArrowRight');
  for (const [label, board] of [
    ['最新上架', 'latest'],
    ['总播放榜', 'views'],
    ['近 7 天飙升', 'growth7d'],
  ]) {
    await expect(tab(page, label)).toBeFocused();
    await expect(tab(page, label)).toHaveAttribute('aria-selected', 'true');
    await expect(cards(page)).toHaveCount(20);
    expect((await calls(page)).at(-1)).toEqual({ kind: 'discovery', board, page: 1 });
    if (board !== 'growth7d') await tab(page, label).press('ArrowRight');
  }
  await expect(cards(page).first()).toContainText('已观察 2 天');
  await expect(cards(page).first()).toContainText('净增长 12,345');
  await expect(page.locator('.resource-catalog-card')).toHaveCount(1);
});

test('榜单空态留在单层主卡内', async ({ page }, info) => {
  await page.addInitScript(() => Reflect.set(window, '__discoveryEmptyLatest', true));
  await install(page);
  await tab(page, '最新上架').click();
  const empty = panel(page).getByText('暂无可展示资源。');
  await expect(empty).toBeVisible();
  await expect(empty).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  expect((await panel(page).boundingBox())!.height).toBeLessThan(190);
  await page.screenshot({ path: info.outputPath('latest-empty.png') });
});

test('短时实际观察保持不足一分钟，缺少观察数据时展示空态', async ({ page }) => {
  await install(page);
  await page.evaluate(() => Reflect.set(window, '__discoveryObservedMs', 30000));
  await tab(page, '近 7 天飙升').click();
  await expect(cards(page).first()).toContainText('已观察不足 1 分钟');
  await page.evaluate(() => Reflect.set(window, '__discoveryEmptyGrowth', true));
  await page.getByRole('button', { name: '刷新近 7 天飙升' }).click();
  await expect(panel(page).getByText(/增长数据积累中/)).toBeVisible();
});

test('榜单翻页后返回目录保留原搜索、排序和页码', async ({ page }) => {
  await install(page);
  const search = page.getByRole('textbox', { name: '搜索资源' });
  await search.fill('山野');
  await expect
    .poll(async () => (await calls(page)).at(-1))
    .toMatchObject({
      filters: { q: '山野', page: 1 },
    });
  await chooseOption(page.getByLabel('排序', { exact: true }), 'views');
  await panel(page).getByRole('button', { name: '下一页资源' }).click();
  await expect
    .poll(async () => (await calls(page)).at(-1))
    .toMatchObject({
      filters: { q: '山野', page: 2, sort: 'views' },
    });
  await tab(page, '最新上架').click();
  await panel(page).getByRole('button', { name: '下一页最新上架' }).click();
  await expect
    .poll(async () => (await calls(page)).at(-1))
    .toMatchObject({ board: 'latest', page: 2 });
  await tab(page, '全部片源').click();
  await expect(search).toHaveValue('山野');
  await expect(
    page.getByLabel('排序', { exact: true }).locator('[data-selected-value]'),
  ).toHaveAttribute('data-selected-value', 'views');
  await expect(panel(page).locator('[aria-current=page]')).toHaveText('2');
  expect((await calls(page)).at(-1)).toMatchObject({
    filters: { q: '山野', page: 2, sort: 'views' },
  });
  await tab(page, '最新上架').click();
  await expect(panel(page).locator('[aria-current=page]')).toHaveText('2');
});

test('榜单、完整目录与详情隐藏频道、来源、ID 及外跳入口', async ({ page }) => {
  await install(page);
  await tab(page, '最新上架').click();
  await expect(cards(page).getByRole('button')).toHaveCount(20);
  await expect(panel(page).locator('a[href], .resource-channel-link')).toHaveCount(0);
  const first = cards(page)
    .getByRole('button', { name: /^查看详情：/ })
    .first();
  await first.click();
  const dialog = page.getByRole('dialog', { name: '资源详情' });
  await expect(dialog.getByText('原始标题', { exact: true })).toBeVisible();
  await expect(dialog.getByText(/视频 ID|首次入库|可见截止|显示时区|来源频道/)).toHaveCount(0);
  await expect(dialog.locator('a[href]')).toHaveCount(0);
  await expect(dialog.locator('.dialog-actions button')).toHaveCount(1);
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(first).toBeFocused();
  await tab(page, '全部片源').click();
  await expect(cards(page).getByRole('button')).toHaveCount(20);
  await expect(
    panel(page).getByRole('button', { name: /查看来源|打开原视频|打开来源频道/ }),
  ).toHaveCount(0);
  expect(
    (await calls(page)).some(({ kind }) => ['channel', 'channels'].includes(String(kind))),
  ).toBe(false);
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.some(
        (call) => call.command === 'publisher_resource_open_source',
      ),
    ),
  ).toBe(false);
});

test('榜单权限拒绝清空当前视图并禁止切回目录读取', async ({ page }) => {
  await install(page);
  await expect(cards(page)).toHaveCount(20);
  await page.evaluate(() => Reflect.set(window, '__discoveryDeny', true));
  await tab(page, '近 7 天飙升').click();
  const denial = page.getByText('当前账号无权读取资源库，请查看账号与授权。');
  await expect(denial).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
  const before = await calls(page);
  await tab(page, '全部片源').click();
  await expect(denial).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
  expect(await calls(page)).toEqual(before);
  await page.evaluate(() => Reflect.set(window, '__discoveryDeny', false));
  await page.getByRole('button', { name: '重试读取', exact: true }).click();
  await expect(cards(page)).toHaveCount(20);
});

test('榜单浅深主题宽窄窗口与刷新提示避开主导航', async ({ page }, info) => {
  await install(page);
  await tab(page, '总播放榜').click();
  await expect(cards(page)).toHaveCount(20);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    for (const width of [1920, 1280, 760]) {
      await page.setViewportSize({ width, height: 900 });
      const refresh = page.getByRole('button', { name: '刷新总播放榜' });
      await refresh.hover();
      const tooltip = page.getByRole('tooltip');
      await expect(tooltip).toHaveText('刷新总播放榜');
      const tip = (await tooltip.boundingBox())!;
      const nav = (await page.getByRole('navigation', { name: '主导航' }).boundingBox())!;
      expect(tip.x).toBeGreaterThanOrEqual(nav.x + nav.width - 1);
      expect(tip.x + tip.width).toBeLessThanOrEqual(width + 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.mouse.move(width - 2, 90);
      await expect(tooltip).toHaveCount(0);
      await page.screenshot({ path: info.outputPath(`board-${theme}-${width}.png`) });
    }
  }
});

test('同榜单刷新失败保留卡片与详情，失败不会延长原租期', async ({ page }) => {
  await page.clock.install();
  await install(page);
  await tab(page, '总播放榜').click();
  await expect(cards(page)).toHaveCount(20);
  const titles = await cards(page).locator('h3').allTextContents();
  await page.evaluate(() => Reflect.set(window, '__discoveryNetwork', true));
  await page.getByRole('button', { name: '刷新总播放榜' }).click();
  await expect(panel(page).getByRole('button', { name: '重试榜单' })).toHaveCount(1);
  await expect(panel(page).getByText(/^暂未同步，上次核验/)).toHaveCount(1);
  expect(await cards(page).locator('h3').allTextContents()).toEqual(titles);
  await expect(
    cards(page)
      .first()
      .getByRole('button', { name: /^查看详情：/ }),
  ).toBeEnabled();
  await page.clock.fastForward(300001);
  await expect(cards(page)).toHaveCount(0);
});

test('首次榜单失败的重试保持紧凑反馈且目录仍可用', async ({ page }, info) => {
  await page.addInitScript(() => Reflect.set(window, '__discoveryUnavailable', true));
  await install(page);
  await tab(page, '最新上架').click();
  const retry = panel(page).getByRole('button', { name: '重试榜单' });
  await expect(retry).toBeEnabled();
  const before = await panel(page).boundingBox();
  await page.evaluate(() => Reflect.set(window, '__discoveryWait', 1400));
  await retry.click();
  await expect(retry).toBeDisabled();
  await expect(panel(page).getByRole('alert')).toBeVisible();
  expect(await panel(page).boundingBox()).toEqual(before);
  await page.screenshot({ path: info.outputPath('board-reconnecting.png') });
  await expect(retry).toBeEnabled();
  expect(await panel(page).boundingBox()).toEqual(before);
  await tab(page, '全部片源').click();
  await expect(cards(page)).toHaveCount(20);
});

test('不同长度标题、极大播放量和空日期仍对齐同一行卡片', async ({ page }, info) => {
  await page.addInitScript(() => Reflect.set(window, '__discoveryVariedRecords', true));
  await install(page);
  await tab(page, '近 7 天飙升').click();
  await expect(cards(page)).toHaveCount(20);
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    for (const width of [2560, 2265, 1920, 1280, 760]) {
      await page.setViewportSize({ width, height: 900 });
      const geometry = await cards(page).evaluateAll((elements) => {
        const grid = elements[0].closest('.resource-grid')!;
        const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
        return elements.slice(0, columns).map((card) => {
          const cover = card.querySelector('.resource-cover')!.getBoundingClientRect();
          const points = [
            'h3',
            '.resource-playback-row',
            '.resource-card-dates',
            '.resource-card-footer',
          ];
          return {
            overflow: card.scrollWidth > card.clientWidth,
            ratio: cover.width / cover.height,
            rows: points.map((point) => card.querySelector(point)!.getBoundingClientRect().y),
            dates: [...card.querySelectorAll('.resource-card-dates time')].every(
              (time) => !/\d{2}:\d{2}:\d{2}/.test(time.textContent ?? ''),
            ),
          };
        });
      });
      for (const card of geometry) {
        expect(card.overflow).toBe(false);
        expect(card.ratio).toBeCloseTo(16 / 9, 2);
        expect(card.dates).toBe(true);
        card.rows.forEach((position, index) =>
          expect(position).toBeCloseTo(geometry[0].rows[index], 0),
        );
      }
      await writeFile(
        info.outputPath(`alignment-${theme}-${width}.json`),
        JSON.stringify(geometry, null, 2),
      );
    }
  }
});

test('前 3 名奖杯位于封面，普通片源无榜单占位并保留跨页排名', async ({ page }) => {
  await page.addInitScript(() => Reflect.set(window, '__discoveryCompactRecords', true));
  await install(page);
  await tab(page, '最新上架').click();
  await expect(cards(page).locator('.resource-views').first()).toHaveText('12,345 次播放');
  await expect(panel(page).locator('.ui-rank-badge, .resource-discovery-metric')).toHaveCount(0);
  await tab(page, '总播放榜').click();
  for (const rank of [1, 2, 3]) {
    const badge = panel(page).getByRole('img', { name: `第${rank}名`, exact: true });
    await expect(badge.locator('svg.lucide-trophy')).toHaveCount(1);
    await expect(badge).toHaveAttribute('data-podium', String(rank));
    expect(await badge.evaluate((node) => !!node.closest('.resource-cover'))).toBe(true);
  }
  await expect(panel(page).getByRole('img', { name: '第4名', exact: true })).toContainText('04');
  await expect(
    panel(page).getByRole('img', { name: '第4名', exact: true }).locator('svg'),
  ).toHaveCount(0);
  await cards(page)
    .first()
    .getByRole('button', { name: /^查看详情：/ })
    .click();
  const detail = page.getByRole('dialog', { name: '资源详情' });
  await expect(detail.getByRole('region', { name: '资源概况' })).toBeVisible();
  await expect(detail.getByText('近 7 天增长', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await panel(page).getByRole('button', { name: '下一页总播放榜' }).click();
  await expect(panel(page).getByRole('img', { name: '第21名', exact: true })).toContainText('21');
});

for (const { name, colorScheme, rail } of [
  { name: 'soft', colorScheme: 'light', rail: 'soft' },
  { name: 'contrast', colorScheme: 'light', rail: 'contrast' },
  { name: 'obsidian', colorScheme: 'dark', rail: 'soft' },
] as const) {
  for (const { width, height, scale } of [
    { width: 2560, height: 1392, scale: 1 },
    { width: 1280, height: 900, scale: 2 },
    { width: 760, height: 560, scale: 2 },
  ]) {
    test.describe(`资源库视觉 ${name} ${width}`, () => {
      test.use({
        viewport: { width, height },
        deviceScaleFactor: scale,
        colorScheme,
        reducedMotion: 'reduce',
        timezoneId: 'Asia/Shanghai',
      });
      test('三层首屏、两类排行榜与精简详情', async ({ page }, info) => {
        await page.addInitScript(
          (tone) => localStorage.setItem('vb-desktop-rail-tone', tone),
          rail,
        );
        await install(page, true);
        await page.evaluate(() => document.fonts.ready);
        const suffix = `${name}-${width}x${height}@${scale}x.png`;
        const summary = page.getByRole('region', { name: '资源概览' });
        const catalog = page.getByRole('region', { name: '片源目录' });
        const header = catalog.locator('.resource-catalog-header');
        const title = page.getByRole('heading', { name: '资源库', exact: true });
        const crumb = page.getByRole('navigation', { name: '当前位置' });
        const strategy = page.locator('.automation-mode-row.is-manual-idle');
        const refresh = page.getByRole('button', { name: '刷新资源', exact: true });
        const guard = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
        await expect(summary.locator('dd')).toHaveText([
          '125',
          '3,790',
          '18,420',
          '12,100',
          '4,200',
          '2,120',
        ]);
        await expect(strategy).toContainText('海港短剧');
        await expect(refresh).toBeVisible();
        await expect(cards(page)).toHaveCount(20);
        await expect(cards(page).first().locator('.resource-image-fallback')).toHaveText(
          '暂无封面',
        );
        await expect(cards(page).first().locator('.resource-cover')).toHaveCSS(
          'background-image',
          'linear-gradient(145deg, rgb(27, 35, 51), rgb(38, 49, 71))',
        );
        const direct = cards(page)
          .first()
          .getByRole('button', { name: /^一键发布：/ });
        await expect(direct).toHaveCSS('height', '28px');
        await expect(
          cards(page)
            .nth(1)
            .getByRole('button', { name: /^查看任务：/ }),
        ).toBeVisible();
        await expect(catalog).toHaveCSS('border-radius', '12px');
        for (const region of [crumb, summary, strategy, catalog]) {
          expect((await region.boundingBox())!.x).toBe((await title.boundingBox())!.x);
        }
        const tab = catalog.getByRole('tab', { name: '全部片源' });
        await expect(tab).toHaveCSS('font-weight', '600');
        expect(await tab.evaluate((element) => getComputedStyle(element, '::after').height)).toBe(
          '2px',
        );
        expect(await page.evaluate(() => devicePixelRatio)).toBe(scale);
        if (width >= 1280) {
          await expect(summary).toHaveCSS('height', '74px');
          await expect(strategy).toHaveCSS('height', '42px');
          await expect(header).toHaveCSS('height', '44px');
          await expect(direct).toBeInViewport({ ratio: 1 });
        } else {
          await expect(summary.locator('dl')).toHaveCSS('height', '112px');
          await expect(strategy).toHaveCSS('height', '42px');
          await expect(cards(page).first().locator('.resource-cover')).toBeInViewport({
            ratio: 0.35,
          });
        }
        for (const control of [
          page.getByRole('textbox', { name: '搜索资源' }),
          page.getByLabel('资源类型', { exact: true }),
          page.getByLabel('排序', { exact: true }),
          page.getByRole('button', { name: '更多筛选', exact: true }),
        ]) {
          await expect(control).toHaveCSS('height', '31px');
        }
        expect(await guard()).toBe(true);
        await page.screenshot({ path: info.outputPath(`library-all-${suffix}`) });
        await catalog.getByRole('tab', { name: '总播放榜' }).click();
        await expect(panel(page).getByRole('img', { name: '第1名', exact: true })).toBeVisible();
        expect(await guard()).toBe(true);
        await page.screenshot({ path: info.outputPath(`library-views-${suffix}`) });
        await catalog.getByRole('tab', { name: '近 7 天飙升' }).click();
        await expect(cards(page).first()).toContainText('已观察 2 天');
        expect(await guard()).toBe(true);
        await page.screenshot({ path: info.outputPath(`library-growth-${suffix}`) });
        const detail = cards(page)
          .first()
          .getByRole('button', { name: /^查看详情：/ });
        await detail.click();
        const dialog = page.getByRole('dialog', { name: '资源详情' });
        await expect(dialog.getByRole('region', { name: '资源概况' })).toBeVisible();
        await expect(dialog.getByText('近 7 天增长', { exact: true })).toBeVisible();
        await expect(dialog.getByText(/首次入库|可见截止|显示时区/)).toHaveCount(0);
        expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
        await page.screenshot({ path: info.outputPath(`library-detail-${suffix}`) });
        await page.keyboard.press('Escape');
        await expect(detail).toBeFocused();
      });
    });
  }
}
