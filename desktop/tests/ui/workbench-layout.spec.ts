import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

const browserErrors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const errors: string[] = [];
  browserErrors.set(page, errors);
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('requestfailed', (request) => errors.push(`${request.method()} ${request.url()}`));
});
test.afterEach(async ({ page }) => {
  expect(browserErrors.get(page)).toEqual([]);
});

async function setup(page: Page, many = false) {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = Array.from({ length: many ? 12 : 1 }, (_, index) => ({
      ...previewJob(
        String(index + 1).padStart(32, '0'),
        index ? `创作素材 ${index + 1}` : '六十岁樵夫开启修行路：一把旧斧，劈开属于自己的逆袭人生',
      ),
      state: index === 2 ? 'error' : index === 3 ? 'done' : 'ready',
      created: 1793340000 + index,
    }));
  });
  await page.goto('/');
}

async function checkGutters(page: Page, gutter: number) {
  const bounds = await page.locator('.workspace-content').evaluate((element) => {
    const header = element.querySelector('.task-workspace-heading, .editor-header, .page-header');
    const main = element.closest('main');
    if (!header || !main) throw new Error('Page layout is missing');
    const area = main.getBoundingClientRect();
    const content = header.getBoundingClientRect();
    return {
      left: content.left - area.left,
      right: area.left + main.clientWidth - content.right,
      contained:
        main.scrollWidth <= main.clientWidth + 1 &&
        document.documentElement.scrollWidth <= innerWidth,
    };
  });
  expect(bounds.contained).toBe(true);
  expect(bounds.left).toBeCloseTo(gutter, 0);
  expect(bounds.right).toBeCloseTo(gutter, 0);
}

for (const theme of ['light', 'dark'] as const) {
  test(`business pages share full-width spacing in ${theme} at 2560`, async ({ page }, info) => {
    await page.setViewportSize({ width: 2560, height: 1320 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await setup(page);
    for (const name of ['任务工作台', '发布频道', '服务连接', '账号与授权', '应用设置']) {
      await page.getByRole('button', { name, exact: true }).click();
      await checkGutters(page, 32);
      await page.screenshot({ path: info.outputPath(`${name}-${theme}.png`) });
    }
  });
}

test('workbench layout remains usable at 2048, 1280, 1240, 760 and scaled text', async ({
  page,
}, info) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await setup(page, true);
  for (const width of [2048, 1280, 1240, 760]) {
    await page.setViewportSize({ width, height: 900 });
    await checkGutters(page, width > 1400 ? 32 : width > 850 ? 24 : 16);
    const table = page.locator('.task-table');
    expect(await table.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(
      true,
    );
    expect(
      await page
        .locator('.task-title-button > span:last-child')
        .first()
        .evaluate((element) => element.clientWidth),
    ).toBeGreaterThanOrEqual(120);
    await page.screenshot({ path: info.outputPath(`list-${width}.png`) });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '1.25';
  });
  await page
    .getByRole('checkbox', { name: /选择任务：/ })
    .first()
    .check();
  await expect(page.getByRole('button', { name: /^批量准备 \(/ })).toBeVisible();
  expect(
    await page
      .locator('.task-title-button > span:last-child')
      .first()
      .evaluate((element) => element.clientWidth),
  ).toBeGreaterThanOrEqual(120);
  expect(
    await page
      .locator('main')
      .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
  ).toBe(true);
  await page.screenshot({ path: info.outputPath('batch-125.png') });
});

test('task detail, publish and empty views use the same content edges', async ({ page }, info) => {
  await page.setViewportSize({ width: 2048, height: 1100 });
  await setup(page);
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  await checkGutters(page, 32);
  await expect(page.getByLabel('发布标题')).toBeVisible();
  await page.screenshot({ path: info.outputPath('detail-content.png') });
  await page.screenshot({ path: info.outputPath('detail-publish.png') });
  await page.getByRole('button', { name: '执行记录', exact: true }).click();
  const history = page.getByRole('dialog', { name: '执行记录' });
  await expect(history).toContainText('执行任务后会在这里显示记录');
  await history.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  await page.getByRole('searchbox', { name: '搜索任务' }).fill('没有此任务');
  await expect(page.getByRole('heading', { name: '没有符合筛选条件的任务' })).toBeVisible();
  await checkGutters(page, 32);
  await page.screenshot({ path: info.outputPath('search-empty.png') });
});

for (const theme of [
  { name: 'soft', color: 'light', rail: 'soft' },
  { name: 'contrast', color: 'light', rail: 'contrast' },
  { name: 'obsidian', color: 'dark', rail: 'soft' },
] as const) {
  test(`compact task columns align in ${theme.name} at standard and wide sizes`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme.color, reducedMotion: 'reduce' });
    await page.addInitScript(
      (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
      theme.rail,
    );
    await setup(page, true);
    const headers = page.getByRole('columnheader');
    const table = page.getByRole('table');
    const headerLabels = ['视频素材与绑定频道', '发布配置', '进度', '状态', '时间', '操作'];
    await expect(page.getByRole('columnheader', { name: '进度', exact: true })).toBeVisible();
    const columns = async () =>
      headers.evaluateAll((nodes) =>
        nodes.map((node) => {
          const { left, width } = node.getBoundingClientRect();
          return { left, width, font: getComputedStyle(node).fontSize };
        }),
      );
    const sizes = async () =>
      page
        .locator('.task-table tbody tr')
        .first()
        .evaluate((row) => {
          const image = row.querySelector('.task-thumbnail');
          const action = row.querySelector('.task-main-action');
          const group = row.querySelector('.task-row-actions');
          const bounds = (selector: Element | null) => selector?.getBoundingClientRect();
          const thumbnail = bounds(image),
            button = bounds(action);
          return {
            width: thumbnail?.width,
            height: thumbnail?.height,
            action: button?.height,
            fits: !!group && group.scrollWidth <= group.clientWidth + 1,
          };
        });
    let standard: Awaited<ReturnType<typeof columns>>;
    for (const [width, height] of [
      [2560, 1392],
      [1280, 900],
      [760, 560],
    ]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => document.fonts.ready);
      const actual = await columns();
      expect(actual).toHaveLength(7);
      expect(actual.map((col) => col.font)).toEqual(Array(7).fill('11.5px'));
      if (width === 2560) {
        const totalWidth = actual.reduce((total, column) => total + column.width, 0);
        expect(actual[1].width).toBeLessThan(totalWidth / 3);
      }
      for (const name of headerLabels)
        await expect(headers.filter({ hasText: name })).toBeVisible();
      const cells = await table
        .locator('tbody tr')
        .first()
        .getByRole('cell')
        .evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().left));
      expect(cells).toEqual(actual.map((column) => column.left));
      expect(await sizes()).toEqual({ width: 64, height: 36, action: 28, fits: true });
      expect(
        await page.locator('main').evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      ).toBe(true);
      const scroll = page.getByLabel('任务表格', { exact: true });
      const hasLocalScroll = await scroll.evaluate((node) => node.scrollWidth > node.clientWidth);
      expect(hasLocalScroll).toBe(width === 760);
      if (width === 760) {
        await scroll.evaluate((node) => {
          node.scrollLeft = node.scrollWidth;
        });
        await expect(
          page.locator('.task-table tbody tr').first().locator('.task-main-action'),
        ).toBeInViewport();
        await page.screenshot({
          path: info.outputPath(`task-columns-${theme.name}-760-actions.png`),
        });
        await scroll.evaluate((node) => {
          node.scrollLeft = 0;
        });
      }
      if (width === 1280) standard = actual;
      await page.screenshot({ path: info.outputPath(`task-columns-${theme.name}-${width}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => {
      window.__publisherTest!.snapshot.jobs = [];
    });
    await expect(page.getByRole('heading', { name: '还没有创作任务' })).toBeVisible();
    expect(await columns()).toEqual(standard!);
  });
}
