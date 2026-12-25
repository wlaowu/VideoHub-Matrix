import { test, expect, type Page } from '@playwright/test';
import type { ServiceSettings } from '../../contracts/publisher';
import { serviceSettingsSchema } from '../../contracts/publisher';
import { installBridge } from './bridge';

type Account = ServiceSettings['google_accounts'][number];
function isMutation(call: { command: string; args: unknown }) {
  if (call.command === 'publisher_snapshot') return false;
  return call.command !== 'publisher_update' || JSON.stringify(call.args) !== '{"action":"status"}';
}

test('history observer accepts updater status reads while retaining all updater operations', () => {
  const reads = [
    { command: 'publisher_snapshot', args: {} },
    { command: 'publisher_update', args: { action: 'status' } },
  ];
  expect(reads.filter(isMutation)).toEqual([]);
  const actions = ['check', 'automatic', 'download', 'cancel', 'install', 'import_development'];
  const operations = actions.map((action) => ({ command: 'publisher_update', args: { action } }));
  expect(operations.filter(isMutation)).toEqual(operations);
});
const image = (id: string) => `https://yt3.googleusercontent.com/${id}=s88-c-k-c0x00ffffff-no-rj`;
const svg =
  '<svg xmlns="http://www.w3.org/2000/svg" width="88" height="88"><rect width="88" height="88" fill="#3659d9"/><circle cx="44" cy="44" r="20" fill="#fff"/></svg>';
function account(id: string, name: string, channelId = `UC-${id}`): Account {
  return {
    id,
    label: name,
    state: 'connected',
    updated_at: 1,
    channels: [
      {
        id: channelId,
        name: `${name}频道`,
        account_id: id,
        account_label: name,
        thumbnail_url: image(id),
      },
    ],
  };
}
async function open(
  page: Page,
  accounts: Account[],
  selected?: { account: string; channel: string },
) {
  await installBridge(page, true, (snapshot) => {
    if (!snapshot.settings) throw new Error('Missing settings');
    snapshot.settings.google_accounts = accounts;
    snapshot.settings.channels = accounts
      .filter((item) => item.state === 'connected')
      .flatMap((item) => item.channels);
    snapshot.settings.selected_google_account = selected?.account ?? accounts[0]?.id ?? '';
    snapshot.settings.selected_channel = selected?.channel ?? accounts[0]?.channels[0]?.id ?? '';
  });
  await page.goto('/');
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
}

for (const count of [0, 1, 50]) {
  test(`${count} saved accounts keep the bound identity and every historical record reachable`, async ({
    page,
  }) => {
    const accounts = Array.from({ length: count }, (_, index) => ({
      ...account(String(index), `发布账号${index + 1}`),
      state: index === 0 ? ('connected' as const) : ('disconnected' as const),
    }));
    await page.route('https://yt3.googleusercontent.com/**', (route) => route.abort());
    await open(page, accounts);
    await expect(page.getByRole('navigation', { name: '发布账号分页' })).toHaveCount(0);
    const bound = page.locator('.channel-identity-card');
    if (!count) {
      await expect(bound.getByRole('button', { name: '绑定 Google 发布账号' })).toBeEnabled();
      await expect(bound.locator('.channel-history')).toHaveCount(0);
      return;
    }
    await expect(bound.getByRole('heading', { name: '发布账号1频道', exact: true })).toBeVisible();
    await expect(bound.getByText('已连接 · 唯一发布频道', { exact: true })).toBeVisible();
    if (count === 1) {
      await expect(bound.locator('.channel-history')).toHaveCount(0);
      return;
    }
    const before = await page.evaluate(() => window.__publisherTest?.calls.length ?? 0);
    const history = bound.locator('.channel-history');
    await expect(history.locator('.channel-history-row').last()).toBeHidden();
    await history.locator('summary').click();
    await expect(history.locator('.channel-history-row > span')).toHaveText(
      accounts.slice(1).map((entry) => entry.label),
    );
    const last = history.locator('.channel-history-row').last();
    await last.scrollIntoViewIfNeeded();
    await expect(last.getByRole('button', { name: '彻底移除记录' })).toBeInViewport();
    const calls = await page.evaluate(
      (offset) => window.__publisherTest?.calls.slice(offset) ?? [],
      before,
    );
    expect(calls.filter(isMutation)).toEqual([]);
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`single identity avatar and account actions stay legible in ${theme}`, async ({
    page,
  }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    const headers: Record<string, string>[] = [];
    await page.route('https://yt3.googleusercontent.com/**', async (route) => {
      headers.push(await route.request().allHeaders());
      await route.fulfill({
        contentType: 'image/svg+xml',
        headers: { 'access-control-allow-origin': '*' },
        body: svg,
      });
    });
    await open(page, [account('one', '自然影像')]);
    const card = page.locator('.channel-identity-card');
    const avatar = card.getByAltText('自然影像频道的频道头像');
    await expect(avatar).toHaveAttribute('crossorigin', 'anonymous');
    await expect(avatar).toHaveAttribute('referrerpolicy', 'no-referrer');
    await expect
      .poll(() => avatar.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBe(88);
    expect(headers).toHaveLength(1);
    expect(headers[0]).not.toHaveProperty('cookie');
    expect(headers[0]).not.toHaveProperty('referer');
    await expect(card).toContainText('Google · 自然影像');
    await expect(card).toContainText('UC-one');
    for (const width of [1280, 760]) {
      await page.setViewportSize({ width, height: width === 760 ? 560 : 900 });
      const menu = card.getByRole('button', { name: '管理账号：自然影像', exact: true });
      await menu.click();
      await expect(card.getByRole('button', { name: '修改账号备注' })).toBeFocused();
      await expect(card.getByRole('button', { name: '移除绑定并换绑' })).toBeInViewport();
      await page.screenshot({ path: info.outputPath(`channels-${theme}-${width}.png`) });
      await page.keyboard.press('Escape');
      await expect(menu).toBeFocused();
    }
  });
}

test('image failure keeps a placeholder, a manual refresh retries, and a changed source recovers', async ({
  page,
}) => {
  let requests = 0;
  await page.route('https://yt3.googleusercontent.com/**', (route) => {
    requests++;
    return route.fulfill({
      status: requests === 1 ? 503 : 200,
      contentType: 'image/svg+xml',
      headers: { 'access-control-allow-origin': '*' },
      body: requests === 1 ? '' : svg,
    });
  });
  await open(page, [account('one', '频道图片')]);
  const avatar = page.locator('.account-avatar');
  await expect(avatar.locator('img')).toHaveCount(0);
  await expect(avatar).toHaveText('频');
  expect(requests).toBe(1);
  await page.evaluate(() => {
    const settings = window.__publisherTest?.snapshot.settings;
    if (!settings) throw new Error('Missing settings');
    settings.google_accounts[0].updated_at = 2;
  });
  await page.getByRole('button', { name: '刷新频道', exact: true }).click();
  await expect(avatar.locator('img')).toHaveAttribute('src', image('one'));
  await expect
    .poll(() =>
      avatar
        .locator('img')
        .evaluate((node) => node instanceof HTMLImageElement && node.naturalWidth > 0),
    )
    .toBe(true);
  await page.evaluate((url) => {
    const settings = window.__publisherTest?.snapshot.settings;
    if (!settings) throw new Error('Missing settings');
    settings.google_accounts[0].channels[0].thumbnail_url = url;
    settings.channels[0].thumbnail_url = url;
  }, image('replacement'));
  await page.getByRole('button', { name: '刷新频道', exact: true }).click();
  await expect(avatar.locator('img')).toHaveAttribute('src', image('replacement'));
  await expect(avatar).toHaveCSS('width', '52px');
  await expect(avatar).toHaveCSS('height', '52px');
});

test('channel thumbnail contract accepts legacy and approved images but rejects unsafe origins', () => {
  const schema = serviceSettingsSchema.shape.channels.element;
  const legacy = { id: 'UC-one', name: '频道', account_id: 'one', account_label: '备注' };
  expect(schema.safeParse(legacy).success).toBe(true);
  expect(schema.safeParse({ ...legacy, thumbnail_url: image('one') }).success).toBe(true);
  for (const thumbnail_url of [
    'http://yt3.googleusercontent.com/image',
    'https://unknown.invalid/image',
    'https://user:secret@yt3.ggpht.com/image',
    'javascript:alert(1)',
  ])
    expect(schema.safeParse({ ...legacy, thumbnail_url }).success).toBe(false);
});
