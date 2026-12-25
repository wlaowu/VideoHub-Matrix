import { expect, test, type Page } from '@playwright/test';
import type { PublisherSnapshot } from '../../contracts/publisher';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

async function open(page: Page, configure: (snapshot: PublisherSnapshot) => void) {
  await installBridge(page, true, (snapshot) => {
    const job = previewJob('1'.repeat(32), '历史任务');
    snapshot.jobs = [job];
    const settings = snapshot.settings!;
    const channel = {
      id: job.channel_id,
      account_id: job.google_account_id,
      name: '原频道',
      account_label: '原账号',
    };
    settings.channels = [channel];
    settings.google_accounts = [
      {
        id: channel.account_id,
        label: '原账号',
        state: 'connected',
        channels: [channel],
        updated_at: 1,
      },
    ];
    settings.selected_channel = channel.id;
    settings.selected_google_account = channel.account_id;
    settings.channel_audience = { channel_id: channel.id, audience: 'kids' };
    configure(snapshot);
  });
  await page.goto('/');
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
}
async function writes(page: Page) {
  return page.evaluate(() =>
    window.__publisherTest!.calls.filter((c) =>
      [
        'save_job',
        'archive_jobs',
        'preview_task_publish',
        'confirm_task_publish',
        'publish_manual_tasks',
        'run_job',
      ].includes(c.command),
    ),
  );
}

test('历史空受众仅由用户显式采用当前频道值，预览取消零写入', async ({ page }) => {
  await open(page, (s) => {
    s.jobs[0].audience = '';
  });
  const publish = page.getByRole('button', { name: '发布到 YouTube', exact: true });
  const adopt = page.getByRole('button', {
    name: '采用当前绑定频道的儿童内容设置（专为儿童制作）',
    exact: true,
  });
  await publish.click();
  await expect(adopt).toBeFocused();
  expect((await writes(page)).map((c) => c.command)).toEqual(['preview_task_publish']);
  await page.getByLabel('发布标题').fill('已修改的标题');
  await publish.click();
  await expect(page.getByRole('button', { name: '保存草稿' })).toBeFocused();
  expect((await writes(page)).map((c) => c.command)).toEqual(['preview_task_publish']);
  await expect(adopt).toBeDisabled();
  await page.getByRole('button', { name: '保存草稿' }).click();
  await expect(adopt).toBeEnabled();
  expect((await writes(page)).at(-1)?.args).toEqual({
    id: '1'.repeat(32),
    edit: { title: '已修改的标题' },
  });
  await adopt.click();
  await expect(adopt).toHaveCount(0);
  expect((await writes(page)).at(-1)?.args).toEqual({
    id: '1'.repeat(32),
    edit: { audience: 'kids' },
  });
  await publish.click();
  await page.getByRole('dialog').getByRole('button', { name: '取消', exact: true }).click();
  expect((await writes(page)).map((c) => c.command)).toEqual([
    'preview_task_publish',
    'save_job',
    'save_job',
    'preview_task_publish',
  ]);
});

test('旧频道受众不能串用，未匹配时引导去发布频道', async ({ page }) => {
  await open(page, (s) => {
    s.jobs[0].audience = '';
    s.settings!.channel_audience = { channel_id: 'other', audience: 'general' };
  });
  await expect(page.getByRole('button', { name: /采用当前绑定频道/ })).toHaveCount(0);
  await page.getByRole('button', { name: '去发布频道', exact: true }).click();
  await expect(page.getByRole('heading', { name: '发布频道', exact: true })).toBeVisible();
  expect(await writes(page)).toEqual([]);
});

const resource = {
  id: 'AAAAAAAAAAA',
  url: 'https://www.youtube.com/watch?v=AAAAAAAAAAA',
  title: '原剧名：山海相遇',
  description: '原片里的两个人在清晨相遇。',
  thumbnail: 'https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg',
  published_at: '',
  fetched_at: '',
};

const assertDirect = async (page: Page, action: 'upload' | 'resource_publish') => {
  await expect
    .poll(() => page.evaluate(() => window.__publisherTest!.snapshot.jobs[0].action))
    .toBe(action);
  await expect(page.getByRole('dialog', { name: '确认发布到 YouTube' })).toHaveCount(0);
  const commands = (await writes(page)).map((c) => c.command);
  expect(commands).not.toContain('run_job');
  expect(commands).not.toContain('preview_task_publish');
  expect(commands).not.toContain('confirm_task_publish');
  expect(commands.at(-1)).toBe('publish_manual_tasks');
};

test('2.0 原片与成品并排，微调自动保存后直传', async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#214457"/></svg>',
    }),
  );
  await open(page, (s) => {
    s.account.workspace_provider = 'youtube';
    Object.assign(s.jobs[0], {
      resource,
      video_available: true,
      cover_available: true,
      cover_path: 'cover.jpg',
      title: '爆款成品名',
      description: '成品简介',
      hashtags: ['剧情反转'],
    });
  });
  const original = page.getByRole('region', { name: '原片信息' });
  const output = page.getByRole('region', { name: 'AI 爆款成品' });
  await expect(original).toContainText(resource.title);
  await expect(original).toContainText(resource.description);
  await expect(original.getByAltText('原片剧照')).toBeVisible();
  await expect(output.getByLabel('视频简介')).toHaveValue('成品简介');
  await expect(output.getByLabel('发布话题标签')).toHaveValue('#剧情反转');
  await expect(page.getByLabel('可见性', { exact: true })).toHaveCount(0);
  await expect(page.getByText('系统统一 AI 提示词引擎')).toHaveCount(0);
  await output.getByLabel('发布标题').fill('自动落盘的新标题');
  await page.getByRole('button', { name: '发布到 YouTube', exact: true }).click();
  await assertDirect(page, 'upload');
  expect((await writes(page)).map((c) => c.command)).toEqual(['save_job', 'publish_manual_tasks']);
  expect((await page.evaluate(() => window.__publisherTest!.snapshot.jobs[0])).title).toBe(
    '自动落盘的新标题',
  );
});

for (const stage of ['download', 'cover'] as const) {
  test(`2.0 ${stage} 失败保留原任务并续跑剩余流程`, async ({ page }) => {
    await open(page, (s) => {
      s.account.workspace_provider = 'youtube';
      Object.assign(s.jobs[0], {
        resource,
        state: 'error',
        stage,
        description: '',
        title: '',
        video_available: stage === 'cover',
        cover_available: false,
      });
    });
    const footer = page.getByLabel('任务操作');
    await expect(page.getByLabel('发布标题')).toHaveValue('');
    await expect(footer.locator('.ui-button.primary, [data-variant="primary"]')).toHaveCount(1);
    await expect(page.getByRole('button', { name: '继续重试', exact: true })).toHaveCount(0);
    await footer.getByRole('button', { name: '继续处理并发布' }).click();
    await assertDirect(page, 'resource_publish');
    expect((await writes(page)).at(-1)?.args).toEqual({
      ids: ['1'.repeat(32)],
      sessionScope: 'synthetic-session-scope',
    });
  });
}

function historicalTask(snapshot: PublisherSnapshot) {
  snapshot.account.workspace_provider = 'youtube';
  Object.assign(snapshot.jobs[0], {
    resource,
    source_title: resource.title,
    title: resource.title,
    description: '',
    hashtags: [],
    video_path: '',
    video_available: false,
    cover_path: '',
    cover_available: false,
    state: 'paused',
    stage: 'reference',
    error_code: 'source_image_timeout',
  });
}

test('2.0 暂停的存量任务以空文案和空封面从片源准备继续发布', async ({ page }) => {
  await open(page, historicalTask);
  const output = page.getByRole('region', { name: 'AI 爆款成品' });
  const footer = page.getByLabel('任务操作');
  await expect(output).toContainText('待一键生成');
  await expect(output.getByLabel('发布标题')).toHaveValue('');
  await expect(output.getByPlaceholder('待 AI 自动生成发布标题')).toBeVisible();
  await expect(output.getByText('0 / 100', { exact: true })).toBeVisible();
  await expect(output.getByText('待生成 16:9 海报')).toBeVisible();
  await expect(output.getByRole('button')).toHaveCount(0);
  await expect(output.getByText('原海报读取失败')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: resource.title, exact: true })).toBeVisible();

  await page.getByRole('button', { name: '返回任务列表' }).click();
  await expect(page.locator('.task-pipeline-label')).toHaveText('1/6 片源准备');
  expect(await writes(page)).toEqual([]);
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  await expect(footer.locator('.ui-button.primary')).toHaveCount(1);
  await footer.getByRole('button', { name: '继续处理并发布', exact: true }).click();
  await assertDirect(page, 'resource_publish');
  expect((await writes(page)).map((c) => c.command)).toEqual(['publish_manual_tasks']);
});

test('2.0 存量自动批次未生成时右栏只读文案保持待生成', async ({ page }) => {
  await open(page, (snapshot) => {
    historicalTask(snapshot);
    snapshot.jobs[0].automation_member = 'historical-member';
  });
  const output = page.getByRole('region', { name: 'AI 爆款成品' });
  await expect(output).toContainText('待一键生成');
  await expect(output.getByText('待生成', { exact: true })).toHaveCount(2);
  await expect(output.getByText(resource.title, { exact: true })).toHaveCount(0);
  await expect(output.getByRole('button')).toHaveCount(0);
  await page.getByRole('button', { name: '返回任务列表' }).click();
  await expect(page.locator('.task-pipeline-label')).toHaveText('1/6 片源准备');
});

test('2.0 缺封面的未知上传会话仍需核对，禁止重复上传', async ({ page }) => {
  await open(page, (s) => {
    s.account.workspace_provider = 'youtube';
    Object.assign(s.jobs[0], {
      state: 'error',
      stage: 'uploading',
      upload_locked: true,
      error_code: 'upload_recovery_required',
      cover_available: false,
    });
  });
  await page.getByLabel('任务操作').getByRole('button', { name: '核对上传结果' }).click();
  await expect(page.getByRole('dialog')).toContainText('核对');
  expect(await writes(page)).toEqual([]);
});

test('2.0 频道失效在详情阻断直发并引导去发布频道', async ({ page }) => {
  await open(page, (s) => {
    s.account.workspace_provider = 'youtube';
    Object.assign(s.jobs[0], {
      resource,
      state: 'error',
      stage: 'creating',
      cover_available: false,
      error_code: 'google_binding_invalid',
    });
  });
  await page.evaluate(() => {
    window.__publisherTest!.preflight = {
      ready: false,
      blocker: { target: 'account', code: 'google_binding_invalid', message: '任务绑定已失效。' },
    };
  });
  await page.getByRole('button', { name: '继续处理并发布', exact: true }).click();
  await expect(page.getByLabel('上传前检查')).toContainText('任务绑定已失效');
  await page.getByRole('button', { name: '去发布频道', exact: true }).click();
  await expect(page.getByRole('heading', { name: '发布频道', exact: true })).toBeVisible();
  expect((await writes(page)).map((c) => c.command)).toEqual(['publish_manual_tasks']);
});

for (const [operation, label] of [
  ['cover', 'AI 生成封面'],
  ['text', '生成文案'],
] as const) {
  test(`未决 ${operation} 请求定位原操作且不重发`, async ({ page }) => {
    await open(page, (s) => {
      s.jobs[0].ai_requests[operation] = {
        key: 'original',
        fingerprint: 'original',
        prompt_version: 1,
        state: 'received',
      };
    });
    await page.evaluate(() => {
      window.__publisherTest!.preflight = {
        ready: false,
        blocker: { target: 'content', code: 'ai_request_pending', message: '原生成请求尚未核对。' },
      };
    });
    await page.getByRole('button', { name: '发布到 YouTube', exact: true }).click();
    const action = page.getByRole('button', { name: label, exact: true });
    await expect(action).toBeFocused();
    await page.getByRole('button', { name: '定位待核对的生成操作' }).click();
    await expect(action).toBeFocused();
    expect((await writes(page)).map((c) => c.command)).toEqual(['preview_task_publish']);
  });
}

test('统一资源素材模式不会因旧的 30 字提示显示创作依据', async ({ page }) => {
  await open(page, (s) => {
    Object.assign(s.jobs[0], {
      source_url: 'https://youtu.be/AAAAAAAAAAA',
      material_mode: 'ai_regenerate',
      facts: '',
      message: '请补充 30 字创作依据',
    });
  });
  await expect(page.getByLabel('AI 创作依据')).toHaveCount(0);
});

test('自动批次成员在任务详情只读，从原批次处理下载断点', async ({ page }) => {
  await open(page, (s) => {
    s.account.workspace_provider = 'youtube';
    const job = s.jobs[0];
    Object.assign(job, { action: 'resource_publish', state: 'error', stage: 'download' });
    const channel = {
      account_id: job.google_account_id,
      channel_id: job.channel_id,
      account_label: '原账号',
      channel_name: '原频道',
      application_id: '',
      target: 1,
      genre: null,
      audience: job.audience,
      visibility: job.visibility,
    };
    s.automation = {
      config: { channels: [channel] },
      usage: [],
      daily: [],
      day: '2026-12-12',
      trusted_time: true,
      preparing: false,
      seconds_left: 0,
      batch: {
        id: 'batch-1',
        request_id: '',
        revision: 1,
        digest: 'frozen',
        state: 'attention',
        created_at: 1,
        expires_at: 2,
        algorithm: 1,
        seed: 'seed',
        scope: 'scope',
        requested: 1,
        blocked_accounts: [],
        warnings: [],
        message: '',
        members: [
          {
            id: 'member-1',
            job_id: job.id,
            target: channel,
            lane: 'hot',
            cursor_advanced: false,
            state: 'attention',
            reason: '',
            message: '',
            resource: {
              id: 'AAAAAAAAAAA',
              url: 'https://youtube.com/watch?v=AAAAAAAAAAA',
              title: '历史任务',
              description: '',
              thumbnail: '',
              published_at: '',
              fetched_at: '',
            },
          },
        ],
      },
    };
  });
  await expect(page.getByRole('button', { name: '重试下载并继续原流程' })).toHaveCount(0);
  await page.getByRole('button', { name: '去资源库自动批次处理' }).click();
  await expect(page.getByRole('dialog', { name: '本批处理进度' })).toBeVisible();
  expect(await writes(page)).toEqual([]);
});

test('关键词仅在预检超限后可裁剪，按用户操作读取并应用当前指纹', async ({ page }) => {
  await open(page, (s) => {
    s.jobs[0].source_tags = ['过长'.repeat(300), '保留'];
  });
  const trim = page.getByRole('button', { name: '自动裁剪超限关键词' });
  await expect(trim).toHaveCount(0);
  await page.evaluate(() => {
    const test = window.__publisherTest!;
    test.preflight = {
      ready: false,
      blocker: {
        code: 'source_tags_limit',
        target: 'content',
        message: '原视频后台关键词超过上传限制。',
      },
    };
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    Reflect.set(
      bridge,
      'invoke',
      (name: string, args: { command?: { kind: string; fingerprint?: string } }) => {
        if (name !== 'publisher_publication') return Reflect.apply(invoke, bridge, [name, args]);
        test.calls.push({ command: name, args });
        const reply = {
          settings: { version: 1, profiles: [] },
          draft: null,
          description: null,
          job: null,
        };
        const fingerprint = 'a'.repeat(64);
        if (args.command?.kind === 'preview_keywords')
          return {
            ...reply,
            keyword_adjustment: {
              fingerprint,
              original_count: 2,
              original_length: 608,
              upload_length: 2,
              limit: 500,
              kept: ['保留'],
              removed: [{ keyword: '过长'.repeat(300), reason: 'limit' }],
            },
          };
        if (args.command?.kind !== 'apply_keywords' || args.command.fingerprint !== fingerprint)
          throw Error('unexpected keyword operation');
        const job = test.snapshot.jobs[0];
        job.source_tags = ['保留'];
        const { upload_locked: _locked, process: _process, ...saved } = job;
        return { ...reply, job: saved };
      },
    );
  });
  await page.getByRole('button', { name: '发布到 YouTube', exact: true }).click();
  await expect(trim).toBeFocused();
  await trim.click();
  await expect(trim).toHaveCount(0);
  const operations = await page.evaluate(() =>
    window
      .__publisherTest!.calls.filter((c) => c.command === 'publisher_publication')
      .map((c) => c.args),
  );
  expect(operations).toEqual([
    { command: { kind: 'preview_keywords', job: '1'.repeat(32) } },
    {
      command: {
        kind: 'apply_keywords',
        job: '1'.repeat(32),
        fingerprint: 'a'.repeat(64),
        regenerate: false,
      },
    },
  ]);
  expect((await writes(page)).map((c) => c.command)).toEqual(['preview_task_publish']);
});

for (const theme of [
  { name: 'soft', color: 'light', rail: 'soft' },
  { name: 'contrast', color: 'light', rail: 'contrast' },
  { name: 'obsidian', color: 'dark', rail: 'soft' },
] as const) {
  test.describe(theme.name, () => {
    test.use({ deviceScaleFactor: 2, colorScheme: theme.color, reducedMotion: 'reduce' });
    test('双栏与窄窗对照在未生成和已生成时均可操作', async ({ page }, info) => {
      const poster = (color: string, label: string) =>
        `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180"><rect width="320" height="180" fill="${color}"/><circle cx="240" cy="60" r="34" fill="#f2ba89" opacity=".8"/><path d="M0 165L105 55l86 110 80-82 49 82v15H0z" fill="#16283b"/><text x="22" y="38" fill="white" font-family="sans-serif" font-size="19" font-weight="bold">${label}</text></svg>`;
      await page.route('https://i.ytimg.com/**', (route) =>
        route.fulfill({ contentType: 'image/svg+xml', body: poster('#3a697a', 'SOURCE') }),
      );
      await page.addInitScript(
        (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
        theme.rail,
      );
      await page.setViewportSize({ width: 1280, height: 900 });
      await open(page, (s) => {
        historicalTask(s);
        s.jobs[0].duration = 4116;
      });
      await page.evaluate(
        (cover) => {
          const native = Reflect.get(window, '__TAURI_INTERNALS__');
          const original = Reflect.get(native, 'invoke');
          Reflect.set(native, 'invoke', (command: string, args: { kind?: string }) =>
            command === 'preview' && args.kind === 'cover'
              ? Promise.resolve(cover)
              : Reflect.apply(original, native, [command, args]),
          );
        },
        'data:image/svg+xml,' + encodeURIComponent(poster('#765334', 'TOP 1')),
      );
      const left = page.getByRole('region', { name: '原片信息' });
      const right = page.getByRole('region', { name: 'AI 爆款成品' });
      const footer = page.getByLabel('任务操作');
      const equalSlots = async (wide: boolean) => {
        const [a, b] = await Promise.all([left.boundingBox(), right.boundingBox()]);
        expect(a).not.toBeNull();
        expect(b).not.toBeNull();
        if (wide) {
          expect(a!.width).toBeCloseTo(b!.width, 0);
          expect(a!.y).toBeCloseTo(b!.y, 0);
        } else {
          expect(a!.x).toBeCloseTo(b!.x, 0);
          expect(b!.y).toBeGreaterThan(a!.y);
        }
        expect(
          await page.evaluate(() => ({
            dpr: devicePixelRatio,
            fits: document.documentElement.scrollWidth <= innerWidth,
            sheetFits: [...document.querySelectorAll('.task-compare-grid,.quick-sheet-card')].every(
              (node) => node.scrollWidth <= node.clientWidth + 1,
            ),
          })),
        ).toEqual({ dpr: 2, fits: true, sheetFits: true });
        await expect(footer.locator('.ui-button.primary')).toHaveCount(1);
      };
      const capture = async (phase: string) => {
        for (const [width, height] of [
          [1280, 900],
          [760, 560],
        ]) {
          await page.setViewportSize({ width, height });
          await page.evaluate(() => document.fonts.ready);
          await equalSlots(width === 1280);
          await page.screenshot({
            path: info.outputPath(`compare-${theme.name}-${phase}-${width}@2x.png`),
          });
          if (width === 760) {
            await right.scrollIntoViewIfNeeded();
            await page.screenshot({
              path: info.outputPath(`compare-${theme.name}-${phase}-${width}-output@2x.png`),
            });
          }
        }
      };
      await expect(left.getByAltText('原片剧照')).toBeVisible();
      await expect(right.getByLabel('发布标题')).toHaveValue('');
      await expect(footer.getByRole('button', { name: '继续处理并发布' })).toBeEnabled();
      await expect(right.getByRole('button')).toHaveCount(0);
      await expect(page.getByText('原海报读取失败')).toHaveCount(0);
      await capture('draft');
      await page.evaluate(() => {
        Object.assign(window.__publisherTest!.snapshot.jobs[0], {
          state: 'ready',
          title: '看过结局才懂她的选择',
          description:
            '她收到一封迟到了十年的信。\n\n这一次，她决定亲自去找答案。\n\n欢迎分享你的感受。\n\n订阅频道，继续追剧。',
          hashtags: ['剧情反转', '短剧全集'],
          video_available: true,
          cover_path: 'generated.jpg',
          cover_available: true,
        });
      });
      await expect(right.getByAltText('发布封面预览')).toBeVisible();
      await expect(footer.getByRole('button', { name: '发布到 YouTube' })).toBeEnabled();
      await capture('ready');
    });
  });
}
