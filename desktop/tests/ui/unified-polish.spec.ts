import { test, expect, type Locator } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

async function frame(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error('Expected a visible layout frame');
  return bounds;
}

for (const theme of ['light', 'dark'] as const) {
  test(`detail expansion ${theme} uses both columns and preserves one editable draft`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      snapshot.jobs = [
        previewJob('layout', '六十岁樵夫开启修行路：一把旧斧，劈开属于自己的逆袭人生'),
      ];
    });
    await page.goto('/');
    await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
    const main = page.getByRole('main');
    const summary = main.locator('summary').filter({ hasText: '原片资料' });
    await summary.click();
    const description = page.getByLabel('视频简介', { exact: true });
    await expect(page.getByLabel('封面画面要求', { exact: true })).toHaveCount(0);
    const value = '在伐柴与守护村民的冲突中，一位年长樵夫逐渐发现自己的能力，并决定主动承担责任。';
    await description.fill(value);
    await page.getByLabel('发布标题').fill('保留编辑草稿');
    for (const [width, height] of [
      [2560, 1440],
      [1280, 900],
      [760, 560],
      [608, 448],
    ]) {
      await main.locator('.job-editor h1').focus();
      await page.setViewportSize({ width, height });
      await main.evaluate(async (node) => {
        await new Promise(requestAnimationFrame);
        await new Promise(requestAnimationFrame);
        node.scrollTop = 0;
      });
      const top = await frame(main.locator('.editor-body'));
      const expanded = await frame(summary.locator('..'));
      const field = await frame(description);
      const copy = await frame(main.locator('.editor-copy-fields'));
      const media = await frame(main.locator('.editor-preview-column'));
      expect(expanded.x).toBeGreaterThanOrEqual(copy.x);
      expect(expanded.x + expanded.width).toBeLessThanOrEqual(copy.x + copy.width);
      expect(expanded.y).toBeGreaterThanOrEqual(field.y + field.height);
      if (width >= 920) {
        expect(media.width).toBeCloseTo(368, 0);
        const gap = copy.x - media.x - media.width;
        const gridGap = await main
          .locator('.editor-body')
          .evaluate((node) => parseFloat(getComputedStyle(node).columnGap));
        expect(gap).toBeGreaterThanOrEqual(gridGap);
        expect(gap).toBeLessThanOrEqual(gridGap + 5);
      } else {
        expect(Math.abs(copy.x - media.x)).toBeLessThanOrEqual(5);
        expect(copy.y).toBeGreaterThan(media.y + media.height);
      }
      expect((await frame(main.locator('.editor-footer'))).width).toBeCloseTo(top.width, 0);
      expect(await main.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);
      await page.screenshot({ path: info.outputPath(`detail-${theme}-${width}-top.png`) });
      await summary.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`detail-${theme}-${width}-expanded.png`) });
      await main.locator('.editor-footer').scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`detail-${theme}-${width}-footer.png`) });
      const oldHeight = expanded.height;
      await summary.click();
      expect((await frame(summary.locator('..'))).height).toBeLessThan(oldHeight);
      await summary.click();
      await expect(description).toHaveValue(value);
      await expect(page.getByLabel('原文件名', { exact: true })).toBeVisible();
    }
    await expect(description).toHaveValue(value);
    await expect(page.getByLabel('发布标题')).toHaveValue('保留编辑草稿');
    expect(
      await page.evaluate(
        () => window.__publisherTest?.calls.filter((call) => call.command === 'save_job').length,
      ),
    ).toBe(0);
    await page.evaluate(() => {
      if (window.__publisherTest) window.__publisherTest.failJobSave = true;
    });
    await page.getByRole('button', { name: '保存草稿', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('保存');
    await expect(description).toHaveValue(value);
    await page.evaluate(() => {
      if (window.__publisherTest) window.__publisherTest.failJobSave = false;
    });
    await page.getByRole('button', { name: '保存草稿', exact: true }).click();
    await expect(page.getByRole('button', { name: '保存草稿', exact: true })).toBeDisabled();
    expect(errors).toEqual([]);
  });

  test(`short workbench ${theme} exposes the first task and keeps filters reachable`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await installBridge(page, true, (snapshot) => {
      snapshot.jobs = [
        previewJob('first', '六十岁樵夫开启修行路：一把旧斧，劈开属于自己的逆袭人生'),
      ];
    });
    await page.setViewportSize({ width: 760, height: 560 });
    await page.goto('/');
    const open = page.getByRole('button', { name: /^(编辑|详情)$/ });
    await expect(page.locator('.task-title-button')).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.task-filters [data-ui-select]')).toHaveCount(1);
    await expect(page.getByRole('button', { name: '任务排序', exact: true })).toBeInViewport({
      ratio: 1,
    });
    await page.screenshot({ path: info.outputPath(`tasks-${theme}-760.png`) });
    await open.scrollIntoViewIfNeeded();
    await expect(open).toBeInViewport({ ratio: 1 });
    await open.click();
    await expect(page.locator('.job-editor h1')).toBeVisible();
  });

  test(`page controls ${theme} align and channel cards stay in the workspace`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme });
    await installBridge(page, true, (snapshot) => {
      snapshot.has_google_client = true;
    });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: '服务连接', exact: true }).click();
    const inputs = page.locator(
      '.service-connection-fields [data-ui-select], .service-connection-fields input:visible',
    );
    const bounds = await Promise.all((await inputs.all()).map(frame));
    expect(bounds).toHaveLength(3);
    for (const item of bounds) expect(item.height).toBeCloseTo(40, 0);
    // The approved layout replaces the old three-column credentials row with logical groups.
    expect(bounds[1].y).toBeGreaterThan(bounds[0].y + bounds[0].height);
    expect(bounds[2].y).toBeGreaterThan(bounds[1].y + bounds[1].height);
    expect(bounds[1].x).toBeCloseTo(bounds[0].x, 0);
    expect(bounds[2].x).toBeCloseTo(bounds[0].x, 0);
    const textModel = await frame(page.getByLabel('文字模型', { exact: true }));
    expect(textModel.x).toBeCloseTo(bounds[0].x, 0);
    expect(textModel.y).toBeGreaterThan(bounds[2].y + bounds[2].height);
    await page.getByRole('button', { name: '应用设置', exact: true }).click();
    await page.screenshot({ path: info.outputPath(`services-${theme}-1280.png`) });
    const themeGroup = await frame(page.getByRole('group', { name: '外观', exact: true }));
    const proxy = await frame(page.getByLabel('服务代理', { exact: true }));
    const direct = await frame(page.getByRole('button', { name: '使用系统网络', exact: true }));
    expect(proxy.x).toBeGreaterThanOrEqual(themeGroup.x + themeGroup.width);
    expect(direct.y).toBeGreaterThan(proxy.y + proxy.height);
    await page.screenshot({ path: info.outputPath(`network-${theme}-1280.png`) });
    await page.getByRole('button', { name: '发布频道', exact: true }).click();
    const identity = page.locator('.channel-identity-tray');
    const strategy = page.getByRole('group', { name: '发布策略', exact: true });
    await expect(identity).toBeVisible();
    await expect(strategy).toBeVisible();
    for (const width of [2560, 1280, 760, 608]) {
      await page.setViewportSize({ width, height: 900 });
      const card = await frame(identity);
      const rules = await frame(strategy);
      expect(rules.x).toBeGreaterThanOrEqual(card.x);
      expect(rules.x + rules.width).toBeLessThanOrEqual(card.x + card.width + 1);
      expect(rules.y).toBeGreaterThan(card.y + card.height);
      expect(
        await page.locator('main').evaluate((node) => node.scrollWidth <= node.clientWidth + 1),
      ).toBe(true);
      await page.screenshot({ path: info.outputPath(`channels-${theme}-${width}.png`) });
    }
  });
}
