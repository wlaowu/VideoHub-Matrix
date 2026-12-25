import { expect, test } from '@playwright/test';
import { activeAccount, navigation, openYouTube, pauseClock } from './youtube-account-fixture';

test('系统时间回拨后仍轮询工作区并撤下不可用的任务页', async ({ page }) => {
  await pauseClock(page);
  await openYouTube(page, { youtubeAccount: activeAccount }, true);
  await page.goto('/');
  const workspace = navigation(page).getByRole('button', { name: '任务工作台' });
  await expect(workspace).toBeEnabled();
  await page.clock.setSystemTime((await page.evaluate(() => Date.now())) - 3_600_000);
  await page.evaluate(() => {
    window.__publisherTest!.snapshot.workspace_ready = false;
  });
  await page.clock.runFor(2500);
  await expect(workspace).toBeDisabled();
});

test('已登录但工作区未打开时，刷新失败保留错误，重试恢复工作台', async ({ page }) => {
  await openYouTube(page, { youtubeAccount: activeAccount }, true);
  await page.addInitScript(() => {
    const { snapshot } = window.__publisherTest!;
    snapshot.workspace_ready = false;
    snapshot.account.message = '已登录，工作区尚未就绪，请刷新账号状态后重试。';
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw Error('Missing desktop bridge');
    let attempts = 0;
    Reflect.set(bridge, 'invoke', async (command: string, args?: unknown) => {
      if (command === 'platform_refresh') {
        if (++attempts === 1)
          throw { code: 'workspace_not_ready', message: '工作区暂时无法打开，请重试。' };
        snapshot.workspace_ready = true;
      }
      return Reflect.apply(invoke, bridge, [command, args]);
    });
  });
  await page.goto('/');
  const workspace = navigation(page).getByRole('button', { name: '任务工作台' });
  await expect(workspace).toBeDisabled();
  const refresh = page.getByRole('button', { name: '刷新状态', exact: true });
  await refresh.click();
  await expect(page.getByText('工作区暂时无法打开，请重试。')).toBeVisible();
  await expect(workspace).toBeDisabled();
  await refresh.click();
  await expect(workspace).toBeEnabled();
  await expect(workspace).toHaveAttribute('aria-current', 'page');
});
