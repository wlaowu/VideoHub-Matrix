import { chooseOption } from '../controls';
import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

async function openDetail(page: Page, filtered = false) {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = ['导航验收甲', '导航验收乙', '导航验收丙', '其他素材'].map((title, index) => ({
      ...previewJob((index + 1).toString(16).padStart(32, '0'), title),
      created: 100 - index,
    }));
  });
  await page.goto('/');
  if (filtered) await page.getByLabel('搜索任务').fill('导航验收');
  await page.locator('.task-title-button').first().click();
  return page.getByRole('navigation', { name: '任务详情导航', exact: true });
}

test('sidebar navigation unlocks after the operation while background work continues', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = [{ ...previewJob('b'.repeat(32), '后台处理中任务'), state: 'draft' }];
  });
  await page.goto('/');
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  await page.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = Reflect.get(bridge, 'invoke');
    if (typeof original !== 'function') throw Error('bridge');
    Reflect.set(bridge, 'invoke', async (name: string, args: unknown) => {
      if (name === 'publisher_check_ai_service')
        await new Promise<void>((resolve) =>
          Reflect.set(window, '__releaseNavigationCheck', resolve),
        );
      return Reflect.apply(original, bridge, [name, args]);
    });
  });
  await page.getByRole('button', { name: '检测 AI 服务', exact: true }).click();
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (!snapshot) throw Error('snapshot');
    snapshot.jobs[0].state = 'running';
    snapshot.background_work.tasks = true;
  });
  const wallet = page.getByRole('button', { name: '查看可用积分与积分中心', exact: true });
  await expect(wallet).toBeDisabled();
  const notice = page.getByRole('alert').filter({ hasText: '当前操作尚未完成，请稍候。' });
  await expect(notice).toHaveCount(0);
  await page.evaluate(() => {
    const release: unknown = Reflect.get(window, '__releaseNavigationCheck');
    if (typeof release !== 'function') throw Error('release');
    release();
  });
  await expect(page.getByRole('button', { name: '资源库', exact: true })).toBeEnabled();
  await expect(wallet).toBeEnabled();
  await expect(notice).toHaveCount(0);
  expect(await page.evaluate(() => window.__publisherTest?.snapshot.background_work.tasks)).toBe(
    true,
  );
});

test('detail navigation follows the filtered order and preserves list context and boundaries', async ({
  page,
}) => {
  const nav = await openDetail(page, true);
  const previous = nav.getByRole('button', { name: '上一条任务', exact: true });
  const next = nav.getByRole('button', { name: '下一条任务', exact: true });
  await expect(nav.locator('output')).toHaveText('1/3');
  await expect(previous).toBeDisabled();
  await expect(previous).toHaveAccessibleName('上一条任务');
  await next.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: '导航验收乙', exact: true })).toBeVisible();
  await expect(nav.locator('output')).toHaveAccessibleName('当前列表第 2 条，共 3 条');
  await next.click();
  await expect(nav.locator('output')).toHaveText('3/3');
  await expect(next).toBeDisabled();
  await expect(next).toHaveAccessibleName('下一条任务');
  await previous.click();
  await expect(nav.locator('output')).toHaveText('2/3');
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  await expect(page.getByLabel('搜索任务')).toHaveValue('导航验收');
  await chooseOption(page.getByLabel('任务排序'), 'oldest');
  await page.locator('.task-title-button').first().click();
  await expect(page.getByRole('heading', { name: '导航验收丙', exact: true })).toBeVisible();
  await expect(nav.locator('output')).toHaveText('1/3');
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.some((call) =>
        ['save_job', 'run_job', 'run_batch'].includes(call.command),
      ),
    ),
  ).toBe(false);
});

test('detail navigation retains cancel discard failed-save and successful-save protection', async ({
  page,
}) => {
  const nav = await openDetail(page);
  const title = page.getByLabel('发布标题');
  const next = nav.getByRole('button', { name: '下一条任务', exact: true });
  await title.fill('尚未保存的修改');
  await next.focus();
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog', { name: '保存当前修改？' });
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(title).toHaveValue('尚未保存的修改');
  await expect(next).toBeFocused();
  await next.click();
  await dialog.getByRole('button', { name: '放弃修改', exact: true }).click();
  await expect(title).toHaveValue('导航验收乙');
  await expect(nav.locator('output')).toHaveText('2/4');
  await title.fill('保留中的草稿');
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failJobSave = true;
  });
  await nav.getByRole('button', { name: '上一条任务', exact: true }).click();
  await dialog.getByRole('button', { name: '保存并继续', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('修改仍然保留');
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(title).toHaveValue('保留中的草稿');
  await expect(nav.locator('output')).toHaveText('2/4');
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failJobSave = false;
  });
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  await dialog.getByRole('button', { name: '保存并继续', exact: true }).click();
  await expect(page.getByRole('heading', { name: '任务工作台', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__publisherTest?.snapshot.jobs[1].title)).toBe(
    '保留中的草稿',
  );
});

test('a task outside current results shows an honest position and keeps the original disabled arrows', async ({
  page,
}) => {
  const nav = await openDetail(page, true);
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) {
      job.title = '已变更的素材';
      job.name = '已变更的素材.mp4';
    }
  });
  await expect(nav.locator('output')).toHaveText('列表外', { timeout: 6000 });
  await expect(nav.locator('output')).toHaveAccessibleName('当前任务不在筛选结果中');
  await expect(nav.getByRole('button', { name: '上一条任务' })).toBeDisabled();
  await expect(nav.getByRole('button', { name: '下一条任务' })).toBeDisabled();
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  await expect(page.getByLabel('搜索任务')).toHaveValue('导航验收');
});

for (const scheme of ['light', 'dark'] as const) {
  test(`detail navigation ${scheme} stays aligned at wide narrow short and scaled sizes`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const nav = await openDetail(page);
    await nav.getByRole('button', { name: '下一条任务', exact: true }).click();
    for (const width of [2560, 1280, 760, 608]) {
      await page.setViewportSize({ width, height: width < 760 ? 448 : 900 });
      await page.locator('main').evaluate((node) => {
        node.scrollTop = 0;
      });
      await expect(nav).toBeInViewport({ ratio: 1 });
      await expect(nav.locator('output')).toHaveText('2/4');
      const bounds = await nav.boundingBox();
      if (!bounds) throw new Error('The detail navigation must have a frame');
      expect(bounds.x).toBeGreaterThanOrEqual(0);
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(width);
      expect(
        await page.locator('main').evaluate((node) => node.scrollWidth <= node.clientWidth),
      ).toBe(true);
      await expect(nav.locator('.task-detail-stepper')).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath(`navigation-${scheme}-${width}.png`) });
    }
    await page.setViewportSize({ width: 760, height: 560 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1.25';
    });
    await nav.scrollIntoViewIfNeeded();
    await expect(nav).toBeInViewport({ ratio: 1 });
    const back = page.getByRole('button', { name: '返回任务列表', exact: true });
    await back.focus();
    await page.keyboard.press('Tab');
    await expect(nav.getByRole('button', { name: '上一条任务' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(back).toBeFocused();
    await expect(back).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('Tab');
    await expect(nav.getByRole('button', { name: '上一条任务' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(nav.getByRole('button', { name: '下一条任务' })).toBeFocused();
    await page.screenshot({ path: info.outputPath(`navigation-${scheme}-125.png`) });
    expect(errors).toEqual([]);
  });
}
