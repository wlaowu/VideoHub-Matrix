import { chooseOption, expectChoice } from '../controls';
import { test, expect, type Page } from '@playwright/test';

function snapshot(connection = 'synthetic-account') {
  return {
    connected: true,
    plan_enabled: true,
    account_label: '本机验证账号',
    connection_id: connection,
    busy: false,
    auth_pending: false,
    billing_mode: 'chatgpt_plan',
    paid_api_fallback: false,
    image_generation: false,
    csrf: 'synthetic-csrf',
    base_url: 'http://127.0.0.1:18765/v1',
    last_result: null,
  };
}
async function setup(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.route('**/local/status', (route) => route.fulfill({ json: snapshot() }));
  await page.route('**/local/models', (route) =>
    route.fulfill({
      json: {
        data: [
          { id: 'model-large', display_name: '大模型' },
          { id: 'model-mini', display_name: '小模型' },
        ],
      },
    }),
  );
  return errors;
}
test('本机 AI 的中英标题和接口地址使用离线字形', async ({ page }) => {
  await setup(page);
  await page.goto('/');
  await expect(page.locator('.local-code')).toContainText('127.0.0.1');
  await page.evaluate(() => document.fonts.ready);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable');
  await cdp.send('CSS.enable');
  const { root } = await cdp.send('DOM.getDocument');
  for (const selector of ['.local-header h1', '.local-code']) {
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    expect(
      fonts.some(
        (face) =>
          face.isCustomFont && face.postScriptName === 'FiraCode-SemiBold' && face.glyphCount > 0,
      ),
    ).toBe(true);
    if (selector === '.local-header h1') {
      expect(
        fonts.some((face) => face.familyName.includes('Noto Sans SC') && face.glyphCount > 0),
      ).toBe(true);
    }
  }
  await cdp.detach();
});

test('local AI uses the shared static logo and canonical SVG favicon', async ({ page }, info) => {
  await setup(page);
  await page.goto('/');
  const mark = page.locator('.local-header .brand-loading-mark');
  await expect(mark).toBeVisible();
  await expect(mark).toHaveAttribute('data-active', 'false');
  const dimensions = await mark.locator('img').evaluate(async (image) => {
    if (!(image instanceof HTMLImageElement)) throw Error('Brand image is required');
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  });
  expect(dimensions).toEqual([256, 256]);
  for (const pane of await mark.locator('.brand-loading-tile').all()) {
    await expect(pane).not.toHaveAttribute('style');
    await expect(pane).toHaveCSS('animation-name', 'none');
  }
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute('type', 'image/svg+xml');
  for (const theme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 760, height: 800 });
    await expect(mark).toBeInViewport();
    await page.screenshot({ path: info.outputPath(`local-brand-${theme}.png`) });
  }
});

test('one-use bootstrap, polling keeps drafts and generation failure can be retried explicitly', async ({
  page,
}) => {
  const errors = await setup(page);
  let bootstraps = 0;
  let generations = 0;
  let release: (() => void) | undefined;
  await page.route('**/local/bootstrap', (route) => {
    bootstraps++;
    expect(route.request().postDataJSON()).toEqual({ ticket: 'synthetic-launch' });
    return route.fulfill({ json: { csrf: 'synthetic-csrf' } });
  });
  await page.route('**/local/generate', async (route) => {
    generations++;
    expect(route.request().headers()['x-local-csrf']).toBe('synthetic-csrf');
    expect(route.request().postDataJSON()).toEqual({ model: 'model-large', input: '保留我的草稿' });
    if (generations === 1) {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await route.fulfill({
        status: 502,
        json: {
          error: {
            code: 'stream_interrupted',
            message: '连接结束但没有收到完成确认；不会自动重试扣用量。',
          },
        },
      });
    } else
      await route.fulfill({
        json: {
          id: 'synthetic-response',
          output: [{ content: [{ type: 'output_text', text: '合成完成结果' }] }],
          usage: null,
        },
      });
  });
  await page.goto('/#launch=synthetic-launch');
  await expectChoice(page.getByLabel('可用模型'), 'model-mini');
  expect(bootstraps).toBe(1);
  expect(new URL(page.url()).hash).toBe('');
  await chooseOption(page.getByLabel('可用模型'), 'model-large');
  await page.getByLabel('输入内容').fill('保留我的草稿');
  await page.getByRole('button', { name: '刷新状态' }).click();
  await expect(page.getByLabel('输入内容')).toHaveValue('保留我的草稿');
  await expectChoice(page.getByLabel('可用模型'), 'model-large');
  await page.getByRole('button', { name: '生成文字', exact: true }).click();
  await expect(page.getByRole('button', { name: '断开授权' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '正在生成…' })).toBeDisabled();
  await expect.poll(() => !!release).toBe(true);
  release?.();
  await expect(page.getByLabel('生成结果')).toContainText('没有收到完成确认');
  await expect(page.getByLabel('输入内容')).toHaveValue('保留我的草稿');
  expect(generations).toBe(1);
  await page.getByRole('button', { name: '生成文字', exact: true }).click();
  await expect(page.getByLabel('生成结果')).toHaveText('合成完成结果');
  await expect(page.getByText('已收到完成确认 · 未知 tokens · ChatGPT 套餐通道')).toBeVisible();
  expect(generations).toBe(2);
  expect(errors).toEqual([]);
});
test('disconnect and key confirmations preserve failure, keyboard focus and uncertain revocation', async ({
  page,
}) => {
  const errors = await setup(page);
  let disconnects = 0;
  let rotations = 0;
  await page.route('**/local/disconnect', (route) => {
    disconnects++;
    return route.fulfill(
      disconnects === 1
        ? {
            status: 500,
            json: {
              error: { code: 'secure_storage_failed', message: '安全存储写入失败，请重试。' },
            },
          }
        : { json: { remote_revocation_confirmed: false } },
    );
  });
  await page.route('**/local/rotate-key', (route) => {
    rotations++;
    return route.fulfill({ json: { rotated: true } });
  });
  await page.goto('/');
  const button = page.getByRole('button', { name: '断开授权' });
  await expect(button).toBeEnabled();
  await button.click();
  const dialog = page.getByRole('dialog');
  const cancel = dialog.getByRole('button', { name: '取消' });
  const confirm = dialog.getByRole('button', { name: '确认', exact: true });
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(confirm).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(button).toBeFocused();
  expect(disconnects).toBe(0);
  await button.click();
  await confirm.click();
  await expect(dialog.getByRole('alert')).toContainText('安全存储写入失败');
  await expect(dialog).toBeVisible();
  await confirm.click();
  await expect(dialog).not.toBeVisible();
  await expect(page.getByRole('status')).toContainText('远端撤销未确认');
  await page.getByRole('button', { name: '重置本机 Key' }).click();
  await expect(dialog).toContainText('旧的本机接口 Key 将立即失效');
  await dialog.getByRole('button', { name: '确认', exact: true }).click();
  expect(rotations).toBe(1);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 760, height: 560 });
  await page.evaluate(() => {
    document.documentElement.style.zoom = '1.25';
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true,
  );
  await page.getByLabel('输入内容').fill('长中文草稿'.repeat(80));
  await page.screenshot({ path: 'artifacts/local-ai/control-dark-narrow.png', fullPage: true });
  expect(errors).toEqual([]);
});
test('late model response cannot replace a newly selected account and failed status disables actions', async ({
  page,
}) => {
  const errors = await setup(page);
  let identity = 'old';
  let offline = false;
  let release: (() => void) | undefined;
  let modelReads = 0;
  await page.route('**/local/status', (route) =>
    route.fulfill(
      offline
        ? {
            status: 401,
            json: {
              error: { code: 'control_page_locked', message: '请通过本机启动入口打开控制页。' },
            },
          }
        : { json: snapshot(identity) },
    ),
  );
  await page.route('**/local/models', async (route) => {
    const old = modelReads++ === 0;
    if (old)
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    await route.fulfill({
      json: {
        data: [{ id: old ? 'old-model' : 'new-model', display_name: old ? '旧模型' : '新模型' }],
      },
    });
  });
  await page.goto('/');
  await expect.poll(() => !!release).toBe(true);
  identity = 'new';
  await page.getByRole('button', { name: '刷新状态' }).click();
  await expectChoice(page.getByLabel('可用模型'), 'new-model');
  release?.();
  await expectChoice(page.getByLabel('可用模型'), 'new-model');
  await page.getByLabel('输入内容').fill('离线也保留');
  offline = true;
  await page.getByRole('button', { name: '刷新状态' }).click();
  await expect(page.getByRole('button', { name: '生成文字', exact: true })).toBeDisabled();
  await expect(page.getByRole('status')).toContainText('启动入口');
  await expect(page.getByLabel('输入内容')).toHaveValue('离线也保留');
  expect(errors).toEqual([]);
});
