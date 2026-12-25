import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

test.beforeEach(async ({ page }) => {
  await installBridge(page);
});

test('appearance saves immediately, retains the persisted theme on error and keeps proxy drafts', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  await page.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = Reflect.get(bridge, 'invoke');
    let fail = true;
    Reflect.set(bridge, 'invoke', async (command: string, args?: unknown) => {
      if (command === 'save_theme' && fail) {
        fail = false;
        throw { code: 'SETTINGS_SAVE_FAILED', message: 'private diagnostic' };
      }
      return Reflect.apply(original, bridge, [command, args]);
    });
  });
  const appearance = page.getByRole('group', { name: '外观', exact: true });
  const dark = appearance.getByRole('button', { name: '深色', exact: true });
  await dark.click();
  await expect(page.getByRole('alert').filter({ hasText: '设置未能保存' })).toBeVisible();
  await expect(dark).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('private diagnostic')).toHaveCount(0);
  await dark.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(dark).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: '保存设置', exact: true })).toHaveCount(0);
  const persisted = await page.evaluate(async () => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    return (await Reflect.apply(Reflect.get(bridge, 'invoke'), bridge, ['load_settings'])) as {
      theme: string;
      workspaceName: string;
    };
  });
  expect(persisted).toMatchObject({ theme: 'dark', workspaceName: '我的工作台' });
  const proxy = page.getByLabel('服务代理', { exact: true });
  await proxy.fill('http://127.0.0.1:7890');
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '保存当前修改？' });
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await page.setViewportSize({ width: 760, height: 520 });
  const save = page.getByRole('button', { name: '保存网络设置', exact: true });
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await expect(proxy).toHaveValue('http://127.0.0.1:7890');
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await dialog.getByRole('button', { name: '保存并继续', exact: true }).click();
  await expect(page.getByRole('navigation', { name: '当前位置' })).toHaveText(
    /创作与发布\s*\/\s*任务工作台$/,
  );
});

test('unchanged blur does not swallow navigation', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  await page.getByLabel('服务代理', { exact: true }).focus();
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await expect(page.getByRole('heading', { name: '还没有创作任务' })).toBeVisible();
});

test('titlebar theme stays synchronized with clean settings and does not create a draft', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  await page.getByRole('button', { name: '切换浅色或深色主题' }).click();
  await expect(page.getByRole('button', { name: '深色', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('button', { name: '保存网络设置', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await expect(page.getByRole('heading', { name: '任务工作台' })).toBeVisible();
});

test('snapshot read failure keeps authenticated form and unsaved input mounted', async ({
  page,
}) => {
  await page.goto('/');
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  await page.getByLabel('服务代理', { exact: true }).fill('http://127.0.0.1:7890');
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failSnapshot = true;
  });
  await expect(page.getByRole('button', { name: '消息提醒，1 条未读', exact: true })).toBeVisible({
    timeout: 6000,
  });
  await expect(page.getByLabel('服务代理', { exact: true })).toHaveValue('http://127.0.0.1:7890');
  await expect(page.getByLabel('服务代理', { exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: '登录', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '保存当前修改？' })).toBeVisible();
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  const retry = page.getByRole('button', { name: '重试读取状态', exact: true });
  await expect(retry).toBeVisible();
  await retry.evaluate((button) => {
    button.addEventListener(
      'click',
      () => {
        window.__publisherTest!.failSnapshot = false;
      },
      { once: true },
    );
  });
  await retry.click();
  await expect(page.getByRole('button', { name: '消息提醒', exact: true })).toBeVisible();
  await expect(page.getByLabel('服务代理', { exact: true })).toHaveValue('http://127.0.0.1:7890');
  await expect(page.getByRole('button', { name: '重试读取状态', exact: true })).toHaveCount(0);
});
