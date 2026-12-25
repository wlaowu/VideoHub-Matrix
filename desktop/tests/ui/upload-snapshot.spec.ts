import { expect, test } from '@playwright/test';
import { jobSchema, jobViewSchema } from '../../contracts/publisher';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';
import { activeAccount, navigation } from './youtube-account-fixture';

const nonce = 'f83ec213ffb4457285b29a450bee4557';
const completed = {
  ...previewJob('b'.repeat(32), '星空下的约定'),
  stage: 'complete',
  state: 'done',
  youtube_id: 'ABCDEFGHIJK',
  cover_uploaded: true,
  actual_visibility: 'private',
  upload_reset_nonce: nonce,
  progress: 100,
} as const;
test('发布收尾与重置写入的事务编号可读，其他未知字段仍然拒绝', () => {
  const { upload_locked, ...raw } = completed;
  for (const result of [jobSchema.parse(raw), jobViewSchema.parse({ ...raw, upload_locked })]) {
    expect(result.youtube_id).toBe('ABCDEFGHIJK');
  }
  expect(jobViewSchema.safeParse({ ...completed, upload_reset_nonce: 'invalid' }).success).toBe(
    false,
  );
  expect(jobViewSchema.safeParse({ ...completed, unexpected: true }).success).toBe(false);
});
test('已提交的上传记录重开后显示已发布，保留同批的待核对任务', async ({ page }) => {
  await installBridge(
    page,
    true,
    (s) => {
      s.account.workspace_provider = 'youtube';
      s.jobs = [
        {
          ...previewJob('a'.repeat(32), '待核对的原请求'),
          state: 'error',
          error_code: 'ai_result_unknown',
        },
        completed,
      ];
    },
    { youtubeAccount: activeAccount },
  );
  await page.goto('/');
  await expect(navigation(page).getByRole('button', { name: '任务工作台' })).toBeEnabled();
  await expect(page.getByText('星空下的约定', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('待核对的原请求', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('暂时无法读取账号')).toHaveCount(0);
});
test('上传封面切换到已发布后解除关闭保护，旧生图时限不属于上传', async ({ page }) => {
  await installBridge(page, true, (s) => {
    s.jobs = [
      {
        ...previewJob('b'.repeat(32), '星空下的约定'),
        state: 'running',
        stage: 'thumbnail',
        action: 'resource_publish',
        stage_timeout: 600,
        stage_started_at: Date.now() / 1000 - 654,
      },
    ];
    s.active = s.jobs[0].id;
  });
  await page.goto('/');
  await expect(page.getByRole('button', { name: '暂停任务', exact: true })).toBeVisible();
  await page
    .getByRole('button', { name: /^星空下的约定/ })
    .first()
    .click();
  const activity = page
    .getByRole('region', { name: '当前任务' })
    .getByRole('region', { name: '任务进度' });
  await expect(activity).toContainText('上传封面');
  await expect.soft(activity).toContainText('网络响应较慢', { timeout: 2000 });
  await expect.soft(activity).not.toContainText('最长等待', { timeout: 800 });
  await page.evaluate((done) => {
    const s = window.__publisherTest!.snapshot;
    s.jobs[0] = done;
    s.active = null;
  }, completed);
  await expect(page.getByRole('button', { name: '暂停任务', exact: true })).toHaveCount(0, {
    timeout: 7000,
  });
  await expect(page.getByText(/状态读取暂时失败/)).toHaveCount(0);
});
test('任务数据不兼容时仍按真实后台状态保护关闭，暂停后可退出', async ({ page }) => {
  await installBridge(page, true, (s) => {
    s.jobs = [{ ...previewJob('a'.repeat(32), '测试任务'), state: 'running', stage: 'thumbnail' }];
  });
  await page.goto('/');
  const pause = page.getByRole('button', { name: '暂停任务', exact: true });
  await expect(pause).toBeVisible();
  await page.evaluate(() =>
    Object.assign(window.__publisherTest!.snapshot.jobs[0], {
      unknown_private_field: 'DO_NOT_SHOW',
    }),
  );
  await expect(page.getByText(/状态读取暂时失败/)).toBeVisible({ timeout: 7000 });
  const close = page.getByRole('button', { name: '关闭窗口', exact: true });
  await close.click();
  await expect(page.getByText(/请先暂停并等待/)).toBeVisible();
  await pause.click();
  await expect(pause).toHaveCount(0, { timeout: 5000 });
  await expect(page.getByText(/DO_NOT_SHOW/)).toHaveCount(0);
  await close.click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__publisherTest!.calls.some((c) => c.command === 'plugin:window|close'),
      ),
    )
    .toBe(true);
});
test('启动时坏记录拒绝进入工作台，仍能访问日志并重读恢复', async ({ page }) => {
  await installBridge(page, true, (s) => {
    s.jobs = [{ ...completed, upload_reset_nonce: 'damaged' }];
  });
  await page.setViewportSize({ width: 430, height: 380 });
  await page.goto('/');
  await expect(page.getByText(/数据格式/)).toBeVisible();
  await expect(navigation(page)).toHaveCount(0);
  await page.getByRole('button', { name: '打开日志目录' }).click();
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__publisherTest!.calls.some((c) => c.command === 'open_log_directory'),
      ),
    )
    .toBe(true);
  await page.evaluate((done) => {
    window.__publisherTest!.snapshot.jobs[0] = done;
  }, completed);
  await page.getByRole('button', { name: '重试读取', exact: true }).click();
  await expect(navigation(page)).toBeVisible();
});

test('启动时工作区不兼容仍可暂停后台，错误状态不放行工作台', async ({ page }) => {
  await installBridge(page, true, (s) => {
    s.jobs = [{ ...completed, state: 'running', upload_reset_nonce: 'damaged' }];
  });
  await page.setViewportSize({ width: 430, height: 380 });
  await page.goto('/');
  const pause = page.getByRole('button', { name: '暂停后台任务' });
  await expect(pause).toBeInViewport();
  await pause.click();
  await expect(page.getByRole('button', { name: '打开日志目录' })).toBeInViewport();
  await expect(navigation(page)).toHaveCount(0);
});

test('后台标记自身损坏不得解除已有的运行保护', async ({ page }) => {
  await installBridge(page, true, (s) => {
    s.jobs = [{ ...previewJob('a'.repeat(32), '仍在运行'), state: 'running', stage: 'thumbnail' }];
  });
  await page.goto('/');
  const pause = page.getByRole('button', { name: '暂停任务', exact: true });
  await expect(pause).toBeVisible();
  await page.evaluate(() => {
    const s = window.__publisherTest!.snapshot;
    s.workspace_ready = false;
    Reflect.set(s, 'background_work', { tasks: 'unknown', branding: false });
  });
  await expect(page.getByText(/数据格式/)).toBeVisible({ timeout: 7000 });
  await expect(pause).toBeVisible();
  await page.getByRole('button', { name: '关闭窗口', exact: true }).click();
  await expect(page.getByText(/请先暂停并等待/)).toBeVisible();
});

test('后台由忙到闲时，坏快照不再让账号入口重复提示暂停', async ({ page }) => {
  await installBridge(
    page,
    false,
    (s) => {
      s.account.workspace_provider = 'youtube';
      s.background_work.tasks = true;
    },
    { youtubeAccount: activeAccount },
  );
  await page.goto('/');
  const pause = page.getByRole('button', { name: /暂停后台任务|暂停任务并继续/ });
  await expect(pause).toBeVisible();
  await page.evaluate(() => Object.assign(window.__publisherTest!.snapshot, { bad_field: true }));
  await pause.click();
  await expect(pause).toHaveCount(0, { timeout: 6000 });
  await expect(navigation(page)).toHaveCount(0);
});

test('快照从空闲变成不兼容时仍能识别新任务并阻止关闭', async ({ page }) => {
  await installBridge(page, true);
  await page.goto('/');
  const close = page.getByRole('button', { name: '关闭窗口', exact: true });
  await expect(navigation(page)).toBeVisible();
  await page.evaluate(() => {
    const s = window.__publisherTest!.snapshot;
    Object.assign(s, { active: 'a'.repeat(32), bad_field: true });
  });
  await expect(page.getByText(/状态读取暂时失败/)).toBeVisible({ timeout: 7000 });
  await close.click();
  await expect(page.getByText(/请先暂停并等待/)).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.some((c) => c.command === 'plugin:window|close'),
    ),
  ).toBe(false);
});
