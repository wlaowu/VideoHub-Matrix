import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

for (const outcome of ['success', 'failure'] as const) {
  test(`sidebar navigation cannot create a red busy error during an operation (${outcome})`, async ({
    page,
  }) => {
    await installBridge(page, true, (snapshot) => {
      snapshot.jobs = [{ ...previewJob('b'.repeat(32), '合成后台任务'), state: 'draft' }];
    });
    await page.goto('/');
    await page.getByRole('button', { name: '服务连接', exact: true }).click();
    await page.evaluate((result) => {
      const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
      const original = Reflect.get(bridge, 'invoke');
      if (typeof original !== 'function') throw Error('bridge');
      Reflect.set(bridge, 'invoke', async (name: string, args: unknown) => {
        if (name === 'publisher_check_ai_service') {
          await new Promise<void>((resolve) => Reflect.set(window, '__releaseBusyCheck', resolve));
          if (result === 'failure')
            throw { code: 'operation_failed', message: '合成服务检测失败，请重试。' };
        }
        return Reflect.apply(original, bridge, [name, args]);
      });
    }, outcome);
    await page.getByRole('button', { name: '检测 AI 服务', exact: true }).click();
    const wallet = page.getByRole('button', { name: '查看可用积分与积分中心', exact: true });
    await expect(page.getByRole('button', { name: '资源库', exact: true })).toBeDisabled();
    const bounds = await wallet.boundingBox();
    if (!bounds) throw Error('wallet bounds');
    // Use a pointer click so the disabled native button has its normal browser behavior.
    await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    const pendingError = page.getByRole('alert').filter({ hasText: '当前操作尚未完成，请稍候。' });
    await expect(pendingError).toHaveCount(0);
    await expect(wallet).toBeDisabled();
    await expect(
      page.getByRole('button', { name: '查看当前账号资料', exact: true }),
    ).toBeDisabled();
    await expect(page.getByRole('heading', { name: '服务连接', exact: true })).toBeVisible();
    await page.evaluate(() => {
      const snapshot = window.__publisherTest?.snapshot;
      if (!snapshot) throw Error('snapshot');
      snapshot.jobs[0].state = 'running';
      const release: unknown = Reflect.get(window, '__releaseBusyCheck');
      if (typeof release !== 'function') throw Error('release');
      release();
    });
    await expect(wallet).toBeEnabled();
    await expect(pendingError).toHaveCount(0);
    if (outcome === 'failure')
      await expect(
        page.getByRole('alert').filter({ hasText: '合成服务检测失败，请重试。' }),
      ).toBeVisible();
    expect(await page.evaluate(() => window.__publisherTest?.snapshot.background_work.tasks)).toBe(
      true,
    );
    await wallet.click();
    await expect(page.getByRole('heading', { name: '积分中心', exact: true })).toBeVisible();
    expect(
      await page.evaluate(
        () =>
          window.__publisherTest?.calls.filter(
            (call) => call.command === 'publisher_check_ai_service',
          ).length,
      ),
    ).toBe(outcome === 'failure' ? 0 : 1);
  });
}

test('a pending navigation request is neutral and disappears while background work continues', async ({
  page,
}) => {
  await installBridge(
    page,
    true,
    (snapshot) => {
      snapshot.workspace_features.push('publication_copy_v1');
      snapshot.jobs = [previewJob('c'.repeat(32), '合成文案任务')];
    },
    {
      softwareUpdate: {
        admission: 'allowed',
        phase: 'available',
        target_version: '0.2.1',
        current_version: '0.2.0',
        error_code: null,
        last_attempted: null,
        last_checked: null,
        notes: '',
        downloaded: 0,
        total: null,
        bytes_per_second: null,
        remaining_seconds: null,
        message: '有可用更新。',
      },
    },
  );
  await page.goto('/');
  await page.locator('.task-title-button').first().click();
  await page.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = Reflect.get(bridge, 'invoke');
    if (typeof original !== 'function') throw Error('bridge');
    Reflect.set(bridge, 'invoke', async (name: string, args: unknown) => {
      if (name === 'run_job')
        await new Promise<void>((resolve) => Reflect.set(window, '__releaseBusyCover', resolve));
      return Reflect.apply(original, bridge, [name, args]);
    });
  });
  await page.getByRole('button', { name: 'AI 生成封面', exact: true }).click();
  await expect(page.getByRole('button', { name: '资源库', exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '软件更新', exact: true }).click();
  const notice = page.getByRole('status').filter({ hasText: '当前操作尚未完成，请稍候。' });
  await expect(notice).toBeVisible();
  await expect(notice).toHaveClass('notice');
  await expect(
    page.getByRole('alert').filter({ hasText: '当前操作尚未完成，请稍候。' }),
  ).toHaveCount(0);
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (!snapshot) throw Error('snapshot');
    snapshot.jobs[0].state = 'running';
    const release: unknown = Reflect.get(window, '__releaseBusyCover');
    if (typeof release !== 'function') throw Error('release');
    release();
  });
  await expect(page.getByRole('button', { name: '资源库', exact: true })).toBeEnabled();
  await expect(notice).toHaveCount(0);
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  await expect(page.getByRole('heading', { name: '资源库', exact: true })).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test('background work still keeps the close warning and prevents the native close command', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = [{ ...previewJob('d'.repeat(32), '合成进行中任务'), state: 'running' }];
  });
  await page.goto('/');
  await page.getByRole('button', { name: '关闭窗口', exact: true }).click();
  await expect(
    page.getByRole('alert').filter({ hasText: '请先暂停并等待当前任务结束，再关闭窗口。' }),
  ).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.some((call) => call.command === 'plugin:window|close'),
    ),
  ).toBe(false);
  await expect(page.getByRole('button', { name: '查看当前账号资料', exact: true })).toBeEnabled();
});
