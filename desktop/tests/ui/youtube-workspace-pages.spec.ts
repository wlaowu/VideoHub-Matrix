import { expect, test, type Page } from '@playwright/test';
import type { ActiveAccessStatus } from '../../apps/web/src/api/youtubeAccess';
import { installBridge } from './bridge';
import { chooseOption } from '../controls';
import type { AiChannelKeys, AiChannels } from '../../contracts/ai-channels';
import type { ServiceSettings } from '../../contracts/publisher';

async function open(
  page: Page,
  section: '积分中心' | '账号与授权' | '发布频道' | '服务连接',
  balance: Pick<
    ActiveAccessStatus,
    'points' | 'available_cny' | 'rate' | 'key_active' | 'balance_error'
  > = { points: '42.125', available_cny: '4.2125', rate: '10', key_active: true },
) {
  await installBridge(
    page,
    true,
    (snapshot) => {
      snapshot.account.workspace_provider = 'youtube';
    },
    {
      youtubeAccount: {
        access: 'active',
        email: 'member@example.test',
        member_id: 'member-1',
        registered: true,
        card_id: 'card-1',
        card_state: 'active',
        activated_at: '2026-12-09T00:00:00Z',
        expires_at: '2099-01-01T00:00:00Z',
        ...balance,
        sessions: [
          { device: '工作电脑', current: true, expires: '2099-01-01T00:00:00Z' },
          { device: '备用电脑', current: false, expires: '2099-01-02T00:00:00Z' },
        ],
        created_at: '2026-12-07T00:00:00Z',
      },
    },
  );
  await page.goto('/');
  await page
    .getByRole('navigation', { name: '主导航', exact: true })
    .getByRole('button', { name: section, exact: true })
    .click();
  await expect(page.getByRole('heading', { name: section, exact: true })).toBeVisible();
}

test('YouTube channel settings show a single binding and both policy cards', async ({ page }) => {
  await open(page, '发布频道');
  const sections = page.getByRole('navigation', { name: '发布频道分区' });
  await expect(sections).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '绑定唯一 YouTube 发布频道' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '发布策略' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '自动选片规则' })).toBeVisible();
  await expect(
    page.getByRole('region', { name: '管理台状态同步', includeHidden: true }),
  ).toHaveCount(0);
});

async function expectLedgerColumns(page: Page) {
  const table = page.getByRole('table', { name: '积分变动流水', exact: true });
  const headers = table.getByRole('columnheader');
  await expect(headers).toHaveText(['变动类型', '流水单号', '记录时间', '积分变动']);
  await expect(headers.filter({ hasText: /折算|汇率|人民币/ })).toHaveCount(0);
  const cells = table.locator('tbody tr').first().getByRole('cell');
  await expect(cells).toHaveCount(4);
  for (let i = 0; i < 4; i += 1) {
    const head = headers.nth(i);
    const cell = cells.nth(i);
    await expect(head).toHaveCSS('text-align', 'left');
    await expect(cell).toHaveCSS('text-align', 'left');
    const headLeft = await head.evaluate(
      (node) =>
        node.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(node).paddingLeft),
    );
    const cellLeft = await cell.evaluate(
      (node) =>
        node.getBoundingClientRect().left + Number.parseFloat(getComputedStyle(node).paddingLeft),
    );
    expect(headLeft).toBe(cellLeft);
  }
  await expect(headers.first()).toHaveCSS('height', '36px');
}

test('points keeps the current page on failure, retries its cursor, and pages backward', async ({
  page,
}, info) => {
  await open(page, '积分中心');
  await expect(page.getByText('当前文案和封面均使用平台积分')).toBeVisible();
  await expect(page.getByText('暂无积分流水', { exact: true })).toBeVisible();
  await expect(page.getByText('这里只记录平台积分的充值、消费和退回。')).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__publisherTest!;
    bridge.youtubeWorkspaceEntries = {
      '': {
        currency: 'CNY',
        next_cursor: 'second/2',
        entries: [
          {
            id: 'one',
            kind: 'receipt',
            points: '10.125',
            rate: '10',
            amount_cny: '1.0125',
            created_at: '2026-12-09T00:00:00Z',
          },
        ],
      },
      'second/2': '中转服务https://internal.example.test未响应',
    };
  });
  await page.getByRole('button', { name: '刷新积分' }).click();
  const metrics = page.getByRole('region', { name: '发布积分', exact: true });
  await expect(metrics.locator('.yt-bento-cell')).toHaveCount(3);
  await expect(metrics.locator('.yt-bento-grid')).toHaveCSS('height', '74px');
  await expect(metrics.getByText('42.125', { exact: true })).toBeVisible();
  await expect(metrics.getByText('10.125', { exact: true })).toBeVisible();
  await expect(page.getByText(/人民币|折算|汇率|分\/元|\d\s*元/)).toHaveCount(0);
  await expect(metrics.getByText('模型通道与授权', { exact: true })).toHaveCount(0);
  const table = page.getByRole('table', { name: '积分变动流水', exact: true });
  await expect(table.getByRole('cell', { name: 'one', exact: true })).toBeVisible();
  await expectLedgerColumns(page);
  await expect(table.getByText('+10.125 积分', { exact: true })).toBeVisible();
  for (const name of ['查看明细', '查看账号与授权', '使用说明']) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await page.screenshot({
    path: info.outputPath('points-ledger-light.png'),
    animations: 'disabled',
  });
  await page.getByRole('button', { name: '下一页积分明细' }).click();
  await expect(page.getByRole('alert')).toContainText('暂时无法读取积分明细');
  await expect(table.getByRole('cell', { name: 'one', exact: true })).toBeVisible();
  await expect(page.getByText(/中转|internal.example.test/)).toHaveCount(0);
  await page.evaluate(() => {
    window.__publisherTest!.youtubeWorkspaceEntries!['second/2'] = {
      currency: 'CNY',
      next_cursor: '',
      entries: [
        {
          id: 'two',
          kind: 'usage',
          points: '-2.5',
          rate: '10',
          amount_cny: '-0.25',
          created_at: '2026-12-08T00:00:00Z',
        },
        ...Array.from({ length: 48 }, (_, index) => ({
          id: `usage-${index}`,
          kind: 'usage',
          points: '-1',
          rate: '10',
          amount_cny: '-0.1',
          created_at: '2026-12-08T00:00:00Z',
        })),
        {
          id: 'two',
          kind: 'refund',
          points: '-2',
          rate: '10',
          amount_cny: '-0.2',
          created_at: '2026-12-08T00:00:00Z',
        },
      ],
    };
  });
  await page.getByRole('button', { name: '重试读取' }).click();
  await expect(page.getByText('第 2–51 项')).toBeVisible();
  await expect(page.getByText('消费', { exact: true })).toHaveCount(49);
  await expect(page.getByText('退款', { exact: true })).toBeVisible();
  await expect(page.getByText('-2.5 积分', { exact: true })).toBeVisible();
  await expect(metrics.getByText('50.5', { exact: true })).toBeVisible();
  await expect(page.getByText(/人民币|折算|汇率|分\/元|\d\s*元/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '下一页积分明细' })).toBeDisabled();
  await page.getByRole('button', { name: '上一页积分明细' }).click();
  await expect(table.getByRole('cell', { name: 'one', exact: true })).toBeVisible();
  const commands = await page.evaluate(() =>
    window.__publisherTest!.calls.map(({ command }) => command),
  );
  expect(commands).toContain('youtube_access');
  expect(commands).not.toContain('publisher_billing');
});

test('balance failure leaves the authorized workspace and entries available', async ({ page }) => {
  await open(page, '积分中心', { balance_error: '积分查询暂不可用，请稍后重试。' });
  await expect(page.getByRole('alert')).toContainText('积分查询暂不可用');
  await expect(page.getByText('暂无积分流水', { exact: true })).toBeVisible();
  await page
    .getByRole('navigation', { name: '主导航', exact: true })
    .getByRole('button', { name: '账号与授权', exact: true })
    .click();
  await expect(page.getByRole('region', { name: '发布授权', exact: true })).toContainText('已激活');
  await expect(page.getByRole('button', { name: '修改密码', exact: true })).toBeEnabled();
  await expect(page.getByText('积分查询暂不可用', { exact: false })).toHaveCount(0);
});

test('account separates identity, activation facts and device management', async ({ page }) => {
  await open(page, '账号与授权');
  const identity = page
    .getByRole('main')
    .getByRole('region', { name: '当前软件账号', exact: true });
  await expect(
    identity.getByRole('heading', { name: 'member@example.test', exact: true }),
  ).toBeVisible();
  await expect(identity.getByText('账号服务已连接', { exact: true })).toBeVisible();
  for (const name of ['刷新状态', '修改密码', '退出登录']) {
    const button = identity.getByRole('button', { name, exact: true });
    await expect(button).toBeEnabled();
    await expect(button).toHaveCSS('height', '32px');
  }
  const license = page.getByRole('region', { name: '发布授权', exact: true });
  const devices = page.getByRole('region', { name: '设备与登录', exact: true });
  await expect(license.getByRole('heading', { name: '本机发布授权', exact: true })).toBeVisible();
  await expect(license.locator('dt')).toHaveText(['授权状态', '激活时间', '授权有效期']);
  await expect(license).toContainText('本机卡密授权已生效');
  await expect(license).toContainText('已激活');
  for (const width of [1280, 2560]) {
    await page.setViewportSize({ width, height: width === 1280 ? 900 : 1392 });
    const left = (await license.boundingBox())!;
    const right = (await devices.boundingBox())!;
    expect(left.y).toBe(right.y);
    expect(left.width).toBe(right.width);
    expect(left.height).toBe(right.height);
    const dates = license.locator('dd');
    const activated = (await dates.nth(1).boundingBox())!;
    const expires = (await dates.nth(2).boundingBox())!;
    expect(activated.y).toBe(expires.y);
    expect(expires.x).toBeGreaterThan(activated.x + activated.width);
  }
  await expect(page.getByRole('complementary', { name: '积分账户' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: '账号安全', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '使用规则', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '查看积分中心', exact: true })).toHaveCount(0);
  await expect(devices).toContainText('工作电脑');
  await expect(devices).toContainText('本机');
  await expect(devices).toContainText('备用电脑');
  await devices.getByRole('button', { name: '退出其他设备', exact: true }).click();
  await expect(devices).not.toContainText('备用电脑');
  await expect(devices).toContainText('工作电脑');
  await expect(devices.getByRole('status')).toContainText('其他设备已退出');
  await expect(devices.getByRole('button', { name: '退出其他设备', exact: true })).toHaveCount(0);
});

test('password dialog validates confirmation, keeps failed input and refreshes devices after success', async ({
  page,
}) => {
  await open(page, '账号与授权');
  const trigger = page.getByRole('button', { name: '修改密码', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: '修改密码' });
  await expect(dialog.getByLabel(/^当前密码/)).toBeFocused();
  await dialog.getByLabel(/^当前密码/).fill('wrong-password');
  await dialog.getByLabel(/^新密码/).fill('changed-password');
  const confirmation = dialog.getByLabel(/^确认新密码/);
  await confirmation.fill('mismatched-password');
  await dialog.getByRole('button', { name: '保存密码' }).click();
  await expect(dialog.getByRole('alert')).toContainText('两次填写的新密码不一致');
  await expect(confirmation).toBeFocused();
  await expect(confirmation).toHaveAttribute('aria-invalid', 'true');
  await expect(confirmation).toHaveAccessibleDescription(/两次填写的新密码不一致/);
  await confirmation.fill('changed-password');
  await dialog.getByRole('button', { name: '保存密码' }).click();
  await expect(dialog.getByRole('alert')).toContainText('当前密码不正确');
  await expect(confirmation).toHaveValue('changed-password');
  await dialog.getByLabel(/^当前密码/).fill('correct-password');
  await dialog.getByRole('button', { name: '保存密码' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await expect(page.getByRole('status').filter({ hasText: '密码已修改' })).toBeVisible();
  await expect(page.getByText('备用电脑')).toHaveCount(0);
});

test('服务连接只有一级入口，快捷跳转与异常通知直达双通道', async ({ page }) => {
  await open(page, '服务连接');
  const navigation = page.getByRole('navigation', { name: '主导航', exact: true });
  const services = navigation.getByRole('button', { name: '服务连接', exact: true });
  const settings = navigation.getByRole('button', { name: '应用设置', exact: true });
  const breadcrumb = page.getByRole('navigation', { name: '当前位置', exact: true });
  await expect(services).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: '文字生成通道' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '封面图片通道' })).toBeVisible();
  await expect(page.getByText('https://ai.example.test/v1', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('textbox')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '检测连接', exact: true })).toBeEnabled();

  await settings.click();
  const tabs = page.getByRole('navigation', { name: '应用设置导航', exact: true });
  await expect(tabs).toHaveCount(0);
  await expect(page.getByRole('region', { name: '模型服务', exact: true })).toHaveCount(0);

  await page.keyboard.press('Control+k');
  const quickJump = page.getByRole('dialog', { name: '快速跳转工作区', exact: true });
  const search = quickJump.getByRole('searchbox', { name: '搜索功能页面', exact: true });
  await expect(search).toBeFocused();
  const results = quickJump.getByRole('group', { name: '可跳转页面', exact: true });
  await expect(results.getByRole('button')).toHaveCount(7);
  for (const keyword of ['保存位置', '代理']) {
    await search.fill(keyword);
    await expect(results.getByRole('button')).toHaveCount(1);
    await expect(results.getByRole('button', { name: /^应用设置/ })).toBeVisible();
  }
  await search.fill('服务连接');
  await expect(results.getByRole('button')).toHaveCount(1);
  await results.getByRole('button', { name: '服务连接 创作工作流', exact: true }).click();
  await expect(services).toHaveAttribute('aria-current', 'page');
  await expect(breadcrumb).toHaveText(/创作与发布\s*\/\s*服务连接$/);

  await page.keyboard.press('Control+k');
  await search.fill('代理');
  await results.getByRole('button', { name: /^应用设置/ }).click();
  await expect(breadcrumb).toHaveText(/账户与系统\s*\/\s*应用设置$/);
  await page.evaluate(() => {
    window.__publisherTest!.snapshot.background_error = {
      code: 'ai_check_failed',
      message: '连接检测失败。',
    };
  });
  const guidance = '请在「服务连接」中检测。';
  await expect(page.getByRole('alert').filter({ hasText: '连接检测失败。' })).toHaveText(
    `连接检测失败。 ${guidance}`,
  );
  await page.getByRole('button', { name: /^消息提醒/ }).click();
  const notification = page
    .getByRole('region', { name: '消息提醒', exact: true })
    .getByRole('listitem')
    .filter({ hasText: '服务检测异常' });
  await expect(notification).toContainText(guidance);
  await notification.getByRole('button', { name: '前往处理', exact: true }).click();
  await expect(services).toHaveAttribute('aria-current', 'page');
  await expect(breadcrumb).toHaveText(/创作与发布\s*\/\s*服务连接$/);
  await expect(page.getByRole('heading', { name: '服务连接', exact: true })).toBeVisible();
  await expect(tabs).toHaveCount(0);
});

test('离开服务连接时可以保留或放弃草稿，后台任务忙态禁止保存', async ({ page }) => {
  await open(page, '服务连接');
  const navigation = page.getByRole('navigation', { name: '主导航', exact: true });
  const services = navigation.getByRole('button', { name: '服务连接', exact: true });
  const settings = navigation.getByRole('button', { name: '应用设置', exact: true });
  await chooseOption(page.getByLabel('封面服务来源', { exact: true }), 'custom');
  await settings.click();
  const dialog = page.getByRole('dialog', { name: '保存当前修改？' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(services).toHaveAttribute('aria-current', 'page');
  await expect(page.getByLabel('封面服务厂商', { exact: true })).toBeVisible();
  const save = page.getByRole('button', { name: '保存配置', exact: true });
  await expect(save).toBeEnabled();
  await page.evaluate(() => {
    window.__publisherTest!.snapshot.active = 'synthetic-busy-task';
  });
  await expect(save).toBeDisabled();
  await page.evaluate(() => {
    window.__publisherTest!.snapshot.active = null;
  });
  await expect(save).toBeEnabled();
  await settings.click();
  await dialog.getByRole('button', { name: '放弃修改', exact: true }).click();
  await expect(settings).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: '应用设置', exact: true })).toBeVisible();
  await services.click();
  await expect(page.getByLabel('封面服务厂商', { exact: true })).toHaveCount(0);
  await expect(save).toHaveCount(0);
});

async function installAiSaver(page: Page) {
  await page.addInitScript(() => {
    const native = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(native, 'invoke');
    const test = window.__publisherTest!;
    const storageKey = 'mock-native-service-config';
    const persisted = sessionStorage.getItem(storageKey);
    if (persisted && test.snapshot.settings) {
      const { ai_channels, ai_channel_status } = JSON.parse(persisted) as ServiceSettings;
      Object.assign(test.snapshot.settings, { ai_channels, ai_channel_status });
    }
    Reflect.set(
      native,
      'invoke',
      (
        name: string,
        args?: {
          fields: { ai_channels: AiChannels };
          channelKeys: AiChannelKeys;
        },
      ) => {
        const settings = test.snapshot.settings!;
        if (name === 'publisher_save_services' && args?.fields.ai_channels) {
          test.calls.push({ command: name, args });
          const channels = args.fields.ai_channels;
          settings.ai_channels = channels;
          settings.ai_channel_status = {
            text: {
              preset: channels.text.preset,
              has_key: channels.text.preset !== 'platform',
              vision: false,
              structured_output: 'json_object',
            },
            image: {
              preset: channels.image.preset,
              has_key: channels.image.preset !== 'platform',
              vision: false,
              structured_output: null,
            },
          };
          sessionStorage.setItem(
            storageKey,
            JSON.stringify({
              ai_channels: channels,
              ai_channel_status: settings.ai_channel_status,
            }),
          );
          return settings;
        }
        if (name === 'publisher_list_ai_models') return ['qwen-plus', 'qwen-vl-max'];
        if (name === 'publisher_check_ai_service') {
          settings.ai_health = {
            checked_at: 1,
            signature: [],
            state: 'degraded',
            text: channelsHealth(settings.ai_channels?.text.model?.startsWith('ep-')),
            image: { ok: true, message: '可用' },
          };
          return settings.ai_health;
        }
        return Reflect.apply(invoke, native, [name, args]);
      },
    );
    function channelsHealth(unverified?: boolean) {
      return unverified
        ? { ok: false, message: '模型权限未验证，可在实际任务中使用已保存配置。' }
        : { ok: true, message: '可用' };
    }
  });
}

test('文字自有与封面托管可独立保存，双自有可共享接口和 Key', async ({ page }) => {
  await open(page, '服务连接');
  await installAiSaver(page);
  await page.reload();
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name: '服务连接', exact: true })
    .click();
  await chooseOption(page.getByLabel('文字服务来源', { exact: true }), 'custom');
  await chooseOption(page.getByLabel('文字服务厂商', { exact: true }), 'aliyun_bailian');
  await page.getByLabel('文字 API Key', { exact: true }).fill('local-synthetic-text-key');
  await expect(page.getByRole('button', { name: '检测连接', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '保存配置', exact: true }).click();
  await expect(page.getByText('服务连接已保存')).toBeVisible();
  await expect(page.getByLabel('文字 API Key', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('文字 API Key', { exact: true })).toHaveAttribute(
    'placeholder',
    '已保存',
  );
  await expect(page.getByLabel('封面 API Key', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '拉取可用模型', exact: true }).click();
  await expect(page.getByText('模型列表已更新')).toBeVisible();
  await chooseOption(page.getByLabel('封面服务来源', { exact: true }), 'custom');
  await chooseOption(page.getByLabel('封面服务厂商', { exact: true }), 'aliyun_bailian');
  await page.getByRole('switch', { name: '复用文字通道的接口地址与 API Key' }).check();
  await expect(page.getByLabel('封面 API Key', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('封面模型名称或接入点', { exact: true })).toHaveValue(
    'qwen-image-3.0',
  );
  await page.getByRole('button', { name: '保存配置', exact: true }).click();
  await expect(page.getByText('服务连接已保存')).toBeVisible();
  const saves = await page.evaluate(() =>
    window
      .__publisherTest!.calls.filter((entry) => entry.command === 'publisher_save_services')
      .map((entry) => entry.args),
  );
  expect(saves[0]).toMatchObject({
    channelKeys: { text: 'local-synthetic-text-key' },
    fields: { ai_channels: { image: { preset: 'platform' } } },
  });
  expect(saves[1]).toMatchObject({
    channelKeys: {},
    fields: {
      ai_channels: {
        image: { preset: 'aliyun_bailian', share_text_key: true, model: 'qwen-image-3.0' },
      },
    },
  });
  expect(saves[1]).not.toHaveProperty('channelKeys.image');
  await page.reload();
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name: '服务连接', exact: true })
    .click();
  await expect(page.getByLabel('文字 API Key', { exact: true })).toHaveValue('');
  await expect(
    page.getByRole('switch', { name: '复用文字通道的接口地址与 API Key' }),
  ).toBeChecked();
  await expect(page.getByLabel('封面 API Key', { exact: true })).toHaveCount(0);
  await expect(page.getByText('local-synthetic-text-key')).toHaveCount(0);

  await chooseOption(page.getByLabel('文字服务厂商', { exact: true }), 'volcengine_ark');
  await page.getByLabel('文字模型名称或接入点', { exact: true }).fill('ep-test-1234');
  await page.getByLabel('文字 API Key', { exact: true }).fill('local-synthetic-ark-key');
  // Switching the text provider invalidates the previous sharing reference.
  await chooseOption(page.getByLabel('封面服务来源', { exact: true }), 'platform');
  await page.getByRole('button', { name: '保存配置', exact: true }).click();
  await expect(page.getByText('服务连接已保存')).toBeVisible();
  await page.getByRole('button', { name: '检测连接', exact: true }).click();
  await expect(page.getByRole('status', { name: '文字连接状态' })).toContainText(
    '模型权限未验证 · 可在任务中使用',
  );
  await expect(page.getByRole('button', { name: '拉取可用模型', exact: true })).toHaveCount(0);
  await page
    .getByRole('navigation', { name: '主导航' })
    .getByRole('button', { name: '积分中心', exact: true })
    .click();
  await expect(page.getByText('当前仅封面使用平台积分，文案由自定义服务商计费')).toBeVisible();
});

test('仅封面自定义时，积分中心只提示文案消耗平台积分', async ({ page }) => {
  await open(page, '服务连接');
  await installAiSaver(page);
  await page.reload();
  const navigation = page.getByRole('navigation', { name: '主导航' });
  await navigation.getByRole('button', { name: '服务连接', exact: true }).click();
  await chooseOption(page.getByLabel('封面服务来源', { exact: true }), 'custom');
  await chooseOption(page.getByLabel('封面服务厂商', { exact: true }), 'aliyun_bailian');
  await page.getByLabel('封面 API Key', { exact: true }).fill('local-synthetic-image-key');
  await page.getByRole('button', { name: '保存配置', exact: true }).click();
  await expect(page.getByText('服务连接已保存')).toBeVisible();
  await navigation.getByRole('button', { name: '积分中心', exact: true }).click();
  await expect(page.getByText('当前仅文案使用平台积分，封面由自定义服务商计费')).toBeVisible();
});

const serviceViewports = [
  { width: 2560, height: 1392, scale: 1 },
  { width: 1280, height: 900, scale: 2 },
  { width: 760, height: 560, scale: 2 },
];

for (const theme of [
  { name: 'soft-light', scheme: 'light', rail: 'soft' },
  { name: 'blue-contrast', scheme: 'light', rail: 'contrast' },
  { name: 'obsidian', scheme: 'dark', rail: 'soft' },
] as const) {
  for (const { width, height, scale } of serviceViewports) {
    test.describe(`${theme.name} ${width}px`, () => {
      test.use({
        viewport: { width, height },
        colorScheme: theme.scheme,
        deviceScaleFactor: scale,
        reducedMotion: 'reduce',
      });
      test('一页式应用设置与独立服务连接的控件和画布轴线', async ({ page }, info) => {
        await page.addInitScript(
          (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
          theme.rail,
        );
        await open(page, '服务连接');
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => devicePixelRatio)).toBe(scale);
        const suffix = `${theme.name}-${width}x${height}@${scale}x.png`;
        const breadcrumb = page.getByRole('navigation', { name: '当前位置', exact: true });
        const navigation = page.getByRole('navigation', { name: '主导航', exact: true });
        const serviceTitle = page.getByRole('heading', { name: '服务连接', exact: true });
        const cards = page.locator('.youtube-ai-card');
        await expect(cards.last().getByText('图片模型权限不足')).toBeVisible();
        const textSource = page.getByLabel('文字服务来源', { exact: true });
        await expect(textSource).toHaveCSS('height', '32px');
        await expect(page.getByLabel('封面服务来源', { exact: true })).toHaveCSS('height', '32px');
        await expect(cards.first()).toHaveCSS('border-radius', '12px');
        await expect(cards.first()).toHaveCSS('border-width', '0px');
        await expect(cards.first().getByRole('heading')).toHaveCSS('font-size', '14.5px');
        const trail = (await breadcrumb.boundingBox())!;
        const title = (await serviceTitle.boundingBox())!;
        const first = (await cards.first().boundingBox())!;
        const last = (await cards.last().boundingBox())!;
        expect(title.x).toBeCloseTo(trail.x, 0);
        expect(first.x).toBeCloseTo(title.x, 0);
        expect(first.width).toBeCloseTo(last.width, 0);
        expect(last.x + last.width).toBeLessThanOrEqual(width);
        if (width === 760) {
          expect(last.x).toBeCloseTo(first.x, 0);
          expect(last.y).toBeGreaterThan(first.y + first.height);
        } else {
          expect(last.y).toBe(first.y);
          const imageSource = page.getByLabel('封面服务来源', { exact: true });
          expect((await imageSource.boundingBox())!.y).toBeCloseTo(
            (await textSource.boundingBox())!.y,
            0,
          );
        }
        await expect(breadcrumb).toHaveText(/创作与发布\s*\/\s*服务连接$/);
        await page.screenshot({ path: info.outputPath(`services-${suffix}`) });

        await chooseOption(textSource, 'custom');
        await expect(
          cards.first().getByText('使用自己的 API Key，由服务商计费，不扣平台积分。'),
        ).toBeVisible();
        await expect(page.getByLabel('文字 API Key', { exact: true })).toHaveCSS('height', '32px');
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({ path: info.outputPath(`services-custom-${suffix}`) });
        await page.getByRole('button', { name: '放弃修改', exact: true }).click();
        await navigation.getByRole('button', { name: '应用设置', exact: true }).click();
        const tabs = page.getByRole('navigation', { name: '应用设置导航', exact: true });
        const settingsTitle = page.getByRole('heading', { name: '应用设置', exact: true });
        await expect(tabs).toHaveCount(0);
        await expect(page.getByLabel('服务代理', { exact: true })).toHaveCSS('height', '32px');
        expect((await settingsTitle.boundingBox())!.x).toBeCloseTo(
          (await breadcrumb.boundingBox())!.x,
          0,
        );
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({ path: info.outputPath(`settings-${suffix}`) });

        await navigation.getByRole('button', { name: '账号与授权', exact: true }).click();
        const accountTitle = page.getByRole('heading', { name: '账号与授权', exact: true });
        const identity = page
          .getByRole('main')
          .getByRole('region', { name: '当前软件账号', exact: true });
        await expect(identity.getByText('member@example.test', { exact: true })).toBeVisible();
        await expect(identity).toHaveCSS('border-radius', '12px');
        await expect(breadcrumb).toHaveText(/账户与系统\s*\/\s*账号与授权$/);
        expect((await accountTitle.boundingBox())!.x).toBe((await breadcrumb.boundingBox())!.x);
        expect((await accountTitle.boundingBox())!.x).toBe((await identity.boundingBox())!.x);
        const license = (await page
          .getByRole('region', { name: '发布授权', exact: true })
          .boundingBox())!;
        const devices = (await page
          .getByRole('region', { name: '设备与登录', exact: true })
          .boundingBox())!;
        if (width === 760) {
          expect(license.x).toBe(devices.x);
          expect(devices.y).toBeGreaterThan(license.y + license.height);
        } else {
          expect(license.y).toBe(devices.y);
          expect(license.width).toBe(devices.width);
        }
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({ path: info.outputPath(`account-${suffix}`) });

        await navigation.getByRole('button', { name: '积分中心', exact: true }).click();
        const pointsTitle = page.getByRole('heading', { name: '积分中心', exact: true });
        const tray = page.getByRole('region', { name: '发布积分', exact: true });
        const ledger = page.getByRole('region', { name: '积分流水', exact: true });
        const metricCells = tray.locator('.yt-bento-cell');
        await expect(ledger.getByText('暂无积分流水', { exact: true })).toBeVisible();
        await expect(page.getByText('当前文案和封面均使用平台积分')).toBeVisible();
        await expect(breadcrumb).toHaveText(/账户与系统\s*\/\s*积分中心$/);
        expect((await pointsTitle.boundingBox())!.x).toBe((await breadcrumb.boundingBox())!.x);
        expect((await pointsTitle.boundingBox())!.x).toBe((await ledger.boundingBox())!.x);
        expect((await tray.boundingBox())!.x).toBe((await ledger.boundingBox())!.x);
        await expect(metricCells).toHaveCount(3);
        for (const cell of await metricCells.all()) await expect(cell).toHaveCSS('height', '74px');
        if (width !== 760) await expect(tray).toHaveCSS('height', '74px');
        await expect(metricCells.first()).toHaveCSS('box-shadow', 'none');
        await expect(tray.locator('svg path[fill]')).toHaveCount(0);
        await expect(ledger.locator('.yt-ledger-empty')).toHaveCSS(
          'background-color',
          'rgba(0, 0, 0, 0)',
        );
        await page.screenshot({ path: info.outputPath(`points-empty-${suffix}`) });
        await page.evaluate(() => {
          window.__publisherTest!.youtubeWorkspaceEntries = {
            '': {
              currency: 'CNY',
              next_cursor: '',
              entries: [
                {
                  id: 'RECEIPT-20261209-00000001',
                  kind: 'receipt',
                  points: '10.125',
                  rate: '10',
                  amount_cny: '1.0125',
                  created_at: '2026-12-09T00:00:00Z',
                },
                {
                  id: 'USAGE-20261208-00000002',
                  kind: 'usage',
                  points: '-1',
                  rate: '10',
                  amount_cny: '-0.1',
                  created_at: '2026-12-08T00:00:00Z',
                },
                {
                  id: 'REFUND-20261208-00000003',
                  kind: 'refund',
                  points: '0.5',
                  rate: '10',
                  amount_cny: '0.05',
                  created_at: '2026-12-08T00:00:00Z',
                },
              ],
            },
          };
        });
        await page.getByRole('button', { name: '刷新积分', exact: true }).click();
        await expect(
          ledger.getByRole('cell', { name: 'RECEIPT-20261209-00000001', exact: true }),
        ).toBeVisible();
        await expectLedgerColumns(page);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({ path: info.outputPath(`points-ledger-${suffix}`) });

        await page.evaluate(() => {
          window.__publisherTest!.snapshot.settings!.ai_channels = {
            text: { preset: 'aliyun_bailian', model: 'qwen-plus' },
            image: { preset: 'aliyun_bailian', model: 'qwen-image-3.0', share_text_key: true },
          };
        });
        await expect(
          page.getByText('当前文案和封面均由自定义服务商计费，不扣平台积分'),
        ).toBeVisible();
        await expect(tray.getByText('42.125', { exact: true })).toBeVisible();
        await expect(
          ledger.getByRole('cell', { name: 'USAGE-20261208-00000002', exact: true }),
        ).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({ path: info.outputPath(`points-custom-${suffix}`) });

        await page.evaluate(() => {
          const account = window.__publisherTest!.youtubeAccount;
          if (account?.access !== 'active') throw Error('missing active account');
          account.points = '995.80';
          account.available_cny = '99.58';
        });
        await navigation.getByRole('button', { name: '任务工作台', exact: true }).click();
        const overview = page.getByRole('region', { name: '工作台概览指标', includeHidden: true });
        const balance = overview.locator('.task-kpi-card').filter({ hasText: '可用积分余额' });
        await expect(balance).toHaveText('可用积分余额995.80');
        if (height === 560) {
          await expect(overview).toBeHidden();
          await page.screenshot({ path: info.outputPath(`task-compact-${suffix}`) });
          await page.setViewportSize({ width, height: 650 });
        }
        await expect(balance).toBeVisible();
        await overview.screenshot({
          path: info.outputPath(`task-points-${suffix.replace('x560', 'x650')}`),
        });
      });
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  test(`YouTube sidebar account dock aligns four corners cleanly without chevrons or split decimals (${theme})`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 2560, height: 1392 });
    await installBridge(
      page,
      true,
      (snapshot) => {
        snapshot.account.workspace_provider = 'youtube';
        snapshot.account.account = { id: 'member-1', email: 'test@163.com' };
      },
      {
        youtubeAccount: {
          access: 'active',
          email: 'test@163.com',
          member_id: 'member-1',
          registered: true,
          card_id: 'card-1',
          card_state: 'active',
          activated_at: '2026-12-09T00:00:00Z',
          expires_at: '2099-01-01T00:00:00Z',
          points: '995.80',
          available_cny: '99.58',
          rate: '10',
          key_active: true,
          sessions: [{ device: '工作电脑', current: true, expires: '2099-01-01T00:00:00Z' }],
          created_at: '2026-12-07T00:00:00Z',
        },
      },
    );
    await page.goto('/');
    const dock = page.locator('.sidebar-account.is-youtube-account');
    await expect(dock).toBeVisible();
    await expect(dock.locator('.sidebar-live-dot')).toHaveCount(0);
    await expect(dock.locator('.sidebar-row-chevron')).toHaveCount(0);
    await expect(dock.locator('.vb-num-dec')).toHaveCount(0);
    await expect(dock.locator('.sidebar-yt-badge')).toHaveText('已授权');
    await expect(dock.locator('.sidebar-yt-points-num')).toHaveText('995.8');

    const avatarBox = await dock.locator('.user-avatar').boundingBox();
    const walletSvgBox = await dock.locator('.sidebar-yt-wallet-svg').boundingBox();
    const badgeBox = await dock.locator('.sidebar-yt-badge').boundingBox();
    const pointsBox = await dock.locator('.sidebar-yt-points-num').boundingBox();
    const sepBox = await dock.locator('.sidebar-account-sep').boundingBox();

    expect(avatarBox).not.toBeNull();
    expect(walletSvgBox).not.toBeNull();
    expect(badgeBox).not.toBeNull();
    expect(pointsBox).not.toBeNull();
    expect(sepBox).not.toBeNull();

    expect(Math.round(avatarBox!.x)).toBe(Math.round(sepBox!.x));
    expect(Math.round(walletSvgBox!.x)).toBe(Math.round(sepBox!.x));
    expect(Math.round(badgeBox!.x + badgeBox!.width)).toBe(Math.round(sepBox!.x + sepBox!.width));
    expect(Math.round(pointsBox!.x + pointsBox!.width)).toBe(Math.round(sepBox!.x + sepBox!.width));

    await dock.screenshot({ path: info.outputPath(`sidebar-dock-v2-${theme}.png`) });
    await page
      .locator('.sidebar')
      .screenshot({ path: info.outputPath(`sidebar-full-v2-${theme}.png`) });
    await dock.getByRole('button', { name: '积分中心', exact: true }).click();
    await expect(page.getByRole('heading', { name: '积分中心', exact: true })).toBeVisible();
    await expect(dock.locator('.sidebar-wallet.is-youtube-wallet')).toHaveAttribute(
      'data-active',
      'true',
    );
  });
}

test('顶栏快捷跳转支持键盘检索、空结果和未保存草稿保护', async ({ page }, info) => {
  await open(page, '服务连接');
  const trigger = page.getByRole('button', { name: '快速跳转页面' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: '快速跳转工作区' });
  const search = dialog.getByRole('searchbox');
  await expect(search).toBeFocused();
  await search.fill('没有这个功能');
  await expect(dialog.getByRole('status')).toContainText('没有匹配');
  await search.press('Enter');
  await expect(dialog).toBeVisible();
  await search.fill('创作');
  await search.press('ArrowDown');
  await expect(dialog.getByRole('button', { name: /^任务工作台/ })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(dialog.getByRole('button', { name: /^资源库/ })).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await expect(search).toBeFocused();
  await search.fill('代理');
  await dialog.screenshot({ path: info.outputPath('chrome-jump.png') });
  await search.press('Enter');
  const proxy = page.getByLabel('服务代理', { exact: true });
  await proxy.fill('http://localhost:8008');
  await page.keyboard.press('Control+k');
  await search.fill('发布频道');
  await search.press('Enter');
  const draft = page.getByRole('dialog', { name: '保存当前修改？' });
  await expect(draft).toBeVisible();
  await draft.getByRole('button', { name: '取消', exact: true }).click();
  await expect(proxy).toHaveValue('http://localhost:8008');
});

test('账号菜单和收起侧栏直达积分，余额刷新同步并保留真实零值', async ({ page }, info) => {
  await open(page, '服务连接');
  const menuTrigger = page.getByRole('button', { name: '账号菜单' });
  const dock = page.locator('.sidebar-account');
  const points = dock.locator('.sidebar-yt-points-num');
  await expect(points).toHaveText('42.125');
  await menuTrigger.click();
  const menu = page.getByRole('menu', { name: '账号操作' });
  await expect(menu.getByRole('menuitem')).toHaveText([
    '账号与授权',
    '积分中心',
    '应用设置',
    '退出登录',
  ]);
  await menu.screenshot({ path: info.outputPath('chrome-menu.png') });
  await menu.getByRole('menuitem', { name: '积分中心' }).click();
  await expect(page.getByRole('heading', { name: '积分中心', exact: true })).toBeVisible();
  await page.evaluate(() => {
    const account = window.__publisherTest!.youtubeAccount;
    if (account?.access === 'active') account.points = '0.00';
  });
  await page.getByRole('button', { name: '刷新积分' }).click();
  await expect(points).toHaveText('0');
  await page.evaluate(() => {
    const account = window.__publisherTest!.youtubeAccount;
    if (account?.access === 'active') account.balance_error = '积分暂不可用';
  });
  await page.getByRole('button', { name: '刷新积分' }).click();
  await expect(points).toHaveCount(0);
  await menuTrigger.click();
  await menu.getByRole('menuitem', { name: '应用设置' }).click();
  await page.getByRole('button', { name: '收起导航', exact: true }).click();
  const wallet = dock.getByRole('button', { name: '积分中心', exact: true });
  await expect(wallet).toBeInViewport({ ratio: 1 });
  await wallet.click();
  await expect(wallet).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: '积分中心', exact: true })).toBeVisible();
});

test('长邮箱、授权日期、精确积分和未读角标在窄窗保持可操作', async ({ page }, info) => {
  const email = 'creator.with.a.very.long.email.address@example.test';
  await installBridge(
    page,
    true,
    (snapshot) => {
      snapshot.account.workspace_provider = 'youtube';
      snapshot.account.account = { id: 'member-1', email };
      snapshot.account.access = {
        state: 'active',
        canStart: true,
        operatorExempt: false,
        expiresAt: '2031-01-01T00:00:00Z',
      };
      snapshot.workspace_features = [];
    },
    {
      youtubeAccount: {
        access: 'active',
        email,
        member_id: 'member-1',
        registered: true,
        card_id: 'card-1',
        card_state: 'active',
        activated_at: '2026-12-09T00:00:00Z',
        expires_at: '2031-01-01T00:00:00Z',
        points: '98765432109876543.1250',
        sessions: [],
        created_at: '2026-12-07T00:00:00Z',
      },
    },
  );
  await page.goto('/');
  const dock = page.locator('.sidebar-account');
  const balance = dock.locator('.sidebar-yt-points-num');
  await expect(balance).toHaveText('98,765,432,109,876,543.125');
  await expect(dock.locator('.sidebar-access-until')).toContainText('2031');
  await expect(dock.locator('.account-email')).toHaveText(email);
  const bell = page.getByRole('button', { name: '消息提醒，1 条未读' });
  await expect(bell).toBeVisible();
  await page.locator('.workspace-bar').screenshot({ path: info.outputPath('chrome-unread.png') });
  await page.setViewportSize({ width: 608, height: 560 });
  await page.getByRole('button', { name: '展开导航', exact: true }).click();
  await expect(balance).toBeVisible();
  for (const el of [dock, page.locator('.workspace-bar'), dock.locator('.sidebar-wallet')]) {
    expect(await el.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  }
  await dock.getByRole('button', { name: '积分中心' }).hover();
  await expect(page.getByRole('tooltip')).toContainText('98,765,432,109,876,543.125');
  await bell.click();
  const panel = page.getByRole('region', { name: '消息提醒' });
  await expect(panel).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: info.outputPath('chrome-expanded-narrow.png') });
  await page.keyboard.press('Escape');
  await expect(bell).toBeFocused();
  await page.getByRole('button', { name: '账号菜单' }).click();
  const menu = page.getByRole('menu', { name: '账号操作' });
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(menu).toContainText(email);
});

test('修改密码在短窗内就地提示，明文切换、关闭和重开均保留正确焦点', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 560 });
  await open(page, '账号与授权');
  const trigger = page.getByRole('button', { name: '修改密码', exact: true });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: '修改密码' });
  const current = dialog.getByLabel(/^当前密码/);
  const next = dialog.getByLabel(/^新密码/);
  await expect(next).toHaveAccessibleDescription(/至少.*8.*字符/);
  await dialog.getByRole('button', { name: '保存密码' }).click();
  await expect(current).toBeFocused();
  await expect(current).toHaveAccessibleDescription('请输入当前密码。');
  await current.fill('test-only');
  await dialog.getByRole('button', { name: '显示当前密码' }).click();
  await expect(current).toHaveAttribute('type', 'text');
  await next.fill('abc');
  await dialog.getByRole('button', { name: '保存密码' }).click();
  await expect(next).toBeFocused();
  await expect(next).toHaveAttribute('aria-invalid', 'true');
  await expect(dialog.getByRole('alert')).toContainText('新密码至少需要 8 个字符');
  await expect(dialog.getByRole('button', { name: '保存密码' })).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(current).toHaveAttribute('type', 'password');
  await expect(current).toHaveValue('');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await dialog.getByRole('button', { name: '取消' }).click();
  await expect(trigger).toBeFocused();
});

test.describe('片源网络诊断', () => {
  for (const theme of ['soft', 'dark', 'contrast'] as const) {
    test('只读检查、按需联网、区分连通与片源权限 ' + theme, async ({ page }, info) => {
      await page.emulateMedia({
        colorScheme: theme === 'dark' ? 'dark' : 'light',
        reducedMotion: 'reduce',
      });
      await page.addInitScript(
        (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
        theme === 'contrast' ? 'contrast' : 'soft',
      );
      await open(page, '服务连接');
      await page.evaluate(() => {
        const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
        const invoke = Reflect.get(bridge, 'invoke');
        const mock = window.__publisherTest!;
        const calls: boolean[] = [];
        Reflect.set(window, '__networkChecks', calls);
        Reflect.set(
          bridge,
          'invoke',
          async (command: string, args?: { sessionScope?: string; probe?: boolean }) => {
            if (command !== 'publisher_source_network') return invoke(command, args);
            if (
              !args?.sessionScope ||
              args.sessionScope !== mock.snapshot.account.session_scope ||
              typeof args.probe !== 'boolean' ||
              Object.keys(args).length !== 2
            )
              throw Error('scope');
            calls.push(args.probe);
            const context = {
              downloader_version: '2026.12.12',
              network_hint: '沿用系统网络，检测到系统代理配置。',
              latest: {
                stage: 'preflight',
                at: 1797676011,
                elapsed_ms: 13958,
                reason: 'bot_challenge',
              },
            };
            if (!args.probe) return { context, checks: null };
            const idx = calls.filter(Boolean).length;
            const identity = {
              ip: '2001:db8:11:2222:3333:4444:5555:6666',
              country: 'US',
              org: 'AS123 Test Carrier International',
            };
            const youtube = { route: 'system', status: 'ok', elapsed_ms: 270, identity: null };
            const egress = { route: 'system', status: 'ok', elapsed_ms: 358, identity };
            if (idx === 2) identity.ip = '192.0.2.1';
            if (idx === 3)
              return {
                context,
                checks: {
                  youtube: { ...youtube, route: 'direct' },
                  egress: { ...egress, status: 'timeout', identity: null },
                },
              };
            if (idx === 4) throw Error('private-proxy.invalid');
            if (idx === 5)
              await new Promise<void>((resolve) =>
                Reflect.set(window, '__resolveNetwork', resolve),
              );
            return { context, checks: { youtube, egress } };
          },
        );
      });
      await page
        .getByRole('navigation', { name: '主导航' })
        .getByRole('button', { name: '应用设置', exact: true })
        .click();
      const button = page.getByRole('button', { name: '网络诊断', exact: true });
      await expect(button).toBeVisible();
      const input = page.getByLabel('服务代理', { exact: true });
      await input.fill('http://127.0.0.1:8000');
      await expect(button).toBeDisabled();
      await page.getByRole('button', { name: '放弃修改', exact: true }).click();
      await button.click();
      const dialog = page.getByRole('dialog', { name: '片源网络诊断' });
      await expect(dialog).toContainText('2026.12.12');
      await expect(dialog).toContainText('要求人机验证');
      await expect(dialog).toContainText('13.96 秒');
      const calls = () => page.evaluate(() => Reflect.get(window, '__networkChecks'));
      expect(await calls()).toEqual([false]);
      await dialog.getByRole('button', { name: '开始检测' }).click();
      await expect(dialog).toContainText('2001:db8:11:2222:3333:4444:5555:6666');
      await expect(dialog).toContainText('AS123 Test Carrier International');
      await expect(dialog).toContainText('不代表视频可以播放');
      await expect(dialog).toContainText('要求人机验证');
      expect(await calls()).toEqual([false, true]);
      for (const [width, height] of [
        [2560, 1392],
        [1280, 900],
        [760, 560],
      ]) {
        await page.setViewportSize({ width, height });
        expect(
          await dialog.evaluate(
            (d) =>
              d.scrollWidth <= d.clientWidth && d.getBoundingClientRect().bottom <= innerHeight,
          ),
        ).toBeTruthy();
        await page.screenshot({ path: info.outputPath('network-' + theme + '-' + width + '.png') });
      }
      await dialog.getByText('浏览器同片对照', { exact: true }).click();
      await chooseOption(
        dialog.getByRole('button', { name: '未登录窗口', exact: true }),
        'challenge',
      );
      await chooseOption(dialog.getByRole('button', { name: '已登录窗口', exact: true }), 'play');
      await expect(dialog).toContainText('只有登录窗口能播，登录状态可能影响播放');
      await chooseOption(
        dialog.getByRole('button', { name: '已登录窗口', exact: true }),
        'challenge',
      );
      await expect(dialog).toContainText('两个窗口均要求验证');
      await chooseOption(dialog.getByRole('button', { name: '未登录窗口', exact: true }), 'play');
      await chooseOption(dialog.getByRole('button', { name: '已登录窗口', exact: true }), 'play');
      await expect(dialog).toContainText('两次均可播放');
      await page.screenshot({ path: info.outputPath('compare-' + theme + '-760.png') });
      expect(await calls()).toEqual([false, true]);
      await dialog.getByRole('button', { name: '重新检测' }).click();
      await expect(dialog).toContainText('与上次检测不同');
      await dialog.getByRole('button', { name: '重新检测' }).click();
      await expect(dialog).toContainText('连接超时');
      await expect(dialog).not.toContainText('AS123');
      await expect(dialog).toContainText('路径不同');
      await dialog.getByRole('button', { name: '重新检测' }).click();
      await expect(dialog.getByRole('alert')).toBeVisible();
      await expect(dialog).not.toContainText('private-proxy.invalid');
      await dialog.getByRole('button', { name: '重新检测' }).click();
      await expect.poll(calls).toEqual([false, true, true, true, true, true]);
      await page.keyboard.press('Escape');
      await expect(button).toBeFocused();
      await button.click();
      await page.evaluate(() => Reflect.get(window, '__resolveNetwork')());
      await expect(dialog).toContainText('2026.12.12');
      await expect(dialog).not.toContainText('AS123');
      await expect(dialog).not.toContainText('两次均可播放');
    });
  }
});
