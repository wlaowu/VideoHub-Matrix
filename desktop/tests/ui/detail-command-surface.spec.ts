import { expect, test } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';
import imageFixture from '../../contracts/fixtures/image-compatibility.json' with { type: 'json' };

for (const theme of ['light', 'dark'] as const) {
  test(`detail finish ${theme} groups commands and keeps cover actions near the image`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      snapshot.workspace_features.push('publication_copy_v1');
      snapshot.jobs = [
        {
          ...previewJob('command-surface', '任务内容细修的合成标题'),
          cover_path: 'C:\\synthetic\\cover.jpg',
          hashtags: ['剧情', '成长'],
        },
      ];
    });
    await page.addInitScript((image) => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw Error('Missing bridge');
      const invoke: unknown = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw Error('Missing invoke');
      Reflect.set(bridge, 'invoke', (command: string, args: unknown) =>
        command === 'preview'
          ? Promise.resolve('data:image/jpeg;base64,' + image)
          : Reflect.apply(invoke, bridge, [command, args]),
      );
    }, imageFixture.cases[0].jpeg_base64);
    await page.goto('/');
    await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
    await expect(page.getByAltText('发布封面预览')).toBeVisible();
    for (const [width, height] of [
      [2560, 1380],
      [1280, 900],
      [1100, 730],
      [760, 560],
      [608, 448],
    ]) {
      await page.setViewportSize({ width, height });
      const tools = page.getByRole('region', { name: '素材准备' });
      await tools.scrollIntoViewIfNeeded();
      for (const name of ['频道文案模板', '视频取帧', '预览拼接文案'])
        await expect(page.getByRole('button', { name })).toHaveCount(0);
      await expect(page.getByLabel('视频简介')).toHaveAttribute('rows', '7');
      await expect(page.locator('#job-description-count')).toHaveText(/^\d+ \/ 5000 字节$/);
      await expect(tools.getByRole('button', { name: '生成文案', exact: true })).toBeEnabled();
      const cover = await page.getByAltText('发布封面预览').boundingBox();
      const importButton = await page
        .getByRole('button', { name: '导入封面', exact: true })
        .boundingBox();
      if (!cover || !importButton) throw Error('Missing cover controls');
      expect(importButton.y - cover.y - cover.height).toBeLessThanOrEqual(20);
      await expect(page.getByRole('button', { name: 'AI 生成封面' })).toBeEnabled();
      await expect(page.getByLabel('发布话题标签')).toHaveAccessibleDescription(/2 \/ 60/);
      expect(
        await page.locator('main').evaluate((main) => main.scrollWidth <= main.clientWidth),
      ).toBe(true);
      await page.screenshot({ path: info.outputPath(`detail-${theme}-${width}.png`) });
      await tools.screenshot({ path: info.outputPath(`commands-${theme}-${width}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    const summary = page.locator('summary').filter({ hasText: '原片资料' });
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('AI 创作依据')).toHaveCount(0);
    const title = page.getByLabel('发布标题', { exact: true });
    await title.fill('用户修改后保留的标题');
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('原文件名')).toBeHidden();
    await page.keyboard.press('Enter');
    await expect(page.getByLabel('原文件名')).toBeVisible();
    await expect(title).toHaveValue('用户修改后保留的标题');
    await expect(summary).toBeFocused();
    expect(errors).toEqual([]);
    expect(
      await page.evaluate(() =>
        window.__publisherTest?.calls.filter((call) => call.command === 'save_job'),
      ),
    ).toEqual([]);
  });
}
