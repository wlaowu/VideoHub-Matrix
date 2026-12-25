import { expect, test } from '@playwright/test';
import { openChannelPolicy, policyChannel } from './channel-policy-fixture';

test('发布频道保留唯一身份和策略，退役频道形象及文案模板入口', async ({ page }) => {
  await openChannelPolicy(page);
  const identity = page.getByRole('region', { name: '唯一发布频道' });
  await expect(identity.getByRole('heading', { name: policyChannel.name })).toBeVisible();
  await expect(page.getByRole('heading', { name: '发布策略' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '自动选片规则' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '发布频道分区' })).toHaveCount(0);
  for (const name of ['频道形象', '发布文案', '状态同步']) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
  }
  await expect(page.getByLabel('频道名称（1 至 80 字）')).toHaveCount(0);
});

test('历史落盘 running 不阻塞频道设置，真实在途生成仍可安全停止', async ({ page }) => {
  await openChannelPolicy(page);
  await page.evaluate(() => {
    const test = window.__publisherTest!;
    test.brandingLive = false;
    const settings = test.snapshot.settings!;
    settings.channel_branding = {
      id: 'historical',
      name: '旧频道',
      style: '',
      output_dir: '',
      requests: {},
      state: 'running',
      asset: 'avatar',
      active_asset: 'avatar',
      started_at: 1,
      message: '',
      avatar_path: '',
      banner_path: '',
      banner_needs_refresh: false,
    };
  });
  await expect(page.getByLabel('内容剧场', { exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: '停止频道生成' })).toHaveCount(0);
  await page.evaluate(() => {
    window.__publisherTest!.brandingLive = true;
  });
  const stop = page.getByRole('button', { name: '停止频道生成' });
  await expect(stop).toBeEnabled();
  await expect(page.getByLabel('内容剧场', { exact: true })).toBeDisabled();
  await stop.click();
  await expect(page.getByLabel('内容剧场', { exact: true })).toBeEnabled();
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter((call) => call.command === 'cancel_branding'),
    ),
  ).toHaveLength(1);
});

test('授权等待时普通创建频道不会发送取消参数', async ({ page }) => {
  const attempt = '1'.repeat(32);
  await openChannelPolicy(page, false);
  await page.evaluate((attempt) => {
    window.__publisherTest!.snapshot.google_authorization = {
      waiting: true,
      phase: 'waiting',
      attempt_id: attempt,
      expires_at: 4_102_444_800,
      result: null,
      failure: null,
    };
  }, attempt);
  await expect(page.getByText('等待 Google 官方授权', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '创建频道', exact: true }).click();
  await expect(page.getByText('等待 Google 官方授权', { exact: true })).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter(({ command }) =>
        ['open_youtube', 'cancel_google'].includes(command),
      ),
    ),
  ).toEqual([{ command: 'open_youtube', args: { id: null } }]);
});
