import { expect, test } from '@playwright/test';
import { installBridge } from './bridge';
import type { UpdateStatus } from '../../contracts/updates';

const updateStatus: UpdateStatus = {
  phase: 'ready',
  admission: 'required',
  error_code: null,
  last_attempted: 1794218400,
  current_version: '0.1.8',
  target_version: '0.1.9',
  notes: '更新内容\n保留任务、授权和上传检查点。\n'.repeat(45),
  downloaded: 1048576,
  total: 1048576,
  bytes_per_second: null,
  remaining_seconds: 0,
  message: '更新已就绪，请重启并安装。',
  last_checked: 1794218400,
};

for (const theme of ['light', 'dark'] as const) {
  test(`standalone update ${theme} groups real versions and keeps long notes and actions reachable`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, undefined, { softwareUpdate: updateStatus });
    await page.goto('/');
    await expect(page.locator('.software-update-access-header .brand-label strong')).toHaveText(
      'VideoHub',
    );
    await expect(page.getByRole('heading', { name: '软件更新', exact: true })).toBeVisible();
    const versions = page.locator('.software-update-versions');
    await expect(versions).toContainText('0.1.8');
    await expect(versions).toContainText('0.1.9');
    await expect(page.locator('.software-update-status')).toHaveAttribute('data-tone', 'success');
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 760, height: 560 },
    ]) {
      await page.setViewportSize(viewport);
      const summary = page.getByText('查看更新说明', { exact: true });
      await summary.click();
      const notes = page.locator('.software-update-notes');
      await notes.focus();
      await expect(notes).toBeFocused();
      expect(
        await page
          .locator('.software-update-body')
          .evaluate((element) => element.scrollHeight > element.clientHeight),
      ).toBe(true);
      await expect(page.getByRole('button', { name: '重启并安装', exact: true })).toBeInViewport();
      await expect(page.getByRole('button', { name: '退出应用', exact: true })).toBeInViewport();
      expect(
        await page
          .locator('.software-update-access')
          .evaluate((element) => element.scrollWidth <= element.clientWidth),
      ).toBe(true);
      await page.screenshot({ path: info.outputPath(`update-${theme}-${viewport.width}.png`) });
      await summary.click();
    }
    await page.setViewportSize({ width: 1024, height: 720 });
    await page.evaluate(() => {
      document.documentElement.style.zoom = '1.25';
    });
    await page.getByRole('button', { name: '重启并安装', exact: true }).focus();
    await expect(page.getByRole('button', { name: '重启并安装', exact: true })).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath(`update-${theme}-125.png`) });
    expect(errors).toEqual([]);
    expect(
      await page.evaluate(() =>
        window.__publisherTest?.calls.some(
          (call) =>
            call.command === 'publisher_update' &&
            Reflect.get(call.args ?? {}, 'action') === 'install',
        ),
      ),
    ).toBe(false);
  });

  test(`standalone authorization ${theme} balances account sections and preserves import after failure`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(
      page,
      true,
      (snapshot) => {
        snapshot.account.online = false;
        snapshot.account.account = {
          id: 'synthetic-owner',
          email: 'publisher-with-a-long-account-name@example.test',
        };
        snapshot.account.message = '连接平台超时，已保留本机记录，请检查网络后重试。';
      },
      {
        softwareUpdate: {
          ...updateStatus,
          phase: 'failed',
          admission: 'failed',
          message: '暂时无法连接账号服务，请检查网络后重试。',
        },
      },
    );
    await page.goto('/');
    await page.getByRole('button', { name: '账号与授权', exact: true }).click();
    const account = page.locator('.account-page.is-standalone');
    await expect(account).toBeVisible();
    const license = account.getByRole('region', { name: '授权文件', exact: true });
    const authorization = account.getByRole('region', { name: '发布授权', exact: true });
    const licenseBox = await license.boundingBox();
    const authorizationBox = await authorization.boundingBox();
    const sessionBox = await account.locator('.account-session-details').boundingBox();
    if (!licenseBox || !authorizationBox || !sessionBox) {
      throw Error('Account sections must have geometry');
    }
    expect(licenseBox.width).toBeCloseTo(authorizationBox.width, 0);
    expect(licenseBox.y).toBeGreaterThan(authorizationBox.y);
    expect(licenseBox.y + licenseBox.height).toBeLessThanOrEqual(sessionBox.y + 1);
    await page.screenshot({ path: info.outputPath(`account-${theme}-1280.png`) });
    await page.setViewportSize({ width: 760, height: 560 });
    await page.getByRole('button', { name: '更新授权', exact: true }).click();
    const picker = page.getByLabel('LIC 授权文件', { exact: true });
    await picker.setInputFiles({
      name: 'Publisher.lic',
      mimeType: 'application/octet-stream',
      buffer: Buffer.from('{"synthetic":"ui-only"}'),
    });
    await page.evaluate(() => {
      if (window.__publisherTest) window.__publisherTest.failLicenseImport = true;
    });
    await page.getByRole('button', { name: '导入并激活', exact: true }).click();
    await expect(page.getByRole('alert')).toHaveText('授权文件无效，请重新选择。');
    await expect(page.getByText('Publisher.lic', { exact: true })).toBeVisible();
    expect(
      await picker.evaluate((element) =>
        element instanceof HTMLInputElement ? element.files?.[0]?.name : null,
      ),
    ).toBe('Publisher.lic');
    expect(
      await page
        .locator('.software-update-access')
        .evaluate((element) => element.scrollWidth <= element.clientWidth),
    ).toBe(true);
    await page.getByRole('button', { name: '导入并激活', exact: true }).focus();
    await expect(page.getByRole('button', { name: '导入并激活', exact: true })).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`account-${theme}-narrow-import.png`) });
  });
}

test('a previous latest result does not imply current successful admission', async ({
  page,
}, info) => {
  await installBridge(page, true, undefined, {
    softwareUpdate: {
      ...updateStatus,
      phase: 'latest',
      admission: 'failed',
      target_version: null,
      message: '当前已是最新版本。',
      last_checked: null,
    },
  });
  await page.goto('/');
  await expect(page.getByText('等待在线核验', { exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('上次版本结果');
  await expect(page.getByText('尚未完成核验', { exact: true })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '主导航' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('latest-result-awaiting-admission.png') });
});

test('verification progress uses received data and retry keeps one request', async ({ page }) => {
  await installBridge(page, true, undefined, {
    softwareUpdate: {
      ...updateStatus,
      phase: 'downloading',
      downloaded: 524288,
      total: 1048576,
      bytes_per_second: 65536,
      remaining_seconds: 8,
      message: '正在下载更新包。',
    },
  });
  await page.goto('/');
  await expect(page.getByRole('progressbar')).toHaveAttribute('value', '524288');
  await expect(page.getByRole('button', { name: '检查更新', exact: true })).toBeDisabled();
  await page.evaluate(() => {
    const update = window.__publisherTest?.softwareUpdate;
    if (update) {
      update.phase = 'failed';
      update.admission = 'failed';
      update.message = '更新服务暂不可用，请重试。';
    }
  });
  const retry = page.getByRole('button', { name: '重试更新', exact: true });
  await expect(retry).toBeEnabled();
  await retry.focus();
  await retry.press('Enter');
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
});

for (const theme of ['light', 'dark'] as const) {
  test(`about update notes ${theme} render version headings and readable bullet lists`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, undefined, {
      softwareUpdate: {
        ...updateStatus,
        admission: 'allowed',
        phase: 'latest',
        current_version: '0.1.9',
        target_version: null,
        last_checked: Math.floor(Date.now() / 1000),
        message: '当前已是最新版本。',
        notes:
          '# VideoBuddy-YouTube 0.1.9\n\n- 上传网络中断沿原会话持续自动恢复，逐步退避至60秒并遵守服务端等待时间，支持随时暂停。\n- 发布频道页最多保存3个发布账号，历史记录可查看、重新授权和移除。\n- 恢复原登录加载布局，精修较长错误说明的换行及图标对齐。\n\n## 0.1.8 累积更新\n\n- 完善上传前检查，缺项提供对应处理入口。\n- 保留任务草稿、AI原请求与上传检查点。',
      },
    });
    await page.addInitScript(() => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw Error('Missing fixture bridge');
      const invoke: unknown = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw Error('Missing fixture invoke');
      Reflect.set(bridge, 'invoke', (command: string, args: unknown) =>
        command === 'plugin:app|version'
          ? Promise.resolve('0.1.9')
          : Reflect.apply(invoke, bridge, [command, args]),
      );
    });
    await page.goto('/');
    await page.getByRole('button', { name: '应用设置', exact: true }).click();
    await page.getByText('查看更新说明', { exact: true }).click();
    const notes = page.getByRole('region', { name: '更新说明正文', exact: true });
    await expect(
      notes.getByRole('heading', { name: 'VideoBuddy-YouTube 0.1.9', exact: true }),
    ).toBeVisible();
    await expect(
      notes.getByRole('heading', { name: '0.1.8 累积更新', exact: true }),
    ).toBeAttached();
    await expect(notes.getByRole('listitem')).toHaveCount(5);
    await expect(notes).not.toContainText('# VideoBuddy-YouTube');
    for (const viewport of [
      { width: 1280, height: 900 },
      { width: 760, height: 560 },
    ]) {
      await page.setViewportSize(viewport);
      await notes.focus();
      await expect(notes).toBeFocused();
      expect(
        await page
          .locator('.main-content')
          .evaluate((element) => element.scrollWidth <= element.clientWidth),
      ).toBe(true);
      await page.screenshot({ path: info.outputPath(`about-${theme}-${viewport.width}.png`) });
    }
  });
}

test('update notes preserve plain text and ordered items without interpreting HTML', async ({
  page,
}) => {
  await installBridge(page, true, undefined, {
    softwareUpdate: {
      ...updateStatus,
      notes:
        '# 安全说明\n普通说明文字\n1. 第一步\n2. 第二步\n<script>window.__unsafeNotes = true</script>\n<img src="https://invalid.test/image.png">',
    },
  });
  await page.goto('/');
  await page.getByText('查看更新说明', { exact: true }).click();
  const notes = page.getByRole('region', { name: '更新说明正文', exact: true });
  await expect(notes.locator('ol li')).toHaveCount(2);
  await expect(notes.locator('script,img')).toHaveCount(0);
  await expect(notes).toContainText('<script>');
  expect(await page.evaluate(() => Reflect.get(window, '__unsafeNotes'))).toBeUndefined();
});
