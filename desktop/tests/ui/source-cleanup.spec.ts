import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';
import type {
  PublicationCommand,
  PublicationDraft,
  PublicationSettings,
} from '../../contracts/publication-copy';
import { publisherError } from '../../apps/web/src/api/publisher';

test('material validation errors keep safe recovery reasons and hide raw upstream diagnostics', () => {
  for (const message of [
    '发布标题为空、超过100字或含不支持的字符，本次未扣积分。请检查标题后重新准备。',
    '视频简介超过5000字节或含不支持的字符，本次未扣积分。请精简正文后重新准备。',
  ])
    expect(publisherError({ code: 'PUBLISHER_RESULT_INVALID', message })).toBe(message);
  expect(
    publisherError({ code: 'PUBLISHER_RESULT_INVALID', message: 'secret synthetic upstream path' }),
  ).toBe('生成内容未通过发布校验，本次未结算积分。请重新生成或手动核对内容。');
});

async function install(
  page: Page,
  legacy = false,
  review: boolean | 'manual' | 'pending' = false,
  materialMode?: 'reuse_source' | 'ai_regenerate',
) {
  await installBridge(page, true, (snapshot) => {
    snapshot.workspace_features.push(
      'publication_copy_v1',
      'source_metadata_v1',
      'source_cleanup_v2',
    );
    snapshot.has_api_key = true;
    if (materialMode || legacy) snapshot.workspace_features.push('publisher_material_modes_v1');
    if (legacy) snapshot.account.workspace_provider = 'youtube';
    snapshot.jobs = [
      {
        ...previewJob('1'.repeat(32), '山野故事'),
        text_policy: legacy ? undefined : 'ai_source_cleanup_v1',
        ...(legacy
          ? { source_mode: 'channel_rules' as const, material_mode: 'reuse_source' as const }
          : {}),
        ...(materialMode
          ? { material_mode: materialMode, text_policy: 'material_modes_v1' as const }
          : {}),
        channel_id: 'UC1234567890123456789012',
        google_account_id: 'test-google',
        publication_required: true,
        source_title: '山野故事',
        source_url: 'https://youtube.com/watch?v=AAAAAAAAAAA',
        resource: {
          id: 'AAAAAAAAAAA',
          url: 'https://youtube.com/watch?v=AAAAAAAAAAA',
          title: '山野故事',
          description: '原视频内容',
          thumbnail: 'https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg',
          published_at: '2026-11-01T00:00:00Z',
          fetched_at: '2026-11-01T00:00:00Z',
        },
        source_metadata: {
          source_id: 'AAAAAAAAAAA',
          title: '山野故事',
          description: '原视频内容',
          thumbnail: 'https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg',
          tags: ['剧情'],
          channel: '来源剧场',
          channel_url: null,
          fetched_at: 1,
        },
      },
    ];
    if (!snapshot.settings) throw Error('settings');
    snapshot.settings.channels = [
      {
        id: 'UC1234567890123456789012',
        name: '自己的剧场',
        account_id: 'test-google',
        account_label: '合成账号',
      },
    ];
  });
  await page.goto('/');
  await page.evaluate(
    ({ review, materialMode }) => {
      const state = window.__publisherTest;
      if (!state) throw Error('bridge');
      const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
      const original = Reflect.get(bridge, 'invoke');
      const profile = {
        ...(materialMode ? { material_mode: materialMode } : {}),
        text_policy: materialMode
          ? ('material_modes_v1' as const)
          : ('ai_source_cleanup_v1' as const),
        append_template: false,
        template: '',
        fixed_tags: [],
        tag_target: 15,
        ai_title: false,
        ai_intro: false,
        ai_tags: false,
      };
      const settings: PublicationSettings = {
        version: materialMode ? 3 : 2,
        profiles: [{ scope: '', revision: 1, profile }],
      };
      let draft: PublicationDraft | null = review
        ? {
            id: 'draft-one',
            revision: 1,
            fingerprint: 'a'.repeat(64),
            profile_revision: 1,
            profile,
            input: {
              source_id: 'AAAAAAAAAAA',
              text_policy: 'ai_source_cleanup_v1',
              source_metadata: state.snapshot.jobs[0].source_metadata,
              title: '山野故事',
              facts: '',
              genre: null,
              channel_id: 'UC1234567890123456789012',
              channel_name: '自己的剧场',
            },
            state: 'attention',
            content: { title: '山野故事', body: '原视频内容', hashtags: [], keywords: ['剧情'] },
            cleanup: {
              needs_review: true,
              findings: [
                {
                  field: 'body',
                  original: '原视频内容',
                  action: 'review',
                  reason: '含义需要人工核对',
                },
              ],
            },
            message: '请核对本条文字',
          }
        : null;
      if (review === 'pending' && draft) {
        delete draft.cleanup;
        draft.state = 'pending';
        draft.content.title = '';
        state.snapshot.jobs[0].title = '已保存的人工标题';
      }
      if (review === 'manual' && draft) {
        delete draft.cleanup;
        draft.description_state = 'manual';
        draft.content.title = '人工核对的标题';
      }
      Reflect.set(
        bridge,
        'invoke',
        async (command: string, args: { command: PublicationCommand }) => {
          if (command !== 'publisher_publication') return original(command, args);
          state.calls.push({ command, args });
          const c = args.command;
          const reply = {
            settings: structuredClone(settings),
            draft: null,
            job: null,
            description: null,
          };
          if (c.kind === 'read') return reply;
          if (c.kind === 'save') {
            settings.profiles = [{ scope: c.scope, revision: c.revision + 1, profile: c.profile }];
            return { ...reply, settings };
          }
          if (c.kind === 'inspect')
            return {
              ...reply,
              draft,
              ...(draft
                ? {
                    generation_receipt: {
                      requestId: 'synthetic-cleanup',
                      taskId: draft.id,
                      operation: 'title',
                      phase: 'asset',
                      priceVersion: 'synthetic-v1',
                      state: 'succeeded',
                      mode: 'live',
                      quotedCredits: 30,
                      chargedCredits: 30,
                      resultAvailable: true,
                      errorCode: null,
                      usage: { inputTokens: 21, outputTokens: 8, totalTokens: 29 },
                    },
                  }
                : {}),
            };
          if (c.kind === 'preview_conversion')
            return { ...reply, conversion_fingerprint: 'b'.repeat(64) };
          if (c.kind === 'convert') state.snapshot.jobs[0].text_policy = 'ai_source_cleanup_v1';
          if (c.kind === 'review_cleanup') {
            if (!draft) throw Error('draft');
            draft = { ...draft, state: 'ready', revision: 2, cleanup_reviewed: 'c'.repeat(64) };
            state.snapshot.jobs[0].text_approval_valid = true;
            state.snapshot.jobs[0].cleanup_approval = 'c'.repeat(64);
            state.snapshot.jobs[0].publication = {
              draft_id: 'draft-one',
              revision: 2,
              channel_id: 'UC1234567890123456789012',
              profile_revision: 1,
            };
          }
          if (c.kind === 'convert' || c.kind === 'review_cleanup') {
            const {
              text_approval_valid: _valid,
              upload_locked: _lock,
              process: _process,
              video_available: _video,
              cover_available: _cover,
              ...job
            } = state.snapshot.jobs[0];
            return { ...reply, job };
          }
          return reply;
        },
      );
    },
    { review, materialMode },
  );
}
for (const kind of ['manual', 'flagged', 'pending'] as const) {
  test(`待核对文案 ${kind} 只在显式确认时写入审批`, async ({ page }) => {
    await install(page, false, kind === 'flagged' ? true : kind, 'reuse_source');
    await page.evaluate(() => {
      const bridge = window.__publisherTest!;
      const job = bridge.snapshot.jobs[0];
      job.publication = {
        draft_id: 'draft-one',
        revision: 1,
        channel_id: job.channel_id,
        profile_revision: 1,
      };
      job.text_approval_valid = false;
      bridge.preflight = {
        ready: false,
        blocker: { target: 'content', code: 'text_approval_required', message: '请先核对文字。' },
      };
    });
    await page.getByRole('button', { name: '编辑', exact: true }).click();
    const review = page.getByRole('region', { name: '待核对文案' });
    await expect(review).toContainText(
      { manual: '人工核对的标题', flagged: '含义需要人工核对', pending: '已保存的人工标题' }[kind],
    );
    await expect(page.getByRole('button', { name: '清理对比与回执' })).toHaveCount(0);
    await page.getByRole('button', { name: '发布到 YouTube', exact: true }).click();
    await expect(page.getByLabel('上传前检查')).toContainText('请先核对文字');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    const approvals = () =>
      page.evaluate(() =>
        window.__publisherTest!.calls.filter(
          (c) =>
            c.command === 'publisher_publication' &&
            JSON.stringify(c.args).includes('review_cleanup'),
        ),
      );
    expect(await approvals()).toHaveLength(0);
    const confirm = review.getByRole('button', { name: '确认采用当前文字' });
    await expect(confirm).toBeFocused();
    await confirm.click();
    await expect(review).toHaveCount(0);
    expect((await approvals()).map((call) => call.args)).toEqual([
      {
        command: {
          kind: 'review_cleanup',
          job: '1'.repeat(32),
          draft: 'draft-one',
          revision: 1,
          fingerprint: 'a'.repeat(64),
        },
      },
    ]);
  });
}

test('已发布任务保留媒体、目标和执行记录，生成与写入入口收起', async ({ page }) => {
  await install(page, false, true, 'ai_regenerate');
  await page.evaluate(() => {
    const job = window.__publisherTest!.snapshot.jobs[0];
    job.state = 'done';
    job.stage = 'complete';
    job.youtube_id = 'ABCDEFGHIJK';
  });
  await page
    .getByRole('row')
    .filter({ hasText: '山野故事' })
    .getByRole('button', { name: '详情', exact: true })
    .click();
  await expect(page.getByRole('region', { name: '素材准备', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'AI 生成封面' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '在 Studio 查看' })).toBeEnabled();
  await expect(page.getByLabel('发布标题')).toBeDisabled();
  await expect(page.getByRole('button', { name: '目标频道' })).toBeDisabled();
  await page.getByRole('button', { name: '执行记录' }).click();
  await expect(page.getByRole('dialog', { name: '执行记录' })).toBeVisible();
});

test('历史线上任务保存文字时保留旧模式，正式直发才升级到统一 AI', async ({ page }) => {
  await install(page, true);
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await expect(page.getByRole('button', { name: '素材处理方式' })).toHaveCount(0);
  const direct = page.getByRole('button', { name: '一键处理并发布', exact: true });
  await expect(direct).toBeEnabled();
  await page.getByLabel('发布标题', { exact: true }).fill('山野故事 · 保留歷史任務');
  await page.getByRole('button', { name: '保存修改' }).click();
  await expect(page.getByRole('button', { name: '保存修改' })).toHaveCount(0);
  const snapshot = () => page.evaluate(() => window.__publisherTest!.snapshot.jobs[0]);
  expect((await snapshot()).material_mode).toBe('reuse_source');
  const edits = await page.evaluate(() =>
    window.__publisherTest!.calls.filter(({ command }) => command === 'save_job'),
  );
  expect(edits).toEqual([
    {
      command: 'save_job',
      args: { id: '1'.repeat(32), edit: { title: '山野故事 · 保留歷史任務' } },
    },
  ]);
  await direct.click();
  await expect.poll(async () => (await snapshot()).material_mode).toBe('ai_regenerate');
  expect((await snapshot()).action).toBe('resource_publish');
  await expect(page.getByRole('dialog', { name: '确认发布到 YouTube' })).toHaveCount(0);
});
