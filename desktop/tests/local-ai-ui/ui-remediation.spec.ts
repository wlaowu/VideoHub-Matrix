import { test, expect } from '@playwright/test';

const connected = {
  connected: true,
  plan_enabled: true,
  account_label: '合成验收账号',
  connection_id: 'synthetic',
  busy: false,
  auth_pending: false,
  billing_mode: 'chatgpt_plan',
  paid_api_fallback: false,
  image_generation: false,
  csrf: 'synthetic',
  base_url: 'http://127.0.0.1:18765/v1',
  last_result: null,
};

test('status read loading failure and confirmed disconnection are distinct and retryable', async ({
  page,
}) => {
  let release: (() => void) | undefined;
  await page.route('**/local/status', async (route) => {
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    await route.fulfill({
      status: 503,
      json: { error: { code: 'unavailable', message: '本机状态暂时无法读取，请重试。' } },
    });
  });
  await page.route('**/local/models', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/');
  await expect(page.locator('#connection-heading')).toHaveText('正在读取本机状态…');
  await expect.poll(() => Boolean(release)).toBe(true);
  release?.();
  await expect(page.locator('#connection-heading')).toHaveText('本机状态暂不可用');
  await expect(page.locator('.local-connection .local-badge')).toContainText('状态读取失败');
  await expect(page.locator('.local-connection .local-badge')).not.toContainText('等待授权');
  await page.route('**/local/status', (route) =>
    route.fulfill({
      json: {
        ...connected,
        connected: false,
        plan_enabled: false,
        account_label: '',
        connection_id: '',
      },
    }),
  );
  await page.getByRole('button', { name: '刷新状态', exact: true }).click();
  await expect(page.locator('#connection-heading')).toHaveText('尚未连接 ChatGPT');
  await expect(page.locator('.local-connection .local-badge')).toContainText('等待授权');
});

test('failed startup bootstrap ends loading and keeps status recovery explicit', async ({
  page,
}) => {
  await page.route('**/local/bootstrap', (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: 'unavailable', message: '本机连接暂未就绪，请刷新状态。' } },
    }),
  );
  await page.route('**/local/status', (route) => route.fulfill({ json: connected }));
  await page.route('**/local/models', (route) => route.fulfill({ json: { data: [] } }));
  await page.goto('/#launch=synthetic');
  await expect(page.locator('#connection-heading')).toHaveText('本机状态暂不可用');
  await expect(page.getByRole('status')).toContainText('本机连接暂未就绪');
  await expect(page.locator('.local-connection .local-badge')).toContainText('状态读取失败');
  await page.getByRole('button', { name: '刷新状态', exact: true }).click();
  await expect(page.locator('#connection-heading')).toHaveText('合成验收账号');
});

test('confirmation locks page scrolling and restores position focus and keyboard escape', async ({
  page,
}, info) => {
  await page.route('**/local/status', (route) => route.fulfill({ json: connected }));
  await page.route('**/local/models', (route) => route.fulfill({ json: { data: [] } }));
  await page.route('**/local/bootstrap', (route) => route.fulfill({ json: { csrf: 'synthetic' } }));
  await page.setViewportSize({ width: 760, height: 560 });
  await page.goto('/#launch=synthetic');
  const entry = page.getByRole('button', { name: '断开授权', exact: true });
  await entry.scrollIntoViewIfNeeded();
  const before = await page.evaluate(() => ({
    scroll: scrollY,
    overflow: document.documentElement.style.overflow,
    padding: document.documentElement.style.paddingRight,
  }));
  await entry.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  if (!box) throw new Error('Missing dialog');
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(before.scroll);
  await expect(page.locator('html')).toHaveCSS('overflow', 'hidden');
  await page.keyboard.press('Tab');
  expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
  await page.screenshot({ path: info.outputPath('locked-modal.png') });
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(entry).toBeFocused();
  expect(
    await page.evaluate(() => ({
      scroll: scrollY,
      overflow: document.documentElement.style.overflow,
      padding: document.documentElement.style.paddingRight,
    })),
  ).toEqual(before);
});
