import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

for (const theme of ['light', 'dark'] as const) {
  test(`主滚动条在移入、移出及键盘焦点切换时保持宽度 ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await installBridge(page, true, (state) => {
      state.jobs = Array.from({ length: 16 }, (_, index) =>
        previewJob(`scrollbar-${index}`, '滚动条稳定性检查的长中文标题'),
      );
    });
    await page.goto('/');
    await expect(page.locator('.task-table')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const geometry = () =>
      page.locator('main').evaluate((main) => ({
        clientWidth: main.clientWidth,
        table: main.querySelector('.task-table')?.getBoundingClientRect().toJSON(),
        scrollTop: main.scrollTop,
      }));
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.mouse.move(600, 10);
    const before = await geometry();
    await page.screenshot({ path: info.outputPath('outside.png') });
    await page.mouse.move(1000, 150);
    await page.screenshot({ path: info.outputPath('inside.png') });
    expect(await geometry()).toEqual(before);
    await page.getByRole('searchbox', { name: '搜索任务', exact: true }).focus();
    await page.mouse.move(600, 10);
    expect(await geometry()).toEqual(before);
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    expect(await geometry()).toEqual(before);
  });

  test(`悬停提示、导航及后台轮询保持几何稳定 ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await installBridge(page, true, (state) => {
      state.jobs = Array.from({ length: 16 }, (_, index) => ({
        ...previewJob(`stability-${index}`, '长中文任务标题用于核对稳定的阅读位置'.repeat(3)),
        state: index ? 'done' : 'running',
        stage: index ? '' : 'download',
        action: index ? null : 'download',
        stage_started_at: 1700000000,
        message: index ? '' : '正在读取视频资料',
      }));
    });
    await page.goto('/');
    await expect(page.locator('.task-table')).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    const samples: unknown[] = [];
    for (const width of [1920, 1280, 760]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(180);
      for (const compact of [false, true]) {
        if (compact) await page.getByRole('button', { name: '收起导航', exact: true }).click();
        const target = page.getByRole('button', { name: '服务连接', exact: true });
        await page.mouse.move(width - 20, 80);
        const measuring = page.evaluate(async () => {
          const main = document.querySelector('main');
          if (!main) throw Error('main');
          const measure = () => ({
            rects: ['.desktop-frame', '.sidebar', 'main', '.task-table', 'h1'].map((selector) => {
              const node = document.querySelector(selector);
              if (!node) throw Error(selector);
              const rect = node.getBoundingClientRect();
              return [rect.x, rect.y, rect.width, rect.height];
            }),
            scroll: main.scrollTop,
            overflow: main.scrollWidth > main.clientWidth + 1,
            calls: window.__publisherTest?.calls.filter((call) => /window/.test(call.command))
              .length,
          });
          const before = measure();
          const frames: ReturnType<typeof measure>[] = [];
          const tooltipRects: number[][] = [];
          let openings = 0;
          let closings = 0;
          let wasOpen = false;
          const started = performance.now();
          while (performance.now() - started < 1800) {
            await new Promise(requestAnimationFrame);
            frames.push(measure());
            const tooltip = document.querySelector('[role="tooltip"]');
            const isOpen = !!tooltip;
            if (isOpen && !wasOpen) openings++;
            if (!isOpen && wasOpen) closings++;
            wasOpen = isOpen;
            if (tooltip?.getAttribute('data-placement')) {
              const rect = tooltip.getBoundingClientRect();
              tooltipRects.push([rect.x, rect.y, rect.width, rect.height]);
            }
          }
          return { before, frames, tooltipRects, openings, closings };
        });
        await target.hover();
        await page.evaluate(() => {
          const job = window.__publisherTest?.snapshot.jobs[0];
          if (job) {
            job.progress = 0.35;
            job.message = '后台轮询更新后的读取状态';
          }
        });
        const result = await measuring;
        samples.push({ width, compact, result });
        for (const frame of result.frames) {
          expect(frame, `${width}/${compact}`).toEqual(result.before);
        }
        expect(result.openings).toBe(1);
        expect(result.closings).toBe(0);
        expect(new Set(result.tooltipRects.map((rect) => rect.join(','))).size).toBe(1);
        await page.mouse.move(width - 20, 80);
        await expect(page.getByRole('tooltip')).toHaveCount(0);
        if (compact) await page.getByRole('button', { name: '展开导航', exact: true }).click();
      }
    }
    // Crossing controls quickly must not leave a delayed, detached tooltip behind.
    for (const name of ['资源库', '服务连接', '积分中心', '账号与授权', '任务工作台']) {
      await page.getByRole('button', { name, exact: true }).hover();
    }
    await page.mouse.move(1260, 80);
    await page.waitForTimeout(600);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await info.attach('hover-geometry.json', {
      body: JSON.stringify(samples, null, 2),
      contentType: 'application/json',
    });
  });
}
