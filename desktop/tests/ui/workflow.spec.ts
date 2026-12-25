import { expectChoice } from '../controls';
import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import type { JobView } from '../../contracts/publisher';
function job(id: string, title: string): JobView {
  return {
    archived: false,
    id,
    name: title,
    title,
    state: 'draft',
    message: '等待准备',
    progress: 0,
    description: '合成简介',
    hashtags: [],
    publication_required: false,
    facts: '合成依据'.repeat(15),
    cover_prompt: '合成创意',
    source_url: '',
    source_title: '',
    video_path: 'C:\\synthetic\\video.mp4',
    cover_path: 'C:\\synthetic\\cover.jpg',
    reference_path: '',
    channel_id: 'UC-one',
    google_account_id: 'one',
    visibility: 'private',
    audience: 'general',
    rights: true,
    reviewed: true,
    youtube_id: '',
    stage: '',
    created: 1,
    work_dir: '',
    resolution: '',
    duration: null,
    views: null,
    demo: false,
    owner_id: 'synthetic-owner',
    product_id: 'publisher',
    history: [],
    action: null,
    error_code: '',
    run_started_at: 0,
    stage_started_at: 0,
    stage_timeout: 0,
    stage_index: 0,
    stage_count: 0,
    progress_known: false,
    ai_requests: {},
    actual_visibility: null,
    cover_uploaded: false,
    upload_locked: false,
  };
}
async function business(page: Page, recovery = false) {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_features.push('task_recovery_v1');
    snapshot.has_google_client = true;
    snapshot.google_applications = [
      { client_id: 'synthetic.apps.googleusercontent.com', label: '合成应用', updated_at: 1 },
    ];
    snapshot.jobs = [
      job('first', '第一部作品'),
      { ...job('second', '第二部作品'), reviewed: false },
    ];
    if (recovery)
      Object.assign(snapshot.jobs[0], { upload_locked: true, state: 'error', action: 'upload' });
    if (snapshot.settings) {
      snapshot.settings.channels = [
        { id: 'UC-one', name: '频道一', account_id: 'one', account_label: '账号一' },
        { id: 'UC-two', name: '频道二', account_id: 'two', account_label: '账号二' },
      ];
      snapshot.settings.google_accounts = snapshot.settings.channels.map((channel) => ({
        id: channel.account_id,
        label: channel.account_label,
        channels: [channel],
        state: 'connected',
        updated_at: 1,
      }));
      snapshot.settings.selected_channel = 'UC-one';
      snapshot.settings.selected_google_account = 'one';
    }
  });
  await page.goto('/');
}
test('Google authorization controls and failed rename retain identity, draft and modal focus', async ({
  page,
}) => {
  await business(page);
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await expect(page.getByRole('button', { name: '添加 Google 账号', exact: true })).toHaveCount(0);
  const wizard = page.getByRole('dialog', { name: '添加 Google 账号' });
  await page.getByRole('button', { name: '重新授权', exact: true }).click();
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest?.calls.filter((c) => c.command === 'connect_google').at(-1)?.args,
    ),
  ).toEqual({ account: 'one', application: '' });
  await page.evaluate(() => {
    const settings = window.__publisherTest?.snapshot.settings;
    if (settings) settings.google_needs_channel = true;
  });
  await wizard.getByRole('button', { name: '创建发布频道', exact: true }).click();
  expect(
    await page.evaluate(
      () => window.__publisherTest?.calls.filter((c) => c.command === 'open_youtube').length,
    ),
  ).toBe(1);
  await wizard.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByLabel('新任务的默认频道')).toHaveCount(0);
  const first = page.locator('.channel-identity-card');
  await first.getByRole('button', { name: '管理账号：账号一', exact: true }).click();
  await first.getByRole('button', { name: '修改账号备注', exact: true }).click();
  await page.getByLabel('账号备注（1 至 60 个字）').fill('failure');
  await page.getByRole('button', { name: '保存备注' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toHaveText('账号备注未保存，请重试。');
  await expect(page.getByLabel('账号备注（1 至 60 个字）')).toHaveValue('failure');
  await page.getByLabel('账号备注（1 至 60 个字）').fill('新备注');
  await page.waitForTimeout(2200);
  await expect(page.getByLabel('账号备注（1 至 60 个字）')).toBeFocused();
  await page.getByRole('button', { name: '保存备注' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(first.getByRole('button', { name: '管理账号：新备注', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await page.getByRole('button', { name: /^第一部作品/ }).click();
  await expectChoice(
    page.getByLabel('目标频道', { exact: true }),
    JSON.stringify(['UC-one', 'one']),
  );
});
test('batch confirmation saves current draft, lists each destination and retains selection after rejection', async ({
  page,
}) => {
  await business(page);
  await page.evaluate(() => {
    const native = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(native, 'invoke');
    const fixture = window.__publisherTest!;
    fixture.snapshot.jobs.forEach((job) => {
      job.video_available = true;
      job.cover_available = true;
    });
    Reflect.set(native, 'invoke', (command: string, args: unknown) => {
      if (command !== 'confirm_task_publish') return Reflect.apply(invoke, native, [command, args]);
      fixture.calls.push({ command, args });
      throw { code: 'operation_failed', message: '队列暂时无法写入，请重试。' };
    });
  });
  await page.getByRole('button', { name: /^第一部作品/ }).click();
  await page.getByLabel('发布标题').fill('已修改的标题');
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  await page.getByRole('button', { name: '保存并继续', exact: true }).click();
  await page.getByRole('checkbox', { name: '选择任务：第一部作品' }).check();
  await page.getByRole('checkbox', { name: '选择任务：第二部作品' }).check();
  await page.getByRole('button', { name: '批量发布 (2)', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('已修改的标题');
  await expect(dialog).toContainText('第二部作品');
  await expect(dialog).toContainText('频道一 · 私享');
  await dialog.getByRole('button', { name: '确认发布', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('队列暂时无法写入');
  await expect(page.getByRole('checkbox', { name: '选择任务：第一部作品' })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '批量发布 (2)', exact: true })).toBeFocused();
  await page.getByRole('button', { name: /^已修改的标题/ }).click();
  await expect(page.getByLabel('发布标题')).toHaveValue('已修改的标题');
});

test('workspace selection and filters survive navigation and prune removed jobs', async ({
  page,
}) => {
  await business(page);
  await page.getByRole('checkbox', { name: '选择任务：第一部作品' }).check();
  await page.getByRole('checkbox', { name: '选择任务：第二部作品' }).check();
  await page.getByLabel('搜索任务').fill('作品');
  await page.getByRole('button', { name: /^待准备/ }).click();
  await page.getByRole('button', { name: /^第一部作品/ }).click();
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await expect(page.getByLabel('发布标题')).toHaveValue('第一部作品');
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  await expect(page.getByLabel('搜索任务')).toHaveValue('作品');
  await expect(page.getByRole('button', { name: /^待准备/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('checkbox', { name: '选择任务：第一部作品' })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: '选择任务：第二部作品' })).toBeChecked();
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (snapshot) snapshot.jobs = snapshot.jobs.filter((job) => job.id !== 'first');
  });
  await page.waitForTimeout(2200);
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await expect(page.getByText('已选择 1 项', { exact: true })).toBeVisible();
  await expect(page.getByLabel('发布标题')).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: '选择任务：第二部作品' })).toBeChecked();
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (snapshot) snapshot.account.profile_key = 'another-profile';
  });
  await expect(page.getByLabel('搜索任务')).toHaveValue('');
  await expect(page.getByRole('button', { name: /^全部任务 [0-9]+$/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('checkbox', { name: '选择任务：第二部作品' })).not.toBeChecked();
});

test('logging out clears workspace view even when the same account returns', async ({ page }) => {
  await installBridge(
    page,
    true,
    (snapshot) => {
      snapshot.jobs = [job('first', '第一部作品')];
    },
    { loginSucceeds: true },
  );
  await page.goto('/');
  await page.getByRole('checkbox', { name: '选择任务：第一部作品' }).check();
  await page.getByLabel('搜索任务').fill('作品');
  await page.getByRole('button', { name: /^待准备/ }).click();
  await page.getByRole('button', { name: /^第一部作品/ }).click();
  await page.getByRole('button', { name: '账号与授权', exact: true }).click();
  await page.getByRole('button', { name: '账号菜单', exact: true }).click();
  await page.getByRole('menuitem', { name: '退出登录', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: '退出登录', exact: true }).click();
  await page.getByLabel('邮箱', { exact: true }).fill('test@example.test');
  await page.getByLabel('密码', { exact: true }).fill('synthetic-password');
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page.getByLabel('搜索任务')).toHaveValue('');
  await expect(page.getByRole('button', { name: /^全部任务 [0-9]+$/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByRole('checkbox', { name: '选择任务：第一部作品' })).not.toBeChecked();
  await expect(page.getByLabel('发布标题')).toHaveCount(0);
});
test('recovery requires explicit second confirmation and retains inputs when recheck fails', async ({
  page,
}) => {
  await business(page, true);
  await page.getByRole('button', { name: /^第一部作品/ }).click();
  await page.getByRole('button', { name: '核对上传结果' }).click();
  await page.getByLabel('已上传视频的 ID 或链接').fill('ABCDEFGHIJK');
  await page.getByRole('button', { name: '检查视频', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('可见性：私享');
  await page.getByLabel('已上传视频的 ID 或链接').fill('ZYXWVUTSRQP');
  await expect(page.getByRole('button', { name: '绑定并保留待继续状态' })).toHaveCount(0);
  await page.getByLabel('已上传视频的 ID 或链接').fill('ABCDEFGHIJK');
  await page.getByRole('button', { name: '检查视频', exact: true }).click();
  await page.getByRole('button', { name: '绑定并保留待继续状态' }).click();
  await expect(page.getByRole('dialog')).toContainText('确认这是当前任务已经上传的视频');
  expect(
    await page.evaluate(
      () => window.__publisherTest?.calls.filter((c) => c.command === 'bind_recovery').length,
    ),
  ).toBe(0);
  await page.getByRole('button', { name: '确认绑定视频' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('标题与上传任务不一致');
  await expect(page.getByLabel('已上传视频的 ID 或链接')).toHaveValue('ABCDEFGHIJK');
  await page.getByRole('button', { name: '解除旧上传会话', exact: true }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('人工核对');
  await page.getByLabel('完整任务标题（解除旧会话时填写）').fill('第一部作品');
  await page.getByRole('checkbox', { name: '我已在 Studio 人工核对，确认该视频不存在。' }).check();
  await page.getByRole('button', { name: '解除旧上传会话', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('判断错误可能导致重复上传');
  await page.getByRole('button', { name: '确认解除旧会话' }).click();
  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('会话仍存在');
  await expect(page.getByLabel('完整任务标题（解除旧会话时填写）')).toHaveValue('第一部作品');
});
test('business pages fit narrow windows in both themes and keep polling focus', async ({
  page,
}, testInfo) => {
  await business(page);
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 760, height: 560 });
    await page.getByRole('button', { name: '发布频道', exact: true }).click();
    await expect(page.getByRole('heading', { name: '发布频道', exact: true })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`channels-${scheme}-760.png`) });
    await page.getByRole('button', { name: '任务工作台', exact: true }).click();
    if (await page.getByRole('button', { name: '返回任务列表', exact: true }).count())
      await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
    await page.getByRole('button', { name: /^第一部作品/ }).click();
    await page.getByLabel('发布标题').focus();
    await page.waitForTimeout(2200);
    await expect(page.getByLabel('发布标题')).toBeFocused();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`workspace-${scheme}-760.png`) });
  }
});

test('polling updates real stages without replacing task focus; AI has no percent and locked resume never saves', async ({
  page,
}) => {
  await business(page);
  const selected = page.getByRole('button', { name: /^第一部作品/ });
  await selected.click();
  const title = page.getByLabel('发布标题');
  await title.focus();
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) job.title = '后台完成的新标题';
  });
  await expect(title).toHaveValue('后台完成的新标题');
  await expect(title).toBeFocused();
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (snapshot) {
      Object.assign(snapshot.jobs[0], {
        state: 'running',
        action: 'prepare',
        stage: 'text',
        stage_index: 3,
        stage_count: 4,
        stage_timeout: 600,
        stage_started_at: Date.now() / 1000 - 125,
        progress: 87,
        progress_known: false,
      });
      snapshot.active = 'first';
    }
  });
  const activity = page
    .getByRole('region', { name: '当前任务' })
    .getByRole('region', { name: '任务进度' });
  await expect(activity).toContainText('第 3/4 步');
  await expect(activity).toContainText('当前步骤用时 2 分');
  await page.getByRole('button', { name: '执行记录', exact: true }).click();
  const history = page.getByRole('dialog', { name: '执行记录' });
  await expect(history.locator('.activity-steps li')).toHaveCount(4);
  await history.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(activity.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
  await expect(activity).not.toContainText('87%');
  await page.getByRole('button', { name: '暂停任务', exact: true }).click();
  await expect(activity).toContainText('已暂停');
  await expect(activity.getByRole('progressbar')).toHaveCount(0);
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) Object.assign(job, { state: 'error', action: 'upload', upload_locked: true });
  });
  await expect(title).toBeDisabled();
  await page
    .getByRole('group', { name: '执行操作' })
    .getByRole('button', { name: '继续上传', exact: true })
    .click();
  await page.getByRole('button', { name: '确认发布', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(
    await page.evaluate(
      () => window.__publisherTest?.calls.filter((c) => c.command === 'save_job').length,
    ),
  ).toBe(0);
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest?.calls.filter((c) => c.command === 'confirm_task_publish').length,
    ),
  ).toBe(1);
});
