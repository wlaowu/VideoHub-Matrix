import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
test('opening application diagnostics does not opt into retired channel status synchronization', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await expect(page.getByRole('region', { name: '管理台状态同步' })).toHaveCount(0);
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  await expect(page.getByRole('button', { name: '导出诊断包', exact: true })).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((call) => call.command === 'sync_google_status'),
    ),
  ).toEqual([]);
});

test('diagnostics show partial failures, preserve generated status and populate model choices', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  await page.getByRole('button', { name: '检测连接与可用模型' }).click();
  const report = page.getByRole('region', { name: '连接检测结果' });
  const channel = report.getByRole('listitem').filter({ hasText: '发布平台频道' });
  await expect(channel).toContainText('需处理');
  await expect(report).toContainText('实际生图与额度仍需首张图片验证');
  const health = page.getByRole('region', { name: '连接与生成状态', exact: true });
  await expect(health).toContainText('尚无实际生成记录');
  await page.getByRole('button', { name: '检测 AI 服务', exact: true }).click();
  const textService = health.locator('.service-health-part').filter({ hasText: '文字服务' });
  const imageService = health.locator('.service-health-part').filter({ hasText: '图片服务' });
  await expect(textService).toContainText('文字模型可用');
  await expect(textService.getByText('模型可见', { exact: true })).toBeVisible();
  await expect(imageService).toContainText('图片模型权限不足');
  await expect(imageService.getByText('需处理', { exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest?.calls.filter((c) =>
          ['run_job', 'run_batch', 'generate_branding'].includes(c.command),
        ).length,
    ),
  ).toBe(0);
  await page.getByRole('button', { name: '查看文字模型建议' }).click();
  await expect(page.getByRole('option', { name: 'synthetic-text', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByLabel('文字模型', { exact: true }).fill('draft-model');
  await page.waitForTimeout(2200);
  await expect(page.getByLabel('文字模型', { exact: true })).toHaveValue('draft-model');
  await expect(page.getByRole('button', { name: '检测连接与可用模型' })).toBeDisabled();
});
