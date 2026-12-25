import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

for (const scheme of ['light', 'dark'] as const) {
  test(`workspace chrome ${scheme} keeps identity concise and messages accessible`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const email = 'publisher-with-a-very-long-account-name@example.test';
    await installBridge(page, true, (snapshot) => {
      snapshot.account.account = { id: 'synthetic-owner', email };
      snapshot.workspace_features = [];
      snapshot.jobs = [previewJob('1'.repeat(32), '自然光下的一段影像记录')];
    });
    await page.goto('/');
    await expect(page.locator('.window-drag-region')).toBeEmpty();
    await expect(page.getByRole('button', { name: '切换浅色或深色主题' })).toBeVisible();
    const account = page.getByRole('button', { name: '查看当前账号资料', exact: true });
    await expect(account).not.toHaveAttribute('title');
    await account.hover();
    await expect(page.getByRole('tooltip')).toContainText(email);
    await expect(page.getByRole('tooltip')).toContainText('发布业务已开通');
    await page.mouse.move(0, 0);
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await expect(account.locator('.account-email')).toHaveText(email);
    await expect(account.locator('.sidebar-authorization')).toHaveText('已授权');
    await page.screenshot({ path: info.outputPath(`workbench-${scheme}-1280.png`) });
    await page
      .locator('.sidebar-bottom')
      .screenshot({ path: info.outputPath(`account-${scheme}.png`) });
    const status = page.getByRole('button', { name: /^消息提醒/ });
    await expect(status).toHaveAccessibleName('消息提醒，1 条未读');
    await expect(page.locator('.workspace-bar').getByRole('status')).toHaveCount(1);
    await status.focus();
    await page.keyboard.press('Enter');
    const details = page.getByRole('region', { name: '消息提醒' });
    await expect(details).toBeInViewport();
    await expect(details).toContainText('部分功能待启用');
    await expect(details).toContainText('关闭并重新打开应用');
    await details.getByText('部分功能待启用', { exact: true }).click();
    await expect(details).toBeVisible();
    await page.screenshot({ path: info.outputPath(`status-${scheme}-1280.png`) });
    await page.keyboard.press('Escape');
    await expect(details).toHaveCount(0);
    await expect(status).toBeFocused();
    await status.click();
    await page.getByRole('heading', { name: '任务工作台', exact: true }).click();
    await expect(details).toHaveCount(0);
    await status.click();
    await details.getByText('部分功能待启用', { exact: true }).click();
    await expect(details).toBeVisible();
    await status.focus();
    await page.keyboard.press('Tab');
    await expect(details.getByRole('button', { name: '全部已读' })).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(status).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(details).toHaveCount(0);
    await account.click();
    await expect(page.getByRole('heading', { name: '账号与授权', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: '账号菜单', exact: true })).toBeVisible();
    await page.setViewportSize({ width: 760, height: 560 });
    await status.click();
    await expect(details).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath(`status-${scheme}-760.png`) });
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      if (window.__publisherTest) window.__publisherTest.failSnapshot = true;
    });
    await expect(status).toHaveAccessibleName('消息提醒，2 条未读', { timeout: 6000 });
    await status.click();
    await expect(details).toContainText('状态暂时无法更新');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      if (window.__publisherTest) {
        window.__publisherTest.failSnapshot = false;
        window.__publisherTest.snapshot.active = window.__publisherTest.snapshot.jobs[0].id;
        window.__publisherTest.snapshot.jobs[0].state = 'running';
      }
    });
    await expect(page.getByRole('button', { name: '暂停任务', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '暂停任务', exact: true }).click();
    await expect(page.getByRole('button', { name: '暂停任务', exact: true })).toHaveCount(0, {
      timeout: 6000,
    });
    await page.evaluate(() => {
      if (window.__publisherTest) {
        window.__publisherTest.snapshot.workspace_features = ['archive_jobs', 'branding_drafts'];
      }
    });
    await expect(status).toHaveAccessibleName('消息提醒', { timeout: 6000 });
    expect(errors).toEqual([]);
  });
}
