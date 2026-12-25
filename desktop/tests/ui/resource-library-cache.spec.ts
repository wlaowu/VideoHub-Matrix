import { test, expect, type Page } from '@playwright/test';
import fixture from '../../contracts/fixtures/resource-library.json' with { type: 'json' };
import { installBridge } from './bridge';

declare global {
  interface Window {
    __cacheTest: {
      changed: boolean;
      unavailable: boolean;
      stale: boolean;
      hold: boolean;
      holdReload: boolean;
      actions: string[];
      ttl: number;
    };
  }
}
async function install(page: Page) {
  const time = new Date('2026-11-03T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await installBridge(page, true, (state) => {
    state.account.session_scope = 'cache-session';
  });
  await page.goto('/');
  await page.evaluate((f) => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw Error('bridge');
    const invoke: unknown = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw Error('invoke');
    const state = {
      changed: false,
      unavailable: false,
      stale: false,
      hold: false,
      holdReload: false,
      actions: [] as string[],
      ttl: 300000,
    };
    window.__cacheTest = state;
    let adopted = false;
    Reflect.set(bridge, 'invoke', async (command: string, args: Record<string, unknown> = {}) => {
      if (command !== 'publisher_resource_query')
        return Reflect.apply(invoke, bridge, [command, args]);
      const query = args.query;
      if (query && typeof query === 'object' && Reflect.get(query, 'kind') === 'discovery')
        throw { code: 'resource_discovery_unsupported' };
      const cache = args.cache;
      if (!query || typeof query !== 'object' || !cache || typeof cache !== 'object') {
        const kind = query && typeof query === 'object' ? Reflect.get(query, 'kind') : '';
        const raw = kind === 'video' ? f.video : kind === 'channel' ? f.channel : f.videos;
        const data =
          kind === 'videos'
            ? {
                ...raw.data,
                serverTime: f.videos.serverTime,
                validUntil: f.videos.validUntil,
                validForMs: 300000,
              }
            : raw.data;
        return { scope: args.scope, request_id: args.request, result: { kind, data } };
      }
      const action = String(Reflect.get(cache, 'action'));
      state.actions.push(action);
      if (state.hold || (state.holdReload && action === 'reload'))
        await new Promise<void>(() => {});
      if (action === 'reload') adopted = state.changed;
      const row = structuredClone(f.videos.data.items[0]);
      row.thumbnail = null;
      if (adopted) row.curatedTitle = '主动载入后的剧名';
      const filters = Reflect.get(query, 'filters');
      const data = {
        ...f.videos.data,
        items: state.unavailable ? [] : [row],
        total: state.unavailable && action !== 'check' ? 0 : adopted ? 22 : 21,
        page: Number(filters && typeof filters === 'object' ? Reflect.get(filters, 'page') : 1),
        serverTime: f.videos.serverTime,
        validUntil: f.videos.validUntil,
        validForMs: state.ttl,
        cache: {
          supported: true,
          updateAvailable: state.changed && !adopted,
          stale: state.stale,
          contentAt: f.videos.serverTime,
          checkedAt: f.videos.serverTime,
          checkAfterMs: 60000,
          unavailableIds: state.unavailable && action === 'check' ? [row.id] : [],
          warning: null,
        },
      };
      return { scope: args.scope, request_id: args.request, result: { kind: 'videos', data } };
    });
  }, fixture);
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  await expect(page.locator('.resource-card')).toHaveCount(1);
}
test('约60秒只检查并提示，用户采纳后统一替换内容和总数', async ({ page }) => {
  await install(page);
  const catalog = page.getByRole('region', { name: '片源目录' });
  await expect(catalog.getByRole('tab', { name: '全部片源' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(catalog.getByRole('textbox', { name: '搜索资源' })).toHaveCSS('height', '31px');
  const original = await page.locator('.resource-card h3').innerText();
  await page.evaluate(() => {
    window.__cacheTest.changed = true;
  });
  await page.clock.runFor(60001);
  await expect(page.getByText('资源有更新', { exact: true })).toBeVisible();
  await expect(page.locator('.resource-card h3')).toHaveText(original);
  await expect(page.locator('.resource-result-heading')).toContainText('21 条');
  expect(await page.evaluate(() => window.__cacheTest.actions)).toEqual(['load', 'check']);
  await page.getByRole('button', { name: '载入最新资源' }).click();
  await expect(page.locator('.resource-card h3')).toHaveText('主动载入后的剧名');
  await expect(page.locator('.resource-result-heading')).toContainText('22 条');
  await expect(page.getByText('资源有更新', { exact: true })).toHaveCount(0);
});
test('后台暂停检查并保留有效页面，返回前台通过load核验', async ({ page }) => {
  await install(page);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await page.clock.runFor(120000);
  expect(await page.evaluate(() => window.__cacheTest.actions)).toEqual(['load']);
  await expect(page.locator('.resource-card')).toHaveCount(1);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => page.evaluate(() => window.__cacheTest.actions.length)).toBe(2);
  expect(await page.evaluate(() => window.__cacheTest.actions[1])).toBe('load');
});
test('确认不可见撤显并接受真实空total', async ({ page }) => {
  await install(page);
  await page.evaluate(() => {
    window.__cacheTest.unavailable = true;
  });
  await page.clock.runFor(60001);
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await expect(page.locator('.resource-result-heading')).toContainText('0 条');
  await expect(page.getByText('该资源已不可见', { exact: false })).toBeVisible();
});
test('暂未同步保留内容，后台到达最后核验五分钟仍撤显', async ({ page }) => {
  await install(page);
  await page.evaluate(() => {
    window.__cacheTest.stale = true;
    window.__cacheTest.ttl = 240000;
  });
  await page.clock.runFor(60001);
  await expect(page.getByText('暂未同步', { exact: false })).toBeVisible();
  await page.evaluate(() => {
    window.__cacheTest.hold = true;
    window.dispatchEvent(new Event('blur'));
  });
  await page.clock.fastForward(239_000);
  await expect(page.locator('.resource-card')).toHaveCount(1);
  await page.clock.fastForward(1_001);
  await expect(page.locator('.resource-card')).toHaveCount(0);
});

test('确认下架先关闭详情并撤显，完整页面挂起期间保留待更新数量', async ({ page }) => {
  await install(page);
  await page.getByRole('button', { name: /查看详情：/ }).click();
  await expect(page.getByRole('dialog', { name: '资源详情' })).toBeVisible();
  await page.evaluate(() => {
    window.__cacheTest.unavailable = true;
    window.__cacheTest.holdReload = true;
  });
  await page.clock.runFor(60001);
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: '资源详情' })).toHaveCount(0);
  await expect(page.locator('.resource-result-heading')).toContainText('正在更新资源数量');
  expect(await page.evaluate(() => window.__cacheTest.actions.at(-1))).toBe('reload');
});

test('旧页缓存复用后详情仍清理描述链接并保持关闭式展示', async ({ page }) => {
  await install(page);
  await page.clock.runFor(60001);
  await page.evaluate(() => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw new Error('Missing bridge');
    const invoke: unknown = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw new Error('Missing invoke');
    const object = (value: unknown): Record<string, unknown> =>
      value && typeof value === 'object' ? Object.fromEntries(Object.entries(value)) : {};
    Reflect.set(bridge, 'invoke', async (command: string, args: unknown) => {
      const response: unknown = await Reflect.apply(invoke, bridge, [command, args]);
      if (command !== 'publisher_resource_query' || object(object(args).query).kind !== 'video')
        return response;
      const envelope = object(response),
        result = object(envelope.result),
        data = object(result.data);
      const items = Array.isArray(data.items) ? data.items : [];
      return {
        ...envelope,
        result: {
          ...result,
          data: {
            ...data,
            items: items.map((row) => ({
              ...object(row),
              description: '缓存正文 https://youtu.be/AAAAAAAAAAA\n结束',
            })),
          },
        },
      };
    });
  });
  await page.getByRole('button', { name: /查看详情：/ }).click();
  const dialog = page.getByRole('dialog', { name: '资源详情' });
  await expect(dialog.locator('.resource-description-full')).toHaveText('缓存正文 \n结束');
  await expect(dialog.locator('.dialog-actions button')).toHaveCount(1);
  await expect(dialog.getByText('视频 ID', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.resource-card')).toHaveCount(1);
  expect(await page.evaluate(() => window.__cacheTest.actions)).toContain('check');
});

test('普通变化提示保持已打开详情及键盘关闭', async ({ page }) => {
  await install(page);
  await page.getByRole('button', { name: /查看详情：/ }).click();
  await expect(page.getByRole('dialog', { name: '资源详情' })).toBeVisible();
  await page.evaluate(() => {
    window.__cacheTest.changed = true;
  });
  await page.clock.runFor(60001);
  await expect(page.getByText('资源有更新', { exact: true })).toBeVisible();
  await expect(page.getByRole('dialog', { name: '资源详情' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: '资源详情' })).toHaveCount(0);
});
