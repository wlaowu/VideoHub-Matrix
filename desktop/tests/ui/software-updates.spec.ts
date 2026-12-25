import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { policyChannel } from './channel-policy-fixture';
import type { UpdateStatus } from '../../contracts/updates';

const status: UpdateStatus = {
  phase: 'ready',
  admission: 'required',
  error_code: null,
  last_attempted: 1794070000,
  current_version: '0.1.5',
  target_version: '0.1.6',
  notes: '更新说明\n保留任务与检查点。',
  downloaded: 1048576,
  total: 1048576,
  bytes_per_second: null,
  remaining_seconds: 0,
  message: '更新已就绪，请重启并安装。',
  last_checked: 1794070000,
};

test('signed-out users have no update entry or automatic network update', async ({ page }) => {
  await installBridge(page, false, undefined, { softwareUpdate: status });
  await page.goto('/');
  await expect(page.getByRole('button', { name: '登录', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: '软件更新' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /软件更新|更新已就绪/ })).toHaveCount(0);
  await page.waitForTimeout(1100);
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest?.calls.filter((call) => call.command === 'publisher_update').length,
    ),
  ).toBe(0);
});

test('unlicensed accounts enter authorization before updates', async ({ page }) => {
  await installBridge(
    page,
    true,
    (snapshot) => {
      if (snapshot.account.access) {
        snapshot.account.access.state = 'registered';
        snapshot.account.access.expiresAt = null;
        snapshot.account.access.canStart = false;
      }
    },
    { softwareUpdate: { ...status, admission: 'license_required' } },
  );
  await page.goto('/');
  await expect(page.getByRole('button', { name: '导入并激活', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '重启并安装' })).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.some(
        (call) =>
          call.command === 'publisher_update' &&
          Reflect.get(call.args ?? {}, 'action') === 'automatic',
      ),
    ),
  ).toBe(false);
});

test('required updates use one page and explicitly install once', async ({ page }) => {
  await installBridge(page, true, undefined, { softwareUpdate: status });
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '软件更新', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '任务工作台', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '重启并安装', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.__publisherTest?.calls.filter(
            (call) =>
              call.command === 'publisher_update' &&
              Reflect.get(call.args ?? {}, 'action') === 'install',
          ).length,
      ),
    )
    .toBe(1);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.screenshot({ path: 'artifacts/mandatory-updates/update-light.png' });
});

test('a valid license on another device offers recovery before the update gate without starting an update', async ({
  page,
}) => {
  await installBridge(
    page,
    true,
    (snapshot) => {
      snapshot.account.access = {
        state: 'active',
        expiresAt: '2099-01-01T00:00:00Z',
        operatorExempt: false,
        canStart: false,
      };
    },
    { softwareUpdate: { ...status, admission: 'license_required' } },
  );
  await page.goto('/');
  await expect(page.getByText('原授权绑定在其他设备', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '导入并激活', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '恢复此设备授权', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '恢复此设备授权' })).toBeVisible();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByRole('button', { name: '恢复此设备授权', exact: true })).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter(
        (call) =>
          (call.command === 'publisher_update' &&
            Reflect.get(call.args ?? {}, 'action') !== 'status') ||
          call.command === 'platform_recovery_code' ||
          call.command === 'platform_recovery_confirm',
      ),
    ),
  ).toEqual([]);
});

test('failed verification retains retry and blocks business', async ({ page }) => {
  await installBridge(page, true, undefined, {
    softwareUpdate: {
      ...status,
      phase: 'failed',
      admission: 'failed',
      error_code: 'update_network',
      message: '更新服务暂不可用，请重试。',
    },
  });
  await page.goto('/');
  await expect(page.getByRole('alert')).toContainText('更新服务暂不可用');
  await page.getByRole('button', { name: '重试更新', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.__publisherTest?.calls.filter(
            (call) =>
              call.command === 'publisher_update' &&
              Reflect.get(call.args ?? {}, 'action') === 'check',
          ).length,
      ),
    )
    .toBe(1);
  await expect(page.getByRole('button', { name: '导入本地视频', exact: true })).toHaveCount(0);
});

test('mandatory download and long notes fit a narrow dark window', async ({ page }) => {
  await installBridge(page, true, undefined, {
    softwareUpdate: {
      ...status,
      phase: 'downloading',
      downloaded: 524288,
      bytes_per_second: 65536,
      remaining_seconds: 8,
      message: '正在下载必要更新，完成后请重启安装。',
      notes: '较长的中文版本说明。\n'.repeat(100),
    },
  });
  await page.setViewportSize({ width: 760, height: 560 });
  await page.goto('/');
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await expect(page.getByRole('progressbar', { name: '更新包下载进度' })).toHaveAttribute(
    'value',
    '524288',
  );
  await page.getByText('查看更新说明', { exact: true }).click();
  await expect(page.getByRole('button', { name: '退出应用', exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: 'artifacts/mandatory-updates/update-dark-narrow.png' });
});

test('successful verification enters work and about reuses the update panel', async ({ page }) => {
  await installBridge(page, true, undefined, {
    softwareUpdate: {
      ...status,
      phase: 'latest',
      admission: 'allowed',
      target_version: null,
      last_checked: Math.floor(Date.now() / 1000),
    },
  });
  await page.goto('/');
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  await expect(page.getByRole('region', { name: '软件更新' })).toBeVisible();
  await expect(page.getByRole('button', { name: '检查更新', exact: true })).toBeVisible();
});

test('identity changes revoke previous successful admission', async ({ page }) => {
  await installBridge(page, true, undefined, {
    softwareUpdate: {
      ...status,
      phase: 'latest',
      admission: 'allowed',
      last_checked: Math.floor(Date.now() / 1000),
    },
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: '任务工作台', exact: true })).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__publisherTest;
    if (!bridge) throw Error('missing fixture');
    bridge.snapshot.account.session_scope = 'changed-session';
    if (bridge.softwareUpdate) {
      bridge.softwareUpdate.admission = 'failed';
      bridge.softwareUpdate.phase = 'failed';
    }
  });
  await expect(page.getByRole('button', { name: '任务工作台', exact: true })).toBeHidden();
  await expect(page.getByRole('heading', { name: '软件更新', exact: true })).toBeVisible();
});

test('development updates are explicitly source-managed', async ({ page }) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  await expect(page.getByText('开发构建通过源码更新，安装版支持在线升级。')).toBeVisible();
  await expect(page.getByRole('button', { name: '检查更新', exact: true })).toBeDisabled();
});

test('an unreachable license service keeps the update retry page available', async ({ page }) => {
  await installBridge(
    page,
    true,
    (snapshot) => {
      snapshot.account.online = false;
    },
    {
      softwareUpdate: {
        ...status,
        admission: 'license_required',
        phase: 'failed',
        error_code: 'account_network',
        message: '暂时无法连接账号服务，请检查网络后重试。',
      },
    },
  );
  await page.goto('/');
  await expect(page.getByRole('button', { name: '重试更新', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await page.getByRole('button', { name: '返回版本核验', exact: true }).click();
  await page.getByRole('button', { name: '重试更新', exact: true }).click();
});

test('update admission suspends an open business dialog and retains its draft', async ({
  page,
}) => {
  await installBridge(
    page,
    true,
    (snapshot) => {
      if (!snapshot.settings) throw Error('Missing settings');
      const settings = snapshot.settings;
      settings.channels = [policyChannel];
      settings.google_accounts = [
        {
          id: policyChannel.account_id,
          label: policyChannel.account_label,
          channels: [policyChannel],
          state: 'connected',
          updated_at: 1,
        },
      ];
      settings.selected_google_account = policyChannel.account_id;
      settings.selected_channel = policyChannel.id;
    },
    {
      softwareUpdate: {
        ...status,
        phase: 'latest',
        admission: 'allowed',
        last_checked: Math.floor(Date.now() / 1000),
      },
    },
  );
  await page.goto('/');
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await page.getByRole('button', { name: /^管理账号：/ }).click();
  await page.getByRole('button', { name: '修改账号备注', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '修改账号备注', exact: true });
  const remark = dialog.getByLabel('账号备注（1 至 60 个字）');
  await remark.fill('等待版本核验的账号备注');
  await page.evaluate(() => {
    const update = window.__publisherTest?.softwareUpdate;
    if (!update) throw Error('missing update fixture');
    update.admission = 'failed';
    update.phase = 'failed';
  });
  await expect(page.getByRole('heading', { name: '软件更新', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await page.getByRole('button', { name: '返回版本核验', exact: true }).click();
  await page.evaluate(() => {
    const update = window.__publisherTest?.softwareUpdate;
    if (!update) throw Error('missing update fixture');
    update.admission = 'allowed';
    update.phase = 'latest';
  });
  await expect(remark).toHaveValue('等待版本核验的账号备注');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /^管理账号：/ })).toBeFocused();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((call) => call.command === 'rename_google'),
    ),
  ).toEqual([]);
});

test('inline updates show download controls and protect the proxy draft before installing', async ({
  page,
}) => {
  await installBridge(page, true, undefined, {
    softwareUpdate: {
      ...status,
      admission: 'allowed',
      phase: 'downloading',
      last_checked: Math.floor(Date.now() / 1000),
      downloaded: 4096,
      bytes_per_second: 1024,
      remaining_seconds: 120,
    },
  });
  await page.goto('/');
  await page.getByRole('button', { name: '软件更新', exact: true }).click();
  const card = page.getByRole('region', { name: '软件更新', exact: true });
  await expect(card.getByRole('heading', { name: '版本与客服诊断', exact: true })).toBeVisible();
  await expect(
    card.getByRole('progressbar', { name: '更新包下载进度', exact: true }),
  ).toHaveAttribute('value', '4096');
  await expect(card.getByText('预计剩余 2 分钟')).toBeVisible();
  const calls = (action: string) =>
    page.evaluate(
      (expected) =>
        window.__publisherTest!.calls.filter(
          ({ command, args }) =>
            command === 'publisher_update' && Reflect.get(args ?? {}, 'action') === expected,
        ).length,
      action,
    );
  await card.getByRole('button', { name: '取消下载', exact: true }).click();
  await expect.poll(() => calls('cancel')).toBe(1);
  await page.evaluate(() => {
    window.__publisherTest!.softwareUpdate!.phase = 'ready';
  });
  const install = card.getByRole('button', { name: '重启并安装', exact: true });
  await expect(install).toBeEnabled();
  await expect(card.getByRole('progressbar')).toHaveCount(0);
  await expect(card.getByText('可用更新 v0.1.6', { exact: true })).toBeVisible();
  const proxy = page.getByLabel('服务代理', { exact: true });
  await proxy.fill('http://127.0.0.1:7890');
  await install.click();
  const dialog = page.getByRole('dialog', { name: '保存当前修改？', exact: true });
  await expect(dialog).toBeVisible();
  expect(await calls('install')).toBe(0);
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(proxy).toHaveValue('http://127.0.0.1:7890');
  await install.click();
  await dialog.getByRole('button', { name: '放弃修改', exact: true }).click();
  await expect.poll(() => calls('install')).toBe(1);
});
