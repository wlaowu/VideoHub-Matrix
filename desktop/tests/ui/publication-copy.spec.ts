import type { AutomationBatch, AutomationChannel } from '../../contracts/resource-automation';
import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';
import { publisherSnapshotSchema } from '../../contracts/publisher';
import fixture from '../../contracts/fixtures/publication-copy-v1.json' with { type: 'json' };
import type { PublicationCommand, PublicationSettings } from '../../contracts/publication-copy';
import type { SourceMode } from '../../contracts/source-metadata';

async function install(
  page: Page,
  capable = true,
  sourceMode?: SourceMode,
  initialSource = false,
  keywords = false,
) {
  await installBridge(page, true, (snapshot) => {
    if (capable) snapshot.workspace_features.push('publication_copy_v1');
    if (sourceMode) snapshot.workspace_features.push('source_metadata_v1');
    if (initialSource) snapshot.workspace_features.push('local_workspace_v1');
    if (keywords) snapshot.workspace_features.push('source_keywords_adjustment_v1');
    snapshot.jobs = [
      {
        ...previewJob('1'.repeat(32), fixture.input.title),
        channel_id: fixture.input.channel_id,
        google_account_id: 'synthetic-google',
        description: '',
        publication_required: true,
      },
    ];
    if (sourceMode) {
      snapshot.jobs[0].source_mode = sourceMode;
      snapshot.jobs[0].resource = {
        id: 'ABCDEFGHIJK',
        url: 'https://youtube.com/watch?v=ABCDEFGHIJK',
        title: fixture.input.title,
        description: '目录整理的简介',
        thumbnail: 'https://i.ytimg.com/vi/ABCDEFGHIJK/hqdefault.jpg',
        published_at: '2026-11-05T00:00:00Z',
        fetched_at: '2026-11-05T00:00:00Z',
      };
      snapshot.jobs[0].source_metadata = {
        source_id: 'ABCDEFGHIJK',
        title: '原标题 #原话题',
        description: '原视频介绍\n欢迎原频道 https://youtube.com/@original',
        thumbnail: 'https://i.ytimg.com/vi/ABCDEFGHIJK/hqdefault.jpg',
        tags: ['剧情', 'two words'],
        channel: '原频道',
        channel_url: null,
        fetched_at: 1793851200,
      };
      snapshot.jobs[0].source_tags = ['剧情', 'two words'];
      if (initialSource) {
        snapshot.jobs[0].source_metadata = undefined;
        snapshot.jobs[0].source_tags = [];
        snapshot.jobs[0].source_title = fixture.input.title;
      }
    }
    if (!snapshot.settings) throw Error('settings');
    snapshot.settings.channels = [
      {
        id: fixture.input.channel_id,
        name: fixture.input.channel_name,
        account_id: 'synthetic-google',
        account_label: '合成发布账号',
      },
    ];
    snapshot.settings.selected_channel = fixture.input.channel_id;
    publisherSnapshotSchema.parse(snapshot);
  });
  await page.goto('/');
  await page.evaluate(
    ({ data }) => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw Error('bridge');
      const original: unknown = Reflect.get(bridge, 'invoke');
      if (typeof original !== 'function') throw Error('invoke');
      const settings: PublicationSettings = {
        version: 1,
        profiles: [{ scope: '', revision: 1, profile: data.profile }],
      };
      Reflect.set(window, '__publicationSettings', settings);
      Reflect.set(
        bridge,
        'invoke',
        async (name: string, args: { command?: PublicationCommand } = {}) => {
          if (name !== 'publisher_publication')
            return Reflect.apply(original, bridge, [name, args]);
          const state = window.__publisherTest;
          if (!state) throw Error('state');
          state.calls.push({ command: name, args });
          const command = args.command;
          if (!command) throw Error('command');
          const reply = {
            settings: structuredClone(settings),
            draft: null,
            job: null,
            description: null,
          };
          if (command.kind === 'read') return reply;
          if (command.kind === 'save') {
            if (Reflect.get(window, '__publicationSaveFailure'))
              throw { code: 'operation_failed', message: '合成保存失败，草稿已保留。' };
            const previous = settings.profiles.find((p) => p.scope === command.scope);
            if (Reflect.get(window, '__publicationConflict')) {
              Reflect.set(window, '__publicationConflict', false);
              if (previous) {
                previous.revision++;
                previous.profile = { ...data.profile, template: '其他会话保存的说明' };
              }
              throw {
                code: 'publication_conflict',
                message: '配置已在其他页面修改，请重新读取并核对当前草稿。',
              };
            }
            if ((previous?.revision ?? 0) !== command.revision)
              throw { code: 'publication_conflict', message: '版本冲突' };
            const record = {
              scope: command.scope,
              revision: command.revision + 1,
              profile: command.profile,
            };
            settings.profiles = settings.profiles
              .filter((p) => p.scope !== command.scope)
              .concat(record);
            return { ...reply, settings: structuredClone(settings) };
          }
          if (command.kind === 'preview')
            return {
              ...reply,
              description: data.description,
              draft: {
                id: '',
                revision: 0,
                fingerprint: '',
                profile_revision: 0,
                profile: command.profile,
                input: command.input,
                state: 'ready',
                content: data.content,
                message: '',
              },
            };
          if (command.kind === 'render')
            return {
              ...reply,
              description:
                command.content.body.trim() +
                (command.content.hashtags.length
                  ? '\n\n' +
                    command.content.hashtags.map((t) => '#' + t.replace(/^[#＃]+/, '')).join(' ')
                  : ''),
            };
          if (command.kind === 'apply') {
            if (Reflect.get(window, '__publicationTemplateMissing')) {
              await new Promise((resolve) => setTimeout(resolve, 120));
              throw {
                code: 'publication_not_configured',
                message: '请先到发布频道的发布文案中保存自己的说明模板。',
              };
            }
            const job = state.snapshot.jobs.find((j) => j.id === command.job);
            if (!job) throw Error('job');
            job.title = data.content.title;
            job.description = data.content.body;
            job.hashtags = data.content.hashtags;
            job.publication = {
              draft_id: 'draft-one',
              revision: 1,
              channel_id: job.channel_id,
              profile_revision: 1,
            };
            job.reviewed = false;
            const { upload_locked: _locked, process: _process, ...jobOnly } = job;
            return { ...reply, job: structuredClone(jobOnly) };
          }
          if (command.kind === 'batch_evidence' || command.kind === 'batch_generate') {
            const batch = state.snapshot.automation?.batch;
            const member = batch?.members.find((m) => m.id === command.member);
            if (!member?.publication || !batch) throw Error('batch');
            if (command.kind === 'batch_evidence') {
              member.publication.input.facts = command.facts;
              member.publication.state = 'pending';
            } else {
              member.publication.state = 'ready';
            }
            member.publication.revision++;
            batch.revision++;
            batch.digest = 'copy-' + batch.revision;
            return { ...reply, draft: structuredClone(member.publication) };
          }
          if (command.kind === 'batch_edit') {
            const batch = state.snapshot.automation?.batch;
            const member = batch?.members.find((m) => m.id === command.member);
            if (!member?.publication || !batch) throw Error('batch');
            member.publication.content = command.content;
            member.publication.state = 'ready';
            member.publication.revision++;
            batch.revision++;
            batch.digest = 'edited-' + batch.revision;
            return { ...reply, draft: structuredClone(member.publication) };
          }
          return reply;
        },
      );
    },
    { data: fixture },
  );
}
test('initial source prefill applies without an overwrite warning', async ({ page }) => {
  await install(page, true, 'source_original', true);
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  await page.getByRole('button', { name: '应用原视频资料', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '确认更新已有文案', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('视频简介', { exact: true })).toHaveValue(fixture.content.body);
});

test('手工标题须先保存，取消应用原视频资料保留已保存的文案', async ({ page }) => {
  await install(page, true, 'source_original', true);
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
  await page.getByLabel('发布标题').fill('用户编辑的发布标题');
  await page.getByRole('button', { name: '应用原视频资料', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: '请先保存草稿修改' })).toBeVisible();
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await page.getByRole('button', { name: '应用原视频资料', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '确认更新已有文案', exact: true });
  await dialog.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByLabel('发布标题')).toHaveValue('用户编辑的发布标题');
  await expect(page.getByLabel('后台关键词', { exact: true })).toHaveCount(0);
});

for (const theme of ['light', 'dark']) {
  test(`source metadata remains readable without permanent keyword controls ${theme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme === 'dark' ? 'dark' : 'light' });
    await install(page, true, 'source_original');
    await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
    await expect(page.locator('#job-prepare')).toHaveText('一键准备素材');
    await page.getByText('原片资料', { exact: true }).click();
    await expect(page.getByLabel('后台关键词', { exact: true })).toHaveCount(0);
    await page.getByText('完整沿用原资料 · 查看原视频资料', { exact: true }).click();
    await expect(
      page.getByText('原视频介绍\n欢迎原频道 https://youtube.com/@original', { exact: true }),
    ).toBeVisible();
    for (const width of [2560, 1280, 760, 608]) {
      await page.setViewportSize({ width, height: width === 760 ? 560 : 900 });
      await expect(
        page.getByText('原视频介绍\n欢迎原频道 https://youtube.com/@original', { exact: true }),
      ).toBeVisible();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      ).toBeTruthy();
      await page.screenshot({
        path: `artifacts/source-metadata-modes-20261105/screenshots/${theme}-${width}.png`,
        fullPage: true,
      });
    }
  });
}
test('task edits title, seven-row description and tags with a live UTF-8 budget', async ({
  page,
}, info) => {
  await install(page);
  await page.locator('.task-title-button').first().click();
  const title = page.getByLabel('发布标题', { exact: true });
  const description = page.getByLabel('视频简介', { exact: true });
  const hashtags = page.getByLabel('发布话题标签');
  const count = page.locator('#job-description-count');
  await expect(description).toHaveAttribute('rows', '7');
  await title.fill('手動調整的劇場標題');
  const body = '第一段故事 🦊\n\nSecond paragraph';
  await description.fill(body);
  await hashtags.fill('#短劇 #Stories');
  await expect(count).toHaveText(`${Buffer.byteLength(body + '\n\n#短劇 #Stories')} / 5000 字节`);
  await description.fill('劇'.repeat(1670));
  await expect(description).toHaveAttribute('aria-invalid', 'true');
  await description.fill(body);
  await expect(description).toHaveAttribute('aria-invalid', 'false');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.__publisherTest?.calls.findLast((call) => call.command === 'save_job')?.args,
      ),
    )
    .toMatchObject({
      edit: { title: '手動調整的劇場標題', description: body, hashtags: ['#短劇', '#Stories'] },
    });
  await page.screenshot({ path: info.outputPath('task-copy-tools.png') });
});

test('old running backend keeps legacy save shape until the feature is loaded', async ({
  page,
}) => {
  await install(page, false);
  await page.locator('.task-title-button').first().click();
  await expect(page.getByRole('button', { name: '应用频道文案配置', exact: true })).toHaveCount(0);
  await page.getByLabel('视频简介', { exact: true }).fill('兼容旧后台保存');
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  const edit = await page.evaluate(
    () => window.__publisherTest?.calls.find((c) => c.command === 'save_job')?.args,
  );
  expect(Reflect.get(Object(edit), 'edit')).not.toHaveProperty('hashtags');
});

test('batch copy edits remain local until saved and freeze only after another confirmation', async ({
  page,
}) => {
  await install(page);
  await page.evaluate((data) => {
    const state = window.__publisherTest;
    if (!state) throw Error('state');
    state.snapshot.workspace_features.push('resource_automation_v1');
    const target: AutomationChannel = {
      account_id: 'synthetic-google',
      channel_id: data.input.channel_id,
      application_id: 'synthetic',
      account_label: '自己的账号',
      channel_name: data.input.channel_name,
      target: 2,
      genre: null,
      visibility: 'private',
      audience: 'general',
    };
    state.snapshot.automation = {
      config: { channels: [target] },
      usage: [],
      daily: [],
      day: '2026-11-04',
      trusted_time: true,
      preparing: false,
      seconds_left: 0,
      batch: {
        id: 'copy-batch',
        request_id: 'synthetic',
        revision: 1,
        digest: 'initial',
        state: 'preview',
        created_at: 1793750400,
        expires_at: 1793752200,
        algorithm: 1,
        publication_version: 1,
        seed: 'seed',
        scope: 'scope',
        blocked_accounts: [],
        message: '',
        requested: 2,
        warnings: [],
        members: [0, 1].map((i): AutomationBatch['members'][number] => ({
          id: 'copy-member-' + i,
          target,
          resource: {
            id: 'source-' + i,
            url: '',
            title: data.input.title,
            description: '来源说明',
            thumbnail: '',
            published_at: '',
            fetched_at: '',
          },
          lane: 'fresh',
          reason: '合成理由',
          job_id: null,
          state: i ? 'attention' : 'pending',
          message: '',
          cursor_advanced: false,
          publication: {
            id: 'copy-draft-' + i,
            revision: 1,
            fingerprint: 'fingerprint-' + i,
            profile_revision: 1,
            profile: { ...data.profile, ai_intro: true },
            input: { ...data.input, genre: 'live_action' },
            state: i ? 'attention' : 'ready',
            content: data.content,
            message: i ? '待处理' : '',
          },
        })),
      },
    };
  }, fixture);
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  await page.getByRole('button', { name: '核对本批清单', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '确认本批资源与发布设置' });
  await expect(dialog).toContainText('文案就绪 1 / 2');
  await dialog.getByRole('button', { name: '查看本条发布文案', exact: true }).nth(1).click();
  await expect(dialog.getByLabel('本条发布文案')).toContainText('公开话题标签 5 / 60 个');
  await dialog.getByLabel('本条发布标题').fill('补充后的发布标题');
  await expect(dialog.getByRole('button', { name: '确认并进入10秒倒计时' })).toBeDisabled();
  await dialog.getByRole('button', { name: '保存本条文案', exact: true }).click();
  await expect(dialog).toContainText('文案就绪 2 / 2');
  await expect(dialog.getByLabel('本条发布标题')).toHaveValue('补充后的发布标题');
  await dialog
    .getByLabel('本条真实剧情依据')
    .fill(
      '主人公面对家人的误解，通过自己的努力化解矛盾，重新建立了与家人的信任，逐渐改变了原本的生活。',
    );
  await dialog.getByRole('button', { name: '保存本条文案', exact: true }).click();
  await expect(dialog).toContainText('文案就绪 1 / 2');
  await dialog.getByRole('button', { name: '重新处理本条文案' }).click();
  await expect(dialog).toContainText('文案就绪 2 / 2');
  await dialog.getByLabel('已核对各频道今日额外上传数量及历史待核对记录').check();
  await dialog.getByLabel('确认具备本批内容的发布授权').check();
  await dialog.getByLabel('已核对本批剧名、简介、海报及目标频道和发布设置').check();
  await expect(dialog.getByRole('button', { name: '确认并进入10秒倒计时' })).toBeEnabled();
});

async function keywordFixture(page: Page, capable = true) {
  await install(page, true, 'source_original', true, capable);
  await page.evaluate(() => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw Error('bridge');
    const invoke: unknown = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw Error('invoke');
    const settings = { version: 1, profiles: [] };
    const reply = { settings, draft: null, job: null, description: null };
    Reflect.set(bridge, 'invoke', async (name: string, args: { command?: PublicationCommand }) => {
      const command = args?.command;
      if (
        name !== 'publisher_publication' ||
        !command ||
        !['apply', 'preview_keywords', 'apply_keywords'].includes(command.kind)
      )
        return Reflect.apply(invoke, bridge, [name, args]);
      const state = window.__publisherTest;
      if (!state) throw Error('state');
      state.calls.push({ command: name, args });
      if (command.kind === 'apply')
        throw {
          code: 'source_tags_limit',
          message: '原视频后台关键词超过上传限制或含无效内容，请在任务详情调整。',
        };
      if (command.kind === 'preview_keywords') {
        return {
          ...reply,
          keyword_adjustment: {
            fingerprint: 'a'.repeat(64),
            original_count: 4,
            original_length: 950,
            upload_length: 44,
            limit: 500,
            kept: ['剧情', 'two words'],
            removed: [
              { keyword: 'oversized'.repeat(100), reason: 'limit' },
              { keyword: 'DRAMA', reason: 'duplicate' },
            ],
          },
        };
      }
      if (command.kind !== 'apply_keywords') throw Error('command');
      if (Reflect.get(window, '__keywordStale'))
        throw {
          code: 'source_keywords_changed',
          message: '任务或原资料已变化，请关闭弹框并重新预览关键词整理结果。',
        };
      if (Reflect.get(window, '__keywordDelay'))
        await new Promise<void>((resolve) => Reflect.set(window, '__releaseKeywordApply', resolve));
      if (Reflect.get(window, '__keywordFailure'))
        throw { code: 'operation_failed', message: '本次应用失败，整理预览已保留，请重试。' };
      const job = state.snapshot.jobs.find((j) => j.id === command.job);
      if (!job) throw Error('job');
      job.title = '原标题 #原话题';
      job.description = '原视频介绍\n欢迎原频道 https://youtube.com/@original';
      job.source_tags = ['剧情', 'two words'];
      job.publication = {
        draft_id: 'adjusted',
        revision: 1,
        channel_id: job.channel_id,
        profile_revision: 0,
      };
      const { upload_locked: _locked, process: _process, ...content } = job;
      return { ...reply, job: structuredClone(content) };
    });
  });
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
}

async function keywordRequests(page: Page) {
  return page.evaluate(() =>
    window.__publisherTest?.calls
      .filter(
        (c) =>
          c.command === 'publisher_publication' && JSON.stringify(c.args).includes('_keywords'),
      )
      .map((c) => c.args),
  );
}

test('仅在超限后出现裁剪入口，明确操作后按预览指纹应用', async ({ page }) => {
  await keywordFixture(page);
  const trim = page.getByRole('button', { name: '自动裁剪超限关键词' });
  await expect(trim).toHaveCount(0);
  await page.getByRole('button', { name: '应用原视频资料', exact: true }).click();
  await expect(trim).toBeVisible();
  expect(await keywordRequests(page)).toEqual([]);
  await trim.click();
  await expect(page.getByLabel('视频简介', { exact: true })).toHaveValue(
    '原视频介绍\n欢迎原频道 https://youtube.com/@original',
  );
  expect(await keywordRequests(page)).toEqual([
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
  await expect(trim).toHaveCount(0);
});

test('old backend keeps original feedback and sends no unsupported cleanup command', async ({
  page,
}) => {
  await keywordFixture(page, false);
  await page.getByRole('button', { name: '应用原视频资料', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '文案操作未完成', exact: true })).toBeVisible();
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest?.calls.filter((c) =>
          JSON.stringify(c.args).includes('preview_keywords'),
        ).length,
    ),
  ).toBe(0);
});

for (const failure of ['__keywordStale', '__keywordFailure']) {
  test(`裁剪失败保留原资料，再次操作重新读取方案 ${failure}`, async ({ page }) => {
    await keywordFixture(page);
    await page.getByRole('button', { name: '应用原视频资料', exact: true }).click();
    const trim = page.getByRole('button', { name: '自动裁剪超限关键词' });
    await page.evaluate((key) => Reflect.set(window, key, true), failure);
    await trim.click();
    await expect(page.getByRole('alert').first()).toContainText(
      failure === '__keywordStale' ? '已变化' : '应用失败',
    );
    await expect(page.getByLabel('视频简介', { exact: true })).toHaveValue('');
    await page.evaluate((key) => Reflect.set(window, key, false), failure);
    await trim.click();
    await expect(trim).toHaveCount(0);
    expect(await keywordRequests(page)).toHaveLength(4);
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`超限裁剪入口支持键盘并在处理中禁用 · ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await keywordFixture(page);
    await page.getByRole('button', { name: '应用原视频资料', exact: true }).click();
    const trim = page.getByRole('button', { name: '自动裁剪超限关键词' });
    for (const width of [1280, 608]) {
      await page.setViewportSize({ width, height: 560 });
      await trim.scrollIntoViewIfNeeded();
      await expect(trim).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
    await page.evaluate(() => Reflect.set(window, '__keywordDelay', true));
    await trim.focus();
    await page.keyboard.press('Enter');
    await expect(trim).toBeDisabled();
    await expect
      .poll(() => page.evaluate(() => typeof Reflect.get(window, '__releaseKeywordApply')))
      .toBe('function');
    await page.evaluate(() => Reflect.get(window, '__releaseKeywordApply')());
    await expect(trim).toHaveCount(0);
    expect(await keywordRequests(page)).toHaveLength(2);
  });
}
