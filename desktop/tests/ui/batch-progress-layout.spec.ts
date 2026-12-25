import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';
import { chooseOption } from '../controls';
import { publicationDraftSchema } from '../../contracts/publication-copy';
import type { AutomationBatch, AutomationChannel } from '../../contracts/resource-automation';
import catalog from '../../contracts/fixtures/resource-library.json' with { type: 'json' };
import publication from '../../contracts/fixtures/publication-copy-v1.json' with { type: 'json' };

for (const theme of ['light', 'dark'] as const) {
  test(`当前行精修将封面阶段与说明归入内容列 ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 900 });
    const dialog = await installProgress(page, true);
    await page.evaluate(() => {
      const state = window.__publisherTest;
      const batch = state?.snapshot.automation?.batch;
      if (!state || !batch) throw Error('fixture missing');
      const job = state.snapshot.jobs[0];
      job.stage = 'cover';
      job.message = '根据参考画面生成封面，当前结果返回后会继续发布。';
      job.title = '一口气看完 · 少年在逆境中发现力量，重新书写自己的命运';
      job.cover_path = '';
      batch.members[0].resource.thumbnail = 'https://i.ytimg.com/layout-0.png';
    });
    const row = dialog.locator('.automation-progress-list > li').first();
    await expect(row.locator('.automation-member-step')).toContainText('封面');
    await expect(row.locator('.automation-member-running-note')).toContainText('根据参考画面');
    await expect(row.locator('.automation-progress-reason')).toHaveCount(0);
    for (const width of [1280, 760]) {
      await page.setViewportSize({ width, height: 900 });
      await row.scrollIntoViewIfNeeded();
      const geometry = await row.evaluate((node) => {
        const image = node.querySelector('.resource-thumbnail')?.getBoundingClientRect();
        const content = node.querySelector('.automation-member-content')?.getBoundingClientRect();
        const note = node.querySelector('.automation-member-running-note')?.getBoundingClientRect();
        return image && content && note
          ? {
              top: Math.abs(image.top - content.top),
              noteLeft: note.left,
              contentLeft: content.left,
            }
          : null;
      });
      expect(geometry?.top).toBeLessThanOrEqual(1);
      expect(geometry?.noteLeft).toBe(geometry?.contentLeft);
      expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      await row.screenshot({ path: info.outputPath(`active-row-${width}.png`) });
      await dialog.screenshot({ path: info.outputPath(`progress-dialog-${width}.png`) });
    }
    await expect(row.getByRole('button', { name: '查看任务详情', exact: true })).toBeEnabled();
  });
}

async function installProgress(page: Page, running = false, count = 4) {
  const channel: AutomationChannel = {
    account_id: 'synthetic-account',
    application_id: 'synthetic-app',
    channel_id: 'UC1234567890123456789012',
    account_label: '合成账号',
    channel_name: '影像频道',
    target: 10,
    genre: null,
    visibility: 'private',
    audience: 'general',
  };
  const batch: AutomationBatch = {
    id: 'progress-layout',
    request_id: '',
    revision: 1,
    digest: 'frozen-layout',
    state: running ? 'running' : 'ended',
    created_at: 1793750400,
    expires_at: 1793752200,
    algorithm: 1,
    publication_version: 1,
    seed: 'layout-seed',
    scope: 'layout-scope',
    blocked_accounts: [],
    message: running ? '正在按本批清单处理。' : '本批已结束，已有文件和上传记录保留。',
    requested: count,
    warnings: [],
    members: Array.from({ length: count }, (_, index) => ({
      id: `member-${index}`,
      target: channel,
      lane: index % 2 ? 'fresh' : 'hot',
      reason: '累计播放量参考 · 增长数据积累中',
      job_id: running && index < 2 ? `job-${index}` : null,
      state: 'released',
      message: index === 0 ? '读取原视频资料需要登录或人机验证，请检查来源访问条件。' : '',
      cursor_advanced: false,
      resource: {
        id: `RS${String(index).padStart(9, '0')}`,
        url: `https://www.youtube.com/watch?v=RS${String(index).padStart(9, '0')}`,
        title: `第${index + 1}条合成标题 · 山间光影与故事转折，完整资料保留在任务中`,
        description: '合成来源简介，用于验证进度页不会展开文案编辑区。',
        thumbnail: index === 0 ? '' : `https://i.ytimg.com/layout-${index}.png`,
        published_at: '2026-11-03T00:00:00Z',
        fetched_at: '2026-11-04T00:00:00Z',
      },
      publication: publicationDraftSchema.parse({
        id: `draft-${index}`,
        revision: 1,
        fingerprint: `fingerprint-${index}`,
        profile_revision: 1,
        profile: { ...publication.profile, material_mode: 'reuse_source' },
        input: publication.input,
        state: 'ready',
        content: {
          ...publication.content,
          title: `本批最终标题${index + 1} · 山间光影与故事转折，人物在困境中重新找回勇气，继续讲述属于自己的精彩人生。`,
        },
        message: '',
      }),
    })),
  };
  await installBridge(page, true, (snapshot) => {
    snapshot.account.session_scope = batch.scope;
    snapshot.workspace_features.push('resource_automation_v1');
    snapshot.automation = {
      config: { channels: [channel] },
      batch,
      usage: [],
      daily: [],
      day: '2026-11-07',
      trusted_time: true,
      preparing: false,
      seconds_left: 0,
    };
    if (running) {
      snapshot.jobs = [0, 1].map((index) => ({
        ...previewJob(`job-${index}`, `执行任务${index + 1}`),
        state: index === 0 ? 'running' : 'done',
        stage: index === 0 ? 'download' : 'complete',
        progress: index === 0 ? 42 : 100,
        progress_known: true,
        message: index === 0 ? '正在接收媒体数据。' : '发布完成。',
      }));
    }
  });
  await page.addInitScript((catalog) => {
    const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
    if (!bridge || typeof bridge !== 'object') throw new Error('Synthetic bridge missing');
    const original: unknown = Reflect.get(bridge, 'invoke');
    if (typeof original !== 'function') throw new Error('Synthetic invoke missing');
    Reflect.set(
      bridge,
      'invoke',
      async (
        name: string,
        args: {
          query?: { kind?: string; board?: string };
          scope?: string;
          request?: string;
        } = {},
      ) => {
        if (name === 'publisher_resource_query') {
          const kind = args.query?.kind || 'videos';
          return {
            scope: args.scope,
            request_id: args.request,
            result: {
              kind,
              data: {
                ...catalog.videos.data,
                items: [],
                total: 0,
                serverTime: catalog.videos.serverTime,
                validUntil: catalog.videos.serverTime,
                validForMs: 0,
                ...(kind === 'discovery'
                  ? {
                      discovery: {
                        version: 1,
                        board: args.query?.board,
                        asOf: catalog.videos.serverTime,
                        windowStart: '2026-10-27T00:00:00.000Z',
                        metrics: [],
                      },
                    }
                  : {}),
              },
            },
          };
        }
        return Reflect.apply(original, bridge, [name, args]);
      },
    );
  }, catalog);
  await page.route('https://i.ytimg.com/**', (route) =>
    route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90" viewBox="0 0 160 90"><rect width="160" height="90" fill="#dce6ff"/><circle cx="125" cy="24" r="12" fill="#fff"/><path d="M0 90V68L44 24L82 67L110 42L160 90Z" fill="#829fdb"/><path d="M0 90L45 60L75 90Z" fill="#5473b8"/></svg>',
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  );
  await page.goto('/');
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  await page.getByRole('button', { name: '自动处理', exact: true }).click();
  await page.getByRole('button', { name: '查看本批进度', exact: true }).click();
  return page.getByRole('dialog', { name: '本批处理进度', exact: true });
}

for (const theme of ['light', 'dark'] as const) {
  for (const width of [2560, 1280, 760]) {
    test(`closed batch has aligned compact rows and complete counts ${theme} ${width}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: width === 760 ? 560 : 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const dialog = await installProgress(page);
      await page.evaluate(() => document.fonts.ready);
      for (const image of await dialog.locator('.resource-thumbnail img').all()) {
        await expect(image).toHaveJSProperty('naturalWidth', 160);
      }
      await dialog.screenshot({ path: info.outputPath('batch-progress.png') });
      await expect(
        dialog.getByRole('button', { name: '查看本条发布文案', exact: true }),
      ).toHaveCount(0);
      await expect(dialog.locator('.publication-batch-tools')).toHaveCount(0);
      await expect(dialog).not.toContainText('继续前请核对发布文案');
      await expect(dialog.getByText('未执行资源的预留已解除。', { exact: true })).toHaveCount(1);
      await expect(
        dialog.locator('.automation-member-content').filter({ hasText: '预留已解除' }),
      ).toHaveCount(0);
      const count = dialog
        .locator('.automation-progress-counts > div')
        .filter({ has: page.getByText('未执行', { exact: true }) });
      await expect(count.locator('dd')).toHaveText('4');
      await expect(
        dialog.locator('.automation-member-actions').getByText('未执行', { exact: true }),
      ).toHaveCount(4);
      await expect(
        dialog.getByText('读取原视频资料需要登录或人机验证，请检查来源访问条件。', { exact: true }),
      ).toBeVisible();
      const reason = await dialog
        .locator('.automation-progress-reason')
        .first()
        .evaluate((node) => {
          const row = node.closest('li');
          const image = row?.querySelector('.resource-thumbnail')?.getBoundingClientRect();
          const message = node.getBoundingClientRect();
          return (
            image && {
              imageBottom: image.bottom,
              top: message.top,
              width: message.width,
              rowWidth: row?.clientWidth,
            }
          );
        });
      expect(reason?.top).toBeGreaterThanOrEqual(reason?.imageBottom ?? 0);
      expect(reason?.width).toBe(reason?.rowWidth);
      for (const row of await dialog.locator('.automation-progress-list > li').all()) {
        const geometry = await row.evaluate((node) => {
          const image = node.querySelector('.resource-thumbnail')?.getBoundingClientRect();
          const title = node
            .querySelector('.automation-member-content > strong')
            ?.getBoundingClientRect();
          const actions = node.querySelector('.automation-member-actions')?.getBoundingClientRect();
          return image && title
            ? {
                delta: Math.abs(image.top - title.top),
                height: image.height,
                width: image.width,
                titleLeft: title.left,
                actionsLeft: actions?.left,
              }
            : null;
        });
        expect(geometry).not.toBeNull();
        expect(geometry?.delta).toBeLessThanOrEqual(1);
        expect(geometry?.width).toBe(width === 760 ? 96 : 144);
        expect(geometry?.height).toBeCloseTo(((geometry?.width ?? 0) * 9) / 16, 0);
        if (width === 760) expect(geometry?.actionsLeft).toBe(geometry?.titleLeft);
      }
      expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      if (width === 760) {
        await dialog.locator('.automation-progress-list > li').first().scrollIntoViewIfNeeded();
        await dialog.screenshot({ path: info.outputPath('batch-progress-list.png') });
      }
      if (width === 1280) {
        await page.evaluate(() => (document.documentElement.style.zoom = '1.25'));
        expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
        await dialog.screenshot({ path: info.outputPath('batch-progress-125.png') });
      }
      await expect(dialog.getByRole('button', { name: '返回', exact: true })).toBeInViewport();
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(page.getByRole('button', { name: '查看本批进度', exact: true })).toBeFocused();
    });
  }
}

test('running progress uses the original job, keeps read-only navigation and never confirms copy', async ({
  page,
}) => {
  const dialog = await installProgress(page, true);
  const active = dialog.getByRole('region', { name: '当前处理进度', exact: true });
  await expect(active).toContainText('执行任务1');
  await expect(active.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '42');
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: '查看本条发布文案', exact: true })).toHaveCount(
    0,
  );
  await dialog
    .locator('.automation-progress-list > li')
    .nth(1)
    .getByRole('button', { name: '查看任务详情', exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.job-editor h1')).toBeVisible();
  const mutations = await page.evaluate(() =>
    window.__publisherTest?.calls.filter((call) =>
      ['publisher_publication', 'publisher_automation', 'run_job', 'run_batch'].includes(
        call.command,
      ),
    ),
  );
  expect(mutations).toEqual([]);
});

test('continuous source skips remain archived history and do not become attention jobs', async ({
  page,
}) => {
  const dialog = await installProgress(page);
  const jobs = Array.from({ length: 4 }, (_, index) => ({
    ...previewJob(`blocked-${index}`, `合成来源${index + 1}`),
    archived: true,
    state: 'error' as const,
    message: '读取原视频资料需要登录或人机验证。',
  }));
  await page.evaluate((jobs) => {
    const state = window.__publisherTest;
    const batch = state?.snapshot.automation?.batch;
    if (!state || !batch) throw Error('fixture missing');
    batch.pipeline = {
      version: 3,
      settings_fingerprint: 'synthetic',
      replacements: [],
      attempts: [],
      retries: {},
      retry_not_before: {},
      check_seconds: {},
    };
    batch.members.forEach((member, index) => {
      member.job_id = jobs[index].id;
      member.state = 'released';
      member.message = '本批可用来源不足，本名额留待下批补足。';
    });
    state.snapshot.jobs = jobs;
  }, jobs);
  const attention = dialog
    .locator('.automation-progress-counts > div')
    .filter({ has: page.getByText('需处理', { exact: true }) });
  await expect(attention.locator('dd')).toHaveText('0');
  await expect(
    dialog.locator('.automation-member-actions').getByText('未补足', { exact: true }),
  ).toHaveCount(4);
  await expect(dialog).toContainText('来源尝试已归档，缺额可在下批补足');
  await expect(dialog.getByRole('button', { name: '重试此任务', exact: true })).toHaveCount(0);
});

test('unexecuted filtering covers released resources across pages without creating work', async ({
  page,
}) => {
  const dialog = await installProgress(page, false, 25);
  await chooseOption(dialog.getByRole('button', { name: '任务状态', exact: true }), 'unexecuted');
  await expect(dialog.locator('.automation-progress-list > li')).toHaveCount(20);
  await dialog.getByRole('button', { name: '下一页批次资源', exact: true }).click();
  await expect(dialog.locator('.automation-progress-list > li')).toHaveCount(5);
  await expect(dialog).toContainText('本批最终标题25');
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
});
