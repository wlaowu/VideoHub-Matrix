import { test, expect } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

test('legacy archived jobs remain visible and execution history keeps its reading position', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    const job = previewJob('archived-history', '已归档的暂停任务');
    job.archived = true;
    job.state = 'paused';
    job.action = 'text';
    job.history = Array.from({ length: 1000 }, (_, index) => ({
      at: 1700000000 + index,
      state: 'paused',
      stage: 'text',
      message: `处理记录 ${index}`,
    }));
    snapshot.jobs = [job];
  });
  await page.goto('/');
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await expect(page.getByRole('button', { name: '继续重试', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '执行记录', exact: true }).click();
  const rows = page.locator('.editor-history li');
  await expect(rows).toHaveCount(50);
  await expect(rows.first()).toContainText('处理记录 999');
  await page.getByRole('button', { name: '下一页执行记录', exact: true }).click();
  await expect(rows.first()).toContainText('处理记录 949');
  await page.evaluate(() => {
    window.__publisherTest?.snapshot.jobs[0].history.push({
      at: 1700001000,
      state: 'paused',
      stage: 'text',
      message: '新到达的处理记录',
    });
  });
  const latest = page.getByRole('button', { name: '查看最新记录（1）', exact: true });
  await expect(latest).toBeVisible({ timeout: 6000 });
  await expect(rows.first()).toContainText('处理记录 949');
  await expect(rows).toHaveCount(50);
  await latest.click();
  await expect(rows.first()).toContainText('新到达的处理记录');
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.some((call) => call.command === 'run_job'),
    ),
  ).toBe(false);
});

test('detail navigation focuses headings and returns to its keyboard entry without polling stealing focus', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = [previewJob('focus-task', '键盘任务')];
  });
  await page.goto('/');
  const entry = page.getByRole('button', { name: /^(编辑|详情)$/ });
  await entry.focus();
  await entry.press('Enter');
  await expect(page.locator('.job-editor h1')).toBeFocused();
  const title = page.getByLabel('发布标题');
  await title.focus();
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) job.title = '轮询更新后的任务标题';
  });
  await expect(title).toHaveValue('轮询更新后的任务标题', { timeout: 6000 });
  await expect(title).toBeFocused();
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  await expect(entry).toBeFocused();
});

test('editing and discarding clear failed operation feedback while task faults remain', async ({
  page,
}) => {
  await installBridge(page, true, (snapshot) => {
    const job = previewJob('error-draft', '任务保存恢复');
    job.state = 'error';
    job.message = '任务本身的故障仍需处理';
    snapshot.jobs = [job];
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  await page.evaluate(() => {
    if (window.__publisherTest) window.__publisherTest.failJobSave = true;
  });
  const title = page.getByLabel('发布标题');
  await title.fill('保存失败的草稿');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(page.getByLabel('任务操作反馈', { exact: true })).toContainText('任务保存失败');
  await expect(title).toHaveValue('保存失败的草稿');
  await title.fill('继续编辑后的草稿');
  await expect(page.getByLabel('任务操作反馈', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect(page.getByLabel('任务操作反馈', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '放弃修改', exact: true }).click();
  await expect(page.getByLabel('任务操作反馈', { exact: true })).toHaveCount(0);
  await expect(title).toHaveValue('任务保存恢复');
  await expect(page.getByText('任务本身的故障仍需处理')).toBeVisible();
});

test('a failed cover read offers a real read-only retry', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    const job = previewJob('retry-cover', '预览恢复');
    job.cover_path = 'C:\\synthetic\\cover.png';
    snapshot.jobs = [job];
  });
  await page.addInitScript(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = Reflect.get(bridge, 'invoke');
    Reflect.set(bridge, 'invoke', async (command: string, args?: unknown) => {
      if (command === 'preview') {
        window.__publisherTest?.calls.push({ command, args });
        if (Reflect.get(window, 'allowPreviewRead'))
          return (
            'data:image/svg+xml,' +
            encodeURIComponent(
              '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#3659D9"/></svg>',
            )
          );
        throw { code: 'storage', message: '封面预览读取失败，请重试。' };
      }
      return Reflect.apply(original, bridge, [command, args]);
    });
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  await expect(page.getByRole('alert')).toContainText('封面预览读取失败');
  await page.evaluate(() => Reflect.set(window, 'allowPreviewRead', true));
  await page.getByRole('button', { name: '重试封面预览', exact: true }).click();
  await expect(page.locator('.cover-preview img')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.some((call) =>
        ['run_job', 'save_job', 'generate_branding'].includes(call.command),
      ),
    ),
  ).toBe(false);
});

test('a late preview response cannot replace the next task preview', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.jobs = ['old-preview', 'current-preview'].map((id, index) => ({
      ...previewJob(id, `预览任务 ${index + 1}`),
      created: 100 - index,
      cover_path: `C:\\synthetic\\${id}.png`,
    }));
  });
  await page.addInitScript(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = Reflect.get(bridge, 'invoke');
    Reflect.set(bridge, 'invoke', async (command: string, args?: unknown) => {
      if (command === 'preview') {
        if (!document.querySelector('.job-editor')) return null;
        const id = args && typeof args === 'object' ? Reflect.get(args, 'id') : '';
        if (id === 'old-preview')
          await new Promise<void>((resolve) => Reflect.set(window, 'releaseOldPreview', resolve));
        return (
          'data:image/svg+xml,' +
          encodeURIComponent(
            `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><text>${id}</text></svg>`,
          )
        );
      }
      return Reflect.apply(original, bridge, [command, args]);
    });
  });
  await page.goto('/');
  await page
    .getByRole('button', { name: /^(编辑|详情)$/ })
    .first()
    .click();
  await expect
    .poll(() => page.evaluate(() => typeof Reflect.get(window, 'releaseOldPreview')))
    .toBe('function');
  await page.getByRole('button', { name: '下一条任务', exact: true }).click();
  const image = page.locator('.cover-preview img');
  await expect(image).toHaveAttribute('src', /current-preview/);
  await page.evaluate(() => Reflect.get(window, 'releaseOldPreview')());
  await expect(page.getByRole('heading', { name: '预览任务 2', exact: true })).toBeVisible();
  await expect(image).toHaveAttribute('src', /current-preview/);
  await expect(page.getByRole('button', { name: '刷新当前预览', exact: true })).toBeEnabled();
});

test('network save locks discard until persistence finishes and invalid settings focus their field', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: '应用设置', exact: true }).click();
  const proxy = page.getByLabel('服务代理', { exact: true });
  await proxy.fill('ftp://127.0.0.1:7890');
  await page.getByRole('button', { name: '保存网络设置', exact: true }).click();
  await expect(proxy).toBeFocused();
  await expect(proxy).toHaveAttribute('aria-invalid', 'true');
  await page.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = Reflect.get(bridge, 'invoke');
    Reflect.set(bridge, 'invoke', async (command: string, args?: unknown) => {
      if (command === 'publisher_save_services')
        await new Promise<void>((resolve) => Reflect.set(window, 'releaseNetworkSave', resolve));
      return Reflect.apply(original, bridge, [command, args]);
    });
  });
  await proxy.fill('http://127.0.0.1:7890');
  await page.getByRole('button', { name: '保存网络设置', exact: true }).click();
  await expect(proxy).toBeDisabled();
  await expect(page.getByRole('button', { name: '放弃修改', exact: true })).toBeDisabled();
  await expect(proxy).toHaveValue('http://127.0.0.1:7890');
  await page.evaluate(() => Reflect.get(window, 'releaseNetworkSave')());
  await expect(proxy).toBeEnabled();
  await expect(page.getByRole('button', { name: '放弃修改', exact: true })).toHaveCount(0);
  await expect(proxy).toHaveValue('http://127.0.0.1:7890');
});

test('service detection announces completed user actions and not initial polling', async ({
  page,
}) => {
  await installBridge(page);
  await page.goto('/');
  await page.getByRole('button', { name: '服务连接', exact: true }).click();
  const completion = page.locator('.service-inspector [aria-live=polite]');
  await expect(completion).toHaveText('');
  await page.getByRole('button', { name: '检测 AI 服务', exact: true }).click();
  await expect(completion).toContainText('AI 服务检测完成');
  await page.getByLabel('文字模型', { exact: true }).fill('changed-model');
  await expect(completion).toHaveText('');
  await page.getByRole('button', { name: '放弃服务修改', exact: true }).click();
  await page.getByRole('button', { name: '检测连接与可用模型', exact: true }).click();
  await expect(completion).toContainText('连接检测完成');
});

test('auth metadata supports password managers and custom validation without native popups', async ({
  page,
}) => {
  await installBridge(page, false);
  await page.goto('/');
  await expect(page.getByLabel('邮箱', { exact: true })).toHaveAttribute('name', 'email');
  await expect(page.getByLabel('邮箱', { exact: true })).toHaveAttribute(
    'autocomplete',
    'username',
  );
  await expect(page.getByLabel('邮箱', { exact: true })).toHaveAttribute('spellcheck', 'false');
  await expect(page.locator('#auth-password')).toHaveAttribute('autocomplete', 'current-password');
  await page.getByRole('button', { name: '创建账号', exact: true }).click();
  await expect(page.locator('#auth-password')).toHaveAttribute('autocomplete', 'new-password');
  await expect(page.getByLabel('邮箱验证码', { exact: true })).toHaveAttribute(
    'autocomplete',
    'one-time-code',
  );
  await expect(page.getByLabel('邮箱验证码', { exact: true })).toHaveAttribute(
    'name',
    'verification-code',
  );
  await expect(page.locator('form')).toHaveAttribute('novalidate', '');
});

for (const theme of ['light', 'dark'] as const) {
  test(`refined workbench ${theme} has clear account hierarchy, consistent controls and compact details`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await installBridge(page, true, (snapshot) => {
      snapshot.jobs = [
        previewJob('visual-task', '布局验收：长中文标题与任务内容保持清晰的阅读层级'),
      ];
      if (snapshot.account.account)
        snapshot.account.account.email =
          'very-long-software-account-for-visual-review@example.test';
    });
    await page.goto('/');
    const reports: unknown[] = [];
    const capture = async (scene: string) => {
      for (const [width, height] of [
        [2560, 1380],
        [1280, 900],
        [760, 560],
        [608, 448],
      ]) {
        await page.setViewportSize({ width, height });
        await page.locator('main').evaluate((element) => (element.scrollTop = 0));
        expect(
          await page
            .locator('main')
            .evaluate((element) => element.scrollWidth <= element.clientWidth + 1),
        ).toBe(true);
        reports.push({
          scene,
          width,
          height,
          controls: await page
            .locator('main input:visible, main [data-ui-select], main textarea')
            .evaluateAll((elements) =>
              elements
                .filter((element) => element.getClientRects().length)
                .map((element) => {
                  const control = element as HTMLInputElement;
                  const style = getComputedStyle(element);
                  return {
                    id: element.id,
                    name: control.name,
                    autocomplete: element.getAttribute('autocomplete'),
                    font: style.fontSize,
                    height: element.getBoundingClientRect().height,
                  };
                }),
            ),
        });
        await page.screenshot({ path: info.outputPath(`${scene}-${theme}-${width}.png`) });
      }
    };
    await expect(page.getByRole('heading', { name: '任务工作台', exact: true })).toBeVisible();
    await capture('tasks');
    const search = page.getByLabel('搜索任务', { exact: true });
    const order = page.getByRole('button', { name: '任务排序', exact: true });
    await expect(search).toHaveCSS('font-size', '12px');
    await expect(search).toHaveCSS('height', '31px');
    await expect(order).toHaveCSS('font-size', '12px');
    await expect(order).toHaveCSS('height', '31px');
    await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
    await capture('detail');
    await page.setViewportSize({ width: 760, height: 560 });
    expect(
      await page
        .locator('.editor-header')
        .evaluate((element) => element.getBoundingClientRect().bottom),
    ).toBeLessThan(390);
    for (const scene of ['服务连接', '账号与授权', '发布频道']) {
      await page.getByRole('button', { name: scene, exact: true }).click();
      await capture(
        scene === '服务连接' ? 'services' : scene === '账号与授权' ? 'account' : 'channels',
      );
      if (scene === '账号与授权') {
        // The latest shared design decision keeps the account sheet full width.
        const frame = await page.locator('.account-page').boundingBox();
        const sheet = await page.locator('.account-sheet').boundingBox();
        if (!frame || !sheet) throw new Error('Account content must have measurable bounds');
        expect(sheet.x).toBeCloseTo(frame.x, 0);
        expect(sheet.width).toBeCloseTo(frame.width, 0);
        await expect(page.getByRole('region', { name: '当前登录', exact: true })).toBeVisible();
      }
    }
    await info.attach('controls', {
      body: JSON.stringify(reports, null, 2),
      contentType: 'application/json',
    });
    expect(errors).toEqual([]);
  });
}
