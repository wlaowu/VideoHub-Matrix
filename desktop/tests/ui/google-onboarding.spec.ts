import { chooseOption, expectChoice } from '../controls';
import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';

for (const state of ['disconnected', 'expired'] as const) {
  test(`${state} binding requires reauthorization or explicit removal`, async ({ page }) => {
    await installBridge(page, true, (snapshot) => {
      if (!snapshot.settings) throw new Error('Missing settings');
      snapshot.settings.google_accounts = [
        { id: 'original', label: '原账号', channels: [], state, updated_at: 1 },
      ];
    });
    await page.goto('/');
    await page.getByRole('button', { name: '发布频道', exact: true }).click();
    await expect(page.getByText(/请重新授权原账号/)).toBeVisible();
    await expect(
      page.getByRole('button', { name: '绑定 Google 发布账号', exact: true }),
    ).toBeDisabled();
    await page.locator('.channel-history summary').click();
    await page.getByRole('button', { name: '重新授权原账号', exact: true }).click();
    expect((await calls(page, 'connect_google')).at(-1)?.args).toEqual({
      account: 'original',
      application: '',
    });
    await expect(page.getByRole('button', { name: '取消本次授权，选择其他应用' })).toHaveCount(0);
  });
}

test('a released binding with disconnected history can start a new authorization', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    const settings = snapshot.settings!;
    settings.google_binding_released = true;
    settings.google_accounts = [
      { id: 'old', label: '历史账号', state: 'disconnected', updated_at: 1, channels: [] },
    ];
    snapshot.google_applications = [{ client_id: application, label: '合成应用', updated_at: 1 }];
  });
  await page.goto('/');
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await page.locator('.channel-history summary').click();
  await expect(
    page.locator('.channel-history').getByText('历史账号', { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: '绑定 Google 发布账号', exact: true }),
  ).toBeEnabled();
  await page.getByRole('button', { name: '绑定 Google 发布账号', exact: true }).click();
  const wizard = page.getByRole('dialog', { name: '添加 Google 账号' });
  await chooseOption(wizard.getByLabel('本机保存的 Google 应用'), application);
  await wizard.getByRole('button', { name: '使用所选应用授权' }).click();
  await expect(wizard.getByRole('heading', { name: '授权账号与频道', exact: true })).toBeVisible();
  expect((await calls(page, 'connect_google')).map((call) => call.args)).toEqual([
    { account: '', application },
  ]);
  expect(await calls(page, 'remove_google')).toHaveLength(0);
});

for (const remaining of [
  'selected_google_account',
  'selected_channel',
  'expired',
  'connected',
] as const) {
  test(`a released binding still blocks addition with ${remaining}`, async ({ page }) => {
    await installBridge(page, true, (snapshot) => {
      const settings = snapshot.settings!;
      settings.google_binding_released = true;
      settings.google_accounts = [
        {
          id: 'old',
          label: '原账号',
          state: remaining === 'expired' || remaining === 'connected' ? remaining : 'disconnected',
          updated_at: 1,
          channels: [],
        },
      ];
      if (remaining === 'selected_google_account') settings.selected_google_account = 'old';
      if (remaining === 'selected_channel') settings.selected_channel = 'UC-old';
    });
    await page.goto('/');
    await page.getByRole('button', { name: '发布频道', exact: true }).click();
    await expect(page.getByText(/请重新授权原账号/)).toBeVisible();
    await expect(
      page.getByRole('button', { name: '绑定 Google 发布账号', exact: true }),
    ).toBeDisabled();
    expect(await calls(page, 'connect_google')).toHaveLength(0);
  });
}

test('one bound channel saves audience and theater with the unified configuration', async ({
  page,
}) => {
  const channelId = 'UC1234567890123456789012';
  await installBridge(page, true, (snapshot) => {
    const settings = snapshot.settings!;
    const channel = {
      id: channelId,
      name: '发布频道一',
      account_id: 'active',
      account_label: '当前账号',
    };
    settings.channels = [channel];
    settings.google_accounts = [
      { id: 'active', label: '当前账号', channels: [channel], state: 'connected', updated_at: 1 },
      { id: 'old', label: '历史账号', channels: [], state: 'disconnected', updated_at: 1 },
    ];
    settings.selected_google_account = 'active';
    settings.selected_channel = channel.id;
    settings.channel_theater = { channel_id: channel.id, theater: 'zh' };
    snapshot.automation = {
      config: { channels: [] },
      batch: null,
      usage: [],
      daily: [],
      day: '2026-12-13',
      trusted_time: true,
      preparing: false,
      seconds_left: 0,
    };
  });
  await page.goto('/');
  const openChannel = page.getByRole('button', { name: '发布频道', exact: true });
  await openChannel.click();
  await expect(page.getByRole('heading', { name: '发布频道一' })).toBeVisible();
  await expect(
    page.locator('.channel-history').getByText('历史账号', { exact: true }),
  ).toBeHidden();
  const audience = page.getByLabel('儿童内容', { exact: true });
  await expectChoice(audience, 'general');
  await chooseOption(audience, 'kids');
  const theater = page.getByLabel('内容剧场', { exact: true });
  await chooseOption(theater, 'en');
  expect(await calls(page, 'publisher_save_services')).toHaveLength(0);
  await page.getByRole('button', { name: '保存频道配置' }).click();
  await expect(page.getByText('频道配置已保存。')).toBeVisible();
  expect(await calls(page, 'publisher_save_services')).toHaveLength(0);
  expect((await calls(page, 'publisher_automation')).map((call) => call.args)).toMatchObject([
    {
      command: {
        kind: 'save_strategy',
        config: { channels: [{ channel_id: channelId, theater: 'en', audience: 'kids' }] },
      },
    },
  ]);
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await openChannel.click();
  await expectChoice(audience, 'kids');
  await expectChoice(theater, 'en');
  expect(await calls(page, 'select_channel')).toHaveLength(0);
});

test('multiple candidate channels require explicit repair and block strategy edits', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    const settings = snapshot.settings!;
    const channels = ['UC-one', 'UC-two'].map((id) => ({
      id,
      name: id,
      account_id: 'owner',
      account_label: '原账号',
    }));
    settings.google_accounts = [
      { id: 'owner', label: '原账号', channels, state: 'connected', updated_at: 1 },
    ];
    settings.channels = channels;
    settings.selected_google_account = 'owner';
    settings.selected_channel = 'UC-one';
  });
  await page.goto('/');
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await expect(page.getByText(/本次授权返回了多个候选频道/)).toBeVisible();
  await expect(page.getByLabel('儿童内容', { exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '保存频道配置' })).toBeDisabled();
  expect(await calls(page, 'select_channel')).toHaveLength(0);
});

const application = 'synthetic.apps.googleusercontent.com';
async function open(page: Page, withApplication = false) {
  await installBridge(page, true, (snapshot) => {
    if (withApplication && snapshot.settings) {
      snapshot.google_applications = [
        { client_id: application, label: '已保存的合成应用', updated_at: 1 },
      ];
      snapshot.settings.selected_google_application = application;
      snapshot.has_google_client = true;
    }
  });
  await page.goto('/');
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await page.getByRole('button', { name: '绑定 Google 发布账号', exact: true }).click();
  return page.getByRole('dialog', { name: '添加 Google 账号' });
}
async function calls(page: Page, command: string) {
  return page.evaluate(
    (command) => window.__publisherTest?.calls.filter((call) => call.command === command) ?? [],
    command,
  );
}

test('an application already used by another account stays actionable and a different application can finish', async ({
  page,
}) => {
  const otherApplication = 'other.apps.googleusercontent.com';
  const dialog = await open(page, true);
  await page.evaluate((other) => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw new Error('Missing bridge');
    const invoke: unknown = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw new Error('Missing invoke');
    Reflect.set(
      bridge,
      'invoke',
      (command: string, args: { account?: string; application?: string }) => {
        if (command === 'connect_google' && !args.account && args.application !== other) {
          window.__publisherTest?.calls.push({ command, args });
          throw {
            code: 'google_application_in_use',
            message: '此应用已绑定「原账号」。请在该账号行重新授权，或为新账号选择其他桌面应用。',
          };
        }
        return Reflect.apply(invoke, bridge, [command, args]);
      },
    );
  }, otherApplication);
  await chooseOption(dialog.getByLabel('本机保存的 Google 应用'), application);
  await dialog.getByRole('button', { name: '使用所选应用授权' }).click();
  await expect(dialog.getByRole('alert')).toContainText('此应用已绑定「原账号」');
  await expect(dialog.getByRole('heading', { name: '选择接入方式', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__publisherTest?.googleBrowserOpens ?? 0)).toBe(0);
  await dialog.getByRole('button', { name: '手动填写 ID 与密钥' }).click();
  await dialog.getByLabel('Google 应用 ID', { exact: true }).fill(otherApplication);
  await dialog.getByLabel('Google 应用密钥', { exact: true }).fill('other-synthetic-secret');
  await dialog.getByRole('button', { name: '保存并继续授权' }).click();
  await expect(dialog.getByRole('heading', { name: '授权账号与频道', exact: true })).toBeVisible();
  expect(await page.evaluate(() => window.__publisherTest?.googleBrowserOpens)).toBe(1);
  const started = await calls(page, 'connect_google');
  expect(started.at(-1)?.args).toEqual({ account: '', application: otherApplication });
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (!snapshot?.settings || !snapshot.google_authorization?.attempt_id)
      throw new Error('Missing attempt');
    const attempt_id = snapshot.google_authorization.attempt_id;
    const channel = {
      id: 'UC-other',
      name: '第二个合成频道',
      account_id: 'other-account',
      account_label: '第二个合成账号',
    };
    snapshot.settings.google_accounts.push({
      id: 'other-account',
      label: '第二个合成账号',
      channels: [channel],
      state: 'connected',
      updated_at: 1,
    });
    snapshot.settings.channels.push(channel);
    snapshot.settings.selected_google_account = channel.account_id;
    snapshot.settings.selected_channel = channel.id;
    snapshot.google_authorization = {
      waiting: false,
      phase: '',
      expires_at: 0,
      attempt_id: null,
      result: { state: 'connected', attempt_id, account_id: 'other-account' },
      failure: null,
    };
  });
  await expect(dialog.getByText('本次账号已连接')).toBeVisible();
  await dialog.getByRole('button', { name: '完成，返回发布频道' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('region', { name: '唯一发布频道' })).toContainText('第二个合成账号');
});

test('even a single saved application requires explicit choice and only a manual reopen opens again', async ({
  page,
}, info) => {
  const dialog = await open(page, true);
  await expectChoice(dialog.getByLabel('本机保存的 Google 应用'), '');
  await expect(dialog.getByRole('button', { name: '使用所选应用授权' })).toBeDisabled();
  expect(await calls(page, 'connect_google')).toHaveLength(0);
  await chooseOption(dialog.getByLabel('本机保存的 Google 应用'), application);
  await dialog.getByRole('button', { name: '使用所选应用授权' }).click();
  await expect(dialog.getByRole('heading', { name: '授权账号与频道' })).toBeVisible();
  expect(await calls(page, 'connect_google')).toHaveLength(1);
  expect(await page.evaluate(() => window.__publisherTest?.googleBrowserOpens)).toBe(1);
  await dialog.getByRole('button', { name: '重新打开授权页', exact: true }).click();
  expect(await calls(page, 'reopen_google_authorization')).toHaveLength(1);
  expect(await page.evaluate(() => window.__publisherTest?.googleBrowserOpens)).toBe(2);
  await page.screenshot({ path: info.outputPath('google-waiting.png') });
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog).not.toBeVisible();
  await expect(
    page.getByRole('button', { name: '绑定 Google 发布账号', exact: true }),
  ).toBeVisible();
  const cancelled = await calls(page, 'cancel_google_authorization');
  expect(cancelled.at(-1)?.args).toEqual({ attempt: '1'.padStart(32, '0') });
});

test('manual save failure keeps the form and ID but clears the secret; retry opens one authorization', async ({
  page,
}) => {
  const dialog = await open(page);
  await dialog.getByRole('button', { name: '手动填写 ID 与密钥' }).click();
  await dialog.getByLabel('Google 应用 ID', { exact: true }).fill(application);
  await dialog.getByLabel('Google 应用密钥', { exact: true }).fill('synthetic-secret');
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failGoogleSave = true;
  });
  await dialog.getByRole('button', { name: '保存并继续授权' }).click();
  await expect(dialog.getByRole('alert')).toContainText('未保存');
  await expect(dialog.getByLabel('Google 应用 ID', { exact: true })).toHaveValue(application);
  await expect(dialog.getByLabel('Google 应用密钥', { exact: true })).toHaveValue('');
  expect(await calls(page, 'connect_google')).toHaveLength(0);
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failGoogleSave = false;
  });
  await dialog.getByLabel('Google 应用密钥', { exact: true }).fill('synthetic-secret');
  await dialog.getByRole('button', { name: '保存并继续授权' }).click();
  await expect(dialog.getByRole('heading', { name: '授权账号与频道' })).toBeVisible();
  expect(await calls(page, 'connect_google')).toHaveLength(1);
  await expect(dialog).not.toContainText('synthetic-secret');
});

test('old results and an increased account count never complete a different attempt', async ({
  page,
}) => {
  const dialog = await open(page, true);
  await chooseOption(dialog.getByLabel('本机保存的 Google 应用'), application);
  await dialog.getByRole('button', { name: '使用所选应用授权' }).click();
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (!snapshot?.settings || !snapshot.google_authorization) return;
    snapshot.settings.google_accounts.push({
      id: 'old-account',
      label: '旧账号',
      channels: [
        { id: 'UC-old', name: '旧频道', account_id: 'old-account', account_label: '旧账号' },
      ],
      state: 'connected',
      updated_at: 1,
    });
    snapshot.google_authorization = {
      waiting: false,
      phase: '',
      expires_at: 0,
      attempt_id: null,
      result: { state: 'connected', attempt_id: 'f'.repeat(32), account_id: 'old-account' },
      failure: null,
    };
  });
  await expect(dialog.getByRole('heading', { name: '授权账号与频道' })).toBeVisible();
  await expect(dialog.getByText('本次账号已连接')).toHaveCount(0);
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (!snapshot?.google_authorization) return;
    snapshot.google_authorization.result = {
      state: 'connected',
      attempt_id: '1'.padStart(32, '0'),
      account_id: 'not-saved',
    };
  });
  await expect(dialog.getByRole('alert')).toContainText('尚未对应');
  await expect(dialog.getByRole('button', { name: '完成，返回发布频道' })).toHaveCount(0);
});

test('matching saved channel identity completes once and returns to the bound channel without another authorization', async ({
  page,
}, info) => {
  const dialog = await open(page, true);
  await chooseOption(dialog.getByLabel('本机保存的 Google 应用'), application);
  await dialog.getByRole('button', { name: '使用所选应用授权' }).click();
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (!snapshot?.settings) return;
    const channel = {
      id: 'UC-new-channel',
      name: '本次合成频道',
      account_id: 'new-account',
      account_label: '本次合成账号',
    };
    snapshot.settings.google_accounts.push({
      id: 'new-account',
      label: '本次合成账号',
      channels: [channel],
      state: 'connected',
      updated_at: 1,
    });
    snapshot.settings.channels.push(channel);
    snapshot.settings.selected_google_account = channel.account_id;
    snapshot.settings.selected_channel = channel.id;
    snapshot.google_authorization = {
      waiting: false,
      phase: '',
      expires_at: 0,
      attempt_id: null,
      result: { state: 'connected', attempt_id: '1'.padStart(32, '0'), account_id: 'new-account' },
      failure: null,
    };
  });
  await expect(dialog.getByText('本次账号已连接')).toBeVisible();
  await expect(dialog).toContainText('UC-new-channel');
  await expect(dialog.getByLabel('默认发布频道', { exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('google-connected.png') });
  await dialog.getByRole('button', { name: '完成，返回发布频道' }).click();
  await expect(dialog).not.toBeVisible();
  expect(await calls(page, 'select_channel')).toHaveLength(0);
  expect(await page.evaluate(() => window.__publisherTest?.googleBrowserOpens)).toBe(1);
});

test('Cloud steps require personal confirmation and 403 returns to project setup without opening again', async ({
  page,
}, info) => {
  const dialog = await open(page);
  await dialog.getByRole('button', { name: '还没有应用，开始配置' }).click();
  await expect(dialog.getByRole('button', { name: '下一步' })).toBeDisabled();
  await dialog.getByLabel('项目 ID', { exact: true }).fill('project&redirect=evil');
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: '下一步' }).click();
  await expect(dialog.getByRole('alert')).toContainText('项目 ID');
  expect(await calls(page, 'open_google_step')).toHaveLength(0);
  await dialog.getByLabel('项目 ID', { exact: true }).fill('my-project-123');
  await dialog.getByRole('checkbox').check();
  await dialog.getByRole('button', { name: '下一步' }).click();
  for (const step of ['启用视频数据服务', '填写应用信息', '添加测试用户']) {
    await expect(dialog.getByRole('heading', { name: step, exact: true })).toBeVisible();
    await expect(dialog.getByRole('button', { name: '下一步' })).toBeDisabled();
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: '下一步' }).click();
  }
  await expect(dialog.getByRole('heading', { name: '创建桌面客户端', exact: true })).toBeVisible();
  await page.screenshot({ path: info.outputPath('google-cloud-client.png') });
  await dialog.getByRole('button', { name: '打开客户端页并等待下载' }).click();
  await expect(dialog.getByRole('status')).toContainText('等待本次下载');
  expect(await calls(page, 'connect_google')).toHaveLength(0);
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (snapshot?.google_setup)
      snapshot.google_setup = {
        ...snapshot.google_setup,
        state: 'complete',
        request_id: 'f'.repeat(32),
        attempt_id: '2'.padStart(32, '0'),
      };
  });
  await expect(dialog.getByRole('heading', { name: '接收应用配置', exact: true })).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__publisherTest;
    if (!bridge?.snapshot.settings || !bridge.snapshot.google_setup) return;
    bridge.snapshot.google_setup = {
      ...bridge.snapshot.google_setup,
      request_id: '1'.padStart(32, '0'),
    };
    bridge.snapshot.google_authorization = {
      waiting: true,
      phase: 'waiting',
      expires_at: Date.now() / 1000 + 1800,
      attempt_id: '2'.padStart(32, '0'),
      result: null,
      failure: null,
    };
    bridge.snapshot.settings.selected_google_application = 'auto.apps.googleusercontent.com';
    bridge.googleBrowserOpens = 1;
  });
  await expect(dialog.getByRole('heading', { name: '授权账号与频道', exact: true })).toBeVisible();
  expect(await calls(page, 'connect_google')).toHaveLength(0);
  await dialog.getByRole('button', { name: '遇到 403 / 未获准访问' }).click();
  await expect(dialog.getByRole('heading', { name: '添加测试用户', exact: true })).toBeVisible();
  await expect(dialog.getByRole('checkbox')).not.toBeChecked();
  await expect(dialog.getByRole('button', { name: '下一步' })).toBeDisabled();
  expect((await calls(page, 'cancel_google_authorization')).at(-1)?.args).toEqual({
    attempt: '2'.padStart(32, '0'),
  });
  expect(await page.evaluate(() => window.__publisherTest?.googleBrowserOpens)).toBe(1);
});

test('back cancels only its download request and busy save locks close until the operation settles', async ({
  page,
}) => {
  const dialog = await open(page);
  await dialog.getByRole('button', { name: '还没有应用，开始配置' }).click();
  await dialog.getByLabel('项目 ID', { exact: true }).fill('my-project-123');
  for (let step = 1; step <= 4; step++) {
    await dialog.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: '下一步' }).click();
  }
  await dialog.getByRole('button', { name: '打开客户端页并等待下载' }).click();
  await dialog.getByRole('button', { name: '返回', exact: true }).click();
  expect((await calls(page, 'cancel_google_setup')).at(-1)?.args).toEqual({
    request: '1'.padStart(32, '0'),
  });
  await dialog.getByRole('button', { name: '手动填写完整配置' }).click();
  await dialog.getByLabel('Google 应用 ID', { exact: true }).fill(application);
  await dialog.getByLabel('Google 应用密钥', { exact: true }).fill('synthetic-secret');
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.delayGoogleSave = true;
  });
  await dialog.getByRole('button', { name: '保存并继续授权' }).click();
  await expect(dialog.getByRole('button', { name: '关闭弹窗' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  expect(await calls(page, 'cancel_google_authorization')).toHaveLength(0);
  await page.evaluate(() => window.__publisherTest?.releaseGoogleSave?.());
  await expect(dialog.getByRole('heading', { name: '授权账号与频道', exact: true })).toBeVisible();
});

test('owner switch clears unsaved secrets and does not issue an unscoped cancellation', async ({
  page,
}) => {
  const dialog = await open(page);
  await dialog.getByRole('button', { name: '手动填写 ID 与密钥' }).click();
  await dialog.getByLabel('Google 应用密钥', { exact: true }).fill('synthetic-secret');
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (snapshot) {
      snapshot.account.profile_key = 'other-profile';
      snapshot.account.account = { id: 'other-owner', email: 'other@example.test' };
    }
  });
  await expect(dialog).not.toBeVisible();
  expect(await calls(page, 'save_google_client')).toHaveLength(0);
  expect(await calls(page, 'cancel_google_authorization')).toHaveLength(0);
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await page.getByRole('button', { name: '绑定 Google 发布账号', exact: true }).click();
  await dialog.getByRole('button', { name: '手动填写 ID 与密钥' }).click();
  await expect(dialog.getByLabel('Google 应用密钥', { exact: true })).toHaveValue('');
});

test('offline guide uses its fixed command', async ({ page }) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await page.getByRole('button', { name: '绑定 Google 发布账号', exact: true }).click();
  await page.getByRole('button', { name: '打开离线图文指南', exact: true }).click();
  expect(await calls(page, 'open_google_guide')).toHaveLength(1);
});

test('JSON picker cancellation preserves choice; importing configuration only advances to waiting', async ({
  page,
}) => {
  const dialog = await open(page);
  await dialog.getByRole('button', { name: '导入桌面应用 JSON' }).click();
  await expect(dialog.getByRole('heading', { name: '接收应用配置', exact: true })).toBeVisible();
  expect(await calls(page, 'connect_google')).toHaveLength(0);
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.googleImport = 'success';
  });
  await dialog.getByRole('button', { name: '选择备份 JSON' }).click();
  await expect(dialog.getByRole('heading', { name: '授权账号与频道', exact: true })).toBeVisible();
  expect((await calls(page, 'connect_google')).at(-1)?.args).toEqual({
    account: '',
    application: 'imported.apps.googleusercontent.com',
  });
  await expect(dialog.getByText('本次账号已连接')).toHaveCount(0);
});

for (const scheme of ['light', 'dark'] as const) {
  test(`wizard ${scheme} remains keyboard accessible in a short narrow viewport`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 680, height: 540 });
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const dialog = await open(page);
    await dialog.getByRole('button', { name: '手动填写 ID 与密钥' }).click();
    await dialog.getByLabel('Google 应用 ID', { exact: true }).fill(application);
    await dialog.getByLabel('Google 应用密钥', { exact: true }).fill('synthetic-secret');
    await expect(dialog.getByRole('button', { name: '保存并继续授权' })).toBeInViewport();
    await dialog.getByRole('button', { name: '关闭弹窗' }).focus();
    await page.keyboard.press('Shift+Tab');
    await expect(dialog.getByRole('button', { name: '保存并继续授权' })).toBeFocused();
    await page.screenshot({ path: info.outputPath(`google-manual-${scheme}-680.png`) });
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
    await expect(
      page.getByRole('button', { name: '绑定 Google 发布账号', exact: true }),
    ).toBeFocused();
    expect(errors).toEqual([]);
  });
}
