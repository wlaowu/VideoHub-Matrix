import { expect, test, type Page } from '@playwright/test';
import { installBridge } from './bridge';

async function capabilities(
  page: Page,
  options: {
    failProxy?: boolean;
    failVersion?: boolean;
    working?: boolean;
    delayProxy?: boolean;
  } = {},
) {
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
  await page.evaluate((options) => {
    const internal: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!internal || typeof internal !== 'object') throw new Error('Missing test bridge');
    const original: unknown = Reflect.get(internal, 'invoke');
    if (typeof original !== 'function') throw new Error('Missing test invoke');
    let failProxy = options.failProxy;
    Reflect.set(window, '__settingsVersionFailure', options.failVersion);
    Reflect.set(internal, 'invoke', async (command: string, args: unknown) => {
      const state = window.__publisherTest;
      if (command === 'plugin:app|version') {
        if (Reflect.get(window, '__settingsVersionFailure')) {
          throw new Error('synthetic version error');
        }
        return '9.8.7';
      }
      if (command === 'choose_output') {
        state?.calls.push({ command, args });
        if (Reflect.get(window, '__settingsCancelOutput'))
          return state?.snapshot.settings?.output_dir ?? '';
        const path = 'F:\\视频工作台\\素材与封面\\' + '用于检查长中文目录的保存位置'.repeat(8);
        if (state?.snapshot.settings) state.snapshot.settings.output_dir = path;
        return path;
      }
      if (command === 'open_folder') {
        state?.calls.push({ command, args });
        return null;
      }
      if (command === 'publisher_save_services' && failProxy) {
        failProxy = false;
        throw new Error('synthetic private error');
      }
      if (command === 'publisher_save_services' && options.delayProxy) {
        await new Promise<void>((resolve) =>
          Reflect.set(window, '__settingsReleaseNetwork', resolve),
        );
      }
      const result: unknown = await Reflect.apply(original, internal, [command, args]);
      if (
        command === 'publisher_snapshot' &&
        options.working &&
        result &&
        typeof result === 'object'
      ) {
        const work: unknown = Reflect.get(result, 'background_work');
        if (work && typeof work === 'object') Reflect.set(work, 'tasks', true);
      }
      return result;
    });
  }, options);
}

async function section(page: Page, title: string) {
  await page.getByRole('button', { name: title, exact: true }).click();
}

test('system network remains a draft; failed save retains it and retry survives reopening', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    if (snapshot.settings) snapshot.settings.proxy = 'http://127.0.0.1:7890';
  });
  await page.goto('/');
  await capabilities(page, { failProxy: true });
  await section(page, '应用设置');
  await expect(page.getByText('已指定服务代理', { exact: true })).toBeVisible();
  await expect(page.getByText(/软件更新.*重新下载|软件更新.*下次下载/)).toBeVisible();
  await section(page, '使用系统网络');
  await expect(page.getByLabel('服务代理', { exact: true })).toHaveValue('');
  expect(await page.evaluate(() => window.__publisherTest?.snapshot.settings?.proxy)).toBe(
    'http://127.0.0.1:7890',
  );
  await section(page, '服务连接');
  const dialog = page.getByRole('dialog', { name: '保存当前修改？' });
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await section(page, '保存网络设置');
  await expect(page.locator('main').getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('服务代理', { exact: true })).toHaveValue('');
  await expect(page.getByText('synthetic private error')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '保存网络设置', exact: true })).toBeEnabled();
  await section(page, '保存网络设置');
  await expect(page.locator('.settings-network-card').getByRole('status')).toContainText(
    '网络设置已保存',
  );
  await section(page, '服务连接');
  await section(page, '应用设置');
  await expect(page.getByLabel('服务代理', { exact: true })).toHaveValue('');
  await expect(page.getByText('已保存配置：未单独设置代理')).toBeVisible();
  await expect(page.getByRole('button', { name: '保存网络设置', exact: true })).toBeDisabled();
});

test('storage operations use the current path and copy the exact long path', async ({
  page,
  context,
}, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await installBridge(page);
  await page.goto('/');
  await capabilities(page);
  await section(page, '应用设置');
  await expect(page.getByText('本地视频导入目录', { exact: true })).toHaveCount(0);
  await section(page, '更改保存位置');
  await expect(page.locator('.settings-feedback')).toContainText('保存位置已更新');
  const path = await page.evaluate(() => window.__publisherTest?.snapshot.settings?.output_dir);
  await section(page, '复制路径');
  await expect(page.getByText('已复制', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(path);
  await page.evaluate(() => Reflect.set(window, '__settingsCancelOutput', true));
  await section(page, '更改保存位置');
  await expect(page.locator('.settings-feedback')).toContainText('保存位置未更改');
  expect(await page.evaluate(() => window.__publisherTest?.snapshot.settings?.output_dir)).toBe(
    path,
  );
  await section(page, '打开保存文件夹');
  expect(
    await page.evaluate(
      () => window.__publisherTest?.calls.filter((call) => call.command === 'open_folder').length,
    ),
  ).toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath('storage-long-path.png') });
});

test('clipboard failure stays visible without claiming success', async ({ page }) => {
  await installBridge(page);
  await page.goto('/');
  await expect(page.getByRole('navigation', { name: '主导航' })).toBeVisible();
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw new Error('synthetic clipboard denial');
        },
      },
    });
  });
  await section(page, '应用设置');
  await section(page, '复制路径');
  await expect(page.getByText('复制未完成，请重试或手动选择内容。')).toBeVisible();
  await expect(page.getByText('已复制', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '复制路径', exact: true })).toBeEnabled();
});

test('version card reads the running version and retries a failed read', async ({ page }, info) => {
  await installBridge(page);
  await page.goto('/');
  await capabilities(page, { failVersion: true });
  await section(page, '应用设置');
  const bottom = page.getByRole('region', { name: '软件更新', exact: true });
  await expect(bottom.getByRole('alert')).toContainText('版本暂不可用');
  await page.evaluate(() => Reflect.set(window, '__settingsVersionFailure', false));
  await section(page, '重试读取版本');
  await expect(bottom.getByText('v9.8.7', { exact: true })).toBeVisible();
  await expect(bottom.getByRole('button', { name: '重试读取版本' })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('version-and-diagnostics.png') });
});

test('running tasks lock directory and network changes; missing workspace stays unknown', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await capabilities(page, { working: true });
  await section(page, '应用设置');
  await expect(page.getByRole('button', { name: '更改保存位置', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '复制路径', exact: true })).toBeEnabled();

  await expect(page.getByLabel('服务代理', { exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '使用系统网络', exact: true })).toBeDisabled();
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.snapshot.settings = null;
  });
  await expect(page.getByText('网络设置暂不可用')).toBeVisible({ timeout: 5000 });
  await expect(page.getByText('已保存配置：未单独设置代理')).toHaveCount(0);
  await section(page, '应用设置');
  await expect(page.getByText('保存位置暂不可用')).toBeVisible();
  await expect(page.getByRole('button', { name: '复制路径', exact: true })).toBeDisabled();
});

test('one-page settings and navigation stay aligned and allow immediate appearance changes', async ({
  page,
}, info) => {
  await page.addInitScript(() => localStorage.setItem('vb-desktop-font-style', 'editorial'));
  await installBridge(page);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/');
  await capabilities(page);
  await section(page, '应用设置');
  const title = page.getByRole('heading', { name: '应用设置', level: 1, exact: true });
  await expect(title).toBeVisible();
  await expect(page.getByRole('navigation', { name: '应用设置导航' })).toHaveCount(0);
  await expect(page.getByLabel('工作区名称', { exact: true })).toHaveCount(0);
  for (const text of ['浅色侧栏色调', '西文与数字排版风格', '运行平台', '复制应用信息']) {
    await expect(page.getByRole('main').getByText(text, { exact: true })).toHaveCount(0);
  }
  await expect(page.locator('html')).toHaveAttribute('data-font', 'precision');
  const icons = page.locator('.sidebar .navigation-icon');
  await expect(icons).toHaveCount(7);
  await expect(page.getByRole('navigation', { name: '主导航' }).getByRole('button')).toHaveText([
    '任务工作台',
    '资源库',
    '发布频道',
    '服务连接',
    '积分中心',
    '账号与授权',
    '应用设置',
  ]);
  for (const icon of await icons.all()) {
    await expect(icon).toHaveAttribute('aria-hidden', 'true');
    const box = await icon.boundingBox();
    const button = await icon.locator('..').boundingBox();
    if (!box || !button) throw Error('Navigation icon must have a visible button');
    expect(box.width).toBe(16.5);
    expect(box.height).toBe(box.width);
    expect(box.x).toBeGreaterThanOrEqual(button.x);
    expect(box.y + box.height).toBeLessThanOrEqual(button.y + button.height);
  }
  const cards = page.locator('.settings-bento-card');
  const bottom = page.getByRole('region', { name: '软件更新', exact: true });
  for (const size of [
    { width: 2560, height: 1000 },
    { width: 1280, height: 900 },
    { width: 1100, height: 730 },
    { width: 760, height: 560 },
    { width: 608, height: 620 },
  ]) {
    await page.setViewportSize(size);
    if (size.width === 1100)
      await page.evaluate(() => (document.documentElement.style.zoom = '1.25'));
    const first = (await cards.first().boundingBox())!;
    const second = (await cards.last().boundingBox())!;
    const footer = (await bottom.boundingBox())!;
    const theme = (await page.getByRole('group', { name: '外观', exact: true }).boundingBox())!;
    expect(theme.y + theme.height).toBeLessThan(first.y);
    const breadcrumb = (await page.getByRole('navigation', { name: '当前位置' }).boundingBox())!;
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    expect(footer.y).toBeGreaterThan(Math.max(first.y + first.height, second.y + second.height));
    expect(first.x).toBeCloseTo(breadcrumb.x, 0);
    expect(first.x).toBeCloseTo((await title.boundingBox())!.x, 0);
    if (size.width >= 1280) {
      expect(first.y).toBe(second.y);
      expect(first.height).toBeCloseTo(second.height, 0);
      expect(second.x).toBeGreaterThan(first.x + first.width);
      const change = await page.getByRole('button', { name: '更改保存位置' }).boundingBox();
      const save = await page.getByRole('button', { name: '保存网络设置' }).boundingBox();
      expect(change!.y).toBeCloseTo(save!.y, 0);
    } else {
      expect(first.x).toBeCloseTo(second.x, 0);
      expect(second.y).toBeGreaterThan(first.y + first.height);
    }
    if (size.width === 1100) {
      await page.screenshot({ path: info.outputPath('settings-125.png') });
      await page.evaluate(() => (document.documentElement.style.zoom = ''));
      const change = await page.getByRole('button', { name: '更改保存位置' }).boundingBox();
      const copy = await page.getByRole('button', { name: '复制路径' }).boundingBox();
      expect(change!.y).toBeCloseTo(copy!.y, 0);
    }
  }
  const appearance = page.getByRole('group', { name: '外观', exact: true });
  await appearance.getByRole('button', { name: '深色', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const light = appearance.getByRole('button', { name: '浅色', exact: true });
  await light.click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(light).toBeEnabled();
  await light.focus();
  await page.keyboard.press('ArrowLeft');
  await expect(appearance.getByRole('button', { name: '跟随系统', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  expect(errors).toEqual([]);
});

test('invalid proxy focuses its field and a pending network save locks discard', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await capabilities(page, { delayProxy: true });
  await section(page, '应用设置');
  const proxy = page.getByLabel('服务代理', { exact: true });
  await proxy.fill('http://user@127.0.0.1:7890/private');
  await section(page, '保存网络设置');
  await expect(proxy).toBeFocused();
  await expect(proxy).toHaveAttribute('aria-invalid', 'true');
  await section(page, '放弃修改');
  await proxy.fill('http://127.0.0.1:7890');
  await section(page, '保存网络设置');
  await expect(page.getByRole('button', { name: '放弃修改', exact: true })).toBeDisabled();
  await expect(page.getByLabel('服务代理', { exact: true })).toBeDisabled();
  await page.evaluate(() => {
    const release: unknown = Reflect.get(window, '__settingsReleaseNetwork');
    if (typeof release !== 'function') throw new Error('No pending network save');
    Reflect.apply(release, window, []);
  });
  await expect(page.locator('.settings-network-card').getByRole('status')).toContainText(
    '网络设置已保存',
  );
});

test('support diagnostics confirms scope before export and retries a failed save', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await capabilities(page);
  await page.evaluate(() => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw new Error('Missing test bridge');
    const original: unknown = Reflect.get(bridge, 'invoke');
    if (typeof original !== 'function') throw new Error('Missing test invoke');
    let saves = 0;
    Reflect.set(bridge, 'invoke', async (command: string, args: unknown) => {
      if (command === 'open_log_directory' || command === 'export_diagnostics') {
        window.__publisherTest?.calls.push({ command, args });
        if (command === 'open_log_directory') return null;
        if (++saves === 1) {
          await new Promise<void>((resolve) =>
            Reflect.set(window, '__releaseDiagnosticSave', resolve),
          );
          throw new Error('private local write error');
        }
        return true;
      }
      return Reflect.apply(original, bridge, [command, args]);
    });
  });
  await section(page, '应用设置');
  const trigger = page.getByRole('button', { name: '导出诊断包', exact: true });
  const dialog = page.getByRole('dialog', { name: '导出诊断包' });
  const cancel = dialog.getByRole('button', { name: '取消', exact: true });
  const exportCalls = () =>
    page.evaluate(
      () =>
        window.__publisherTest?.calls.filter(({ command }) => command === 'export_diagnostics')
          .length,
    );
  await trigger.click();
  await expect(dialog).toContainText('最近 14 天');
  await expect(dialog).toContainText('最近 50 个任务');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: '选择保存位置' })).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(cancel).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  expect(await exportCalls()).toBe(0);

  await section(page, '打开日志目录');
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__publisherTest?.calls.some(({ command }) => command === 'open_log_directory'),
      ),
    )
    .toBe(true);
  await trigger.click();
  await dialog.getByRole('button', { name: '选择保存位置' }).click();
  await expect(cancel).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    const release: unknown = Reflect.get(window, '__releaseDiagnosticSave');
    if (typeof release === 'function') release();
  });
  await expect(dialog.getByRole('alert')).toContainText('诊断包未能保存');
  await dialog.getByRole('button', { name: '选择保存位置' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('诊断包已保存，可将 ZIP 文件发送给客服。')).toBeVisible();
  expect(await exportCalls()).toBe(2);
});

for (const theme of [
  { name: 'soft', scheme: 'light', rail: 'soft' },
  { name: 'contrast', scheme: 'light', rail: 'contrast' },
  { name: 'obsidian', scheme: 'dark', rail: 'soft' },
] as const) {
  for (const { width, height, scale } of [
    { width: 2560, height: 1392, scale: 1 },
    { width: 1280, height: 900, scale: 2 },
    { width: 760, height: 560, scale: 2 },
  ]) {
    test.describe(`${theme.name} ${width}px`, () => {
      test.use({
        viewport: { width, height },
        colorScheme: theme.scheme,
        deviceScaleFactor: scale,
        reducedMotion: 'reduce',
      });
      test('应用设置正常、代理草稿和诊断弹窗的布局', async ({ page }, info) => {
        await page.addInitScript(
          (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
          theme.rail,
        );
        await installBridge(page);
        await page.goto('/');
        await capabilities(page);
        await section(page, '应用设置');
        await page.evaluate(() => document.fonts.ready);
        await expect(page.getByText('v9.8.7', { exact: true })).toBeVisible();
        const suffix = `${theme.name}-${width}x${height}@${scale}x.png`;
        const root = page.locator('.application-settings-page');
        const proxy = page.getByLabel('服务代理', { exact: true });
        const left = root.locator('.settings-bento-card').first();
        const crumb = page.getByRole('navigation', { name: '当前位置', exact: true });
        const heading = root.getByRole('heading', { name: '应用设置', level: 1 });
        await expect(crumb).toHaveText(/账户与系统\s*\/\s*应用设置$/);
        await expect(heading).toHaveCSS('font-size', '18.5px');
        expect((await crumb.boundingBox())!.x).toBeCloseTo((await heading.boundingBox())!.x, 0);
        expect((await left.boundingBox())!.x).toBeCloseTo((await heading.boundingBox())!.x, 0);
        const bar = (await page.locator('.workspace-bar').boundingBox())!;
        const brand = (await page.locator('.sidebar .brand').boundingBox())!;
        expect(bar.y + bar.height).toBeCloseTo(brand.y + brand.height, 0);
        const border = await page
          .locator('.workspace-bar')
          .evaluate((node) => Number.parseFloat(getComputedStyle(node).borderBottomWidth));
        expect(bar.y + bar.height - border).toBeCloseTo(70, 0);
        await expect(left).toHaveCSS('border-top-width', '1px');
        await expect(left).toHaveCSS('border-radius', '12px');
        await expect(proxy).toHaveCSS('height', '32px');
        await expect(root.getByRole('group', { name: '外观', exact: true })).toHaveCSS(
          'height',
          '32px',
        );
        await expect(root.getByRole('button', { name: '打开日志目录', exact: true })).toHaveCSS(
          'height',
          '32px',
        );
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
          true,
        );
        await page.screenshot({ path: info.outputPath(`settings-normal-${suffix}`) });
        await proxy.fill('http://127.0.0.1:7890');
        await expect(root.getByText('有尚未保存的修改', { exact: true })).toBeVisible();
        const save = root.getByRole('button', { name: '保存网络设置', exact: true });
        await expect(save).toBeEnabled();
        await save.scrollIntoViewIfNeeded();
        await page.screenshot({ path: info.outputPath(`settings-proxy-${suffix}`) });
        await section(page, '放弃修改');
        await section(page, '导出诊断包');
        const dialog = page.getByRole('dialog', { name: '导出诊断包', exact: true });
        await expect(dialog).toBeInViewport({ ratio: 1 });
        await expect(dialog.getByRole('button', { name: '取消', exact: true })).toBeFocused();
        await page.screenshot({ path: info.outputPath(`settings-diagnostics-${suffix}`) });
      });
    });
  }
}
