import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

async function editor(page: Page, options: { locked?: boolean; facts?: string } = {}) {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_features.push('publication_copy_v1', 'publisher_material_modes_v1');
    snapshot.has_api_key = true;
    snapshot.jobs = [
      {
        ...previewJob('ai-preparation', '山林故事 · 生成准备验收'),
        facts: options.facts ?? '',
        reference_path: '',
        upload_locked: options.locked ?? false,
        source_mode: 'channel_rules',
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
}

test('上传锁定后不再显示AI待补材料或诱导重新生成', async ({ page }) => {
  await editor(page, { locked: true });
  await expect(page.getByRole('region', { name: '素材准备' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: '当前任务' })).toContainText(
    '素材与发布目标暂时锁定',
  );
  const commands = await page.evaluate(() => window.__publisherTest?.calls.map((c) => c.command));
  expect(commands).not.toContain('run_job');
});

for (const theme of ['light', 'dark'] as const) {
  test(`依据、封面要求和生成检查清楚说明用途，保持草稿与窄窗可读 ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await editor(page);
    const summary = page.getByRole('region', { name: '素材准备' });
    await expect(
      summary.getByRole('button', { name: '一键生成文案与封面', exact: true }),
    ).toBeVisible();
    await expect(summary.getByRole('button', { name: '生成文案', exact: true })).toBeVisible();
    const facts = page.getByLabel('AI 创作依据', { exact: true });
    await expect(facts).toHaveAttribute('aria-describedby', 'job-facts-help');
    await expect(page.locator('#job-facts-help')).toContainText('原剧事实');
    const prompt = page.getByLabel('封面画面要求', { exact: true });
    await expect(prompt).toHaveCount(0);
    await facts.fill(
      '这是一段用于验收的真实素材说明：小狐狸在森林寻找失主，最终将旧书送回猫头鹰的树屋。',
    );
    for (const size of [
      { width: 1280, height: 900 },
      { width: 760, height: 560 },
    ]) {
      await page.setViewportSize(size);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await summary.screenshot({
        path: test.info().outputPath(`preparation-${theme}-${size.width}.png`),
      });
    }
    await expect(facts).toHaveValue(/小狐狸/);
    expect(
      await page.evaluate(() => window.__publisherTest?.calls.some((c) => c.command === 'run_job')),
    ).toBe(false);
  });
}

test('高级区保留完整 Unicode 创作依据并说明字数要求', async ({ page }) => {
  const facts = '🦊'.repeat(20);
  await editor(page, { facts });
  await expect(page.getByLabel('AI 创作依据')).toHaveValue(facts);
  await expect(page.locator('#job-facts-help')).toContainText('至少 30 字');
});
