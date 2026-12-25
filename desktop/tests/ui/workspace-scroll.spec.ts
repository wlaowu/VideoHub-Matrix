import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

async function openTasks(page: Page, count = 7) {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = Array.from({ length: count }, (_, index) => ({
      ...previewJob(`scroll-${index}`, `滚动验收任务 ${index + 1} · 山间光影与城市漫步`),
      created: 1000 - index,
      state: index === 0 ? 'error' : 'done',
      message: index === 0 ? '生成未完成，请保留已有素材，核对配置后从原任务继续。' : '',
    }));
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '任务工作台', exact: true })).toBeVisible();
}

for (const theme of ['light', 'dark'] as const) {
  test(`任务列表 ${theme} 只由页面纵向滚动，表头吸顶且末行分页可达`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await openTasks(page, 20);
    const main = page.locator('main');
    for (const size of [
      { width: 1280, height: 900 },
      { width: 1280, height: 720 },
      { width: 760, height: 560 },
      { width: 608, height: 450 },
    ]) {
      await page.setViewportSize(size);
      await main.evaluate((node) => node.scrollTo({ top: 0 }));
      if (size.height === 900) {
        await page.screenshot({ path: info.outputPath('task-page-top.png') });
      }
      const owners = await page
        .locator('main, .task-table-scroll')
        .evaluateAll((nodes) =>
          nodes
            .filter(
              (node) =>
                /auto|scroll/.test(getComputedStyle(node).overflowY) &&
                node.scrollHeight > node.clientHeight + 1,
            )
            .map((node) => (node.tagName === 'MAIN' ? 'page' : 'table')),
        );
      expect(owners).toEqual(['page']);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await main.evaluate((node) => {
        const head = node.querySelector('.task-table th');
        if (!head) throw new Error('Task header missing');
        node.scrollTop += head.getBoundingClientRect().top - node.getBoundingClientRect().top + 80;
      });
      await expect
        .poll(() =>
          page
            .locator('.task-table th')
            .first()
            .evaluate((node) => {
              const main = node.closest('main');
              if (!main) throw new Error('Task scroll owner missing');
              return Math.abs(node.getBoundingClientRect().top - main.getBoundingClientRect().top);
            }),
        )
        .toBeLessThanOrEqual(1);
      const lastAction = page
        .locator('.task-table tbody tr')
        .last()
        .getByRole('button', { name: /^(编辑|详情)$/ });
      await lastAction.scrollIntoViewIfNeeded();
      await expect(lastAction).toBeInViewport();
      await page.locator('.table-pagination').scrollIntoViewIfNeeded();
      await expect(page.getByRole('button', { name: '下一页', exact: true })).toBeInViewport();
      if (size.width === 760) {
        await page.screenshot({ path: info.outputPath('task-page-bottom-narrow.png') });
      }
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => (document.documentElement.style.zoom = '1.25'));
    await page.locator('.table-pagination').scrollIntoViewIfNeeded();
    await expect(page.getByRole('button', { name: '下一页', exact: true })).toBeInViewport();
    expect(
      await page
        .locator('.task-table-scroll')
        .evaluate((node) => node.scrollHeight <= node.clientHeight + 1),
    ).toBe(true);
    await page.screenshot({ path: info.outputPath('task-page-125-percent.png') });
  });
}

test('主页面滚动在详情和侧栏返回后恢复，筛选回顶且翻页可达', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openTasks(page, 61);
  const main = page.locator('main');
  await main.evaluate((node) => (node.scrollTop = 640));
  await expect.poll(() => main.evaluate((node) => node.scrollTop)).toBe(640);
  const titles = page.locator('.task-title-button');
  const index = await titles.evaluateAll((nodes) => {
    const main = document.querySelector('main')?.getBoundingClientRect();
    const header = document.querySelector('.task-table th')?.getBoundingClientRect();
    if (!main || !header) throw new Error('Task viewport missing');
    return nodes.findIndex((node) => {
      const box = node.getBoundingClientRect();
      return box.top >= Math.max(main.top, header.bottom) && box.bottom <= main.bottom;
    });
  });
  expect(index).toBeGreaterThanOrEqual(0);
  await titles.nth(index).click();
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  await expect.poll(() => main.evaluate((node) => node.scrollTop)).toBe(640);
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await expect.poll(() => main.evaluate((node) => node.scrollTop)).toBe(640);
  await page.getByLabel('搜索任务', { exact: true }).fill('滚动验收任务 6');
  await expect.poll(() => main.evaluate((node) => node.scrollTop)).toBe(0);
  await page.getByLabel('搜索任务', { exact: true }).fill('');
  await page.getByRole('button', { name: '下一页', exact: true }).click();
  await expect(page.locator('.table-pagination')).toContainText('2 / 2');
  await expect(page.locator('.task-table tbody tr')).toHaveCount(11);
});

test('短窗执行记录弹框支持键盘打开、Esc关闭和焦点归还', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 560 });
  await openTasks(page, 1);
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  const trigger = page.locator('#job-history');
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: '执行记录' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
});
