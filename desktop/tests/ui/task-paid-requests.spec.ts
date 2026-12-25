import { test, expect, type Page } from '@playwright/test';
import { jobSchema, type JobView } from '../../contracts/publisher';
import {
  publicationDraftSchema,
  type PaidRequest,
  type PublicationCommand,
} from '../../contracts/publication-copy';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';
import images from '../../contracts/fixtures/image-compatibility.json' with { type: 'json' };

declare global {
  interface Window {
    __releaseTaskPaid?: () => void;
  }
}

async function open(
  page: Page,
  options: {
    requests?: PaidRequest[];
    poster?: boolean;
    coverRecovery?: boolean;
    job?: Partial<JobView>;
    holdResolution?: boolean;
    openEditor?: boolean;
    visualPreview?: boolean;
  } = {},
) {
  await installBridge(page, true, (snapshot) => {
    snapshot.account.workspace_provider = 'youtube';
    snapshot.workspace_features.push('local_workspace_v1', 'publisher_material_modes_v1');
    snapshot.jobs = [
      {
        ...previewJob('a'.repeat(32), '测试任务'),
        material_mode: 'ai_regenerate',
        source_url: 'https://youtu.be/AAAAAAAAAAA',
        source_cover_path: 'source-poster.jpg',
        video_available: true,
        cover_path: 'current.jpg',
        cover_available: true,
        reviewed: true,
        text_approval_valid: true,
        ...options.job,
      },
    ];
  });
  await page.addInitScript(
    ({ requests, poster, coverRecovery, jpeg, jobKeys, holdResolution, visualPreview }) => {
      const test = window.__publisherTest!;
      const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
      const invoke = Reflect.get(bridge, 'invoke');
      const reply = {
        settings: { version: 1, profiles: [] },
        job: null,
        draft: null,
        description: null,
      };
      Reflect.set(
        bridge,
        'invoke',
        async (name: string, args: { command?: PublicationCommand; kind?: string }) => {
          if (name === 'preview_original' || (visualPreview && name === 'preview')) {
            const canvas = document.createElement('canvas');
            canvas.width = name === 'preview' ? 960 : args.kind === 'cover' ? 1920 : 1440;
            canvas.height = name === 'preview' ? 540 : 1080;
            const draw = canvas.getContext('2d')!;
            const sky = draw.createLinearGradient(0, 0, canvas.width, canvas.height);
            sky.addColorStop(0, '#121d35');
            sky.addColorStop(0.62, '#52708c');
            sky.addColorStop(1, '#a36c54');
            draw.fillStyle = sky;
            draw.fillRect(0, 0, canvas.width, canvas.height);
            draw.fillStyle = '#eff4ff';
            draw.font = `${(canvas.height / 1080) * 64}px sans-serif`;
            draw.fillText(
              args.kind === 'cover' ? 'HARBOR STORIES' : 'SOURCE FRAME',
              0.06 * canvas.width,
              0.88 * canvas.height,
            );
            if (name === 'preview') return canvas.toDataURL('image/jpeg');
            test.calls.push({ command: name, args });
            return {
              data: canvas.toDataURL('image/jpeg'),
              width: canvas.width,
              height: canvas.height,
            };
          }
          if (name === 'preview' && args.kind === 'cover') return 'data:image/jpeg;base64,' + jpeg;
          if (name === 'preview' && args.kind === 'reference') {
            const key =
              test.snapshot.jobs[0].reference_path || test.snapshot.jobs[0].source_cover_path;
            return key && 'data:image/jpeg;base64,' + jpeg + '#' + key;
          }
          if (name === 'deleted_jobs') return [];
          if (name === 'choose_image') {
            test.calls.push({ command: name, args });
            const job = test.snapshot.jobs[0];
            if (args.kind === 'reference' && !coverRecovery) {
              poster = true;
              return null;
            }
            if (args.kind === 'reference') {
              poster = true;
              job.reference_path = 'updated-reference.jpg';
            } else {
              job.cover_path = 'manual-replacement.jpg';
              job.cover_available = true;
            }
            job.reviewed = false;
            return Object.fromEntries(jobKeys.map((key) => [key, Reflect.get(job, key)]));
          }
          const command = args?.command;
          if (name !== 'publisher_publication' || !command)
            return Reflect.apply(invoke, bridge, [name, args]);
          test.calls.push({ command: name, args });
          if (command.kind === 'paid_status')
            return {
              ...reply,
              paid_requests: requests,
              source_poster_available: poster,
              cover_recovery_available: coverRecovery,
            };
          if (command.kind === 'resolve_paid') {
            const match = requests.find(
              (r) => r.target === command.target && r.key === command.key,
            );
            if (!match) throw { code: 'stale_request', message: '请重新核对原请求' };
            if (holdResolution)
              await new Promise<void>((resolve) => {
                window.__releaseTaskPaid = resolve;
              });
            requests = requests.filter((r) => r !== match);
            if (
              !command.retry &&
              match.target.endsWith('_cover') &&
              !test.snapshot.jobs[0].cover_path
            )
              coverRecovery = true;
            await new Promise((r) => setTimeout(r, 100));
            return reply;
          }
          return reply;
        },
      );
    },
    {
      requests: options.requests ?? [],
      poster: options.poster ?? true,
      coverRecovery: options.coverRecovery ?? false,
      jpeg: images.cases[0].jpeg_base64,
      jobKeys: Object.keys(jobSchema.shape),
      holdResolution: options.holdResolution ?? false,
      visualPreview: options.visualPreview ?? false,
    },
  );
  await page.goto('/');
  if (options.openEditor !== false)
    await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
}

async function commands(page: Page) {
  return page.evaluate(() =>
    window
      .__publisherTest!.calls.filter((c) => c.command === 'publisher_publication')
      .map((c) => Reflect.get(c.args as object, 'command') as PublicationCommand)
      .filter((c) => c.kind === 'resolve_paid'),
  );
}

test('YouTube 单条发布遇原请求核对时打开任务详情并聚焦原请求', async ({ page }) => {
  await open(page, {
    openEditor: false,
    requests: [{ target: 'task_text', key: 'original-text-key' }],
  });
  await page.evaluate(() => {
    window.__publisherTest!.preflight = {
      ready: false,
      blocker: {
        code: 'ai_request_pending',
        message: '原生成请求尚未核对，请先恢复或核对结果。',
        target: 'content',
      },
    };
  });
  await page
    .getByRole('row')
    .filter({ hasText: '测试任务' })
    .getByRole('button', { name: /发布|继续处理/ })
    .click();
  const area = page.getByRole('region', { name: 'AI 素材生成异常' });
  await expect(area).toBeFocused();
  await expect(area.getByRole('group', { name: '任务文案' })).toBeVisible();
  const calls = await page.evaluate(() =>
    window.__publisherTest!.calls.map(({ command }) => command),
  );
  expect(calls.filter((command) => command === 'publish_manual_tasks')).toHaveLength(1);
  expect(calls).not.toContain('run_job');
  expect(calls).not.toContain('publisher_billing');
});

test('远端视频仍待封面时可以导入补传封面，普通文案字段继续锁定', async ({ page }) => {
  await open(page, {
    job: {
      youtube_id: 'ABCDEFGHIJK',
      cover_uploaded: false,
      upload_locked: true,
      video_available: false,
      cover_available: false,
      cover_path: '',
      state: 'paused',
      stage: 'thumbnail',
    },
  });
  const title = page.getByRole('textbox', { name: '发布标题' });
  await expect(title).toHaveAttribute('readonly', '');
  await page.getByRole('button', { name: '导入补传封面' }).click();
  await expect(page.getByText('封面已导入，继续发布时将补传到原视频。')).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter(({ command }) =>
        ['choose_image', 'save_job', 'run_job'].includes(command),
      ),
    ),
  ).toEqual([{ command: 'choose_image', args: { id: 'a'.repeat(32), kind: 'cover' } }]);
});

test('双行发布标题以 Unicode 码点计数并把粘贴换行转为空格', async ({ page }) => {
  await open(page);
  const title = page.getByRole('textbox', { name: '发布标题' });
  await expect(title).toHaveAttribute('rows', '2');
  await title.fill('港口\n来信 ' + '🎬'.repeat(100));
  const value = await title.inputValue();
  expect(value.startsWith('港口 来信 ')).toBe(true);
  expect(Array.from(value)).toHaveLength(100);
  await expect(page.locator('#job-title-count')).toHaveText('100 / 100');
});

test('原请求元数据同时兼容旧任务和已记录上游号、人工结清的新任务及草稿', () => {
  const legacy = { state: 'pending', key: 'previous', fingerprint: 'digest' };
  const current = { ...legacy, state: 'failed', upstream_request_id: 'up-1', abandoned: true };
  for (const request of [legacy, current]) {
    expect(jobSchema.shape.ai_requests.parse({ text: request }).text).toMatchObject(request);
    expect(publicationDraftSchema.shape.cover_request.parse(request)).toMatchObject(request);
  }
});

test('显式重抽失败后可取消，继续预览已有封面', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const test = window.__publisherTest!;
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = Reflect.get(bridge, 'invoke');
    Reflect.set(bridge, 'invoke', (name: string, args: unknown) => {
      if (name === 'preview')
        return 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLttAAAAABJRU5ErkJggg==';
      if (name === 'run_job') {
        test.calls.push({ command: name, args });
        throw { code: 'ai_unavailable', message: '封面服务暂不可用' };
      }
      return Reflect.apply(original, bridge, [name, args]);
    });
  });
  const image = page.getByAltText('发布封面预览');
  await expect(image).toBeVisible();
  const src = await image.getAttribute('src');
  await page.getByRole('button', { name: '重绘封面', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '重新生成发布封面' });
  await expect(dialog).toContainText('付费请求');
  await dialog.getByRole('button', { name: '继续更新' }).click();
  await expect(dialog).toContainText('封面服务暂不可用');
  await dialog.getByRole('button', { name: '取消' }).click();
  expect(await image.getAttribute('src')).toEqual(src);
  const runs = await page.evaluate(() =>
    window.__publisherTest!.calls.filter((c) => c.command === 'run_job').map((c) => c.args),
  );
  expect(runs).toEqual([{ id: 'a'.repeat(32), action: 'cover' }]);
});

test('异常文案与封面展示明确错误原因且隐藏内部流水号；双击重新生成只提交一次裁决', async ({
  page,
}) => {
  await open(page, {
    requests: [
      { target: 'draft_cover', key: 'cover-previous', upstream_request_id: 'trace-cover' },
      { target: 'task_text', key: 'text-previous' },
    ],
  });
  const section = page.getByRole('region', { name: 'AI 素材生成异常' });
  const cover = section.getByRole('group', { name: '草稿海报' });
  await expect(cover).toContainText('AI 海报封面待核对');
  await expect(section).toContainText('原请求结果尚未确认');
  await expect(section).not.toContainText('cover-previous');
  await expect(section).not.toContainText('trace-cover');
  await expect(section).not.toContainText('请前往积分中心核对平台结算流水。');
  await expect(page.getByRole('button', { name: '重绘封面', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '重写文案' })).toBeDisabled();
  await cover.getByRole('button', { name: '核对原请求' }).dblclick();
  const review = page.getByRole('dialog', { name: '核对 AI 原请求' });
  await expect(review).toContainText('cover-previous');
  await expect(review).toContainText('trace-cover');
  await expect(review).toContainText('可能再次计费');
  expect(await commands(page)).toEqual([]);
  await review.getByRole('button', { name: '确认重新生成' }).click();
  await expect(cover).toHaveCount(0);
  await expect(section.getByRole('group', { name: '任务文案' })).toContainText('AI 任务文案待核对');
  expect(await commands(page)).toEqual([
    {
      kind: 'resolve_paid',
      job: 'a'.repeat(32),
      target: 'draft_cover',
      key: 'cover-previous',
      retry: true,
    },
  ]);
  expect(
    await page.evaluate(() => window.__publisherTest!.calls.some((c) => c.command === 'run_job')),
  ).toBe(false);
});

test('HTTP 502 仅查看原请求，详情底栏与取消均不会重发生成', async ({ page }) => {
  await open(page, {
    job: {
      state: 'error',
      error_code: 'ai_result_unknown',
      message: 'AI 网关响应异常（HTTP 502），生成结果未确认。请先核对原请求，系统不会自动重发。',
    },
    requests: [
      { target: 'draft_text', key: 'original-id', upstream_request_id: 'original-upstream' },
    ],
  });
  const section = page.getByRole('region', { name: 'AI 素材生成异常' });
  await expect(section).toContainText('HTTP 502');
  await page.getByRole('button', { name: '查看待核对请求' }).click();
  await expect(section).toBeFocused();
  await section.getByRole('button', { name: '核对原请求' }).click();
  const dialog = page.getByRole('dialog', { name: '核对 AI 原请求' });
  await expect(dialog).toContainText('original-upstream');
  await dialog.getByRole('button', { name: '返回' }).click();
  await expect(dialog).toHaveCount(0);
  expect(await commands(page)).toEqual([]);
  await expect(section).toBeVisible();
});

test('旧 key 被拒绝时重新读取状态，只能由用户裁决最新请求', async ({ page }) => {
  await open(page, { requests: [{ target: 'task_text', key: 'old-key' }] });
  const pending = page.getByRole('region', { name: 'AI 素材生成异常' });
  await expect(pending).toContainText('AI 任务文案待核对');
  await page.evaluate(() => {
    const test = window.__publisherTest!;
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const original = Reflect.get(bridge, 'invoke');
    let stale = false;
    Reflect.set(bridge, 'invoke', async (name: string, args: { command?: PublicationCommand }) => {
      const command = args?.command;
      if (name === 'publisher_publication' && command?.kind === 'resolve_paid') {
        test.calls.push({ command: name, args });
        if (!stale) {
          stale = true;
          throw { code: 'request_changed', message: '生成状态已更新，请再次点击重试。' };
        }
        return {
          settings: { version: 1, profiles: [] },
          job: null,
          draft: null,
          description: null,
        };
      }
      const reply = await Reflect.apply(original, bridge, [name, args]);
      if (stale && name === 'publisher_publication' && command?.kind === 'paid_status') {
        return {
          ...reply,
          paid_requests: [
            { target: 'task_text', key: 'new-key', upstream_request_id: 'trace-new' },
          ],
        };
      }
      return reply;
    });
  });
  await pending.getByRole('button', { name: '改用手工素材' }).click();
  await expect(pending).toContainText('生成状态已更新，请再次点击重试。');
  await pending.getByRole('button', { name: '改用手工素材' }).click();
  expect(await commands(page)).toEqual([
    {
      kind: 'resolve_paid',
      job: 'a'.repeat(32),
      target: 'task_text',
      key: 'old-key',
      retry: false,
    },
    {
      kind: 'resolve_paid',
      job: 'a'.repeat(32),
      target: 'task_text',
      key: 'new-key',
      retry: false,
    },
  ]);
});

test('手工结清后能编辑、导入封面，再免弹窗直发', async ({ page }) => {
  await open(page, {
    requests: [{ target: 'draft_text', key: 'text-1', upstream_request_id: 'upstream-1' }],
  });
  await page.getByRole('button', { name: '改用手工素材' }).click();
  await expect(page.getByRole('region', { name: 'AI 素材生成异常' })).toHaveCount(0);
  await page.getByLabel('发布标题').fill('手工标题');
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.getByRole('button', { name: '重绘封面', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '导入封面', exact: true }).click();
  await page
    .getByRole('dialog', { name: '确认更新已有素材' })
    .getByRole('button', { name: '继续更新' })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => window.__publisherTest?.snapshot.jobs[0].cover_path))
    .toBe('manual-replacement.jpg');
  await expect(page.getByAltText('发布封面预览')).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls.filter((c) => c.command === 'choose_image').map((c) => c.args),
    ),
  ).toEqual([{ id: 'a'.repeat(32), kind: 'cover' }]);
  await page.getByRole('button', { name: '发布到 YouTube', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '确认发布到 YouTube' })).toHaveCount(0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.__publisherTest!.calls.filter((c) => c.command === 'publish_manual_tasks').length,
      ),
    )
    .toBe(1);
  expect(await commands(page)).toEqual([
    {
      kind: 'resolve_paid',
      job: 'a'.repeat(32),
      target: 'draft_text',
      key: 'text-1',
      retry: false,
    },
  ]);
  expect(
    await page.evaluate(() => window.__publisherTest!.calls.some((c) => c.command === 'run_job')),
  ).toBe(false);
});

test('沿用原素材仅保留最终封面操作，未决封面可选择手工结清', async ({ page }) => {
  await open(page, {
    job: { material_mode: 'reuse_source' },
    poster: false,
    requests: [{ target: 'task_cover', key: 'old-cover' }],
  });
  await expect(page.getByRole('button', { name: '重绘封面', exact: true })).toHaveCount(0);
  await expect(page.getByText('参考图高级设置')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '补充原始参考图' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '核对原请求' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '改用手工素材' })).toBeEnabled();
  await expect(page.getByRole('button', { name: '导入封面' })).toBeDisabled();
});

test('YouTube 有成品封面时可重绘和导入，历史海报缺失不产生补图入口', async ({ page }) => {
  await open(page, { poster: false });
  const output = page.getByRole('region', { name: 'AI 爆款成品' });
  await expect(output.getByRole('button', { name: '重绘封面' })).toBeEnabled();
  await expect(output.getByRole('button', { name: '导入封面' })).toBeEnabled();
  await expect(output.getByText('原海报读取失败')).toHaveCount(0);
  await expect(output.getByRole('button', { name: '补充原始参考图' })).toHaveCount(0);
});

test('YouTube 尚无成品封面时历史海报失败不显示任何封面操作', async ({ page }) => {
  await open(page, {
    poster: false,
    job: { cover_path: '', cover_available: false, reference_path: '', source_cover_path: '' },
  });
  const output = page.getByRole('region', { name: 'AI 爆款成品' });
  await expect(output.getByText('待生成 16:9 海报')).toBeVisible();
  await expect(
    output.getByRole('button', { name: /重绘封面|导入封面|补充原始参考图/ }),
  ).toHaveCount(0);
  await expect(output.getByText('原海报读取失败')).toHaveCount(0);
});

for (const job of [{ upload_locked: true }, { youtube_id: 'AAAAAAAAAAA' }]) {
  test(`锁定 ${Object.keys(job)[0]} 后不允许修改封面或裁决`, async ({ page }) => {
    await open(page, {
      job,
      poster: false,
      requests: [{ target: 'draft_cover', key: 'locked-cover' }],
    });
    for (const name of ['重绘封面', '导入封面'])
      await expect(page.getByRole('button', { name, exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '改用手工素材' })).toBeDisabled();
    await expect(page.getByLabel('发布标题')).not.toBeEditable();
    await expect(page.getByRole('button', { name: '补充原始参考图' })).toHaveCount(0);
    expect(await commands(page)).toEqual([]);
  });
}

test('同一组件切换任务后，IPC 等待期间清空上一任务的请求、海报状态和错误', async ({ page }) => {
  await installBridge(page);
  await page.route('**/paid-status-test', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<!doctype html><html lang="zh-CN"><body></body></html>',
    }),
  );
  await page.goto('/paid-status-test');
  const url =
    '/@fs/' + process.cwd().replaceAll('\\', '/') + '/tests/ui/task-paid-status.fixture.tsx';
  await page.evaluate(async (path) => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    let firstReads = 0;
    Reflect.set(bridge, 'invoke', async (name: string, args: { command?: PublicationCommand }) => {
      const command = args?.command;
      if (name !== 'publisher_publication' || command?.kind !== 'paid_status')
        return Reflect.apply(invoke, bridge, [name, args]);
      if (command.job === 'first' && ++firstReads > 1)
        throw { code: 'read_failure', message: '第一条任务读取失败' };
      if (command.job === 'second')
        await new Promise<void>((resolve) => Reflect.set(window, '__releasePaidStatus', resolve));
      return {
        settings: { version: 1, profiles: [] },
        job: null,
        draft: null,
        description: null,
        paid_requests: [{ target: 'draft_text', key: command.job }],
        source_poster_available: command.job === 'second',
      };
    });
    const module = await import(new URL(path, location.origin).href);
    module.mount();
  }, url);
  const fixture = page.getByRole('region', { name: '请求状态测试' });
  const output = fixture.locator('output');
  await expect(output).toContainText('"keys":["first"]');
  await fixture.getByRole('button', { name: '读取状态' }).click();
  await expect(output).toHaveText(
    JSON.stringify({ id: 'first', keys: ['first'], poster: false, error: '第一条任务读取失败' }),
  );
  await fixture.getByRole('button', { name: '切换任务' }).click();
  await expect(output).toHaveText(
    JSON.stringify({ id: 'second', keys: [], poster: null, error: '' }),
  );
  await page.evaluate(() => Reflect.get(window, '__releasePaidStatus')());
  await expect(output).toHaveText(
    JSON.stringify({ id: 'second', keys: ['second'], poster: true, error: '' }),
  );
});

test('自有厂商回执显示原图片续取和过期状态', async ({ page }) => {
  await open(page, {
    poster: false,
    requests: [
      {
        target: 'draft_cover',
        key: 'accepted-cover',
        upstream_request_id: 'ark-trace',
        ai_preset: 'volcengine_ark',
        image_fetch_state: 'available',
      },
      {
        target: 'task_cover',
        key: 'expired-cover',
        upstream_request_id: 'sf-trace',
        ai_preset: 'siliconflow',
        image_fetch_state: 'unavailable',
      },
    ],
  });
  const section = page.getByRole('region', { name: 'AI 素材生成异常' });
  await expect(section).toContainText('封面图片已在火山方舟生成完毕');
  await expect(section).toContainText('无需重新生成');
  await expect(section).toContainText('原图片文件缺失或临时地址已过期，无法继续读取');
  await expect(section.getByRole('button', { name: '继续读取原图片' })).toHaveCount(1);
  await expect(section.getByRole('button', { name: '核对原请求' })).toHaveCount(0);
  await expect(section).not.toContainText('积分中心');
  await expect(section.getByRole('button', { name: '重新生成' })).toHaveCount(0);
  await section.getByRole('button', { name: '继续读取原图片' }).click();
  await expect
    .poll(() => commands(page))
    .toEqual([
      {
        kind: 'resolve_paid',
        job: 'a'.repeat(32),
        target: 'draft_cover',
        key: 'accepted-cover',
        retry: true,
      },
    ]);
});

const coverFailure: Partial<JobView> = {
  cover_path: '',
  cover_available: false,
  state: 'error',
  stage: 'cover',
  error_code: 'model_not_found',
  message: '未找到当前配置的图片模型，请在服务连接核对。',
};

test('封面前置失败可补参考图和导入封面，重绘先显式确认付费', async ({ page }) => {
  await open(page, { poster: false, coverRecovery: true, job: coverFailure });
  const output = page.getByRole('region', { name: 'AI 爆款成品' });
  await expect(output.getByRole('button', { name: '补充原始参考图' })).toBeVisible();
  await expect(output.getByRole('button', { name: '导入封面' })).toBeEnabled();
  await output.getByRole('button', { name: '补充原始参考图' }).click();
  await expect(output.getByRole('button', { name: '补充原始参考图' })).toHaveCount(0);
  await output.getByRole('button', { name: '重绘封面' }).click();
  const confirm = page.getByRole('dialog', { name: '重新生成发布封面' });
  await expect(confirm).toContainText('提交一次付费请求');
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter((call) => call.command === 'run_job'),
    ),
  ).toEqual([]);
});

test('无成品封面的未决请求只能先裁决，放弃后才开放恢复操作', async ({ page }) => {
  await open(page, {
    job: coverFailure,
    requests: [{ target: 'draft_cover', key: 'unsettled-cover' }],
  });
  const output = page.getByRole('region', { name: 'AI 爆款成品' });
  await expect(
    output.getByRole('button', { name: /重绘封面|导入封面|补充原始参考图/ }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: '改用手工素材' }).click();
  await expect(output.getByRole('button', { name: '导入封面' })).toBeEnabled();
  await expect(output.getByRole('button', { name: '重绘封面' })).toBeEnabled();
  expect(await commands(page)).toMatchObject([{ key: 'unsettled-cover', retry: false }]);
});

test('参考图与来源封面共存时更换参考图立即刷新对照图', async ({ page }) => {
  await open(page, {
    poster: false,
    coverRecovery: true,
    job: {
      ...coverFailure,
      reference_path: 'previous-reference.jpg',
      source_cover_path: 'catalog-poster.jpg',
    },
  });
  const image = page.getByRole('img', { name: '原片剧照', exact: true });
  await expect(image).toHaveAttribute('src', /#previous-reference\.jpg$/);
  await page.getByRole('button', { name: '补充原始参考图' }).click();
  const confirm = page.getByRole('dialog', { name: '确认更新已有素材' });
  if (await confirm.isVisible()) await confirm.getByRole('button', { name: '继续更新' }).click();
  await expect(image).toHaveAttribute('src', /#updated-reference\.jpg$/);
  expect(
    await page.evaluate(() => window.__publisherTest!.snapshot.jobs[0].source_cover_path),
  ).toBe('catalog-poster.jpg');
});

for (const theme of [
  { name: 'soft-light', scheme: 'light', rail: 'soft' },
  { name: 'blue-contrast', scheme: 'light', rail: 'contrast' },
  { name: 'obsidian', scheme: 'dark', rail: 'soft' },
] as const) {
  for (const { width, height, scale } of [
    { width: 2560, height: 1392, scale: 1 },
    { width: 1280, height: 900, scale: 2 },
    { width: 760, height: 560, scale: 2 },
  ]) {
    test.describe('封面恢复像素 ' + theme.name + ' ' + width, () => {
      test.use({
        viewport: { width, height },
        deviceScaleFactor: scale,
        colorScheme: theme.scheme,
        reducedMotion: 'reduce',
      });
      test('封面恢复操作保持可达且对照列无横向溢出', async ({ page }, info) => {
        await page.addInitScript(
          (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
          theme.rail,
        );
        await open(page, { coverRecovery: true, poster: false, job: coverFailure });
        const output = page.getByRole('region', { name: 'AI 爆款成品' });
        const importCover = output.getByRole('button', { name: '导入封面' });
        await expect(importCover).toBeEnabled();
        await importCover.scrollIntoViewIfNeeded();
        await expect(importCover).toBeInViewport();
        expect(await output.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => devicePixelRatio)).toBe(scale);
        await page.screenshot({
          path: info.outputPath(`cover-recovery-${theme.name}-${width}x${height}@${scale}x.png`),
        });
      });
      test('第二批详情双行标题、原图和付费裁决等待态', async ({ page }, info) => {
        await page.addInitScript(
          (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
          theme.rail,
        );
        const titleText =
          '她讀完海港來信才發現這場離別早已被安排，直到返鄉的那天，失蹤二十年的家人才說出真相 · Harbor Stories';
        await open(page, {
          job: { title: titleText, state: 'error', error_code: 'ai_result_unknown' },
          requests: [
            { target: 'task_text', key: 'original-text-action' },
            { target: 'draft_cover', key: 'separate-cover' },
          ],
          holdResolution: true,
          visualPreview: true,
        });
        const title = page.getByRole('textbox', { name: '发布标题' });
        await expect(title).toHaveAttribute('rows', '2');
        await expect(title).toHaveValue(titleText);
        await page.evaluate(() => document.fonts.ready);
        await title.scrollIntoViewIfNeeded();
        await expect(title).toBeInViewport();
        await expect
          .poll(() => title.evaluate((field) => field.scrollHeight - field.clientHeight))
          .toBeLessThanOrEqual(1);
        const screenshot = (state: string) =>
          page.screenshot({
            path: info.outputPath(`pm011-${state}-${theme.name}-${width}x${height}@${scale}x.png`),
            animations: 'disabled',
          });
        await screenshot('detail-title');
        expect(
          await page.evaluate(() =>
            window.__publisherTest!.calls.some(({ command }) => command === 'preview_original'),
          ),
        ).toBe(false);
        const sourceButton = page.getByRole('button', { name: '放大原片剧照' });
        await sourceButton.click();
        const photo = page.getByRole('dialog', { name: '原片剧照' });
        await expect(photo.locator('figcaption')).toHaveText('1440 × 1080');
        await expect
          .poll(() =>
            photo.getByRole('img').evaluate((image: HTMLImageElement) => image.naturalWidth),
          )
          .toBe(1440);
        await photo.getByRole('button', { name: '关闭', exact: true }).focus();
        await page.keyboard.press('Tab');
        await expect(photo.getByRole('button', { name: '关闭弹窗' })).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(photo.getByRole('button', { name: '关闭', exact: true })).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(sourceButton).toBeFocused();
        const coverButton = page.getByRole('button', { name: '放大发布封面' });
        await coverButton.click();
        const artwork = page.getByRole('dialog', { name: '发布封面' });
        await expect(artwork.locator('figcaption')).toHaveText('1920 × 1080');
        await expect
          .poll(() =>
            artwork.getByRole('img').evaluate((image: HTMLImageElement) => image.naturalWidth),
          )
          .toBe(1920);
        const bounds = (await artwork.boundingBox())!;
        expect(bounds.x).toBeGreaterThan(0);
        expect(bounds.y + bounds.height).toBeLessThanOrEqual(height);
        await screenshot('original-preview');
        await artwork.getByRole('button', { name: '关闭弹窗' }).click();
        await expect(coverButton).toBeFocused();

        const text = page.getByRole('group', { name: '任务文案' });
        await text.getByRole('button', { name: '核对原请求' }).click();
        const review = page.getByRole('dialog', { name: '核对 AI 原请求' });
        await expect(review).toContainText('original-text-action');
        await expect(review).toBeInViewport();
        await screenshot('paid-review');
        await review.getByRole('button', { name: '确认重新生成' }).click();
        await expect(text.getByRole('status')).toHaveText('正在重新生成…');
        await expect(text.getByRole('button', { name: '正在重新生成…' })).toHaveAttribute(
          'aria-busy',
          'true',
        );
        await expect(page.getByRole('group', { name: '草稿海报' }).getByRole('status')).toHaveCount(
          0,
        );
        await screenshot('paid-resolution');
        expect(await commands(page)).toEqual([
          {
            kind: 'resolve_paid',
            job: 'a'.repeat(32),
            target: 'task_text',
            key: 'original-text-action',
            retry: true,
          },
        ]);
        await page.evaluate(() => window.__releaseTaskPaid?.());
        await expect(text).toHaveCount(0);
      });
    });
  }
}
