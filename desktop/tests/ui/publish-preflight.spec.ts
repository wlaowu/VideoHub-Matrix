import { expect, test, type Page } from '@playwright/test';
import type { JobView } from '../../contracts/publisher';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

const id = 'a'.repeat(32);
const scope = 'synthetic-session-scope';
const title = '上传预检合成故事';

async function install(page: Page, patch: Partial<JobView> = {}) {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_features.push(
      'publish_preflight_v1',
      'publication_copy_v1',
      'publisher_material_modes_v1',
    );
    snapshot.jobs = [
      {
        ...previewJob(id, title),
        audience: 'general',
        video_available: true,
        cover_available: true,
        cover_path: 'C:/synthetic/cover.jpg',
        ...patch,
      },
    ];
    if (!snapshot.settings) throw Error('settings');
    snapshot.settings.channels = [
      { id: 'UC-test', name: '合成频道', account_id: 'test-account', account_label: '' },
    ];
  });
  await page.goto('/');
  await expect(page.getByRole('row').filter({ hasText: title })).toBeVisible();
}

async function calls(page: Page) {
  return page.evaluate(() => window.__publisherTest!.calls);
}

test('预览和取消只读，再次确认时只提交预览中的成品守卫', async ({ page }) => {
  await install(page, {
    rights: false,
    reviewed: false,
    cleanup_approval: 'existing-fingerprint',
    description: '将要发布的完整简介',
    hashtags: ['合成'],
    source_tags: ['合成关键词'],
    publication: { draft_id: 'draft', revision: 7, profile_revision: 1, channel_id: 'UC-test' },
  });
  const before = await page.evaluate(() =>
    structuredClone(window.__publisherTest!.snapshot.jobs[0]),
  );
  const publish = page.getByRole('button', { name: '发布', exact: true });
  await publish.click();
  const dialog = page.getByRole('dialog', { name: '确认发布到 YouTube' });
  await expect(dialog).toContainText(title);
  await expect(dialog).toContainText('合成频道');
  await expect(dialog).toContainText('将要发布的完整简介');
  await expect(dialog).toContainText('#合成');
  await expect(dialog).toContainText('合成关键词');
  await expect(dialog.getByRole('img')).toBeVisible();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.__publisherTest!.snapshot.jobs[0])).toEqual(before);
  expect(
    (await calls(page)).filter(({ command }) =>
      [
        'save_job',
        'archive_jobs',
        'publisher_publication',
        'confirm_task_publish',
        'run_job',
        'run_batch',
      ].includes(command),
    ),
  ).toEqual([]);
  await publish.click();
  await dialog.getByRole('button', { name: '确认发布' }).click();
  await expect(dialog).toHaveCount(0);
  const operations = await calls(page);
  expect(operations.filter(({ command }) => command === 'confirm_task_publish')).toEqual([
    {
      command: 'confirm_task_publish',
      args: {
        sessionScope: scope,
        jobs: [
          {
            job_id: id,
            google_account_id: 'test-account',
            channel_id: 'UC-test',
            audience: 'general',
            visibility: 'private',
            draft_id: 'draft',
            draft_revision: 7,
            text_digest: '1'.repeat(64),
            cover_digest: '2'.repeat(64),
            state_digest: '3'.repeat(64),
          },
        ],
      },
    },
  ]);
  expect(
    operations.some(({ command }) => ['run_job', 'run_batch', 'save_job'].includes(command)),
  ).toBe(false);
});

test('编辑中的标题必须显式保存，直接发布不能代签或保存草稿', async ({ page }) => {
  await install(page);
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByLabel('发布标题').fill('尚未保存的标题');
  const publish = page.getByRole('button', { name: '发布到 YouTube', exact: true });
  if (await publish.isEnabled()) await publish.click();
  await expect(page.getByRole('dialog', { name: '确认发布到 YouTube' })).toHaveCount(0);
  expect(
    (await calls(page)).some(({ command }) =>
      ['save_job', 'preview_task_publish', 'confirm_task_publish', 'run_job'].includes(command),
    ),
  ).toBe(false);
  expect((await page.evaluate(() => window.__publisherTest!.snapshot.jobs[0])).title).toBe(title);
});

test('行内发布遇到缺频道自动进详情并聚焦频道选择', async ({ page }) => {
  await install(page, { channel_id: '', google_account_id: '' });
  await page.evaluate(() => {
    window.__publisherTest!.preflight = {
      ready: false,
      blocker: {
        code: 'publish_validation',
        message: '请选择目标频道。',
        target: 'publish',
      },
    };
  });
  await page.getByRole('button', { name: '发布', exact: true }).click();
  await expect(page.getByLabel('上传前检查')).toContainText('请选择目标频道');
  await expect(page.getByRole('button', { name: '目标频道', exact: true })).toBeFocused();
  await expect(page.getByRole('dialog', { name: '确认发布到 YouTube' })).toHaveCount(0);
  expect(
    (await calls(page)).some(({ command }) =>
      ['confirm_task_publish', 'run_job'].includes(command),
    ),
  ).toBe(false);
});

for (const missing of ['封面', '视频'] as const) {
  test(`预检准确定位缺少的${missing}，保持单屏编辑且禁止入队`, async ({ page }) => {
    await install(
      page,
      missing === '封面' ? { cover_available: false } : { video_available: false },
    );
    await page.evaluate((missing) => {
      window.__publisherTest!.preflight = {
        ready: false,
        blocker: {
          code: 'publish_validation',
          message: `本地${missing}尚未就绪，请补齐后上传。`,
          target: 'content',
        },
      };
    }, missing);
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    await page.getByRole('button', { name: '发布到 YouTube', exact: true }).click();
    await expect(page.getByLabel('上传前检查')).toContainText(`${missing}尚未就绪`);
    await expect(
      page.locator(missing === '封面' ? '#job-cover-import' : '#job-video-readiness'),
    ).toBeFocused();
    await expect(page.getByRole('dialog', { name: '确认发布到 YouTube' })).toHaveCount(0);
    expect(
      (await calls(page)).some(({ command }) =>
        ['confirm_task_publish', 'run_job'].includes(command),
      ),
    ).toBe(false);
  });
}

test('同账号换会话时丢弃迟到预检', async ({ page }) => {
  await install(page);
  await page.evaluate(() => {
    window.__publisherTest!.delayPreflight = true;
  });
  await page.getByRole('button', { name: '发布', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => !!window.__publisherTest?.releasePreflight))
    .toBe(true);
  await page.evaluate(() => {
    window.__publisherTest!.snapshot.account.session_scope = 'new-session';
    window.__publisherTest!.releasePreflight?.();
  });
  await expect(page.getByRole('button', { name: '发布', exact: true })).toBeEnabled();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(
    (await calls(page)).some(({ command }) =>
      ['confirm_task_publish', 'run_job'].includes(command),
    ),
  ).toBe(false);
});

test('阻塞中的 AI 请求维持原待核对状态，不提交新的核准或上传', async ({ page }) => {
  await install(page, {
    material_mode: 'ai_regenerate',
    text_policy: 'material_modes_v1',
    source_url: 'https://youtu.be/AAAAAAAAAAA',
    ai_requests: {
      text: { fingerprint: 'old', key: 'old-request', state: 'pending', prompt_version: 1 },
    },
  });
  await page.evaluate(() => {
    const native = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(native, 'invoke');
    Reflect.set(native, 'invoke', (command: string, args: unknown) => {
      if (command !== 'publisher_publication')
        return Reflect.apply(invoke, native, [command, args]);
      window.__publisherTest!.calls.push({ command, args });
      return Promise.resolve({
        ...(JSON.stringify(args).includes('"paid_status"')
          ? { paid_requests: [{ target: 'task_text', key: 'old-request' }] }
          : {}),
        draft: null,
        job: null,
        description: null,
        settings: { version: 3, profiles: [] },
      });
    });
    window.__publisherTest!.preflight = {
      ready: false,
      blocker: {
        code: 'ai_request_pending',
        message: '原生成请求尚未核对，请先恢复或核对结果。',
        target: 'content',
      },
    };
  });
  await page.getByRole('button', { name: '发布', exact: true }).click();
  await expect(page.getByLabel('上传前检查')).toContainText('原生成请求尚未核对');
  await expect(page.getByRole('region', { name: 'AI 素材生成异常' })).toContainText(
    'AI 任务文案待核对',
  );
  const operations = await calls(page);
  expect(
    operations.some(
      ({ command, args }) =>
        command === 'publisher_publication' &&
        !['"inspect"', '"paid_status"'].some((kind) => JSON.stringify(args).includes(kind)),
    ),
  ).toBe(false);
  expect(
    operations.some(({ command }) =>
      ['save_job', 'run_job', 'confirm_task_publish'].includes(command),
    ),
  ).toBe(false);
});

test('同名封面被替换后拒绝旧确认，用户可以取消并重新预览', async ({ page }) => {
  await install(page);
  await page.evaluate(() => {
    const native = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(native, 'invoke');
    Reflect.set(native, 'invoke', (command: string, args: unknown) => {
      if (command === 'confirm_task_publish') {
        window.__publisherTest!.calls.push({ command, args });
        throw {
          code: 'publish_preview_changed',
          message: '成品、发布设置或任务状态已变化，请重新预览。',
        };
      }
      return Reflect.apply(invoke, native, [command, args]);
    });
  });
  await page.getByRole('button', { name: '发布', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '确认发布到 YouTube' });
  await dialog.getByRole('button', { name: '确认发布', exact: true }).click();
  await expect(dialog).toContainText('请重新预览');
  expect(
    (await calls(page)).filter(({ command }) => command === 'confirm_task_publish'),
  ).toHaveLength(1);
  expect((await page.evaluate(() => window.__publisherTest!.snapshot.jobs[0])).rights).toBe(false);
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await page.getByRole('button', { name: '发布', exact: true }).click();
  await expect(dialog).toBeVisible();
  expect(
    (await calls(page)).filter(({ command }) => command === 'preview_task_publish'),
  ).toHaveLength(2);
});

test('封面预览无法显示时禁止确认并给出修复入口', async ({ page }) => {
  await install(page);
  await page.evaluate(() => {
    const native = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(native, 'invoke');
    Reflect.set(native, 'invoke', async (command: string, args: unknown) => {
      const result = await Reflect.apply(invoke, native, [command, args]);
      return command === 'preview_task_publish'
        ? { ...result, cover_data_url: 'data:image/jpeg;base64,WA==' }
        : result;
    });
  });
  await page.getByRole('button', { name: '发布', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '确认发布到 YouTube' });
  await expect(dialog).toContainText('封面无法显示');
  await expect(dialog.getByRole('button', { name: '确认发布', exact: true })).toBeDisabled();
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  expect((await calls(page)).some(({ command }) => command === 'confirm_task_publish')).toBe(false);
});

for (const blocker of [
  { code: 'publish_validation', message: '本地视频尚未就绪，请先补齐。', target: 'content' },
  { code: 'google_binding_invalid', message: '任务绑定已失效。', target: 'account' },
  { code: 'channel_theater_required', message: '任务剧场与绑定频道不一致。', target: 'account' },
] as const) {
  test(`2.0 直传阻断在对照详情提示 ${blocker.code}`, async ({ page }) => {
    await installBridge(page, true, (snapshot) => {
      snapshot.account.workspace_provider = 'youtube';
      snapshot.jobs = [{ ...previewJob(id, title), video_available: true, cover_available: true }];
    });
    await page.goto('/');
    await page.evaluate((blocker) => {
      window.__publisherTest!.preflight = { ready: false, blocker };
    }, blocker);
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    await page.getByRole('button', { name: '发布到 YouTube', exact: true }).click();
    await expect(page.getByLabel('上传前检查')).toContainText(blocker.message);
    await expect(page.getByRole('dialog', { name: '确认发布到 YouTube' })).toHaveCount(0);
    expect(
      (await calls(page)).filter((call) => call.command === 'publish_manual_tasks'),
    ).toHaveLength(1);
    expect((await page.evaluate(() => window.__publisherTest!.snapshot.jobs[0])).state).toBe(
      'draft',
    );
  });
}
