import { expect, test, type Page } from '@playwright/test';
import type { UpdateStatus } from '../../contracts/updates';
import {
  activeAccount,
  emailField,
  login,
  navigation,
  openYouTube,
  pauseClock,
} from './youtube-account-fixture';

const versionButton = (page: Page) => button(page, '版本与更新');
const showVersion = async (page: Page) => {
  await versionButton(page).click();
  await expect(page.getByRole('dialog', { name: '版本与更新' })).toBeInViewport({ ratio: 1 });
};

const latest: UpdateStatus = {
  admission: 'allowed',
  phase: 'latest',
  current_version: '2.0.0',
  target_version: null,
  last_attempted: null,
  last_checked: null,
  notes: '',
  error_code: null,
  downloaded: 0,
  total: null,
  bytes_per_second: null,
  remaining_seconds: null,
  message: '已是最新版本。',
};
const available: UpdateStatus = {
  ...latest,
  phase: 'available',
  target_version: '2.0.1',
  message: '发现新版本，可选择下载更新。',
};
const ready: UpdateStatus = { ...available, phase: 'ready', message: '更新已就绪。' };
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const actions = (page: Page) =>
  page.evaluate(() =>
    window
      .__publisherTest!.calls.filter(({ command }) => command === 'publisher_update')
      .map(({ args }) => Reflect.get(Object(args), 'action'))
      .filter((action) => action !== 'status'),
  );
const change = (page: Page, value: UpdateStatus, refresh = true) =>
  page.evaluate(
    ({ value, refresh }) => {
      window.__publisherTest!.softwareUpdate = value;
      if (refresh) document.dispatchEvent(new Event('visibilitychange'));
    },
    { value, refresh },
  );

test('未登录启动和每六小时静默检查，切回前台不重复，开发版不发起检查', async ({ page }) => {
  await pauseClock(page);
  await openYouTube(page, { softwareUpdate: { ...latest, admission: 'signed_out' } });
  await page.goto('/');
  await expect(login(page)).toBeVisible();
  await expect.poll(() => actions(page)).toEqual(['automatic']);
  // fastForward coalesces interval ticks. Run the last poll at its actual boundary.
  await page.clock.fastForward(6 * 60 * 60 * 1000 - 2000);
  await page.clock.runFor(1999);
  await change(page, latest);
  expect(await actions(page)).toEqual(['automatic']);
  await page.clock.runFor(1);
  await expect.poll(() => actions(page)).toEqual(['automatic', 'automatic']);
  await change(page, { ...latest, phase: 'development', admission: 'development' });
  await showVersion(page);
  await expect(button(page, '检查更新')).toHaveCount(0);
  await expect(
    page.locator('.login-version-panel').getByText('v2.0.0', { exact: true }),
  ).toBeVisible();
  await page.clock.fastForward(6 * 60 * 60 * 1000);
  expect(await actions(page)).toEqual(['automatic', 'automatic']);
});

test('登录窗可手动检查、稍后再查、下载、取消和确认重启，不提交登录表单', async ({ page }, info) => {
  await page.setViewportSize({ width: 480, height: 460 });
  await pauseClock(page);
  await openYouTube(page, { softwareUpdate: latest });
  await page.goto('/');
  await emailField(page).fill('creator@example.test');
  await page.evaluate(() => document.fonts.ready);
  const original = await login(page).boundingBox();
  const panel = page.locator('.login-version-panel');
  await showVersion(page);
  await change(page, available, false);
  await button(page, '检查更新').click();
  await expect(button(page, '下载更新')).toBeInViewport();
  await expect(panel).toContainText('新版本 v2.0.1');
  expect(await login(page).boundingBox()).toEqual(original);
  await button(page, '稍后').click();
  await expect(panel).toContainText('v2.0.0');
  await expect(button(page, '下载更新')).toHaveCount(0);
  await expect(emailField(page)).toHaveValue('creator@example.test');
  await button(page, '检查更新').click();
  await expect(button(page, '下载更新')).toBeEnabled();
  await change(
    page,
    {
      ...available,
      phase: 'downloading',
      message: '正在下载更新。',
      downloaded: 1024,
      total: 4096,
    },
    false,
  );
  await button(page, '下载更新').click();
  const progress = page.getByRole('progressbar', { name: '更新包下载进度' });
  await expect(progress).toHaveAttribute('value', '1024');
  await expect(progress).toHaveAttribute('max', '4096');
  await expect(login(page)).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '正在更新 VideoHub' })).toBeFocused();
  await expect(page.getByText('25%', { exact: true })).toBeVisible();
  await expect(page.getByText('1 KiB / 4 KiB')).toBeVisible();
  await page.screenshot({ path: info.outputPath('download.png') });
  await change(page, {
    ...available,
    phase: 'downloading',
    message: '更新下载已有60秒没有新数据，正在等待网络恢复…',
    downloaded: 1024,
    total: 4096,
  });
  await expect(page.getByText(/正在等待网络恢复/)).toBeVisible();
  await expect(login(page)).toHaveCount(0);
  await change(page, { ...available, phase: 'cancelled', message: '已取消下载。' }, false);
  await button(page, '取消下载').click();
  await expect(progress).toHaveCount(0);
  await expect(emailField(page)).toHaveValue('creator@example.test');
  expect(await login(page).boundingBox()).toEqual(original);
  await change(page, available, false);
  await showVersion(page);
  await button(page, '重试更新').click();
  await change(page, ready, false);
  await button(page, '下载更新').click();
  await expect(page.getByRole('heading', { name: '更新已就绪' })).toBeVisible();
  await expect(login(page)).toHaveCount(0);
  await button(page, '稍后安装').click();
  await showVersion(page);
  await expect(panel).toContainText('新版本 v2.0.1');
  expect(await login(page).boundingBox()).toEqual(original);
  await button(page, '查看更新').click();
  await button(page, '重启并安装').click();
  await page.keyboard.press('Escape');
  await expect(button(page, '重启并安装')).toBeFocused();
  await change(page, { ...ready, error_code: 'update_busy', message: '安装前请先暂停任务。' });
  await expect(page.getByRole('alert')).toContainText('安装前请先暂停任务');
  await change(page, ready);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(await actions(page)).toEqual([
    'automatic',
    'check',
    'check',
    'download',
    'cancel',
    'check',
    'download',
  ]);
  await button(page, '重启并安装').click();
  await button(page, '确认重启').click();
  await expect.poll(() => actions(page)).toContain('install');
  await change(page, {
    ...ready,
    phase: 'preparing',
    message: '正在核对任务、备份数据并准备安全重启…',
  });
  await expect(page.getByRole('heading', { name: '正在准备重启' })).toBeVisible();
  await expect(page.getByText(/正在核对任务、备份数据/)).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('progressbar')).not.toHaveAttribute('value', /.+/);
  await expect(button(page, '取消下载')).toHaveCount(0);
  await expect(button(page, '稍后安装')).toHaveCount(0);
  await expect(panel).toHaveCount(0);
  await expect(login(page)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('preparing.png') });
});

test('未登录强制更新不允许稍后，取消及服务异常也不能返回登录', async ({ page }, info) => {
  await page.setViewportSize({ width: 480, height: 460 });
  await pauseClock(page);
  await openYouTube(page, { softwareUpdate: { ...available, admission: 'required' } });
  await page.goto('/');
  await expect(button(page, '下载更新')).toBeEnabled();
  await expect(button(page, '稍后')).toHaveCount(0);
  await expect(login(page)).toHaveCount(0);
  await change(
    page,
    {
      ...available,
      admission: 'required',
      phase: 'downloading',
      downloaded: 1234,
      message: '正在下载更新。',
    },
    false,
  );
  await button(page, '下载更新').click();
  const progress = page.getByRole('progressbar');
  await expect(progress).toBeVisible();
  expect(await progress.getAttribute('value')).toBeNull();
  await page.evaluate(() => (document.documentElement.dataset.theme = 'dark'));
  await page.screenshot({ path: info.outputPath('required.png') });
  await change(page, { ...latest, phase: 'cancelled', message: '已取消下载。' }, false);
  await button(page, '取消下载').click();
  await expect(button(page, '重试更新')).toBeEnabled();
  await change(page, {
    ...latest,
    admission: 'failed',
    phase: 'failed',
    message: '暂时无法检查更新。',
  });
  await expect(page.getByRole('alert')).toContainText('暂时无法检查更新');
  await expect(login(page)).toHaveCount(0);
  await expect(navigation(page)).toHaveCount(0);
  expect(await actions(page)).toEqual(['automatic', 'download', 'cancel']);
});

test('设置页延后仅收起该版本提示，手动下载后重启须确认并保护草稿', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await pauseClock(page);
  await openYouTube(page, { youtubeAccount: activeAccount, softwareUpdate: available }, true);
  await page.goto('/');
  const settings = navigation(page).getByRole('button', { name: '应用设置' });
  await settings.click();
  await button(page, '稍后').click();
  await expect(settings).not.toHaveAccessibleDescription(/可用更新/);
  await expect(button(page, '下载更新')).toBeEnabled();
  expect(await actions(page)).toEqual(['automatic']);
  await change(page, { ...available, target_version: '2.0.2' });
  await expect(settings).toHaveAccessibleDescription(/可用更新/);
  await page.screenshot({ path: info.outputPath('settings.png') });
  await change(page, { ...ready, target_version: '2.0.2' }, false);
  await button(page, '下载更新').click();
  const proxy = page.getByLabel('服务代理', { exact: true });
  await proxy.fill('http://127.0.0.1:7890');
  await button(page, '重启并安装').click();
  await button(page, '确认重启').click();
  const draft = page.getByRole('dialog', { name: '保存当前修改？' });
  await expect(draft).toBeVisible();
  expect(await actions(page)).toEqual(['automatic', 'download']);
  await draft.getByRole('button', { name: '取消' }).click();
  await expect(proxy).toHaveValue('http://127.0.0.1:7890');
  await button(page, '重启并安装').click();
  await button(page, '确认重启').click();
  await draft.getByRole('button', { name: '放弃修改' }).click();
  await expect.poll(() => actions(page)).toEqual(['automatic', 'download', 'install']);
});

test('普通检查失败不拦截已授权工作台，手动重试恢复', async ({ page }) => {
  await pauseClock(page);
  await openYouTube(
    page,
    {
      youtubeAccount: activeAccount,
      softwareUpdate: {
        ...latest,
        admission: 'failed',
        phase: 'failed',
        message: '版本检查失败。',
      },
    },
    true,
  );
  await page.goto('/');
  await navigation(page).getByRole('button', { name: '应用设置' }).click();
  const card = page.getByRole('region', { name: '软件更新' });
  await expect(card.getByRole('alert')).toContainText('版本检查失败');
  await change(page, latest, false);
  await button(page, '重试更新').click();
  await expect(card.getByRole('status')).toContainText('已是最新版本');
  expect(await actions(page)).toEqual(['automatic', 'check']);
});

test('下载命令仍在等待时可轮询进度、取消，迟到的就绪结果不会覆盖取消', async ({ page }, info) => {
  await pauseClock(page);
  await openYouTube(page, { youtubeAccount: activeAccount, softwareUpdate: available }, true);
  await page.addInitScript((ready) => {
    localStorage.setItem('vb-desktop-rail-tone', 'contrast');
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw Error('Missing desktop bridge');
    Reflect.set(bridge, 'invoke', async (command: string, args?: { action?: string }) => {
      const result = await Reflect.apply(invoke, bridge, [command, args]);
      if (command === 'publisher_update' && args?.action === 'download') {
        await new Promise<void>((resolve) =>
          window.addEventListener('finish-download', () => resolve(), { once: true }),
        );
        return ready;
      }
      return result;
    });
  }, ready);
  await page.setViewportSize({ width: 2560, height: 1392 });
  await page.goto('/');
  await navigation(page).getByRole('button', { name: '应用设置' }).click();
  await button(page, '下载更新').click();
  await change(page, {
    ...available,
    phase: 'downloading',
    downloaded: 4096,
    total: 8192,
    message: '正在下载更新。',
  });
  const card = page.getByRole('region', { name: '软件更新' });
  await expect(card.getByRole('progressbar')).toHaveAttribute('value', '4096');
  await expect(card.getByText('4 KiB / 8 KiB')).toBeVisible();
  await expect(card.getByRole('status')).toHaveText('正在下载更新');
  await expect(button(page, '取消下载')).toBeEnabled();
  await card.screenshot({ path: info.outputPath('wide-contrast.png') });
  await page.setViewportSize({ width: 760, height: 560 });
  await button(page, '取消下载').scrollIntoViewIfNeeded();
  await expect(button(page, '取消下载')).toBeInViewport();
  await card.screenshot({ path: info.outputPath('narrow.png') });
  await change(page, { ...available, phase: 'cancelled', message: '已停止下载。' }, false);
  await button(page, '取消下载').click();
  await expect(card.getByRole('status')).toContainText('已停止下载');
  await page.evaluate(() => window.dispatchEvent(new Event('finish-download')));
  await page.clock.runFor(100);
  await expect(button(page, '重试更新')).toBeEnabled();
  await expect(button(page, '重启并安装')).toHaveCount(0);
  expect(await actions(page)).toEqual(['automatic', 'download', 'cancel']);
});

test('损坏缓存与不兼容强制更新均须核验，确认撤回后才能继续', async ({ page }) => {
  await pauseClock(page);
  await openYouTube(page, {
    softwareUpdate: {
      ...latest,
      phase: 'failed',
      admission: 'required',
      error_code: 'update_cache',
      message: '更新记录无法读取，请重新检查更新。',
    },
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('更新记录无法读取');
  await expect(login(page)).toHaveCount(0);
  await change(page, {
    ...available,
    phase: 'failed',
    admission: 'required',
    error_code: 'update_incompatible',
    message: '该版本与当前数据不兼容，请使用完整安装包处理。',
  });
  await expect(page.getByRole('alert')).toContainText('与当前数据不兼容');
  await expect(button(page, '下载更新')).toHaveCount(0);
  await expect(button(page, '稍后')).toHaveCount(0);
  await expect(login(page)).toHaveCount(0);
  await change(page, latest, false);
  await button(page, '重试更新').click();
  await expect(login(page)).toBeVisible();
  expect(await actions(page)).toContain('check');
});

test('工作区首次读取失败仍能查版、下载并确认安装，恢复前不放行工作台', async ({ page }, info) => {
  await page.setViewportSize({ width: 430, height: 380 });
  await openYouTube(page, { softwareUpdate: latest });
  await page.addInitScript(() => {
    window.__publisherTest!.failSnapshot = true;
  });
  await page.goto('/');
  await expect(button(page, '重试读取')).toBeInViewport();
  await expect(button(page, '检查更新')).toBeInViewport({ timeout: 6000 });
  await change(page, available, false);
  await button(page, '检查更新').click();
  await expect(button(page, '下载更新')).toBeInViewport();
  await expect(button(page, '重试读取')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('startup-recovery.png') });
  await change(page, ready, false);
  await button(page, '下载更新').click();
  await button(page, '重启并安装').click();
  expect(await actions(page)).not.toContain('install');
  await button(page, '确认重启').click();
  await expect.poll(() => actions(page)).toEqual(['automatic', 'check', 'download', 'install']);
  await expect(navigation(page)).toHaveCount(0);
});

test('工作区格式异常时升级须等后台停止，强制更新不能绕开暂停保护', async ({ page }) => {
  await openYouTube(page, { softwareUpdate: { ...ready, admission: 'required' } });
  await page.addInitScript(() => {
    const s = window.__publisherTest!.snapshot;
    Object.assign(s, {
      unexpected: true,
      workspace_ready: false,
      background_work: { tasks: true, branding: false },
    });
  });
  await page.goto('/');
  await expect(button(page, '重启并安装')).toBeDisabled({ timeout: 6000 });
  await button(page, '暂停当前任务').click();
  await expect(button(page, '重启并安装')).toBeEnabled();
  await expect(button(page, '稍后')).toHaveCount(0);
  await expect(navigation(page)).toHaveCount(0);
  expect(await actions(page)).not.toContain('install');
});

test('启动读取长时间无响应时可独立查版，账号未核验不进入业务', async ({ page }) => {
  await openYouTube(page, { softwareUpdate: available });
  await page.addInitScript(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = bridge.invoke;
    bridge.invoke = (name: string, args: unknown) =>
      name === 'publisher_snapshot'
        ? new Promise(() => {})
        : Reflect.apply(invoke, bridge, [name, args]);
  });
  await page.goto('/');
  await expect(button(page, '下载更新')).toBeVisible({ timeout: 9000 });
  await expect(navigation(page)).toHaveCount(0);
});

test('登录窗标题栏显示版本，手动查版不挤占表单，重查失败不沿用成功状态', async ({ page }, info) => {
  await page.setViewportSize({ width: 480, height: 460 });
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
  await openYouTube(page, { softwareUpdate: { ...latest, current_version: '2.0.17' } });
  await page.goto('/');
  const row = page.locator('.login-version-panel');
  await expect(page.locator('.yt-auth-form .yt-login-update')).toHaveCount(0);
  await expect(page.locator('.yt-auth-forgot')).toHaveText('忘记密码？');
  await expect(page.locator('.yt-login-footer')).toHaveCount(0);
  await expect(row).toHaveCount(0);
  const before = await login(page).boundingBox();
  const icon = await versionButton(page).boundingBox();
  const theme = await button(page, '切换浅色或深色主题').boundingBox();
  if (!icon || !theme) throw Error('标题栏缺失');
  expect(icon.x + icon.width).toBeLessThanOrEqual(theme.x);
  expect(icon.y).toEqual(theme.y);
  await versionButton(page).press('Enter');
  await expect(row).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(row).toHaveCount(0);
  await expect(versionButton(page)).toBeFocused();
  await showVersion(page);
  expect(await login(page).boundingBox()).toEqual(before);
  const check = button(page, '检查更新');
  const reset = button(page, '忘记密码？');
  await expect(check).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: info.outputPath('before-check.png') });
  await expect(row.getByText('v2.0.17', { exact: true })).toBeVisible();
  await expect(row).not.toContainText('已是最新');
  const initial = await login(page).boundingBox();
  const forgot = await reset.boundingBox();
  await check.focus();
  await page.keyboard.press('Enter');
  const again = row.getByRole('button', { name: /已是最新.*检查更新/ });
  await expect(again).toBeEnabled();
  await expect(row).toContainText('v2.0.17');
  expect(await login(page).boundingBox()).toEqual(initial);
  expect(await reset.boundingBox()).toEqual(forgot);
  await page.screenshot({ path: info.outputPath('after-check.png') });
  await change(
    page,
    { ...latest, phase: 'failed', current_version: '2.0.17', message: '暂时无法检查更新。' },
    false,
  );
  await again.click();
  await expect(row.getByRole('alert')).toContainText('暂时无法检查更新');
  await expect(row).not.toContainText('已是最新');
  await expect(button(page, '重试更新')).toBeEnabled();
  expect(await login(page).boundingBox()).toEqual(initial);
  expect(await reset.boundingBox()).toEqual(forgot);
  expect(await actions(page)).toEqual(['automatic', 'check', 'check']);
  await expect(login(page)).toBeEnabled();
});

test('2.0.1 登录窗可发现 2.0.2 并保留正在输入的邮箱', async ({ page }) => {
  await openYouTube(page, { softwareUpdate: { ...latest, current_version: '2.0.1' } });
  await page.goto('/');
  await emailField(page).fill('creator@example.test');
  await change(page, { ...available, current_version: '2.0.1', target_version: '2.0.2' });
  await expect(versionButton(page)).toHaveAttribute('data-update', 'true');
  await expect(emailField(page)).toBeFocused();
  await showVersion(page);
  await expect(page.locator('.login-version-panel')).toContainText('新版本 v2.0.2');
  await expect(emailField(page)).toHaveValue('creator@example.test');
  await expect(button(page, '下载更新')).toBeVisible();
});

test('独立更新页区分准备、未知大小、传输和验签，网络恢复后清除旧等待提示', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 430, height: 410 });
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await pauseClock(page);
  await openYouTube(page, { softwareUpdate: available });
  await page.addInitScript(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    Reflect.set(bridge, 'invoke', async (command: string, args?: { action?: string }) => {
      const result = await Reflect.apply(invoke, bridge, [command, args]);
      if (command === 'publisher_update' && args?.action === 'download') {
        await new Promise<void>((resolve) =>
          window.addEventListener('finish-update', () => resolve(), { once: true }),
        );
      }
      return result;
    });
  });
  await page.goto('/');
  await emailField(page).fill('draft@example.test');
  await page.locator('#account-password').fill('fixture-only');
  await showVersion(page);
  await button(page, '下载更新').click();
  await expect(page.getByRole('heading', { name: '正在准备下载' })).toBeVisible();
  await expect(page.locator('form')).toHaveCount(0);
  const bar = page.getByRole('progressbar');
  await expect(bar).not.toHaveAttribute('value', /.+/);
  const transfer = {
    ...available,
    phase: 'downloading' as const,
    message: '正在下载更新。',
    downloaded: 2048,
  };
  await change(page, transfer);
  await expect(page.getByText('总大小待确认')).toBeVisible();
  await expect(page.getByText('0%', { exact: true })).toHaveCount(0);
  const sample = {
    ...transfer,
    total: 550 * 1024 ** 2,
    downloaded: 341 * 1024 ** 2,
    bytes_per_second: 4 * 1024 ** 2,
    remaining_seconds: 53,
  };
  await change(page, sample);
  await expect(page.getByText('62%', { exact: true })).toBeVisible();
  await expect(page.getByText('4 MiB/s')).toBeVisible();
  await expect(page.getByText('预计剩余 53 秒')).toBeVisible();
  await expect(button(page, '取消下载')).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('transfer-dark.png') });
  const stalled = { ...sample, message: '更新下载已有60秒没有新数据，正在等待网络恢复…' };
  await change(page, stalled);
  await expect(page.getByText(/正在等待网络恢复/)).toBeVisible();
  await expect(page.getByText('4 MiB/s')).toHaveCount(0);
  await change(page, { ...stalled, downloaded: sample.downloaded + 4096 });
  await expect(page.getByText('4 MiB/s')).toBeVisible();
  await change(page, { ...sample, phase: 'verifying', message: '正在核对更新签名及完整性…' });
  await expect(page.getByRole('heading', { name: '正在校验更新包' })).toBeVisible();
  await expect(bar).not.toHaveAttribute('value', /.+/);
  await expect(button(page, '重启并安装')).toHaveCount(0);
  await expect(page.getByText('4 MiB/s')).toHaveCount(0);
  await change(page, {
    ...sample,
    phase: 'failed',
    error_code: 'update_signature',
    message: '签名验证失败，请重新检查并下载。',
  });
  await expect(page.getByRole('alert')).toContainText('签名验证失败');
  await expect(login(page)).toHaveCount(0);
  await expect(button(page, '重启并安装')).toHaveCount(0);
  await button(page, '返回登录').click();
  await expect(emailField(page)).toHaveValue('draft@example.test');
  await expect(page.locator('#account-password')).toHaveValue('fixture-only');
  await page.evaluate(() => window.dispatchEvent(new Event('finish-update')));
  await showVersion(page);
  await expect(button(page, '下载更新')).toBeEnabled();
  expect(await actions(page)).toEqual(['automatic', 'download']);
});

test('登录前下载在获取文件大小前断网仍可独立重试，不自动重新下载', async ({ page }) => {
  await pauseClock(page);
  await openYouTube(page, { softwareUpdate: available });
  await page.goto('/');
  await emailField(page).fill('draft@example.test');
  await showVersion(page);
  await expect(button(page, '下载更新')).toBeEnabled();
  const failure: UpdateStatus = {
    ...available,
    phase: 'failed',
    total: null,
    error_code: 'update_network',
    message: '无法获取更新信息。',
  };
  await change(page, failure, false);
  await button(page, '下载更新').click();
  await expect(page.getByRole('heading', { name: '更新未完成' })).toBeVisible({ timeout: 4500 });
  await expect(login(page)).toHaveCount(0);
  await expect(page.getByRole('alert')).toContainText('无法获取更新信息');
  await change(page, available, false);
  await button(page, '重试更新').click();
  await showVersion(page);
  await expect(button(page, '下载更新')).toBeEnabled();
  await expect(emailField(page)).toHaveValue('draft@example.test');
  expect(await actions(page)).toEqual(['automatic', 'download', 'check']);
});

test('登录时静默查版失败不夺取焦点或跳去下载页', async ({ page }) => {
  await pauseClock(page);
  await openYouTube(page, { softwareUpdate: latest });
  await page.goto('/');
  await emailField(page).fill('draft@example.test');
  await change(page, {
    ...available,
    phase: 'failed',
    error_code: 'update_network',
    message: '更新服务暂不可用。',
  });
  await expect(emailField(page)).toBeFocused();
  await expect(login(page)).toBeEnabled();
  await showVersion(page);
  await expect(button(page, '重试更新')).toBeEnabled();
  await expect(page.locator('.login-update-page')).toHaveCount(0);
  expect(await actions(page)).toEqual(['automatic']);
});

test('增量更新显示传输体积，失败后明确选择完整包，保留登录草稿', async ({ page }, info) => {
  await page.setViewportSize({ width: 480, height: 460 });
  await pauseClock(page);
  await openYouTube(page, { softwareUpdate: available });
  await page.goto('/');
  await emailField(page).fill('creator@example.test');
  await showVersion(page);
  await change(
    page,
    {
      ...available,
      phase: 'downloading',
      bytes_per_second: 2 * 1048576,
      remaining_seconds: 5,
      downloaded: 9 * 1048576,
      total: 18 * 1048576,
      message: '正在下载更新。',
    },
    false,
  );
  await button(page, '下载更新').click();
  await expect(page.getByRole('heading', { name: '正在更新 VideoHub' })).toBeVisible();
  await expect(page.locator('.login-update-page')).not.toContainText('增量');
  await expect(page.locator('.login-update-versions')).toContainText('v2.0.0');
  await expect(page.locator('.login-update-versions strong')).toHaveText('v2.0.1');
  await expect(page.getByText('50%', { exact: true })).toBeVisible();
  await expect(page.getByText(/9(?:\.0)? MiB \/ 18(?:\.0)? MiB/)).toBeVisible();
  await expect(page.getByText('2 MiB/s')).toBeVisible();
  for (const [width, height, theme] of [
    [480, 460, 'light'],
    [430, 410, 'dark'],
    [480, 460, 'system'],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.evaluate(async (mode) => {
      if (mode === 'system') delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = mode;
      await document.fonts.ready;
    }, theme);
    await expect(button(page, '取消下载')).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('heading')).toBeInViewport({ ratio: 1 });
    await page.screenshot({
      path: info.outputPath('download-' + theme + '.png'),
      animations: 'disabled',
    });
  }
  await change(page, {
    ...available,
    phase: 'failed',
    error_code: 'update_delta',
    message: '下载未完成，可改用完整包（270.1 MiB）。',
    total: 18 * 1048576,
  });
  await expect(page.getByRole('alert')).toContainText('270.1 MiB');
  await expect(button(page, '下载完整包')).toBeEnabled();
  expect((await actions(page)).filter((a) => a === 'download')).toHaveLength(1);
  await change(
    page,
    { ...available, phase: 'downloading', downloaded: 0, total: 270 * 1048576 },
    false,
  );
  await button(page, '下载完整包').click();
  await expect(page.getByRole('heading', { name: '正在更新 VideoHub' })).toBeVisible();
  expect((await actions(page)).filter((a) => a === 'download')).toHaveLength(2);
  await change(page, { ...available, phase: 'cancelled' }, false);
  await button(page, '取消下载').click();
  await expect(emailField(page)).toHaveValue('creator@example.test');
});
