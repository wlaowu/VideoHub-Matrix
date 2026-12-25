import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

declare global {
  interface Window {
    __layoutReadRelease?: () => void;
  }
}

for (const theme of ['light', 'dark'] as const) {
  test(`branded startup ${theme} preserves the canonical logo, orbit motion and honest loading`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, false);
    await page.addInitScript(() => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw new Error('Missing bridge');
      const invoke: unknown = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw new Error('Missing invoke');
      const gate = new Promise<void>((resolve) => {
        window.__layoutReadRelease = resolve;
      });
      Reflect.set(bridge, 'invoke', async (command: string, args: unknown) => {
        if (command === 'publisher_snapshot') await gate;
        return Reflect.apply(invoke, bridge, [command, args]);
      });
    });
    await page.setViewportSize({ width: 600, height: 544 });
    await page.goto('/');
    const loading = page.locator('.auth-loading');
    const brand = page.locator('.auth-loading-brand');
    await expect(loading.getByRole('status')).toHaveText('正在读取本机登录信息…');
    await expect(loading.locator('input,button,[role="progressbar"]')).toHaveCount(0);
    const mark = brand.locator('.brand-mark');
    const source = await mark.locator('img').evaluate((image) => {
      if (!(image instanceof HTMLImageElement)) throw new Error('Missing brand image');
      return image.src;
    });
    // Vite may inline the SVG. CSP allows it as an image, not as a fetch target.
    const actual = source.startsWith('data:')
      ? source.includes(';base64,')
        ? Buffer.from(source.split(',', 2)[1], 'base64').toString('utf8')
        : decodeURIComponent(source.slice(source.indexOf(',') + 1))
      : await (await page.request.get(source)).text();
    const expected = fs.readFileSync(
      new URL('../../crates/desktop-shell/icons/source.svg', import.meta.url),
      'utf8',
    );
    const normalized = await page.evaluate(
      (sources) =>
        sources.map((source) => {
          const document = new DOMParser().parseFromString(source, 'image/svg+xml');
          if (document.querySelector('parsererror')) throw Error('Invalid canonical SVG');
          return new XMLSerializer()
            .serializeToString(document.documentElement)
            .replace(/>\s+</g, '><');
        }),
      [actual, expected],
    );
    expect(normalized[0]).toBe(normalized[1]);
    expect(await mark.evaluate((node) => getComputedStyle(node, '::after').animationName)).toBe(
      'none',
    );
    await page.screenshot({ path: info.outputPath(`startup-${theme}.png`) });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    expect(await mark.evaluate((node) => getComputedStyle(node, '::after').animationName)).toBe(
      'auth-brand-orbit',
    );
    expect(await mark.evaluate((node) => getComputedStyle(node, '::after').animationDuration)).toBe(
      '2.4s',
    );
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(loading).toHaveAttribute('data-visible', 'false');
    expect(
      await mark.evaluate((node) => getComputedStyle(node, '::after').animationPlayState),
    ).toBe('paused');
    for (const tile of await mark.locator('.brand-loading-tile').all()) {
      await expect(tile).toHaveCSS('animation-play-state', 'paused');
    }
    await page.evaluate(() => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(loading).toHaveAttribute('data-visible', 'true');
    expect(
      await mark.evaluate((node) => getComputedStyle(node, '::after').animationPlayState),
    ).toBe('running');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => window.__layoutReadRelease?.());
    await expect(page.getByLabel('邮箱', { exact: true })).toBeVisible();
    await expect(loading).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '登录 VideoHub' })).toBeVisible();
    expect(errors).toEqual([]);
  });
}

test('startup read failure stays actionable and retry returns the existing login form', async ({
  page,
}, info) => {
  await installBridge(page, false);
  await page.addInitScript(() => {
    if (window.__publisherTest) window.__publisherTest.failSnapshot = true;
  });
  await page.setViewportSize({ width: 600, height: 544 });
  await page.clock.install();
  await page.goto('/');
  await expect(page.locator('.auth-loading').getByRole('alert')).toBeVisible();
  await expect(page.locator('.auth-form-skeleton')).toHaveCount(0);
  await expect(page.locator('.auth-loading-brand')).toHaveAttribute('data-loading', 'false');
  await page.screenshot({ path: info.outputPath('startup-failure.png') });
  await page.clock.fastForward(6000);
  await expect(page.getByRole('button', { name: '重试读取', exact: true })).toBeVisible();
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failSnapshot = false;
  });
  await page.getByRole('button', { name: '重试读取', exact: true }).click();
  await expect(page.getByLabel('邮箱', { exact: true })).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
  test(`compact detail ${theme} keeps critical status and content visible with expandable steps`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      const job = previewJob('compact-detail', '当前任务的内容与封面');
      Object.assign(job, {
        state: 'paused',
        stage: 'download',
        action: 'prepare',
        stage_index: 1,
        stage_count: 4,
        message: '已暂停，已完成的结果和文件会保留。',
        stage_started_at: 1700000000,
      });
      job.history = [{ at: 1700000023, state: 'paused', stage: 'download', message: job.message }];
      snapshot.jobs = [job];
    });
    await page.goto('/');
    await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
    const title = page.getByLabel('发布标题', { exact: true });
    await expect(title).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('region', { name: '媒体预览', exact: true })).toBeInViewport();
    const activity = page.getByRole('region', { name: '任务进度', exact: true });
    await expect(page.getByRole('button', { name: '继续重试', exact: true })).toBeVisible();
    await expect(activity).toContainText('本次步骤用时 23 秒');
    await expect(activity.getByRole('progressbar')).toHaveCount(0);
    await expect(activity.locator('.activity-steps')).toHaveCount(0);
    await page.screenshot({ path: info.outputPath(`detail-${theme}-compact.png`) });
    await title.fill('保留当前编辑草稿');
    await page.getByRole('button', { name: '执行记录', exact: true }).click();
    const history = page.getByRole('dialog', { name: '执行记录' });
    await expect(history.locator('.activity-steps')).toBeVisible();
    await history.getByRole('button', { name: '关闭', exact: true }).click();
    await expect(title).toHaveValue('保留当前编辑草稿');
    expect(
      await page.evaluate(() =>
        window.__publisherTest?.calls.filter((call) =>
          ['run_job', 'save_job'].includes(call.command),
        ),
      ),
    ).toEqual([]);
    await page.evaluate(() => {
      const job = window.__publisherTest?.snapshot.jobs[0];
      if (job) {
        job.state = 'error';
        job.message = '连接来源超时，请检查网络后重试。';
      }
    });
    await expect(page.getByRole('alert', { name: '任务失败原因' })).toContainText('连接来源超时');
    await expect(title).toBeInViewport({ ratio: 1 });
    for (const [width, height] of [
      [2560, 1380],
      [1100, 730],
      [760, 560],
      [608, 448],
    ]) {
      await page.setViewportSize({ width, height });
      expect(
        await page.locator('main').evaluate((node) => node.scrollWidth <= node.clientWidth),
      ).toBe(true);
      await page.screenshot({ path: info.outputPath(`detail-${theme}-${width}.png`) });
    }
  });
}

test('channel work surface disambiguates identical labels and ids without losing account identity', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await installBridge(page, true, (snapshot) => {
    const settings = snapshot.settings;
    if (!settings) return;
    settings.google_accounts = ['account-a', 'account-b'].map((id) => ({
      id,
      label: '同名账号',
      state: 'connected',
      updated_at: 1,
      channels: [{ id: 'UC-shared', name: '同名频道', account_id: id, account_label: '同名账号' }],
    }));
    settings.channels = settings.google_accounts.flatMap((account) => account.channels);
    settings.selected_channel = 'UC-shared';
    settings.selected_google_account = 'account-a';
  });
  await page.goto('/');
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await expect(page.locator('.channel-sidebar')).toHaveCount(0);
  await expect(page.getByText('当前有多个已连接账号，请移除多余账号后再继续。')).toBeVisible();
  await expect(page.getByLabel('新任务的默认频道')).toHaveCount(0);
  expect(
    await page.evaluate(() => window.__publisherTest?.snapshot.settings?.selected_google_account),
  ).toBe('account-a');
  const rows = page.locator('.google-account');
  for (const row of await rows.all()) {
    const identity = await row.locator('.google-identity').boundingBox();
    const channel = await row.locator('.channel-entries').boundingBox();
    const controls = await row.locator('.google-account-controls').boundingBox();
    const bounds = await row.boundingBox();
    if (!identity || !channel || !controls || !bounds) throw new Error('Missing publishing row');
    expect(bounds.height).toBeLessThan(120);
    expect(channel.x).toBeGreaterThan(identity.x + identity.width);
    expect(controls.x).toBeGreaterThan(channel.x + channel.width);
    expect(
      Math.abs(identity.y + identity.height / 2 - channel.y - channel.height / 2),
    ).toBeLessThan(8);
  }
  await page.screenshot({ path: info.outputPath('channels-flat.png') });
});

test('detail finishing preserves columns, title limit, keyboard disclosure and unsaved content', async ({
  page,
}, info) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = [previewJob('finishing', '精细布局检查')];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  await expect(page.getByText('尚无封面预览', { exact: true })).toBeVisible();
  const title = page.getByLabel('发布标题', { exact: true });
  await expect(title).toHaveAccessibleDescription(/6 \/ 100/);
  await title.fill('修改后的标题');
  await expect(title).toHaveAccessibleDescription(/6 \/ 100/);
  const summary = page.getByText('原片资料', { exact: true });
  await summary.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('原文件名', { exact: true })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('原文件名', { exact: true })).toBeHidden();
  await expect(title).toHaveValue('修改后的标题');
  await expect(title).toHaveAttribute('maxLength', '200');
  await title.fill('🔥'.repeat(101));
  await expect(title).toHaveValue('🔥'.repeat(100));
  await expect(title).toHaveAccessibleDescription(/100 \/ 100/);
  await title.fill('修改后的标题');
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((call) =>
        ['run_job', 'save_job'].includes(call.command),
      ),
    ),
  ).toEqual([]);
  await page.screenshot({ path: info.outputPath('detail-finishing.png') });
});
