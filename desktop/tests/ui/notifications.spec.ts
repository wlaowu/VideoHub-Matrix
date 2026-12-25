import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

test('notifications observe actual job transitions once, retain read state and open the exact task', async ({
  page,
}, info) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = [
      previewJob('a'.repeat(32), '已存在的历史任务'),
      previewJob('b'.repeat(32), '雨后归还旧书'),
    ];
    snapshot.jobs[1].state = 'draft';
    snapshot.jobs[0].state = 'ready';
  });
  await page.goto('/');
  const trigger = page.getByRole('button', { name: /^消息提醒/ });
  await trigger.click();
  const panel = page.getByRole('region', { name: '消息提醒' });
  await expect(panel).toContainText('暂无消息');
  await page.evaluate(() => {
    if (window.__publisherTest) {
      window.__publisherTest.snapshot.jobs[1].state = 'ready';
      window.__publisherTest.snapshot.jobs[1].run_started_at = 10;
    }
  });
  await expect(trigger).toHaveAccessibleName('消息提醒，1 条未读', { timeout: 6000 });
  await expect(panel.locator('li')).toHaveCount(1);
  await expect(panel).toContainText('雨后归还旧书');
  await page.waitForTimeout(2300);
  await expect(panel.locator('li')).toHaveCount(1);
  await panel.getByRole('button', { name: '全部已读', exact: true }).click();
  await expect(trigger).toHaveAccessibleName('消息提醒');
  await page.waitForTimeout(2300);
  await expect(trigger).toHaveAccessibleName('消息提醒');
  await page.screenshot({ path: info.outputPath('read-result.png') });
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.snapshot.jobs[1].state = 'done';
  });
  await expect(panel.getByText('视频发布完成', { exact: true })).toBeVisible({ timeout: 6000 });
  await expect(trigger).toHaveAccessibleName('消息提醒，1 条未读');
  await panel
    .locator('li')
    .filter({ hasText: '视频发布完成' })
    .getByRole('button', { name: '查看任务', exact: true })
    .click();
  await expect(page.getByRole('heading', { name: '雨后归还旧书', exact: true })).toBeVisible();
  await expect(panel).toHaveCount(0);
});

test('failure and expired authorization are actionable and resolved notices disappear', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    const job = previewJob('c'.repeat(32), '失败后可继续的任务');
    job.state = 'error';
    snapshot.jobs = [job];
    if (snapshot.settings)
      snapshot.settings.google_accounts = [
        {
          id: 'synthetic-google',
          label: '测试频道账号',
          channels: [],
          state: 'expired',
          updated_at: 1,
        },
      ];
  });
  await page.goto('/');
  const trigger = page.getByRole('button', { name: /^消息提醒/ });
  await expect(trigger).toHaveAccessibleName('消息提醒，2 条未读');
  await trigger.click();
  const panel = page.getByRole('region', { name: '消息提醒' });
  await expect(panel).toContainText('任务处理未完成');
  await expect(panel).toContainText('Google 授权已失效');
  await panel.getByRole('button', { name: '前往处理', exact: true }).click();
  await expect(page.getByRole('heading', { name: '发布频道', exact: true })).toBeVisible();
  await page.evaluate(() => {
    if (window.__publisherTest) {
      window.__publisherTest.snapshot.jobs[0].state = 'paused';
      const account = window.__publisherTest.snapshot.settings?.google_accounts[0];
      if (account) account.state = 'connected';
    }
  });
  await expect(trigger).toHaveAccessibleName('消息提醒', { timeout: 6000 });
  await trigger.click();
  await expect(panel).toContainText('暂无消息');
});

test('message navigation protects drafts and profile changes discard all previous messages', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    const job = previewJob('d'.repeat(32), '待检查的任务');
    job.state = 'error';
    snapshot.jobs = [job];
  });
  await page.goto('/');
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  await page.getByLabel('服务代理', { exact: true }).fill('http://127.0.0.1:7890');
  const trigger = page.getByRole('button', { name: /^消息提醒/ });
  await trigger.click();
  await page
    .getByRole('region', { name: '消息提醒' })
    .getByRole('button', { name: '查看任务', exact: true })
    .click();
  const dialog = page.getByRole('dialog', { name: '保存当前修改？' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByLabel('服务代理', { exact: true })).toHaveValue('http://127.0.0.1:7890');
  await page.evaluate(() => {
    if (window.__publisherTest) {
      const snapshot = window.__publisherTest.snapshot;
      snapshot.account.profile_key = 'other-notification-profile';
      snapshot.account.account = { id: 'other-owner', email: 'other@example.test' };
      snapshot.jobs = [];
    }
  });
  // Read acknowledgements can already leave the old bell empty. Observe the
  // actual identity transition before interacting with the newly mounted panel.
  await expect(page.locator('.account-email')).toHaveText('other@example.test', { timeout: 6000 });
  await page.getByRole('button', { name: '查看当前账号资料', exact: true }).hover();
  await expect(page.getByRole('tooltip')).toContainText('other@example.test');
  await page.mouse.move(0, 0);
  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(trigger).toHaveAccessibleName('消息提醒', { timeout: 6000 });
  await trigger.click();
  await expect(page.getByRole('region', { name: '消息提醒' })).toBeVisible();
  await expect(page.getByRole('region', { name: '消息提醒' })).not.toContainText('待检查的任务');
});

test('temporarily unavailable workspace hides retained messages for the same account', async ({
  page,
}) => {
  const job = previewJob('f'.repeat(32), '仅工作区就绪时可看的任务');
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = [job];
  });
  await page.goto('/');
  const trigger = page.getByRole('button', { name: /^消息提醒/ });
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.snapshot.jobs[0].state = 'ready';
  });
  await expect(trigger).toHaveAccessibleName('消息提醒，1 条未读', { timeout: 6000 });
  await trigger.click();
  const panel = page.getByRole('region', { name: '消息提醒' });
  await expect(panel).toContainText('仅工作区就绪时可看的任务');
  await page.evaluate(() => {
    if (window.__publisherTest) {
      window.__publisherTest.snapshot.workspace_ready = false;
      window.__publisherTest.snapshot.jobs = [];
    }
  });
  await expect(page.getByRole('heading', { name: '账号与授权', exact: true })).toBeVisible({
    timeout: 6000,
  });
  await expect(panel).toContainText('工作区暂不可用');
  await expect(panel).not.toContainText('仅工作区就绪时可看的任务');
  await page.evaluate((restored) => {
    if (window.__publisherTest) {
      window.__publisherTest.snapshot.workspace_ready = true;
      window.__publisherTest.snapshot.jobs = [{ ...restored, state: 'ready' }];
    }
  }, job);
  await expect(trigger).toHaveAccessibleName('消息提醒', { timeout: 6000 });
  await expect(panel).toContainText('暂无消息');
});

for (const scheme of ['light', 'dark'] as const) {
  test(`compact titlebar and notification layout ${scheme} remain bounded at wide, narrow and scaled sizes`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      const job = previewJob('e'.repeat(32), '一段很长但仍然需要完整辨认的任务名称'.repeat(5));
      job.state = 'error';
      snapshot.jobs = [job];
    });
    await page.goto('/');
    for (const viewport of [
      { width: 2560, height: 1380 },
      { width: 1280, height: 900 },
      { width: 760, height: 560 },
      { width: 608, height: 448 },
    ]) {
      await page.setViewportSize(viewport);
      const titlebar = page.locator('.window-titlebar');
      const close = page.getByRole('button', { name: '关闭窗口', exact: true });
      const expected = 22;
      const frame = await titlebar.boundingBox();
      const control = await close.boundingBox();
      expect(frame?.height).toBe(expected);
      expect(control?.height).toBe(expected);
      expect(control!.x + control!.width).toBeLessThanOrEqual(frame!.x + frame!.width);
      expect(Math.abs(control!.y - frame!.y)).toBeLessThanOrEqual(1);
      const trigger = page.getByRole('button', { name: /^消息提醒/ });
      await trigger.click();
      const panel = page.getByRole('region', { name: '消息提醒' });
      await expect(panel).toBeInViewport({ ratio: 1 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: info.outputPath(`messages-${scheme}-${viewport.width}.png`) });
      await page.keyboard.press('Escape');
      await expect(trigger).toBeFocused();
    }
    expect(errors).toEqual([]);
  });
}
