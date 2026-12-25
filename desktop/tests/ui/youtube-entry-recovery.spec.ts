import { expect, test, type Page } from '@playwright/test';
import {
  accountCalls,
  activeAccount,
  emailField,
  navigation,
  openYouTube,
} from './youtube-account-fixture';

test.use({ viewport: { width: 480, height: 460 } });

const configKey = 'VIDEOBUDDY_YOUTUBE_ACCESS_ORIGIN';

test('未配置授权服务时给出重开指引，只复制可转交的静态说明', async ({ page }) => {
  await openYouTube(page, { youtubeConfigured: false });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => sessionStorage.setItem('copied', text) },
    });
  });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '未配置授权服务' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText(/管理员.*重新打开客户端/);
  await expect(page.getByText(configKey)).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toBeNull();
  const copy = page.getByRole('button', { name: '复制问题说明' });
  await copy.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status')).toContainText('已复制');
  expect(await page.evaluate(() => sessionStorage.getItem('copied'))).toBe(
    `VideoHub 未配置授权服务。请设置 ${configKey}，然后重新打开客户端。`,
  );
  expect(await accountCalls(page, 'status')).toHaveLength(0);
  await expect(navigation(page)).toHaveCount(0);
});

test('剪贴板不可用时可以手动复制配置说明，放大显示仍可完整阅读', async ({ page }) => {
  await openYouTube(page, { youtubeConfigured: false });
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'clipboard', { value: undefined }),
  );
  await page.goto('/');
  await page.evaluate(() => {
    document.documentElement.style.zoom = '1.25';
  });
  await page.getByRole('button', { name: '复制问题说明' }).click();
  await expect(page.getByText(/手动复制/)).toBeVisible();
  const note = page.getByRole('textbox', { name: '问题说明' });
  await expect(note).toBeInViewport({ ratio: 1 });
  await expect(note).toHaveValue(new RegExp(configKey));
  await note.focus();
  expect(
    await note.evaluate(
      (element: HTMLTextAreaElement) =>
        element.selectionEnd - element.selectionStart === element.value.length,
    ),
  ).toBe(true);
  expect(await page.getByRole('main').evaluate((main) => main.scrollWidth - main.clientWidth)).toBe(
    0,
  );
});

test('断网时显示可用的提示，重连后恢复真实账号状态', async ({ page }) => {
  await openYouTube(page);
  await page.addInitScript(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = bridge.invoke;
    bridge.invoke = async (command: string, args?: { command?: { action?: string } }) => {
      if (
        command === 'youtube_access' &&
        args?.command?.action === 'status' &&
        !sessionStorage.getItem('online')
      )
        throw '暂时无法连接账号服务，请检查网络后重试。';
      return Reflect.apply(invoke, bridge, [command, args]);
    };
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('请检查网络后重试');
  const retry = page.getByRole('button', { name: '重新连接' });
  await expect(retry).toBeInViewport({ ratio: 1 });
  await expect(navigation(page)).toHaveCount(0);
  await page.evaluate(() => sessionStorage.setItem('online', '1'));
  await retry.click();
  await expect(emailField(page)).toBeEditable();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

async function backgroundTasks(page: Page) {
  await openYouTube(page, { youtubeAccount: activeAccount });
  await page.addInitScript(() => {
    window.__publisherTest!.snapshot.background_work.tasks = true;
  });
  await page.goto('/');
  return page.getByRole('button', { name: '暂停后台任务' });
}

test('后台任务暂停是账号操作前的主按钮，任务完成后自动进入', async ({ page }) => {
  const pause = await backgroundTasks(page);
  await expect(page.getByRole('heading', { name: '后台任务正在运行' })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('自动进入工作台');
  await expect(pause).toBeInViewport({ ratio: 1 });
  await pause.focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: '切换账号' })).toBeFocused();
  await expect(navigation(page)).toHaveCount(0);
  await page.evaluate(() => {
    window.__publisherTest!.snapshot.background_work.tasks = false;
  });
  await expect(navigation(page)).toBeVisible();
  expect(
    await page.evaluate(() => window.__publisherTest!.calls.some((c) => c.command === 'pause')),
  ).toBe(false);
});

test('暂停失败时保留原因和重试，成功暂停后仅打开一次工作台', async ({ page }) => {
  const pause = await backgroundTasks(page);
  await page.evaluate(() => {
    window.__publisherTest!.failCancellation = true;
  });
  await pause.click();
  await expect(page.getByRole('alert')).toContainText('暂停请求未完成');
  await expect(pause).toBeEnabled();
  await expect(navigation(page)).toHaveCount(0);
  await page.evaluate(() => {
    window.__publisherTest!.failCancellation = false;
  });
  await pause.click();
  await expect(navigation(page)).toBeVisible();
  const calls = await page.evaluate(() => window.__publisherTest!.calls.map((c) => c.command));
  expect(calls.filter((command) => command === 'pause')).toHaveLength(2);
  expect(calls.filter((command) => command === 'youtube_workspace_login')).toHaveLength(1);
  expect(await accountCalls(page, 'logout')).toHaveLength(0);
});

test('暂停请求被受理后，等后台任务实际停止才打开工作台', async ({ page }) => {
  const pause = await backgroundTasks(page);
  await page.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = bridge.invoke;
    bridge.invoke = async (command: string, args: unknown) => {
      if (command === 'pause') return null;
      return Reflect.apply(invoke, bridge, [command, args]);
    };
  });
  await pause.click();
  await expect(page.getByRole('button', { name: '等待任务暂停…' })).toBeDisabled();
  await expect(navigation(page)).toHaveCount(0);
  await page.evaluate(() => {
    window.__publisherTest!.snapshot.background_work.tasks = false;
  });
  await expect(navigation(page)).toBeVisible();
});
