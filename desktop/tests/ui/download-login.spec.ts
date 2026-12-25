import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';

async function open(page: Page, working = false) {
  await installBridge(page, true, (snapshot) => {
    snapshot.account.workspace_provider = 'youtube';
    if (working) snapshot.active = 'synthetic-job';
  });
  await page.goto('/');
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name: '应用设置' })
    .click();
  const card = page.getByRole('region', { name: 'YouTube 下载登录' });
  await expect(card.getByText('匿名下载', { exact: true })).toBeVisible();
  return card;
}

test('Firefox program selection persists separately from consent and works after reopening', async ({
  page,
}) => {
  const card = await open(page);
  const launch = card.getByRole('button', { name: '打开 Firefox 登录' });
  await expect(launch).toBeDisabled();
  await card.getByRole('button', { name: '选择程序' }).click();
  await expect(card.getByText(/Mozilla Firefox.*firefox.exe/)).toBeVisible();
  await expect(card.getByText('匿名下载', { exact: true })).toBeVisible();
  await launch.click();
  await expect(card.getByText('匿名下载', { exact: true })).toBeVisible();
  await card.getByRole('button', { name: '取消' }).click();
  await launch.click();
  await card.getByRole('button', { name: '确认使用 Firefox' }).click();
  await expect(card.getByText('已选择 Firefox')).toBeVisible();
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name: '发布频道' })
    .click();
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name: '应用设置' })
    .click();
  await expect(card.getByText('已选择 Firefox')).toBeVisible();
  await card.getByRole('button', { name: '恢复自动识别' }).click();
  await expect(launch).toBeDisabled();
  await expect(card.getByText('已选择 Firefox')).toBeVisible();
  const actions = await page.evaluate(() =>
    window.__publisherTest?.calls
      .filter((c) => c.command === 'publisher_download_login')
      .map((c) => c.args),
  );
  expect(
    actions?.every(
      (args) =>
        args &&
        typeof args === 'object' &&
        Object.keys(args).sort().join(',') === 'action,sessionScope',
    ),
  ).toBeTruthy();
  expect(
    (actions ?? []).filter(
      (action) =>
        action && typeof action === 'object' && Reflect.get(action, 'action') === 'use_firefox',
    ),
  ).toHaveLength(1);
});

test('cookie import keeps prior mode on cancellation and invalid input, remove requires confirmation', async ({
  page,
}) => {
  const card = await open(page);
  await card.getByRole('button', { name: '导入 Cookie 文件' }).click();
  await expect(card.getByText('已导入 Cookie')).toBeVisible();
  await page.evaluate(() => Reflect.set(window, '__cancelLoginPicker', true));
  await card.getByRole('button', { name: '替换 Cookie 文件' }).click();
  await expect(card.getByRole('button', { name: '替换 Cookie 文件' })).toBeEnabled();
  await expect(card.getByText('已导入 Cookie')).toBeVisible();
  await page.evaluate(() => {
    Reflect.set(window, '__cancelLoginPicker', false);
    Reflect.set(window, '__failLoginAction', 'import');
  });
  await card.getByRole('button', { name: '替换 Cookie 文件' }).click();
  await expect(card.getByRole('alert')).toContainText('未找到有效的登录记录');
  await expect(card.getByText('已导入 Cookie')).toBeVisible();
  const clear = card.getByRole('button', { name: '恢复匿名下载' });
  await clear.click();
  const dialog = page.getByRole('dialog', { name: '恢复匿名下载？' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(clear).toBeFocused();
  await clear.click();
  await dialog.getByRole('button', { name: '确认恢复' }).click();
  await expect(card.getByText('匿名下载', { exact: true })).toBeVisible();
});

test('failed Firefox confirmation retains file choice and permits cancellation and retry', async ({
  page,
}) => {
  const card = await open(page);
  await card.getByRole('button', { name: '导入 Cookie 文件' }).click();
  await expect(card.getByText('已导入 Cookie')).toBeVisible();
  await card.getByRole('button', { name: '选择程序' }).click();
  await card.getByRole('button', { name: '打开 Firefox 登录' }).click();
  await page.evaluate(() => Reflect.set(window, '__failLoginAction', 'use_firefox'));
  const confirm = card.getByRole('button', { name: '确认使用 Firefox' });
  await confirm.click();
  await expect(card.getByRole('alert')).toContainText('未找到有效的登录记录');
  await expect(card.getByText('已导入 Cookie')).toBeVisible();
  await expect(confirm).toBeEnabled();
  await card.getByRole('button', { name: '取消' }).click();
  await expect(card.getByRole('alert')).toHaveCount(0);
  await expect(card.getByRole('button', { name: '替换 Cookie 文件' })).toBeEnabled();
  await page.evaluate(() => Reflect.deleteProperty(window, '__failLoginAction'));
  await card.getByRole('button', { name: '打开 Firefox 登录' }).click();
  await confirm.click();
  await expect(card.getByText('已选择 Firefox')).toBeVisible();
  await expect(card.getByRole('button', { name: '替换 Cookie 文件' })).toHaveCount(0);
});

test('running tasks lock authorization controls and legacy sessions have no entry', async ({
  page,
}) => {
  const card = await open(page, true);
  await expect(card.getByRole('button', { name: '导入 Cookie 文件' })).toBeDisabled();
  await expect(card.getByRole('button', { name: '选择程序' })).toBeDisabled();
  await expect(card).toContainText('请先暂停');
  const legacy = await page.context().newPage();
  await installBridge(legacy);
  await legacy.goto('/');
  await legacy
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name: '应用设置' })
    .click();
  await expect(legacy.getByLabel('服务代理', { exact: true })).toBeVisible();
  await expect(legacy.getByRole('region', { name: 'YouTube 下载登录' })).toHaveCount(0);
  expect(
    await legacy.evaluate(() =>
      window.__publisherTest?.calls.some((c) => c.command === 'publisher_download_login'),
    ),
  ).toBe(false);
  await legacy.close();
});

for (const theme of ['light', 'deep', 'dark'] as const) {
  test(
    'download authorization responds to viewport and path length · ' + theme,
    async ({ page }, info) => {
      test.setTimeout(60000);
      await page.emulateMedia({
        colorScheme: theme === 'dark' ? 'dark' : 'light',
        reducedMotion: 'reduce',
      });
      await page.addInitScript(
        (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
        theme === 'deep' ? 'contrast' : 'soft',
      );
      const card = await open(page);
      await card.getByRole('button', { name: '选择程序' }).click();
      await expect(card.getByRole('button', { name: '打开 Firefox 登录' })).toBeEnabled();
      await page.evaluate(() => document.fonts.ready);
      for (const [width, height] of [
        [2560, 1392],
        [1280, 900],
        [760, 560],
        [608, 448],
      ]) {
        await page.setViewportSize({ width, height });
        await card.scrollIntoViewIfNeeded();
        expect(
          await card.evaluate(
            (el) => el.scrollWidth <= el.clientWidth && el.querySelectorAll('button').length >= 4,
          ),
        ).toBe(true);
        expect(
          await page.getByRole('main').evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
        await page.screenshot({ path: info.outputPath('login-' + theme + '-' + width + '.png') });
      }
    },
  );
}

test('account change drops old file selection results and stale configuration', async ({
  page,
}) => {
  const card = await open(page);
  await page.evaluate(() => {
    const ipc = Reflect.get(window, '__TAURI_INTERNALS__');
    const original: unknown = Reflect.get(ipc, 'invoke');
    if (typeof original !== 'function') throw Error('Missing bridge');
    Reflect.set(ipc, 'invoke', async (command: string, args: unknown) => {
      if (
        command === 'publisher_download_login' &&
        args &&
        typeof args === 'object' &&
        Reflect.get(args, 'action') === 'import'
      ) {
        await new Promise<void>((resolve) => Reflect.set(window, '__finishOldFile', resolve));
        return {
          mode: 'file',
          cancelled: false,
          available: true,
          custom_path: false,
          firefox_available: false,
          firefox_path: null,
        };
      }
      return Reflect.apply(original, ipc, [command, args]);
    });
  });
  await card.getByRole('button', { name: '导入 Cookie 文件' }).click();
  await expect(card.getByRole('button', { name: '选择程序' })).toBeDisabled();
  await page.evaluate(() => {
    if (!window.__publisherTest) throw Error('Missing bridge');
    window.__publisherTest.snapshot.account.session_scope = 'another-scope';
  });
  await expect(card.getByRole('button', { name: '选择程序' })).toBeEnabled({ timeout: 10000 });
  await page.evaluate(async () => {
    const release: unknown = Reflect.get(window, '__finishOldFile');
    if (typeof release !== 'function') throw Error('No delayed reply');
    release();
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  await expect(card.getByText('匿名下载', { exact: true })).toBeVisible();
  await expect(card.getByText('已导入 Cookie')).toHaveCount(0);
});
