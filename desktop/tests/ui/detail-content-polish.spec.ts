import { expect, test, type Page } from '@playwright/test';
import type { PublicationCommand } from '../../contracts/publication-copy';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

async function openDetail(page: Page, capable = true) {
  await installBridge(page, true, (snapshot) => {
    if (capable) snapshot.workspace_features.push('publication_copy_v1');
    snapshot.jobs = [
      {
        ...previewJob('content-alignment', '用于内容区精修的合成长标题'.repeat(5)),
        description: '',
        hashtags: [],
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
}

for (const theme of ['light', 'dark'] as const) {
  test(`detail ${theme} aligns media with the preparation panel and stacks below 920px`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await openDetail(page);
    for (const [width, height] of [
      [2560, 1380],
      [1280, 900],
      [1100, 730],
      [920, 650],
      [919, 650],
      [760, 560],
      [608, 448],
    ]) {
      await page.setViewportSize({ width, height });
      const layout = await page.locator('.editor-body').evaluate((body) => {
        const [left, right] = body.children;
        const cover = body.querySelector('.cover-preview')!.getBoundingClientRect();
        const first = left.getBoundingClientRect();
        const second = right.getBoundingClientRect();
        return {
          left: first.x,
          right: second.x,
          leftY: first.y,
          rightY: second.y,
          width: first.width,
          coverRatio: cover.width / cover.height,
        };
      });
      if (width >= 920) {
        expect(layout.width).toBe(368);
        expect(layout.right - layout.left).toBeCloseTo(384);
        expect(layout.leftY).toBeCloseTo(layout.rightY);
      } else {
        expect(layout.left).toBeCloseTo(layout.right);
        expect(layout.rightY).toBeGreaterThan(layout.leftY);
      }
      expect(layout.coverRatio).toBeCloseTo(16 / 9, 2);
      expect(
        await page
          .locator('main')
          .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
      ).toBe(true);
      await page.screenshot({ path: info.outputPath(`content-${theme}-${width}.png`) });
    }
    expect(errors).toEqual([]);
  });
}

test('legacy detail and a resized introduction retain explicit saves and draft navigation', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await openDetail(page, false);
  await expect(page.getByRole('button', { name: '预览最终拼接文案' })).toHaveCount(0);
  const introduction = page.getByLabel('视频简介', { exact: true });
  await expect(introduction).toHaveCSS('resize', 'vertical');
  const text = '这是一份较长的人工编辑简介，保留原有段落与内容。\n'.repeat(12);
  await introduction.fill(text);
  await introduction.evaluate((input) => {
    input.style.height = '260px';
  });
  await expect(introduction).toHaveValue(text);
  await expect(introduction).toHaveCSS('height', '260px');
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((call) => call.command === 'save_job'),
    ),
  ).toEqual([]);
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  const saved = await page.evaluate(() =>
    window.__publisherTest?.calls.filter((call) => call.command === 'save_job'),
  );
  expect(saved).toHaveLength(1);
  await page.screenshot({ path: info.outputPath('legacy-long-content.png') });
});
