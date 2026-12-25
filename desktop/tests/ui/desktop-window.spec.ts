import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';

const dispatchFailure = 'runtime error: failed to send message to the webview';

async function windowBridge(page: Page, delayed = false) {
  await installBridge(page);
  await page.addInitScript(
    ({ failure, delayed }) => {
      const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
      const invoke = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw Error('bridge');
      let maximized = false;
      Reflect.set(bridge, 'invoke', async (command: string, args: unknown) => {
        if (command === 'plugin:window|is_maximized') return maximized;
        if (command === 'plugin:window|start_dragging') {
          window.__publisherTest?.calls.push({ command, args });
          return null;
        }
        if (command === 'plugin:window|toggle_maximize') {
          window.__publisherTest?.calls.push({ command, args });
          if (Reflect.get(window, '__windowHealthy')) {
            maximized = !maximized;
            return null;
          }
          if (delayed) {
            await new Promise<void>((resolve) => {
              Reflect.set(window, '__releaseWindowFailure', resolve);
            });
          }
          throw failure;
        }
        return Reflect.apply(invoke, bridge, [command, args]);
      });
    },
    { failure: dispatchFailure, delayed },
  );
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '任务工作台', exact: true })).toBeVisible();
}

test('最大化投递失败标明操作及恢复条件，重试成功后核对窗口状态', async ({ page }) => {
  await windowBridge(page);
  await page.getByRole('button', { name: '最大化窗口', exact: true }).click();
  const alert = page.getByRole('alert').filter({ hasText: '窗口连接' });
  await expect(alert).toContainText('最大化或还原');
  await expect(alert).toContainText('保存');
  await expect(alert).not.toContainText(dispatchFailure);
  await page.evaluate(() => Reflect.set(window, '__windowHealthy', true));
  await page.getByRole('button', { name: '最大化窗口', exact: true }).click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole('button', { name: '还原窗口', exact: true })).toBeVisible();
});

test('较早最大化失败迟到时不覆盖后续成功的窗口操作', async ({ page }) => {
  await windowBridge(page, true);
  await page.getByRole('button', { name: '最大化窗口', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => typeof Reflect.get(window, '__releaseWindowFailure')))
    .toBe('function');
  await page.getByRole('button', { name: '最小化窗口', exact: true }).click();
  const rejected = page.waitForEvent('console', {
    predicate: (message) =>
      message.type() === 'error' && message.text().startsWith('Window operation failed'),
  });
  await page.evaluate(() => {
    const release = Reflect.get(window, '__releaseWindowFailure');
    if (typeof release !== 'function') throw Error('release');
    release();
  });
  await rejected;
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.__publisherTest?.calls.filter((call) => call.command === 'plugin:window|minimize')
            .length,
      ),
    )
    .toBe(1);
  await expect(page.getByRole('alert').filter({ hasText: /窗口操作|窗口连接/ })).toHaveCount(0);
});

test('最大化命令成功后主动读取状态，尺寸事件缺席时仍显示还原入口', async ({ page }) => {
  await windowBridge(page);
  await page.evaluate(() => Reflect.set(window, '__windowHealthy', true));
  await page.getByRole('button', { name: '最大化窗口', exact: true }).click();
  await expect(page.getByRole('button', { name: '还原窗口', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '还原窗口', exact: true }).click();
  await expect(page.getByRole('button', { name: '最大化窗口', exact: true })).toBeVisible();
});

test('双击顶部与键盘操作共用窗口切换，每次手势只提交一次最大化命令', async ({ page }) => {
  await windowBridge(page);
  await page.evaluate(() => Reflect.set(window, '__windowHealthy', true));
  await page.locator('.window-drag-region').dblclick();
  const restore = page.getByRole('button', { name: '还原窗口', exact: true });
  await expect(restore).toBeVisible();
  await restore.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: '最大化窗口', exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest?.calls.filter(
          (call) => call.command === 'plugin:window|toggle_maximize',
        ).length,
    ),
  ).toBe(2);
  await expect(page.getByRole('alert').filter({ hasText: /窗口操作|窗口连接/ })).toHaveCount(0);
});

test('工作区顶栏拖拽热区铺满整行高度，左键按下标题或空白处均触发原生窗口移动', async ({ page }) => {
  await windowBridge(page);
  const titlebarBox = await page.locator('.window-titlebar').boundingBox();
  const dragBox = await page.locator('.window-drag-region').boundingBox();
  const titleBox = await page.locator('.window-studio-title').boundingBox();
  expect(titlebarBox).not.toBeNull();
  expect(dragBox).not.toBeNull();
  expect(titleBox).not.toBeNull();
  expect(dragBox!.height).toBeGreaterThanOrEqual(22);
  expect(titleBox!.height).toBeGreaterThanOrEqual(22);

  await page.locator('.window-drag-region').dispatchEvent('mousedown', { button: 0, detail: 1 });
  await page.locator('.window-studio-title').dispatchEvent('mousedown', { button: 0, detail: 1 });
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.__publisherTest?.calls.filter(
            (call) => call.command === 'plugin:window|start_dragging',
          ).length,
      ),
    )
    .toBe(2);
});
