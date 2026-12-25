import { chooseOption, expectChoice } from '../controls';
import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';

test('historical subscription mode remains explicit and never silently switches to API', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    if (snapshot.settings) snapshot.settings.text_provider = 'local';
  });
  await page.goto('/');
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  const provider = page.getByLabel('接入方式');
  await expectChoice(provider, 'local');
  await expect(page.getByLabel('AI 服务地址', { exact: true })).toBeHidden();
  await expect(
    page.getByText('原有订阅直连仅支持文字，不支持图片生成。', { exact: false }),
  ).toBeVisible();
  await page.getByRole('button', { name: '连接／查看 ChatGPT 订阅授权', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('不能在不同软件账号间共用');
  await page.getByLabel('文字模型', { exact: true }).fill('historical-writer');
  await page.getByRole('button', { name: '保存 AI 配置', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('避免共用');
  await expectChoice(provider, 'local');
  await chooseOption(provider, 'api');
  await expect(page.getByLabel('AI 服务地址', { exact: true })).toBeVisible();
  await expect(page.getByLabel('访问密钥', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '保存 AI 配置', exact: true }).click();
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  await expectChoice(provider, 'api');
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest?.calls.filter((c) =>
          ['run_job', 'generate_branding'].includes(c.command),
        ).length,
    ),
  ).toBe(0);
});

test('historical reconnect explains the route change, retains local on failure and switches only after success', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    if (snapshot.settings) snapshot.settings.text_provider = 'local';
  });
  await page.goto('/');
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  await expect(page.getByText('历史订阅文字直连已停用', { exact: false })).toBeVisible();
  const opener = page.getByRole('button', { name: '为当前账号重新连接 AI 服务', exact: true });
  await opener.click();
  const dialog = page.getByRole('dialog', { name: '转换历史订阅配置' });
  await expect(dialog).toContainText('后续主动生成将使用新服务额度');
  const configuration = page.getByLabel('管理台配置', { exact: true });
  await configuration.fill('{"api_key":"synthetic-only"}');
  await page.getByRole('button', { name: '连接当前账号服务并切换', exact: true }).click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expectChoice(page.getByLabel('接入方式'), 'local');
  await configuration.fill(
    '{"base_url":"https://accepted.example.test/v1","api_key":"synthetic-only"}',
  );
  await page.getByRole('button', { name: '连接当前账号服务并切换', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expectChoice(page.getByLabel('接入方式'), 'api');
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((call) =>
        ['run_job', 'generate_branding', 'open_local_ai'].includes(call.command),
      ),
    ),
  ).toEqual([]);
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  await expectChoice(page.getByLabel('接入方式'), 'api');
});

test('service failure preserves key and draft, polling preserves focus, committed settings reopen', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  const model = page.getByLabel('文字模型', { exact: true });
  const key = page.getByLabel('访问密钥', { exact: true });
  await model.fill('failure');
  await key.fill('synthetic-only-key');
  await page.getByRole('button', { name: '保存 AI 配置', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('所选模型不可用，请检查配置。');
  await expect(key).toHaveValue('synthetic-only-key');
  await expect(model).toHaveValue('failure');
  await expect(page.getByRole('alert')).toBeFocused();
  await model.fill('selected-text');
  await page.waitForTimeout(2300);
  await expect(model).toBeFocused();
  await expect(model).toHaveValue('selected-text');
  await page.getByRole('button', { name: '保存 AI 配置', exact: true }).click();
  await expect(key).toHaveValue('');
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  await expect(model).toHaveValue('selected-text');
  await expect(page.getByText('尚无实际生成记录', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: '清除 AI 密钥', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '清除 AI 密钥', exact: true })).toBeFocused();
  await page.getByRole('button', { name: '清除 AI 密钥', exact: true }).click();
  await page.getByRole('button', { name: '清除密钥', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '清除 AI 密钥', exact: true })).toBeDisabled();
});

test('pasted credentials clear before import; failed dialog retries and success selects models', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  const opener = page.getByRole('button', { name: '粘贴管理台配置并连接' });
  await opener.click();
  const dialog = page.getByRole('dialog');
  const configuration = page.getByLabel('管理台配置', { exact: true });
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.delayAiImport = true;
  });
  await configuration.fill('{"api_key":"synthetic-import-key"}');
  await page.getByRole('button', { name: '连接并读取模型', exact: true }).click();
  await expect(configuration).toHaveValue('');
  await expect(dialog.getByRole('button', { name: '正在处理…', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    const bridge = window.__publisherTest;
    if (!bridge?.releaseAiImport) throw new Error('Missing pending import fixture');
    bridge.delayAiImport = false;
    bridge.releaseAiImport();
  });
  await expect(dialog.getByRole('alert')).toContainText('未返回搬运软件所需的模型能力');
  await expect(dialog.getByRole('alert')).toBeFocused();
  await expect(page.getByLabel('AI 服务地址')).toHaveValue('https://ai.example.test/v1');
  await configuration.fill(
    '{"base_url":"https://accepted.example.test/v1","api_key":"synthetic-import-key"}',
  );
  await configuration.focus();
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(page.getByRole('button', { name: '连接并读取模型', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: '关闭弹窗', exact: true })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(configuration).toBeFocused();
  await page.getByRole('button', { name: '连接并读取模型', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await expect(page.getByLabel('访问密钥', { exact: true })).toHaveValue('');
  await expect(page.getByLabel('文字模型', { exact: true })).toHaveValue('writer-v1');
  await expect(page.getByLabel('图片模型', { exact: true })).toHaveValue('poster-v1');
  await expect(page.locator('body')).not.toContainText('synthetic-import-key');
  await opener.click();
  await expect(configuration).toHaveValue('');
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await configuration.fill('cancelled draft');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(opener).toBeFocused();
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await expect(page.getByRole('heading', { name: '还没有创作任务' })).toBeVisible();
});
