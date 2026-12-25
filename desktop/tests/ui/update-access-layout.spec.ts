import { expect, test } from '@playwright/test';
import type { UpdateStatus } from '../../contracts/updates';
import { installBridge } from './bridge';

const base: UpdateStatus = {
  phase: 'idle',
  admission: 'pending',
  error_code: null,
  last_attempted: null,
  current_version: '0.1.10',
  target_version: null,
  notes: '',
  downloaded: 0,
  total: null,
  bytes_per_second: null,
  remaining_seconds: null,
  message: '可在这里检查软件更新。',
  last_checked: 1794239831,
};

for (const theme of ['light', 'dark'] as const) {
  test(`update entry ${theme} keeps identity, real status and actions in one compact surface`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, undefined, { softwareUpdate: base });
    await page.goto('/');
    const surface = page.locator('.software-update-access-content');
    const operations = page.getByRole('navigation', { name: '账号与应用操作' });
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 2560, height: 1440 },
      { width: 760, height: 560 },
      { width: 600, height: 660 },
      { width: 480, height: 520 },
    ]) {
      await page.setViewportSize(viewport);
      const box = await surface.boundingBox();
      const actions = await operations.boundingBox();
      if (!box || !actions) throw Error('The admission surface and its actions must be rendered');
      expect(box.width).toBeLessThanOrEqual(400);
      expect(Math.abs(box.x + box.width / 2 - viewport.width / 2)).toBeLessThan(1);
      expect(actions.x).toBeGreaterThanOrEqual(box.x);
      expect(actions.y + actions.height).toBeLessThanOrEqual(box.y + box.height + 1);
      await expect(page.getByText('准备检查版本', { exact: true })).toBeInViewport();
      await expect(page.getByRole('button', { name: '检查更新', exact: true })).toBeInViewport();
      await expect(page.getByRole('button', { name: '退出应用', exact: true })).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await page.screenshot({ path: info.outputPath(`idle-${theme}-${viewport.width}.png`) });
    }
    await page.setViewportSize({ width: 1024, height: 720 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1.25';
    });
    await operations.getByRole('button', { name: '账号与授权', exact: true }).focus();
    await page.keyboard.press('Tab');
    await expect(operations.getByRole('button', { name: '切换账号', exact: true })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(operations.getByRole('button', { name: '退出应用', exact: true })).toBeFocused();
    await expect(
      operations.getByRole('button', { name: '退出应用', exact: true }),
    ).toBeInViewport();
    await page.keyboard.press('Shift+Tab');
    await expect(operations.getByRole('button', { name: '切换账号', exact: true })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(surface).toBeVisible();
    expect(errors).toEqual([]);
    const modes = await page.evaluate(() =>
      window.__publisherTest?.calls
        .filter((call) => call.command === 'set_window_mode')
        .map((call) => Reflect.get(call.args ?? {}, 'mode')),
    );
    expect(modes).toContain('auth-expanded');
    expect(modes).not.toContain('workspace');
  });
}

test('admission uses the compact native preset until verification allows the workspace', async ({
  page,
}) => {
  await installBridge(page, true, undefined, { softwareUpdate: base });
  await page.goto('/');
  const modes = () =>
    page.evaluate(() =>
      window.__publisherTest?.calls
        .filter((call) => call.command === 'set_window_mode')
        .map((call) => Reflect.get(call.args ?? {}, 'mode')),
    );
  await expect.poll(modes).toEqual(['auth', 'auth-expanded']);
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await expect(page.getByRole('heading', { name: '账号与授权', exact: true })).toBeVisible();
  expect(await modes()).toEqual(['auth', 'auth-expanded']);
  await page.getByRole('button', { name: '返回版本核验', exact: true }).click();
  await page.evaluate(() => {
    const status = window.__publisherTest?.softwareUpdate;
    if (status) {
      status.admission = 'allowed';
      status.phase = 'latest';
      status.last_checked = Math.floor(Date.now() / 1000);
    }
  });
  await expect(page.getByRole('heading', { name: '任务工作台', exact: true })).toBeVisible();
  await expect.poll(modes).toEqual(['auth', 'auth-expanded', 'workspace']);
  await page.evaluate(() => {
    const status = window.__publisherTest?.softwareUpdate;
    if (status) {
      status.admission = 'required';
      status.phase = 'ready';
    }
  });
  await expect(page.getByRole('heading', { name: '软件更新', exact: true })).toBeVisible();
  await expect.poll(modes).toEqual(['auth', 'auth-expanded', 'workspace', 'auth-expanded']);
});

for (const phase of ['checking', 'downloading', 'failed', 'ready'] as const) {
  test(`compact update ${phase} preserves its state and reachable action`, async ({
    page,
  }, info) => {
    const failed = phase === 'failed';
    await installBridge(page, true, undefined, {
      softwareUpdate: {
        ...base,
        phase,
        admission: failed ? 'failed' : 'required',
        target_version: '0.1.11',
        downloaded: phase === 'downloading' ? 524288 : 0,
        total: 1048576,
        message: failed
          ? '暂时无法连接更新服务。请检查网络连接后重试，已下载的文件和本机任务会保留。'.repeat(5)
          : phase === 'downloading'
            ? '正在下载更新包。'
            : phase === 'checking'
              ? '正在连接更新服务，请稍候。'
              : '更新已就绪，请重启并安装。',
      },
    });
    await page.goto('/');
    const main = page.locator('.software-update.is-required');
    await expect(main).toHaveAttribute('data-phase', phase);
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 760, height: 560 },
    ]) {
      await page.setViewportSize(viewport);
      await expect(page.getByRole('button', { name: '退出应用', exact: true })).toBeInViewport();
      await expect(main.locator('.software-update-actions')).toBeInViewport();
      if (failed) await expect(page.getByRole('alert')).toContainText('暂时无法连接更新服务');
      await page.screenshot({ path: info.outputPath(`${phase}-${viewport.width}.png`) });
    }
    if (phase === 'checking' || phase === 'downloading') {
      await expect(main.getByRole('button', { name: /正在检查|检查更新/ })).toBeDisabled();
    }
    if (phase === 'downloading') {
      await expect(main.getByRole('progressbar')).toHaveAttribute('value', '524288');
    }
    if (failed) {
      await main.getByRole('button', { name: '重试更新' }).click();
      expect(
        await page.evaluate(
          () =>
            window.__publisherTest?.calls.filter(
              (call) =>
                call.command === 'publisher_update' &&
                Reflect.get(call.args ?? {}, 'action') === 'check',
            ).length,
        ),
      ).toBe(1);
    }
  });
}
