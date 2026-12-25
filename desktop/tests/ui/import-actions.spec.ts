import { expect, test } from '@playwright/test';
import { openChannelPolicy } from './channel-policy-fixture';

for (const job of [false, true]) {
  test(`工作台${job ? '列表态' : '空态'}只从资源库创建任务`, async ({ page }) => {
    await openChannelPolicy(page, true, job);
    await page.getByRole('button', { name: '任务工作台', exact: true }).click();
    const actions = page.getByRole('group', { name: '创建任务' });
    await expect(actions.getByRole('button')).toHaveText(['自动批次准备', '去资源库选片']);
    for (const name of ['导入本地视频', '添加视频链接', '任务来源']) {
      await expect(page.getByText(name, { exact: true })).toHaveCount(0);
    }
    await actions.getByRole('button', { name: '去资源库选片' }).click();
    await expect(page.getByRole('heading', { name: '资源库', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '任务工作台', exact: true }).click();
    await actions.getByRole('button', { name: '自动批次准备' }).click();
    await expect(page.getByRole('button', { name: '准备本批清单', exact: true })).toBeEnabled();
  });
}
