import { chooseOption } from '../controls';
import { test, expect, type Page } from '@playwright/test';
import fixture from '../../contracts/fixtures/resource-library.json' with { type: 'json' };
import { installBridge } from './bridge';
import { previewJob } from './fixtures';
import {
  catalogFiltersSchema,
  resourceResultSchema,
  resourceErrorSchema,
  resourceQuerySchema,
} from '../../contracts/resource-library';

declare global {
  interface Window {
    __resourceTest?: {
      fault: string;
      faultKind: string;
      catalogMissing: boolean;
      hold: string;
      releases: (() => void)[];
      total: number;
      thumbnail: string | null;
      history: boolean;
      ttl: number;
      nativeCost: number;
      longContent: boolean;
      description: string | null;
      sameTitle: boolean;
    };
  }
}
async function install(page: Page, ttl = 446400000, nativeCost = 0, historicalLease = false) {
  await installBridge(page, true, (s) => {
    s.account.session_scope = 'synthetic-session-1';
  });
  await page.goto('/');
  await page.evaluate(
    ({ f, ttl, nativeCost, historicalLease }) => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw new Error('Missing bridge');
      const invoke: unknown = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw new Error('Missing invoke');
      const state = {
        fault: '',
        faultKind: '',
        catalogMissing: false,
        hold: '',
        releases: [] as (() => void)[],
        total: 21,
        thumbnail: null as string | null,
        history: false,
        ttl,
        nativeCost,
        longContent: false,
        description: null as string | null,
        sameTitle: false,
      };
      window.__resourceTest = state;
      const object = (value: unknown): Record<string, unknown> =>
        value && typeof value === 'object' ? Object.fromEntries(Object.entries(value)) : {};
      Reflect.set(
        bridge,
        'invoke',
        async (command: string, args: Record<string, unknown> = {}): Promise<unknown> => {
          if (!command.startsWith('publisher_resource_'))
            return Reflect.apply(invoke, bridge, [command, args]);
          window.__publisherTest?.calls.push({ command, args });
          if (command === 'publisher_resource_cancel') return null;
          const query = object(args.query);
          const kind = command === 'publisher_resource_open_source' ? 'open' : String(query.kind);
          if (kind === 'discovery') throw { code: 'resource_discovery_unsupported' };
          const responseState = { ...state };
          const capturedFault = !state.faultKind || state.faultKind === kind ? state.fault : '';
          if (state.hold === kind || state.hold === 'all')
            await new Promise<void>((resolve) => state.releases.push(resolve));
          if (capturedFault) throw { code: capturedFault };
          if (kind === 'open') return null;
          const filters = object(query.filters);
          const pageNo = Number(filters.page ?? query.page ?? 1);
          let data = structuredClone(
            kind === 'video'
              ? f.video.data
              : kind === 'channel'
                ? f.channel.data
                : kind === 'channels'
                  ? f.channels.data
                  : f.videos.data,
          );
          data.page = pageNo;
          if (kind === 'video' && responseState.description !== null) {
            data = {
              ...f.video.data,
              items: f.video.data.items.map((row) => ({
                ...row,
                description: responseState.description ?? '',
              })),
            };
          }
          if (kind === 'video' && responseState.sameTitle) {
            data.items = f.video.data.items.map((row) => ({
              ...row,
              curatedTitle: ' ' + row.title + ' ',
            }));
          }
          if (kind === 'video' && responseState.longContent) {
            data = {
              ...data,
              items: f.video.data.items.map((row) => ({
                ...row,
                curatedTitle:
                  '【完结】《山野拾光》少女在陌生山村找到旧日线索，与伙伴穿过风雨寻找失落的家园。人物关系与故事转折均为隔离验收合成资料，长中文标题保持完整可读。',
              })),
            };
          }
          if (kind === 'videos') {
            const row = structuredClone(f.videos.data.items[0]);
            row.thumbnail = responseState.thumbnail;
            if (responseState.longContent) {
              row.curatedTitle = '超长中文原始视频资源标题'.repeat(16);
              row.channelTitle = '完整来源频道名称'.repeat(12);
              row.description = '长中文简介应保留原文并在详情完整读取。'.repeat(20);
            }
            const catalogRow = {
              ...row,
              ...(historicalLease ? { firstIngestedAt: '2020-11-01T00:00:00.000Z' } : {}),
              catalogPublishedAt: responseState.history
                ? null
                : historicalLease
                  ? '2020-11-02T00:00:00.000Z'
                  : row.catalogPublishedAt,
            };
            const exact = typeof filters.videoId === 'string';
            const absent =
              responseState.total === 0 ||
              (exact && responseState.catalogMissing) ||
              (!exact && pageNo > Math.ceil(responseState.total / 20));
            data = {
              ...data,
              serverTime: new Date(
                Date.parse(f.videos.validUntil) - responseState.ttl,
              ).toISOString(),
              validUntil: absent
                ? new Date(Date.parse(f.videos.validUntil) - responseState.ttl).toISOString()
                : f.videos.validUntil,
              validForMs: absent ? 0 : Math.max(0, responseState.ttl - responseState.nativeCost),
              items:
                responseState.total === 0 ||
                (exact && responseState.catalogMissing) ||
                (!exact && pageNo > Math.ceil(responseState.total / 20))
                  ? []
                  : [catalogRow],
              total: exact
                ? responseState.catalogMissing || responseState.total === 0
                  ? 0
                  : 1
                : responseState.total,
            };
          }
          return { scope: args.scope, request_id: args.request, result: { kind, data } };
        },
      );
    },
    { f: fixture, ttl, nativeCost, historicalLease },
  );
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  await expect(page.locator('.resource-card')).toHaveCount(1);
}
async function queries(page: Page) {
  return page.evaluate(() =>
    window.__publisherTest!.calls.filter(
      (v) =>
        v.command === 'publisher_resource_query' &&
        Reflect.get(v.args as object, 'query')?.kind !== 'discovery',
    ),
  );
}

test('catalog pagination reports actual rendered cards instead of a nominal full-page range', async ({
  page,
}) => {
  await install(page);
  await page.evaluate(() => {
    if (window.__resourceTest) window.__resourceTest.total = 3829;
  });
  await page.getByRole('button', { name: '刷新资源', exact: true }).click();
  await expect(page.locator('.resource-result-heading')).toContainText('3,829');
  await page.getByRole('button', { name: '第 2 页资源', exact: true }).click();
  await expect(page.locator('.resource-grid [role="listitem"]')).toHaveCount(1);
  await expect(page.getByRole('navigation', { name: '资源分页', exact: true })).toContainText(
    '本页显示 1 项',
  );
});

test('历史片源按五分钟展示租期重新核验，手动下架后不再显示', async ({ page }) => {
  const time = new Date('2026-11-03T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await install(page, 300000, 0, true);
  await page.evaluate(() => {
    window.__resourceTest!.total = 0;
  });
  await page.clock.fastForward(299999);
  await expect(page.locator('.resource-card')).toHaveCount(1);
  await page.clock.fastForward(1);
  await expect(page.locator('.resource-card')).toHaveCount(0);
  // Renewal is scheduled on the next tick after the expired snapshot is gone.
  await page.clock.runFor(1);
  await expect(page.locator('.resource-result-heading')).toContainText('0 条可见资源');
});

test('保守撤显后按服务器期限的安全上界重验，不提前循环读取未过期目录', async ({ page }) => {
  const time = new Date('2026-11-03T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await install(page, 2200, 1500);
  await page.clock.runFor(699);
  await expect(page.locator('.resource-card')).toHaveCount(1);
  await page.clock.runFor(1);
  await expect(page.locator('.resource-card')).toHaveCount(0);
  expect((await queries(page)).length).toBe(1);
  await page.evaluate(() => {
    window.__resourceTest!.total = 0;
  });
  await page.clock.runFor(1499);
  expect((await queries(page)).length).toBe(1);
  await page.clock.runFor(1);
  await expect(page.locator('.resource-result-heading')).toContainText('0 条可见资源');
  expect((await queries(page)).length).toBe(2);
});

test('无效筛选暂停期间跨过到期，恢复原条件也不能回填旧快照', async ({ page }) => {
  const time = new Date('2026-11-03T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await install(page, 1000);
  await page.getByRole('button', { name: '更多筛选', exact: true }).click();
  await page.getByLabel('最小时长（秒）', { exact: true }).fill('300');
  await expect(page.locator('.resource-card')).toHaveCount(1);
  await page.getByLabel('最大时长（秒）', { exact: true }).fill('100');
  await expect(page.getByRole('alert')).toContainText('请检查筛选');
  await page.evaluate(() => {
    window.__resourceTest!.hold = 'videos';
    window.__resourceTest!.total = 0;
  });
  await page.clock.runFor(1500);
  await page.getByLabel('最大时长（秒）', { exact: true }).fill('');
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await expect(page.getByText('正在读取资源…', { exact: true })).toBeVisible();
});

test('服务器期限到达后清除卡片和详情，失败刷新不会续期，保留真实总数来源', async ({ page }) => {
  await page.clock.install();
  await install(page, 10_000);
  await page.getByRole('button', { name: /查看详情：/ }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await page.evaluate(() => {
    window.__resourceTest!.fault = 'resource_network';
  });
  await page.getByRole('button', { name: '刷新资源', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('暂时无法连接');
  await expect(page.locator('.resource-card')).toHaveCount(1);
  await page.clock.fastForward(10_001);
  await expect(page.locator('.resource-card')).toHaveCount(0, { timeout: 5000 });
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.resource-result-heading')).toHaveCount(0);
});

test('到期会取消挂起的刷新并读取服务器新总数，迟到响应不能复活旧资源', async ({ page }) => {
  const time = new Date('2026-11-03T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await install(page, 1200);
  await page.evaluate(() => {
    window.__resourceTest!.hold = 'videos';
  });
  await page.getByRole('button', { name: '刷新资源', exact: true }).click();
  await expect.poll(async () => (await queries(page)).length).toBe(2);
  await page.evaluate(() => {
    window.__resourceTest!.total = 0;
  });
  await page.clock.runFor(1199);
  await expect(page.locator('.resource-card')).toHaveCount(1);
  await page.clock.runFor(2);
  await expect(page.locator('.resource-card')).toHaveCount(0, { timeout: 5000 });
  await expect.poll(async () => (await queries(page)).length).toBe(3);
  await page.evaluate(() => {
    window.__resourceTest!.hold = '';
    window.__resourceTest!.releases.splice(0).forEach((release) => release());
  });
  await expect(page.locator('.resource-result-heading')).toContainText('0 条可见资源');
  await expect(page.locator('.resource-card')).toHaveCount(0);
  const calls = await page.evaluate(() =>
    window.__publisherTest!.calls.filter((call) => call.command === 'publisher_resource_cancel'),
  );
  expect(calls.length).toBeGreaterThan(0);
});

test('返回前台立即丢弃旧画面并重验，旧请求与详情来源操作均失效', async ({ page }) => {
  await install(page);
  await page.getByRole('button', { name: /查看详情：/ }).click();
  await expect(page.getByRole('dialog', { name: '资源详情' })).toBeVisible();
  await page.evaluate(() => {
    window.__resourceTest!.hold = 'videos';
    window.dispatchEvent(new Event('blur'));
  });
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('正在读取资源…', { exact: true })).toBeVisible();
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await page.evaluate(() => {
    window.__resourceTest!.total = 0;
    window.__resourceTest!.hold = '';
    window.__resourceTest!.releases.splice(0).forEach((release) => release());
  });
  // The response was frozen before changing the server fixture; explicit refresh obtains its new state.
  await expect(page.locator('.resource-card')).toHaveCount(1);
  await page.getByRole('button', { name: '刷新资源', exact: true }).click();
  await expect(page.locator('.resource-result-heading')).toContainText('0 条可见资源');
});

test('Windows墙钟变化不能延长服务器期限，返回时已经到期的响应不显示', async ({ page }) => {
  await install(page, 1400);
  await page.clock.setFixedTime(new Date('2000-01-01T00:00:00Z'));
  await page.evaluate(() => {
    window.__resourceTest!.fault = 'resource_network';
  });
  await expect(page.locator('.resource-card')).toHaveCount(0, { timeout: 5000 });
  await page.evaluate(() => {
    window.__resourceTest!.fault = '';
    window.__resourceTest!.ttl = 500;
    window.__resourceTest!.hold = 'videos';
  });
  await page.getByRole('button', { name: '刷新资源', exact: true }).click();
  await page.waitForTimeout(800);
  await page.evaluate(() => {
    window.__resourceTest!.hold = '';
    window.__resourceTest!.total = 0;
    window.__resourceTest!.releases.splice(0).forEach((release) => release());
  });
  await expect(page.locator('.resource-result-heading')).toContainText('0 条可见资源');
  await expect(page.locator('.resource-card')).toHaveCount(0);
});

test('资源首屏全局读取、20 位数字与历史时间；无目录轮询', async ({ page }) => {
  await install(page);
  expect((await queries(page)).length).toBe(1);
  expect((await queries(page))[0].args).toMatchObject({
    query: { kind: 'videos', filters: { page: 1, q: '', sort: 'listed' } },
  });
  await expect(page.locator('.resource-card')).toContainText('12,345,678,901,234,567,890');
  await expect(page.getByRole('button', { name: '下一页资源' })).toBeEnabled();
  await page.evaluate(() => {
    window.__resourceTest!.history = true;
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect(page.locator('.resource-card')).toContainText('未记录');
  const count = (await queries(page)).length;
  await page.waitForTimeout(2300);
  expect((await queries(page)).length).toBe(count);
  const mutating = await page.evaluate(() =>
    window.__publisherTest!.calls.filter((v) =>
      /publisher_(run|download|generate|upload)/.test(v.command),
    ),
  );
  expect(mutating).toEqual([]);
});
test('搜索防抖、范围校验、筛选排序和分页返回第一页', async ({ page }) => {
  await install(page);
  await page.getByRole('button', { name: '下一页资源' }).click();
  await expect(page.getByRole('button', { name: '上一页资源' })).toBeEnabled();
  await page.getByLabel('搜索资源', { exact: true }).fill('山野');
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await expect(page.locator('.resource-card')).toHaveCount(1);
  expect((await queries(page)).at(-1)?.args).toMatchObject({
    query: { filters: { q: '山野', page: 1 } },
  });
  await chooseOption(page.getByLabel('排序', { exact: true }), 'views');
  await chooseOption(page.getByLabel('资源类型', { exact: true }), 'ai_animation');
  await page.getByRole('button', { name: '更多筛选', exact: true }).click();
  await page.getByLabel('最小时长（秒）', { exact: true }).fill('300');
  await expect(page.locator('.resource-card')).toHaveCount(1);
  const before = (await queries(page)).length;
  await page.getByLabel('最大时长（秒）', { exact: true }).fill('100');
  await expect(page.getByRole('alert')).toContainText('请检查筛选');
  expect((await queries(page)).length).toBe(before);
  await page.getByLabel('最大时长（秒）', { exact: true }).fill('600');
  await expect(page.locator('.resource-card')).toHaveCount(1);
  expect((await queries(page)).at(-1)?.args).toMatchObject({
    query: {
      filters: {
        sort: 'views',
        genre: 'ai_animation',
        minDuration: 300,
        maxDuration: 600,
        page: 1,
      },
    },
  });
});

test('首次空搜索不应在快速翻页后由迟到计时器重置页码', async ({ page }) => {
  const time = new Date('2026-11-03T00:00:00+08:00');
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await install(page);
  await page.getByRole('button', { name: '下一页资源', exact: true }).click();
  await expect(page.getByRole('button', { name: '上一页资源', exact: true })).toBeEnabled();
  await page.clock.runFor(400);
  await expect(page.getByRole('button', { name: '上一页资源', exact: true })).toBeEnabled();
  expect((await queries(page)).at(-1)?.args).toMatchObject({ query: { filters: { page: 2 } } });
});

test('自定义日历的纯日期和清除值保持资源查询合同，非法区间不发请求', async ({ page }) => {
  await install(page);
  await page.getByRole('button', { name: '更多筛选', exact: true }).click();
  async function date(label: string, year: string, month: string, day: string) {
    const group = page.getByRole('group', { name: label, exact: true });
    for (const [name, value] of [
      [/^年,/, year],
      [/^月,/, month],
      [/^日,/, day],
    ] as const) {
      const segment = group.getByRole('spinbutton', { name });
      await segment.focus();
      await segment.press('Control+A');
      await segment.pressSequentially(value);
    }
    await page.keyboard.press('Tab');
  }
  await date('视频发布开始日期', '2024', '2', '29');
  // The existing resource rule converts local-day boundaries to UTC for the API.
  const expected = await page.evaluate(() => new Date(2024, 1, 29).toISOString());
  await expect
    .poll(async () => JSON.stringify((await queries(page)).at(-1)?.args))
    .toContain(expected);
  await date('视频发布结束日期', '2023', '2', '28');
  await expect(page.getByRole('alert')).toContainText('请检查筛选');
  const previous = (await queries(page)).length;
  await page.getByRole('button', { name: '清除视频发布结束日期', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect.poll(async () => (await queries(page)).length).toBeGreaterThan(previous);
  await page.getByRole('button', { name: '清除视频发布开始日期', exact: true }).click();
  await expect
    .poll(async () => JSON.stringify((await queries(page)).at(-1)?.args))
    .not.toContain(expected);
});
test('页码越界只纠正一次，筛选中无频道选择与请求', async ({ page }) => {
  await install(page);
  await page.getByRole('button', { name: '更多筛选' }).click();
  await expect(page.getByLabel('来源频道', { exact: true })).toHaveCount(0);
  expect(JSON.stringify(await queries(page))).not.toContain('"kind":"channels"');
  await page.evaluate(() => {
    window.__resourceTest!.total = 1;
  });
  await page.getByRole('button', { name: '下一页资源' }).click();
  await expect(page.getByRole('button', { name: '下一页资源' })).toBeDisabled();
  await expect
    .poll(async () => JSON.stringify((await queries(page)).at(-1)?.args).includes('"page":1'))
    .toBe(true);
  const list = (await queries(page)).filter((c) =>
    JSON.stringify(c.args).includes('"kind":"videos"'),
  );
  expect(list.slice(-2).map((c) => JSON.stringify(c.args).includes('"page":2'))).toEqual([
    true,
    false,
  ]);
});

test('同范围刷新失败保留画面；权限拒绝清空资料并给出准确原因', async ({ page }) => {
  await install(page);
  await page.evaluate(() => {
    window.__resourceTest!.fault = 'resource_network';
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect(page.getByRole('alert')).toContainText('无法连接');
  await expect(page.locator('.resource-card')).toHaveCount(1);
  await page.evaluate(() => {
    window.__resourceTest!.fault = 'resource_access';
  });
  await page.getByRole('button', { name: '重试读取' }).click();
  await expect(page.getByRole('alert')).toContainText('无权读取');
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await page.evaluate(() => {
    window.__resourceTest!.fault = 'resource_unavailable';
  });
  await page.getByRole('button', { name: '重试读取' }).click();
  await expect(page.getByRole('alert')).toContainText('服务尚未就绪');
  await expect(page.getByRole('alert')).not.toContainText('密码');
});
test('迟到结果不能覆盖新筛选和同账号重登', async ({ page }) => {
  await install(page);
  await page.evaluate(() => {
    window.__resourceTest!.hold = 'videos';
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect.poll(() => page.evaluate(() => window.__resourceTest!.releases.length)).toBe(1);
  await page.evaluate(() => {
    window.__resourceTest!.hold = '';
    window.__resourceTest!.total = 0;
  });
  await chooseOption(page.getByLabel('资源类型', { exact: true }), 'animation');
  await expect(page.getByRole('heading', { name: '暂无符合条件的资源' })).toBeVisible();
  await page.evaluate(() => window.__resourceTest!.releases.splice(0).forEach((r) => r()));
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await page.evaluate(() => {
    window.__resourceTest!.hold = 'videos';
    window.__publisherTest!.snapshot.account.session_scope = 'synthetic-session-2';
  });
  await expect.poll(() => page.evaluate(() => window.__resourceTest!.releases.length)).toBe(1);
  await expect(page.locator('.resource-card')).toHaveCount(0);
  expect((await queries(page)).at(-1)?.args).toMatchObject({ scope: 'synthetic-session-2' });
  await page.evaluate(() => window.__resourceTest!.releases.splice(0).forEach((r) => r()));
});
test('无协议拒绝访问也立即撤显卡片和已打开详情，重试成功可恢复', async ({ page }) => {
  await install(page);
  await page.evaluate(() =>
    Object.assign(window.__resourceTest!, { fault: 'resource_network', faultKind: 'video' }),
  );
  await page.getByRole('button', { name: /查看详情：/ }).click();
  const dialog = page.getByRole('dialog', { name: '资源详情' });
  await expect(dialog.getByRole('alert')).toContainText('无法连接');
  await page.evaluate(() => {
    window.__resourceTest!.fault = 'resource_denied';
  });
  await dialog.getByRole('button', { name: '重试读取', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('拒绝');
  await page.evaluate(() => {
    window.__resourceTest!.fault = '';
  });
  await page.getByRole('button', { name: '重试读取' }).click();
  await expect(page.locator('.resource-card')).toHaveCount(1);
});

test('详情读取完整内容和精确统计，关闭式弹窗隐藏来源与ID', async ({ page }) => {
  await install(page);
  const button = page.getByRole('button', { name: '查看详情：山野影像 · 合成资源' });
  await button.click();
  const dialog = page.getByRole('dialog', { name: '资源详情' });
  await expect(dialog).toContainText('12,345,678,901,234,567,890');
  await expect(dialog.getByText('原始标题', { exact: true })).toBeVisible();
  await expect(dialog.getByText('视频 ID', { exact: true })).toHaveCount(0);
  await expect(dialog.getByText('来源频道', { exact: true })).toHaveCount(0);
  await expect(dialog.getByText(/更多资料|首次入库|可见截止|显示时区/)).toHaveCount(0);
  await expect(dialog.getByText('语言', { exact: true })).toHaveCount(0);
  await expect(dialog.locator('.dialog-actions button')).toHaveCount(1);
  await expect(dialog.locator('.dialog-actions button')).toHaveText('关闭');
  await expect(dialog.getByRole('button', { name: /打开原视频|打开来源|复制/ })).toHaveCount(0);
  expect(JSON.stringify(await queries(page))).not.toMatch(/"kind":"channels?"/);
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.some(
        (call) => call.command === 'publisher_resource_open_source',
      ),
    ),
  ).toBe(false);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('详情只在精修标题与原题不同时展示原始标题', async ({ page }) => {
  await install(page);
  await page.evaluate(() => {
    window.__resourceTest!.sameTitle = true;
  });
  await page.getByRole('button', { name: /^查看详情：/ }).click();
  const dialog = page.getByRole('dialog', { name: '资源详情' });
  await expect(dialog.getByRole('region', { name: '资源概况' })).toBeVisible();
  await expect(dialog.getByText('原始标题', { exact: true })).toHaveCount(0);
});

test('读取详情时可以关闭并取消，重开仍可读取最新资料', async ({ page }) => {
  await install(page);
  await page.evaluate(() => {
    window.__resourceTest!.hold = 'video';
  });
  await page.getByRole('button', { name: /查看详情：/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('正在读取最新资料…')).toBeVisible();
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.__publisherTest!.calls.filter(
            (call) => call.command === 'publisher_resource_cancel',
          ).length,
      ),
    )
    .toBeGreaterThan(0);
  await page.evaluate(() => {
    window.__resourceTest!.hold = '';
    window.__resourceTest!.releases.splice(0).forEach((release) => release());
  });
  await page.getByRole('button', { name: /查看详情：/ }).click();
  await expect(dialog.getByText('原始标题', { exact: true })).toBeVisible();
});

test('短时封面请求失败后自动恢复同一个地址', async ({ page }) => {
  let requests = 0;
  await page.route('https://i.ytimg.com/**', (route) => {
    requests++;
    return requests === 1
      ? route.abort('connectionfailed')
      : route.fulfill({
          status: 200,
          headers: { 'access-control-allow-origin': '*' },
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"/>',
        });
  });
  await install(page);
  await page.evaluate(() => {
    window.__resourceTest!.thumbnail = 'https://i.ytimg.com/recover.jpg';
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect
    .poll(() =>
      page
        .locator('.resource-card img')
        .evaluateAll((images) =>
          images.some((image) => image instanceof HTMLImageElement && image.naturalWidth > 0),
        ),
    )
    .toBe(true);
  expect(requests).toBe(2);
  await expect(page.locator('.resource-card img')).toHaveCSS('opacity', '1');
  await expect(page.locator('.resource-card .resource-image-fallback')).toHaveCount(0);
  await expect(page.locator('.resource-card').getByText('暂无封面')).toHaveCount(0);
});

test('封面持续失败有界重试，刷新同地址或键盘重试可以恢复', async ({ page }, testInfo) => {
  let available = false;
  let requests = 0;
  await page.route('https://i.ytimg.com/**', (route) => {
    requests++;
    return available
      ? route.fulfill({
          status: 200,
          headers: { 'access-control-allow-origin': '*' },
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"/>',
        })
      : route.abort('connectionfailed');
  });
  await install(page);
  await page.evaluate(() => {
    window.__resourceTest!.thumbnail = 'https://i.ytimg.com/retry.jpg';
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  const card = page.locator('.resource-card');
  await expect(card.getByText('封面加载失败', { exact: true })).toBeVisible({ timeout: 10000 });
  expect(requests).toBe(3);
  await page.waitForTimeout(1200);
  expect(requests).toBe(3);
  await expect(card.getByText('暂无封面')).toHaveCount(0);
  const retry = card.getByRole('button', { name: '重新加载封面' });
  await card.screenshot({ path: testInfo.outputPath('cover-failure-light.png') });
  await page.setViewportSize({ width: 760, height: 700 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  const coverBox = await card.locator('.resource-thumbnail').boundingBox();
  const retryBox = await retry.boundingBox();
  expect(coverBox).not.toBeNull();
  expect(retryBox).not.toBeNull();
  expect(retryBox!.x).toBeGreaterThanOrEqual(coverBox!.x);
  expect(retryBox!.x + retryBox!.width).toBeLessThanOrEqual(coverBox!.x + coverBox!.width);
  expect(retryBox!.y + retryBox!.height).toBeLessThanOrEqual(coverBox!.y + coverBox!.height);
  await card.screenshot({ path: testInfo.outputPath('cover-failure-dark-narrow.png') });
  available = true;
  await retry.focus();
  await expect(retry).toBeFocused();
  await page.keyboard.press('Enter');
  await expect
    .poll(() =>
      card
        .locator('img')
        .evaluateAll((images) =>
          images.some((image) => image instanceof HTMLImageElement && image.naturalWidth > 0),
        ),
    )
    .toBe(true);
  expect(requests).toBe(4);

  available = false;
  await page.evaluate(() => {
    window.__resourceTest!.thumbnail = 'https://i.ytimg.com/retry-refresh.jpg';
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect(card.getByText('封面加载失败', { exact: true })).toBeVisible({ timeout: 10000 });
  available = true;
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect
    .poll(() =>
      card
        .locator('img')
        .evaluateAll((images) =>
          images.some((image) => image instanceof HTMLImageElement && image.naturalWidth > 0),
        ),
    )
    .toBe(true);
  expect(requests).toBe(8);

  available = false;
  await page.evaluate(() => {
    window.__resourceTest!.thumbnail = 'https://i.ytimg.com/retry-online.jpg';
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect(card.getByText('封面加载失败', { exact: true })).toBeVisible({ timeout: 10000 });
  available = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect
    .poll(() =>
      card
        .locator('img')
        .evaluateAll((images) =>
          images.some((image) => image instanceof HTMLImageElement && image.naturalWidth > 0),
        ),
    )
    .toBe(true);
  expect(requests).toBe(12);
});

test('空封面不发请求，换源和卸载取消旧封面重试', async ({ page }) => {
  let failedRequests = 0;
  await page.route('https://i.ytimg.com/**', (route) => {
    if (route.request().url().includes('bad')) {
      failedRequests++;
      return route.abort('connectionfailed');
    }
    return route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*' },
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"/>',
    });
  });
  await install(page);
  await expect(page.locator('.resource-card').getByText('暂无封面')).toBeVisible();
  await expect(page.getByRole('button', { name: '重新加载封面' })).toHaveCount(0);
  expect(failedRequests).toBe(0);
  const time = new Date('2026-11-05T00:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(time);
  await page.evaluate(() => {
    window.__resourceTest!.thumbnail = 'https://i.ytimg.com/bad-old.jpg';
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect.poll(() => failedRequests).toBe(1);
  await page.evaluate(() => {
    window.__resourceTest!.thumbnail = 'https://i.ytimg.com/good-new.jpg';
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect
    .poll(() =>
      page
        .locator('.resource-card img')
        .evaluateAll((images) =>
          images.some((image) => image instanceof HTMLImageElement && image.naturalWidth > 0),
        ),
    )
    .toBe(true);
  await page.clock.fastForward(5000);
  expect(failedRequests).toBe(1);
  await page.evaluate(() => {
    window.__resourceTest!.thumbnail = 'https://i.ytimg.com/bad-unmount.jpg';
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect.poll(() => failedRequests).toBe(2);
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await page.clock.fastForward(5000);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.locator('.resource-library')).toHaveCount(0);
  expect(failedRequests).toBe(2);
});

test('图片匿名加载、失败占位和换源恢复', async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (route) =>
    route.request().url().endsWith('bad.jpg')
      ? route.abort()
      : route.fulfill({
          status: 200,
          headers: { 'access-control-allow-origin': '*' },
          contentType: 'image/svg+xml',
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="#3453df"/></svg>',
        }),
  );
  await install(page);
  await page.evaluate(() => {
    window.__resourceTest!.thumbnail = 'https://i.ytimg.com/bad.jpg';
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect(page.locator('.resource-card').getByText('封面加载失败')).toBeVisible({
    timeout: 10000,
  });
  await page.evaluate(() => {
    window.__resourceTest!.thumbnail = 'https://i.ytimg.com/good.jpg';
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  const img = page.locator('.resource-card img');
  await expect(img).toBeVisible();
  await expect(img).toHaveAttribute('crossorigin', 'anonymous');
  await expect(img).toHaveAttribute('referrerpolicy', 'no-referrer');
  expect(await img.evaluate((i) => i instanceof HTMLImageElement && i.naturalWidth > 0)).toBe(true);
});
test('抽屉焦点循环、浅深主题与窄窗口无横向溢出', async ({ page }, testInfo) => {
  await install(page);
  await page.screenshot({ path: testInfo.outputPath('resource-light.png'), fullPage: true });
  await page.getByRole('button', { name: /查看详情：/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('原始标题', { exact: true })).toBeVisible();
  const first = dialog.getByRole('button', { name: '关闭弹窗' }),
    last = dialog.getByRole('button', { name: '关闭', exact: true });
  await last.focus();
  await page.keyboard.press('Tab');
  await expect(first).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(last).toBeFocused();
  await page.screenshot({ path: testInfo.outputPath('resource-detail-light.png'), fullPage: true });
  await page.setViewportSize({ width: 800, height: 700 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await page.screenshot({
    path: testInfo.outputPath('resource-detail-dark-narrow.png'),
    fullPage: true,
  });
  const box = await dialog.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(800);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await page.keyboard.press('Escape');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
});
test('运行时契约拒绝缺失上架字段、数字统计及非法范围', () => {
  expect(resourceErrorSchema.safeParse({ code: 'resource_access' }).success).toBe(true);
  expect(resourceErrorSchema.safeParse({ code: 'unknown_internal_failure' }).success).toBe(false);
  expect(
    resourceErrorSchema.parse({ code: 'resource_network', diagnostic: 'internal-only' }),
  ).toEqual({ code: 'resource_network' });
  expect(
    catalogFiltersSchema.safeParse({
      page: 1,
      q: '',
      sort: 'listed',
      minDuration: 3,
      maxDuration: 2,
    }).success,
  ).toBe(false);
  const wire = {
    scope: 's',
    request_id: crypto.randomUUID(),
    result: {
      kind: 'videos',
      data: {
        ...fixture.videos.data,
        serverTime: fixture.videos.serverTime,
        validUntil: fixture.videos.validUntil,
        validForMs: 446400000,
      },
    },
  };
  expect(resourceResultSchema.safeParse(wire).success).toBe(true);
  expect(
    resourceResultSchema.safeParse({
      ...wire,
      result: { kind: 'videos', data: fixture.video.data },
    }).success,
  ).toBe(false);
  const data = {
    ...fixture.videos.data,
    items: [{ ...fixture.videos.data.items[0], viewCount: 123 }],
  };
  expect(
    resourceResultSchema.safeParse({ ...wire, result: { kind: 'videos', data } }).success,
  ).toBe(false);
});

for (const failure of ['video', 'catalog'] as const) {
  test(`不可见资源撤显：${failure}确认后移除卡片与详情，读取真实总数并可手动恢复`, async ({
    page,
  }) => {
    await install(page);
    await page.evaluate((kind) => {
      const state = window.__resourceTest!;
      state.total = 0;
      state.catalogMissing = kind === 'catalog';
      state.faultKind = kind === 'catalog' ? '' : kind;
      state.fault = kind === 'catalog' ? '' : 'resource_not_found';
    }, failure);
    await page.getByRole('button', { name: /查看详情：/ }).click();
    await expect(page.getByRole('dialog', { name: '资源详情' })).toHaveCount(0);
    await expect(page.locator('.resource-card')).toHaveCount(0);
    const notice = page.getByRole('status').filter({ hasText: '该资源已不可见，已移出当前列表。' });
    await expect(notice).toBeFocused();
    await expect(page.getByText('共 0 条可见资源', { exact: true })).toBeVisible();
    const listReads = (await queries(page)).filter((call) => {
      const query = resourceQuerySchema.parse(call.args.query);
      return query.kind === 'videos' && !query.filters.videoId;
    });
    expect(listReads).toHaveLength(2);
    await page.evaluate(() => {
      Object.assign(window.__resourceTest!, {
        fault: '',
        faultKind: '',
        catalogMissing: false,
        total: 1,
      });
    });
    await page.getByRole('button', { name: '刷新资源' }).click();
    await expect(page.locator('.resource-card')).toHaveCount(1);
    await expect(notice).toHaveCount(0);
  });
}

test('不可见资源撤显：迟到列表不能回填，失败保留服务端总数，重试成功后才能恢复', async ({
  page,
}) => {
  await install(page);
  await page.evaluate(() => {
    window.__resourceTest!.hold = 'videos';
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect.poll(() => page.evaluate(() => window.__resourceTest!.releases.length)).toBe(1);
  await page.evaluate(() => {
    Object.assign(window.__resourceTest!, {
      hold: '',
      faultKind: 'video',
      fault: 'resource_not_found',
    });
  });
  await page.getByRole('button', { name: /查看详情：/ }).click();
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await expect(page.getByRole('dialog', { name: '资源详情' })).toHaveCount(0);
  await page.evaluate(() => {
    Object.assign(window.__resourceTest!, { fault: 'resource_network', faultKind: 'videos' });
    window.__resourceTest!.releases.splice(0).forEach((release) => release());
  });
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect(page.getByRole('alert')).toContainText('无法连接');
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await expect(page.getByText('共 21 条可见资源', { exact: true })).toBeVisible();
  await page.evaluate(() => {
    Object.assign(window.__resourceTest!, { fault: '', faultKind: '', total: 1 });
  });
  await page.getByRole('button', { name: '刷新资源' }).click();
  await expect(page.locator('.resource-card')).toHaveCount(1);
});

test('不可见资源撤显：列表刷新移除已打开详情，取消其迟到读取', async ({ page }) => {
  await install(page);
  await page.evaluate(() => {
    window.__resourceTest!.hold = 'video';
  });
  await page.getByRole('button', { name: /查看详情：/ }).click();
  await expect.poll(() => page.evaluate(() => window.__resourceTest!.releases.length)).toBe(1);
  await page.evaluate(() => {
    window.__resourceTest!.total = 0;
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.getByRole('dialog', { name: '资源详情' })).toHaveCount(0);
  await expect(page.locator('.resource-card')).toHaveCount(0);
  await page.evaluate(() =>
    window.__resourceTest!.releases.splice(0).forEach((release) => release()),
  );
  await expect(page.getByRole('dialog', { name: '资源详情' })).toHaveCount(0);
  const calls = await page.evaluate(() => window.__publisherTest!.calls);
  expect(calls.some((call) => call.command === 'publisher_resource_cancel')).toBe(true);
  expect(calls.some((call) => call.command === 'publisher_resource_open_source')).toBe(false);
});

test('详情不读取频道，临时详情失败仍保留卡片并允许关闭', async ({ page }) => {
  await install(page);
  await page.evaluate(() =>
    Object.assign(window.__resourceTest!, { faultKind: 'channel', fault: 'resource_not_found' }),
  );
  await page.getByRole('button', { name: /查看详情：/ }).click();
  const dialog = page.getByRole('dialog', { name: '资源详情' });
  await expect(dialog.getByText('原始标题', { exact: true })).toBeVisible();
  expect(JSON.stringify(await queries(page))).not.toContain('"kind":"channel"');
  await page.keyboard.press('Escape');
  await page.evaluate(() =>
    Object.assign(window.__resourceTest!, { faultKind: 'video', fault: 'resource_network' }),
  );
  await page.getByRole('button', { name: /查看详情：/ }).click();
  await expect(dialog.getByRole('alert')).toContainText('无法连接');
  await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('.resource-card')).toHaveCount(1);
});

test('同频道并发读取共用在途请求，最后一个读取者离开才取消', async ({ page }) => {
  await install(page);
  const result = await page.evaluate(async () => {
    const api = await import(new URL('/src/api/resource-library.ts', location.origin).href);
    const reader = api.createResourceReader('synthetic-session-1');
    window.__resourceTest!.hold = 'channel';
    const query = { kind: 'channel', id: 'UCAAAAAAAAAAAAAAAAAAAAAA' };
    const first = reader.read(query),
      second = reader.read(query);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const calls = window.__publisherTest!.calls;
    const reads = calls.filter(
      (v) =>
        v.command === 'publisher_resource_query' &&
        JSON.stringify(v.args).includes('"kind":"channel"'),
    ).length;
    const before = calls.filter((v) => v.command === 'publisher_resource_cancel').length;
    first.release();
    const afterFirst = calls.filter((v) => v.command === 'publisher_resource_cancel').length;
    second.release();
    const afterLast = calls.filter((v) => v.command === 'publisher_resource_cancel').length;
    window.__resourceTest!.releases.splice(0).forEach((resolve) => resolve());
    await Promise.allSettled([first.promise, second.promise]);
    reader.close();
    return { reads, before, afterFirst, afterLast };
  });
  expect(result.reads).toBe(1);
  expect(result.afterFirst).toBe(result.before);
  expect(result.afterLast).toBe(result.before + 1);
});

test('任务草稿离开保护覆盖新增资源库导航', async ({ page }) => {
  await installBridge(page, true, (s) => {
    s.account.session_scope = 'synthetic-session';
    s.jobs = [previewJob('a'.repeat(32), '草稿导航验收')];
  });
  await page.goto('/');
  await page.locator('.task-title-button').first().click();
  await page.getByLabel('发布标题', { exact: true }).fill('未保存的任务文案');
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '保存当前修改？' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByLabel('发布标题', { exact: true })).toHaveValue('未保存的任务文案');
  const calls = await queries(page);
  expect(calls).toHaveLength(0);
});

test('高级筛选收起仍明确显示生效条件，逐项清除和重置保留请求合同', async ({ page }, info) => {
  await install(page);
  await expect(page.getByLabel('最小时长（秒）', { exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: '重置筛选', exact: true })).toHaveCount(0);
  expect(JSON.stringify(await queries(page))).not.toContain('"kind":"channels"');
  await page.getByRole('button', { name: '更多筛选', exact: true }).click();
  await page.getByLabel('最小时长（秒）', { exact: true }).fill('120');
  await page.getByLabel('最低播放量', { exact: true }).fill('1000');
  await expect
    .poll(async () => JSON.stringify((await queries(page)).at(-1)?.args))
    .toContain('1000');
  await page.getByRole('button', { name: '更多筛选', exact: true }).click();
  await expect(page.getByLabel('最小时长（秒）', { exact: true })).toBeHidden();
  await expect(page.getByRole('button', { name: '清除视频时长筛选' })).toContainText('120');
  await expect(page.getByRole('button', { name: '清除最低播放量筛选' })).toContainText('1000');
  await page.screenshot({ path: info.outputPath('resource-active-summary.png') });
  await page.getByRole('button', { name: '清除视频时长筛选' }).click();
  await expect(page.getByRole('button', { name: '更多筛选', exact: true })).toBeFocused();
  await expect
    .poll(async () => (await queries(page)).at(-1)?.args)
    .toMatchObject({ query: { filters: { minViews: '1000', page: 1 } } });
  expect(JSON.stringify((await queries(page)).at(-1)?.args)).not.toContain('minDuration');
  await page.getByRole('button', { name: '更多筛选', exact: true }).click();
  await expect(page.getByLabel('最低播放量', { exact: true })).toHaveValue('1000');
  await page.getByRole('button', { name: '重置筛选', exact: true }).click();
  await expect(page.getByLabel('搜索资源', { exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: '清除最低播放量筛选' })).toHaveCount(0);
  await expect
    .poll(async () => (await queries(page)).at(-1)?.args)
    .toMatchObject({ query: { filters: { sort: 'listed', page: 1 } } });
});

test('高级筛选展开关闭与搜索都不产生频道请求', async ({ page }) => {
  await install(page);
  await page.getByRole('button', { name: '更多筛选', exact: true }).click();
  await expect(page.getByLabel('最低播放量', { exact: true })).toBeVisible();
  await expect(page.getByLabel('查找频道', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '更多筛选', exact: true }).click();
  await page.getByLabel('搜索资源', { exact: true }).fill('剧情');
  await expect
    .poll(async () => JSON.stringify((await queries(page)).at(-1)?.args))
    .toContain('剧情');
  expect(JSON.stringify(await queries(page))).not.toMatch(/"kind":"channels?"/);
});

test('卡片只保留详情入口，封面无跳转且无频道信息', async ({ page }) => {
  await install(page);
  const card = page.locator('.resource-card');
  await expect(card.getByRole('button')).toHaveCount(1);
  await expect(card.locator('a[href]')).toHaveCount(0);
  await expect(card.locator('.resource-channel-link')).toHaveCount(0);
  await card.locator('.resource-cover').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.some(
        (call) => call.command === 'publisher_resource_open_source',
      ),
    ),
  ).toBe(false);
});

test('资源详情封面与完整标题同顶对齐，统计保持一致网格', async ({ page }, info) => {
  await install(page);
  await page.evaluate(() => {
    window.__resourceTest!.longContent = true;
  });
  await page.getByRole('button', { name: /查看详情：/ }).click();
  const dialog = page.getByRole('dialog', { name: '资源详情', exact: true });
  for (const theme of ['light', 'dark']) {
    await page.evaluate((theme) => {
      document.documentElement.dataset.theme = theme;
    }, theme);
    for (const width of [1280, 760]) {
      await page.setViewportSize({ width, height: 900 });
      await dialog.locator('.dialog-content').evaluate((node) => {
        node.scrollTop = 0;
      });
      const geometry = await dialog.evaluate((node) => {
        const image = node.querySelector('.resource-detail-hero .resource-thumbnail');
        const title = node.querySelector('.resource-detail-heading h3');
        if (!image || !title) throw Error('Missing hero');
        return {
          image: image.getBoundingClientRect().top,
          title: title.getBoundingClientRect().top,
          values: [...node.querySelectorAll('.resource-detail-metrics dd')].map(
            (value) => value.getBoundingClientRect().top,
          ),
        };
      });
      await page.screenshot({ path: info.outputPath(`resource-${theme}-${width}.png`) });
      expect(geometry.title).toBeCloseTo(geometry.image, 0);
      for (const top of geometry.values) expect(top).toBeCloseTo(geometry.values[0], 0);
      await expect(dialog.locator('.resource-detail-heading h3')).toContainText(
        '长中文标题保持完整可读。',
      );
      expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    }
  }
});

test('描述清理保留其他文字与换行，视频ID与来源链接不出现在详情', async ({ page }) => {
  await install(page);
  await page.evaluate(() => {
    window.__resourceTest!.description =
      '首行 https://www.youtube.com/watch?v=AAAAAAAAAAA\n第二行 youtu.be/BBBBBBBBBBB。https://example.test/keep';
  });
  await page.getByRole('button', { name: /查看详情：/ }).click();
  const dialog = page.getByRole('dialog', { name: '资源详情' });
  await expect(dialog.locator('.resource-description-full')).toHaveText(
    '首行 \n第二行 。https://example.test/keep',
  );
  await expect(dialog).not.toContainText('AAAAAAAAAAA');
  await expect(dialog).not.toContainText('BBBBBBBBBBB');
  await expect(dialog.locator('a[href]')).toHaveCount(0);
});

test('清理后仅空白的描述显示暂无描述', async ({ page }) => {
  await install(page);
  await page.evaluate(() => {
    window.__resourceTest!.description =
      'https://youtube.com/watch?v=AAAAAAAAAAA\n youtu.be/BBBBBBBBBBB';
  });
  await page.getByRole('button', { name: /查看详情：/ }).click();
  await expect(page.getByRole('dialog').locator('.resource-description-full')).toHaveText(
    '暂无描述',
  );
});

test('详情重新读取和重开都按统一规则清理描述', async ({ page }) => {
  await install(page);
  await page.evaluate(() => {
    window.__resourceTest!.description = '旧描述 https://youtube.com/watch?v=AAAAAAAAAAA';
  });
  await page.getByRole('button', { name: /查看详情：/ }).click();
  await expect(page.getByRole('dialog').locator('.resource-description-full')).toHaveText(
    '旧描述 ',
  );
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    window.__resourceTest!.description = '新描述 https://music.youtube.com/watch?v=AAAAAAAAAAA';
  });
  await page.getByRole('button', { name: /查看详情：/ }).click();
  await expect(page.getByRole('dialog').locator('.resource-description-full')).toHaveText(
    '新描述 ',
  );
});

test.describe('卡片原始发布时间与平台参考布局', () => {
  test.use({ timezoneId: 'Asia/Shanghai' });
  test('卡片显示紧凑日期，未知上架不回填，详情保留完整本地时间', async ({ page }) => {
    await install(page);
    const card = page.locator('.resource-card');
    const original = card
      .locator('.resource-card-dates > div')
      .filter({ has: page.locator('dt[aria-label="原始发布时间"]') });
    const listed = card
      .locator('.resource-card-dates > div')
      .filter({ has: page.locator('dt[aria-label="平台上架时间"]') });
    await expect(original.locator('time')).toHaveAttribute(
      'datetime',
      fixture.videos.data.items[0].publishedAt,
    );
    await expect(original).toContainText('2026/10/20');
    await expect(original).not.toContainText('12:00:00');
    await expect(listed.locator('time')).toHaveAttribute(
      'datetime',
      fixture.videos.data.items[0].catalogPublishedAt,
    );
    await expect(listed).toContainText('2026/11/01');
    await page.evaluate(() => {
      window.__resourceTest!.history = true;
    });
    await page.getByRole('button', { name: '刷新资源', exact: true }).click();
    await expect(listed).toContainText('未记录');
    await expect(listed.locator('time')).toHaveCount(0);
    const dateHeights = await card
      .locator('.resource-card-dates dd')
      .evaluateAll((fields) => fields.map((field) => field.getBoundingClientRect().height));
    expect(Math.abs(dateHeights[0] - dateHeights[1])).toBeLessThanOrEqual(1);
    await expect(original.locator('time')).toHaveAttribute(
      'datetime',
      fixture.videos.data.items[0].publishedAt,
    );
    await page.getByRole('button', { name: /查看详情：/ }).click();
    const detail = page.getByRole('dialog', { name: '资源详情' });
    await expect(detail.getByText('原始发布时间', { exact: true })).toBeVisible();
    await expect(
      detail.locator(`time[datetime="${fixture.video.data.items[0].publishedAt}"]`),
    ).toContainText('12:00:00');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: /查看详情：/ })).toBeFocused();
  });

  for (const theme of ['light', 'dark']) {
    test(`平台参考卡片 ${theme} 长中文、大数字及桌面列数与时间排版`, async ({ page }, testInfo) => {
      await install(page);
      await page.evaluate((theme) => {
        document.documentElement.dataset.theme = theme;
        window.__resourceTest!.longContent = true;
      }, theme);
      await page.getByRole('button', { name: '刷新资源', exact: true }).click();
      const card = page.locator('.resource-card');
      await expect(card.locator('h3')).toContainText('超长中文');
      await expect(card.locator(':scope > .resource-card-content > h3')).toHaveCount(1);
      await expect(card.locator('.resource-summary')).toHaveCount(0);
      await expect(card.getByRole('button', { name: /^查看来源：/ })).toHaveCount(0);
      await expect(card).toContainText('12,345,678,901,234,567,890');
      for (const width of [2560, 1920, 1280, 1100, 1000, 800, 760]) {
        await page.setViewportSize({ width, height: 900 });
        const geometry = await card.evaluate((element) => {
          const area = element.closest('.resource-library')!;
          const grid = element.closest('.resource-grid')!;
          const titleElement = element.querySelector('h3')!;
          const title = titleElement.getBoundingClientRect();
          const titleStyle = getComputedStyle(titleElement);
          const headingStyle = getComputedStyle(element.querySelector('.resource-card-content')!);
          const cover = element.querySelector('.resource-cover')!.getBoundingClientRect();
          const factsElement = element.querySelector('.resource-card-dates')!;
          const facts = factsElement.getBoundingClientRect();
          const footer = element.querySelector('.resource-card-footer')!.getBoundingClientRect();
          const footerStyle = getComputedStyle(element.querySelector('.resource-card-footer')!);
          const pagination = area.querySelector('.ui-pagination')!.getBoundingClientRect();
          return {
            container: area.clientWidth,
            columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
            overflow: element.scrollWidth > element.clientWidth,
            ordered:
              cover.bottom <= title.top && title.bottom <= facts.top && facts.bottom <= footer.top,
            pageOverflow: document.documentElement.scrollWidth > window.innerWidth,
            titleSize: titleStyle.fontSize,
            titleLineHeight: titleStyle.lineHeight,
            headingPadding: headingStyle.padding,
            footerPadding: footerStyle.padding,
            coverRatio: cover.width / cover.height,
            paginationGap: pagination.top - grid.getBoundingClientRect().bottom,
            timestampFits: [...element.querySelectorAll('time')].every(
              (time) => time.scrollWidth <= time.clientWidth + 1,
            ),
            dateRows: [...factsElement.children].map((fact) => fact.getBoundingClientRect().top),
            timestampParts: [...factsElement.querySelectorAll('time')].map(
              (time) => time.children.length,
            ),
          };
        });
        const expectedColumns =
          geometry.container >= 1850
            ? 5
            : geometry.container >= 1040
              ? 4
              : geometry.container >= 760
                ? 3
                : geometry.container >= 500
                  ? 2
                  : 1;
        expect(geometry.columns, `width ${width}`).toBe(expectedColumns);
        expect(geometry.overflow, `card overflow ${width}`).toBe(false);
        expect(geometry.pageOverflow, `page overflow ${width}`).toBe(false);
        expect(geometry.ordered, `card order ${width}`).toBe(true);
        expect(geometry.timestampFits, `time overflow ${width}`).toBe(true);
        expect(geometry.dateRows[0]).toBeCloseTo(geometry.dateRows[1], 0);
        expect(geometry.timestampParts).toEqual([1, 1]);
        expect(geometry.coverRatio).toBeCloseTo(16 / 9, 2);
        expect(geometry.titleSize).toBe('13px');
        expect(Number.parseFloat(geometry.titleLineHeight)).toBeCloseTo(18.2);
        expect(geometry.headingPadding).toBe('10px 12px');
        expect(geometry.footerPadding).toBe('8px 12px');
        expect(geometry.paginationGap).toBeLessThanOrEqual(1);
        if ([1920, 1280, 760].includes(width))
          await page.screenshot({
            path: testInfo.outputPath(`resource-card-${theme}-${width}.png`),
            fullPage: true,
          });
      }
      await page.setViewportSize({ width: 1920, height: 1080 });
      for (const zoom of [1.25, 1.5]) {
        await page.evaluate((value) => (document.documentElement.style.zoom = String(value)), zoom);
        const timeLayout = await card.evaluate((element) => ({
          overflow: element.scrollWidth > element.clientWidth,
          labelsFit: [...element.querySelectorAll('.resource-card-dates dt')].every(
            (label) => label.scrollWidth <= label.clientWidth + 1,
          ),
          partsFit: [...element.querySelectorAll('.resource-card-dates time')].every((time) => {
            const field = time.parentElement!.getBoundingClientRect();
            return [...time.children].every((part) => {
              const rect = part.getBoundingClientRect();
              return rect.left >= field.left - 1 && rect.right <= field.right + 1;
            });
          }),
        }));
        expect(timeLayout, `time layout at ${zoom * 100}%`).toEqual({
          overflow: false,
          labelsFit: true,
          partsFit: true,
        });
        await card.screenshot({ path: testInfo.outputPath(`resource-time-${theme}-${zoom}.png`) });
      }
    });
  }
});
