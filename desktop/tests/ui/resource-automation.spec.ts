import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { openChannelPolicy } from './channel-policy-fixture';
import { previewJob } from './fixtures';
import { chooseOption } from '../controls';
import fixture from '../../contracts/fixtures/resource-library.json' with { type: 'json' };
import publicationFixture from '../../contracts/fixtures/publication-copy-v1.json' with { type: 'json' };
import { publicationDraftSchema } from '../../contracts/publication-copy';
import type { JobView } from '../../contracts/publisher';
import type {
  AutomationBatch,
  AutomationChannel,
  AutomationCommand,
} from '../../contracts/resource-automation';
import type { SourceMode } from '../../contracts/source-metadata';
import { automationCommandSchema } from '../../contracts/resource-automation';

test('自动执行跨页面与窗口失焦保持原批次，返回读取最新进度', async ({ page }) => {
  await install(page, true, undefined, false, false, false, 3);
  await page.evaluate(
    ({ template, job }) => {
      const snapshot = window.__publisherTest?.snapshot;
      if (!snapshot?.automation) throw Error('snapshot');
      snapshot.automation.batch = structuredClone(template);
      snapshot.automation.batch.state = 'running';
      snapshot.automation.batch.members[0].state = 'running';
      snapshot.automation.batch.members[0].job_id = job.id;
      snapshot.jobs = [{ ...job, state: 'running', stage: 'download', progress: 10 }];
      snapshot.active = job.id;
    },
    { template: batch, job: previewJob('navigation-running', '切页执行样本') },
  );
  await expect(page.getByRole('region', { name: '当前自动任务' })).toBeVisible();
  await expect(page.getByRole('button', { name: '暂停任务', exact: true })).toBeVisible();
  for (const name of ['发布频道', '服务连接', '账号与授权', '应用设置', '积分中心']) {
    await page.getByRole('button', { name, exact: true }).click();
    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'));
      const snapshot = window.__publisherTest?.snapshot;
      if (!snapshot?.jobs[0]) throw Error('job');
      snapshot.jobs[0].progress += 10;
    });
    await expect
      .poll(() => page.evaluate(() => window.__publisherTest?.snapshot.automation?.batch?.state))
      .toBe('running');
  }
  await page.evaluate(() => {
    const snapshot = window.__publisherTest?.snapshot;
    if (!snapshot?.automation?.batch) throw Error('batch');
    snapshot.jobs[0].state = 'done';
    snapshot.jobs[0].progress = 100;
    snapshot.active = null;
    snapshot.automation.batch.members[0].state = 'done';
    snapshot.automation.batch.state = 'completed';
    window.dispatchEvent(new Event('focus'));
  });
  await expect(page.getByRole('button', { name: '暂停任务', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  await expect(page.getByRole('button', { name: '查看本批进度', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '查看本批进度', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '本批处理进度' })).toContainText('已完成');
  const calls = await page.evaluate(() => window.__publisherTest?.calls ?? []);
  expect(calls.filter((call) => call.command === 'pause')).toHaveLength(0);
  expect(calls.filter((call) => call.command === 'publisher_automation')).toHaveLength(0);
});

for (const theme of ['light', 'dark', 'contrast'] as const) {
  test(`准备精修以真实候选数说明筛选阶段 ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 900, height: 760 });
    await page.emulateMedia({
      colorScheme: theme === 'dark' ? 'dark' : 'light',
      reducedMotion: 'reduce',
    });
    await page.addInitScript(
      (tone) => localStorage.setItem('vb-desktop-rail-tone', tone),
      theme === 'contrast' ? 'contrast' : 'soft',
    );
    await install(page, true, undefined, false, true, false, true);
    await page.evaluate(() => {
      Reflect.set(window, '__delayAutomationPrepare', true);
      Reflect.set(window, '__preparationProgress', {
        stage: 'catalog',
        processed: 0,
        total: null,
        catalog_pages: 39,
        catalog_count: 737,
        channel: null,
        resource: null,
      });
    });
    await page.getByRole('button', { name: '准备本批清单', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '准备本批资源', exact: true });
    await expect(dialog.locator('[aria-current="step"]')).toHaveText('1筛选资源');
    await expect(dialog.getByText('已找到的候选资源', { exact: true })).toBeVisible();
    await expect(dialog.locator('.automation-preparation-catalog strong')).toHaveText('737条');
    await expect(dialog.getByRole('progressbar')).toHaveCount(0);
    await expect(dialog.getByText('目录读取 39 次')).toBeVisible();
    for (const width of [900, 480]) {
      await page.setViewportSize({ width, height: 680 });
      await expect(dialog.getByRole('button', { name: '取消准备' })).toBeInViewport();
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await dialog.screenshot({ path: info.outputPath(`preparation-${theme}-${width}.png`) });
    }
    await page.evaluate(() =>
      Reflect.set(window, '__preparationProgress', {
        stage: 'metadata',
        processed: 1,
        total: 4,
        catalog_pages: 39,
        catalog_count: 737,
        channel: '影像频道',
        resource: '正在整理的合成资源标题，长文字仍保持完整可读。',
      }),
    );
    await expect(dialog.getByText('整理本批资源', { exact: true })).toBeVisible();
    await expect(dialog.getByRole('progressbar')).toHaveAttribute('value', '1');
    await expect(dialog.getByRole('progressbar')).toHaveAttribute('max', '4');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    const calls = await page.evaluate(() =>
      window.__publisherTest?.calls
        .filter((call) => call.command === 'publisher_automation')
        .map((call) => Reflect.get(call.args?.command ?? {}, 'kind')),
    );
    expect(calls?.filter((kind) => kind === 'prepare')).toHaveLength(1);
    expect(calls?.filter((kind) => kind === 'cancel_preparation')).toHaveLength(1);
    expect(calls?.filter((kind) => kind === 'confirm')).toHaveLength(0);
  });

  test(`确认精修保留三项门禁并在宽窄窗口对齐 ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: 1280, height: 960 });
    await page.emulateMedia({
      colorScheme: theme === 'dark' ? 'dark' : 'light',
      reducedMotion: 'reduce',
    });
    await page.addInitScript(
      (tone) => localStorage.setItem('vb-desktop-rail-tone', tone),
      theme === 'contrast' ? 'contrast' : 'soft',
    );
    await page.route('https://i.ytimg.com/**', (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="#456ba5"/><circle cx="240" cy="50" r="23" fill="#d9e9ff"/><path d="M0 180L100 40L240 180Z" fill="#779bc2"/></svg>',
      }),
    );
    await install(page);
    const value = automaticBatch();
    value.requested = 4;
    const policy = { hot_percent: 30, min_duration_seconds: 1800, max_duration_seconds: 9000 };
    value.algorithm = 2;
    value.selection_config = { channels: [value.members[0].target], selection_defaults: policy };
    value.members = Array.from({ length: 4 }, (_, index) => {
      const member = structuredClone(value.members[index % value.members.length]);
      member.id = `polish-${index}`;
      member.resource.title = `合成资源${index + 1} · 命运的转折与成长故事，完整标题保持两行以内的阅读节奏`;
      member.target.visibility = 'public';
      member.lane =
        Math.floor(((index + 1) * 30 + 50) / 100) > Math.floor((index * 30 + 50) / 100)
          ? 'hot'
          : 'fresh';
      member.selection = {
        version: 1,
        policy,
        inherited: true,
        phase: index,
        duration_seconds: 3600 + index * 100,
        source_lane: member.lane,
      };
      if (member.publication) {
        member.publication.content.title = member.resource.title;
        member.publication.profile.material_mode = 'ai_regenerate';
      }
      return member;
    });
    value.selection_config.channels = [value.members[0].target];
    value.warnings = ['已达到本次候选读取预算，后续资源留待下一批核对。'];
    await page.evaluate((value) => {
      const state = window.__publisherTest;
      if (!state?.snapshot.automation) throw Error('automation fixture missing');
      state.snapshot.automation.batch = value;
      state.snapshot.automation.daily[0].uploaded = 6;
      state.snapshot.automation.daily[0].remaining = 4;
    }, value);
    await page.getByRole('button', { name: '核对本批清单', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '确认自动处理与发布设置', exact: true });
    await expect(dialog.locator('[aria-current="step"]')).toHaveText('2核对设置');
    await expect(dialog.locator('.automation-selection-notes')).not.toHaveAttribute('open');
    await dialog.getByText('选片说明（1）', { exact: true }).click();
    await expect(dialog.getByText(value.warnings[0], { exact: true })).toBeVisible();
    await dialog.getByText('选片说明（1）', { exact: true }).click();
    const confirmations = dialog.getByRole('group', { name: '启动前确认', exact: true });
    await expect(confirmations.getByRole('checkbox')).toHaveCount(3);
    await expect(confirmations.locator('svg')).toHaveCount(0);
    const spacing = await confirmations.evaluate((node) => {
      const legend = node.querySelector('legend')?.getBoundingClientRect();
      const labels = node.querySelectorAll('label');
      const first = labels[0].getBoundingClientRect();
      const second = labels[1].getBoundingClientRect();
      return {
        headingGap: legend ? first.top - legend.bottom : -1,
        rowGap: second.top - first.bottom,
      };
    });
    expect(spacing.headingGap).toBeGreaterThanOrEqual(0);
    expect(spacing.headingGap).toBeLessThanOrEqual(16);
    expect(spacing.rowGap).toBeLessThanOrEqual(12);
    const start = dialog.getByRole('button', { name: '确认并进入10秒倒计时', exact: true });
    await expect(start).toBeDisabled();
    for (const width of [1280, 760]) {
      await page.setViewportSize({ width, height: width === 760 ? 560 : 960 });
      await dialog.locator('.dialog-content').evaluate((node) => (node.scrollTop = 0));
      expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      await expect(dialog.locator('.dialog-header')).toBeInViewport();
      await expect(start).toBeInViewport();
      await dialog.screenshot({ path: info.outputPath(`confirmation-${width}.png`) });
    }
    await confirmations.getByRole('checkbox').nth(0).check();
    await confirmations.getByRole('checkbox').nth(1).check();
    await expect(start).toBeDisabled();
    await confirmations.getByRole('checkbox').nth(2).check();
    await expect(start).toBeEnabled();
    await dialog.screenshot({ path: info.outputPath('confirmation-checked.png') });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    const calls = await page.evaluate(() =>
      window.__publisherTest?.calls
        .filter((call) => call.command === 'publisher_automation')
        .map((call) => Reflect.get(call.args?.command ?? {}, 'kind')),
    );
    expect(calls?.filter((kind) => kind === 'confirm')).toHaveLength(0);
  });
}

const channel: AutomationChannel = {
  account_id: 'one',
  channel_id: 'UC-one',
  application_id: 'synthetic',
  account_label: '合成发布账号',
  channel_name: '影像频道',
  target: 10,
  genre: null,
  visibility: 'private',
  audience: 'general',
};

test('空缺批次仍展示冻结规则，随后全局修改保持当前批次摘要', async ({ page }) => {
  await install(page, true, undefined, false, false, true);
  await page.evaluate((template) => {
    const automation = window.__publisherTest?.snapshot.automation;
    if (!automation) throw Error('automation');
    automation.config.selection_defaults = {
      hot_percent: 90,
      min_duration_seconds: null,
      max_duration_seconds: null,
    };
    automation.batch = {
      ...template,
      algorithm: 2,
      members: [],
      state: 'paused',
      selection_config: {
        channels: automation.config.channels,
        selection_defaults: {
          hot_percent: 70,
          min_duration_seconds: 1800,
          max_duration_seconds: 7200,
        },
      },
    };
  }, batch);
  await page.getByRole('button', { name: '自动处理', exact: true }).click();
  await expect(page.locator('.automation-strategy-rule')).toHaveText(
    '热度 70% / 新片 30% · 30～120分钟',
  );
  await page.getByRole('button', { name: '查看本批进度', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '本批处理进度', exact: true });
  await expect(dialog).toContainText('本批选片 · 热度 70% / 新片 30% · 30～120分钟');
});
const batch: AutomationBatch = {
  id: 'batch-one',
  request_id: '',
  revision: 1,
  digest: 'frozen-digest',
  state: 'preview',
  created_at: 1793750400,
  expires_at: 1793752200,
  algorithm: 1,
  seed: 'seed',
  scope: 'automation-scope',
  blocked_accounts: [],
  message: '本批安排2条，已冻结资料和频道绑定。',
  requested: 2,
  warnings: [],
  members: [0, 1].map((index) => ({
    id: 'member-' + index,
    target: channel,
    lane: index ? 'fresh' : 'hot',
    reason: index ? '近7天新片探索' : '日均播放增量参考',
    job_id: null,
    state: 'pending',
    message: '',
    cursor_advanced: false,
    resource: {
      id: 'RS' + String(index).padStart(9, '0'),
      url: 'https://www.youtube.com/watch?v=RS' + String(index).padStart(9, '0'),
      title: '确认资源' + (index + 1),
      description: '该条资源对应的完整简介',
      thumbnail: '',
      published_at: '2026-11-03T00:00:00Z',
      fetched_at: '2026-11-04T00:00:00Z',
    },
  })),
};

function metadataFailureBatch(): AutomationBatch {
  const value = structuredClone(batch);
  value.publication_version = 1;
  value.members = Array.from({ length: 7 }, (_, index) => {
    const member = structuredClone(batch.members[index % batch.members.length]);
    member.id = `feedback-${index}`;
    member.resource.id = `RS${String(index).padStart(9, '0')}`;
    member.resource.title = `批次资料样本${index + 1}`;
    member.resource.thumbnail = `https://i.ytimg.com/vi/${member.resource.id}/hqdefault.jpg`;
    member.state = index < 4 ? 'attention' : 'pending';
    member.message =
      index < 4 ? '读取原视频资料需要登录或人机验证。请核对来源访问条件后重新读取。' : '';
    member.publication = publicationDraftSchema.parse({
      id: `publication-${index}`,
      revision: 1,
      fingerprint: `fingerprint-${index}`,
      profile_revision: 1,
      profile: {
        ...publicationFixture.profile,
        resource_mode: 'source_original',
        material_mode: 'reuse_source',
      },
      input: {
        ...publicationFixture.input,
        channel_id: channel.channel_id,
        channel_name: channel.channel_name,
      },
      state: index < 4 ? 'attention' : 'ready',
      content: { ...publicationFixture.content, title: member.resource.title },
      message: member.message,
    });
    return member;
  });
  return value;
}

function automaticBatch(): AutomationBatch {
  const value = metadataFailureBatch();
  value.members = value.members.slice(0, 2).map((member) => ({
    ...member,
    state: 'pending',
    message: '',
    publication_confirmed: false,
  }));
  value.pipeline = {
    version: 2,
    settings_fingerprint: 'synthetic-settings',
    replacements: [],
    attempts: [],
    retries: {},
    retry_not_before: {},
    check_seconds: {},
  };
  return value;
}

test('continuous selection negotiates pipeline three and shows the shared source budget', async ({
  page,
}) => {
  await install(page, true, undefined, false, false, false, 3);
  await page.getByRole('button', { name: '准备本批清单', exact: true }).click();
  const command = await page.evaluate(
    () =>
      window.__publisherTest?.calls.find(
        (call) =>
          call.command === 'publisher_automation' &&
          Reflect.get(call.args?.command ?? {}, 'kind') === 'prepare',
      )?.args?.command,
  );
  expect(automationCommandSchema.parse(command)).toMatchObject({ pipeline_version: 3 });
  const value = automaticBatch();
  if (!value.pipeline) throw Error('pipeline fixture');
  value.pipeline.version = 3;
  await page.evaluate((batch) => {
    if (window.__publisherTest?.snapshot.automation)
      window.__publisherTest.snapshot.automation.batch = batch;
  }, value);
  const dialog = page.getByRole('dialog', { name: '确认自动处理与发布设置', exact: true });
  await expect(dialog).toContainText('每频道最多检查100条候选、累计预检10分钟');
  await expect(dialog).not.toContainText('每个名额最多补选2次');
  await expect(
    dialog.getByRole('button', { name: '确认并进入10秒倒计时', exact: true }),
  ).toBeDisabled();
});

test('新版自动批次只确认规则，待生成文案不会阻止启动', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await install(page);
  await page.evaluate((value) => {
    if (window.__publisherTest?.snapshot.automation)
      window.__publisherTest.snapshot.automation.batch = value;
  }, automaticBatch());
  await page.getByRole('button', { name: '核对本批清单', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '确认自动处理与发布设置', exact: true });
  await expect(dialog.getByText('查看本条发布文案', { exact: true })).toHaveCount(0);
  await expect(dialog.getByText('完善未确认的发布文案', { exact: true })).toHaveCount(0);
  await dialog.getByText('本批素材规则', { exact: true }).click();
  await expect(dialog.getByText('标签规则', { exact: true })).toBeVisible();
  await dialog.getByLabel('已核对各频道今日额外上传数量及历史待核对记录').check();
  await dialog.getByLabel('确认具备本批内容的发布授权').check();
  await dialog.getByLabel('已核对以上规则与设置，确认自动处理并发布').check();
  await expect(
    dialog.getByRole('button', { name: '确认并进入10秒倒计时', exact: true }),
  ).toBeEnabled();
  await dialog.getByRole('button', { name: '确认并进入10秒倒计时', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '即将开始自动处理', exact: true })).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
  test(`自动清单匿名封面CORS拒绝时切换备用图并保持图文同顶 ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: theme === 'light' ? 1280 : 760, height: 900 });
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    const poster = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
      <defs><linearGradient id="sky" x2="1" y2="1">
        <stop stop-color="#12213e"/><stop offset="1" stop-color="#456ba5"/>
      </linearGradient></defs>
      <rect width="640" height="360" fill="url(#sky)"/>
      <circle cx="490" cy="94" r="46" fill="#d9e9ff"/>
      <path d="M0 300L140 130L300 300L430 170L640 360H0Z" fill="#779bc2"/>
      <path d="M0 360L210 210L420 360Z" fill="#244866"/>
      <text x="38" y="66" fill="white" font-size="28" font-family="sans-serif">布局样片</text>
    </svg>`;
    await page.route('https://i.ytimg.com/**', (route) =>
      route.fulfill({
        contentType: 'image/svg+xml',
        body: poster,
        headers: route.request().url().includes('primary')
          ? { 'Access-Control-Allow-Origin': 'https://denied.example.test' }
          : { 'Access-Control-Allow-Origin': '*' },
      }),
    );
    await install(page);
    const value = automaticBatch();
    value.state = 'paused';
    value.pipeline?.attempts.push({
      slot: value.members[0].id,
      resource: 'blocked-source',
      job: null,
      code: 'source_metadata_access_required',
      message: '合成来源需要验证，已自动补选。',
    });
    value.members.forEach((member, index) => {
      if (member.publication?.input.source_metadata)
        member.publication.input.source_metadata.thumbnail = `https://i.ytimg.com/primary-${index}.webp`;
      else if (member.publication)
        member.publication.input.source_metadata = {
          source_id: member.resource.id,
          title: null,
          description: null,
          tags: null,
          channel: null,
          channel_url: null,
          fetched_at: 1000,
          thumbnail: `https://i.ytimg.com/primary-${index}.webp`,
        };
    });
    await page.evaluate((value) => {
      if (window.__publisherTest?.snapshot.automation)
        window.__publisherTest.snapshot.automation.batch = value;
    }, value);
    await page.getByRole('button', { name: '查看本批进度', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '本批处理进度', exact: true });
    await dialog.getByText('已跳过的资源 · 1次', { exact: true }).click();
    await expect(
      dialog.getByText('1. 合成来源需要验证，已自动补选。', { exact: true }),
    ).toBeVisible();
    const row = dialog.locator('.automation-progress-list > li').first();
    await row.scrollIntoViewIfNeeded();
    await expect(row.locator('img')).toHaveAttribute('src', value.members[0].resource.thumbnail);
    await expect(row.locator('img')).toHaveJSProperty('naturalWidth', 640);
    await expect(dialog.getByText('查看本条发布文案', { exact: true })).toHaveCount(0);
    const geometry = await row.evaluate((node) => {
      const image = node.querySelector('.resource-thumbnail')?.getBoundingClientRect();
      const title = node.querySelector('.automation-member-content')?.getBoundingClientRect();
      return image && title ? Math.abs(image.top - title.top) : -1;
    });
    expect(geometry).toBeGreaterThanOrEqual(0);
    expect(geometry).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath(`automatic-${theme}.png`) });
  });
}

test('准备弹窗显示实际处理资源与阶段，取消保留原请求身份', async ({ page }) => {
  await install(page, true, undefined, false, true);
  await page.evaluate(() => {
    window.__publisherTest?.snapshot.workspace_features.push('automation_preparation_progress_v1');
    Reflect.set(window, '__delayAutomationPrepare', true);
    Reflect.set(window, '__preparationProgress', {
      stage: 'metadata',
      processed: 1,
      total: 7,
      catalog_pages: 3,
      catalog_count: 58,
      channel: '影像频道',
      resource: '当前正在读取的合成视频',
    });
  });
  await page.getByRole('button', { name: '准备本批清单', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '准备本批资源', exact: true });
  await expect(dialog.getByText('读取原视频资料', { exact: true })).toBeVisible();
  await expect(dialog.getByText('当前正在读取的合成视频', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('value', '1');
  await expect(dialog.getByRole('progressbar')).toHaveAttribute('max', '7');
  await expect(dialog.getByText('正在整理本批清单', { exact: true })).toHaveCount(0);
  await dialog.getByRole('button', { name: '取消准备', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  const commands = await page.evaluate(() =>
    window.__publisherTest?.calls.filter((call) => call.command === 'publisher_automation'),
  );
  expect(
    commands?.filter((call) => Reflect.get(call.args?.command ?? {}, 'kind') === 'prepare'),
  ).toHaveLength(1);
  expect(
    commands?.filter((call) => Reflect.get(call.args?.command ?? {}, 'kind') === 'confirm'),
  ).toHaveLength(0);
});

test('批次三类异常分开列示，查看明细不触发恢复、上传或扣费', async ({ page }, info) => {
  await install(page);
  await page.evaluate(
    ({ template, jobs }) => {
      const snapshot = window.__publisherTest?.snapshot;
      if (!snapshot?.automation) throw Error('automation');
      snapshot.jobs = jobs.map((job) => ({ ...job, state: 'error' }));
      snapshot.automation.batch = {
        ...template,
        state: 'attention',
        members: jobs.map((job, index) => ({
          ...template.members[0],
          id: 'issue-' + index,
          job_id: job.id,
          state: 'attention',
          resource: { ...template.members[0].resource, title: job.title },
          message: job.message,
        })),
      };
    },
    {
      template: batch,
      jobs: [
        {
          ...previewJob('issue-upload', 'The Long Road Home'),
          youtube_id: 'ABCDEFGHIJK',
          error_code: 'youtube_video_pending',
          message: '视频已上传，稍后重试原任务，无需重新上传。',
        },
        {
          ...previewJob('issue-paid', 'The Graduation Letter'),
          error_code: 'ai_result_unknown',
          message: '已进入 AI 请求发送流程，结果未确认。请按原请求编号核对后继续。',
        },
        {
          ...previewJob('issue-copy', 'Three Wedding Dresses'),
          error_code: 'ai_local_rule_rejected',
          message: '封面短句需为 2–6 个英文词，含空格至多 26 个字符。',
        },
      ],
    },
  );
  const box = page.locator('.automation-issues');
  await box.locator('summary').click();
  await expect(box).toContainText('3 类原因');
  for (const [title, label, hint] of [
    ['The Long Road Home', '已上传待核验', '无需重新上传'],
    ['The Graduation Letter', 'AI 结果待核对', '可能再次计费'],
    ['Three Wedding Dresses', '封面短句不合规', '26 个字符'],
  ]) {
    const group = box.locator('section').filter({ hasText: title });
    await expect(group.locator('header')).toContainText(label);
    await expect(group).toContainText(hint);
  }
  await box.screenshot({ path: info.outputPath('three-recovery-reasons.png') });
  await box.getByRole('button', { name: '查看全部处理明细' }).click();
  await expect(page.getByRole('dialog').filter({ hasText: 'The Graduation Letter' })).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter(
        (c) =>
          ['run_job', 'publish_manual_tasks'].includes(c.command) ||
          ['retry', 'batch_resolve_paid', 'resolve_paid'].includes(
            Reflect.get(c.args?.command ?? {}, 'kind'),
          ),
      ),
    ),
  ).toEqual([]);
});

test('批次资料读取失败时仍展示资源库预览封面，并按原因归组', async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (route) =>
    route.fulfill({
      contentType: 'image/png',
      body: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jf0kAAAAASUVORK5CYII=',
        'base64',
      ),
      headers: { 'Access-Control-Allow-Origin': '*' },
    }),
  );
  await install(page);
  await page.evaluate((value) => {
    const automation = window.__publisherTest?.snapshot.automation;
    if (!automation) throw Error('automation missing');
    automation.batch = value;
  }, metadataFailureBatch());
  const summary = page.getByRole('region', { name: '资源自动处理', exact: true });
  await expect(summary.locator('.automation-issue-summary')).toContainText('4');
  await summary.getByText('待处理资源', { exact: false }).click();
  await expect(
    summary.getByText(metadataFailureBatch().members[0].message, { exact: true }),
  ).toHaveCount(1);
  await page.getByRole('button', { name: '核对本批清单', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '确认本批资源与发布设置', exact: true });
  await expect(dialog.getByRole('img', { name: '批次资料样本1', exact: true })).toBeVisible();
  await expect(dialog.getByRole('img', { name: '批次资料样本2', exact: true })).toBeVisible();
  await expect(dialog).toContainText('文案就绪 3 / 7');
  await dialog.getByLabel('已核对各频道今日额外上传数量及历史待核对记录').check();
  await dialog.getByLabel('确认具备本批内容的发布授权').check();
  await dialog.getByLabel('已核对本批剧名、简介、海报及目标频道和发布设置').check();
  const confirm = dialog.getByRole('button', { name: '确认并进入10秒倒计时', exact: true });
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByRole('dialog', { name: '即将开始自动处理', exact: true })).toBeVisible();
});

for (const theme of ['light', 'dark'] as const) {
  test(`批次展开文案独占整行且短窗口操作可达 ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.route('https://i.ytimg.com/**', (route) => route.abort());
    await install(page, true, 'source_original');
    await page.evaluate((value) => {
      const automation = window.__publisherTest?.snapshot.automation;
      if (!automation) throw Error('automation missing');
      value.members[0].resource.title = '长标题资料样本'.repeat(12);
      if (value.members[0].publication)
        value.members[0].publication.content.title = value.members[0].resource.title;
      automation.batch = value;
    }, metadataFailureBatch());
    const trigger = page.getByRole('button', { name: '核对本批清单', exact: true });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: '确认本批资源与发布设置', exact: true });
    await dialog.getByRole('button', { name: '查看本条发布文案', exact: true }).first().click();
    const editor = dialog.getByRole('region', { name: '本条发布文案', exact: true });
    for (const width of [2560, 1280, 760, 608]) {
      await page.setViewportSize({ width, height: 560 });
      await expect(editor.getByLabel('本条发布标题')).toBeVisible();
      await expect(editor.getByText(/配置版本/)).toHaveCount(0);
      await expect(editor.locator('.publisher-billing-id')).toHaveCount(0);
      const geometry = await editor.evaluate((element) => {
        const row = element.closest('li');
        if (!row) throw Error('member row missing');
        const bounds = row.getBoundingClientRect();
        const edit = element.getBoundingClientRect();
        return {
          rowWidth: bounds.width,
          editorWidth: edit.width,
          overflow: row.scrollWidth > row.clientWidth,
          left: edit.left - bounds.left,
          titleWidth:
            row.querySelector('.automation-member-content > strong')?.getBoundingClientRect()
              .width ?? 0,
        };
      });
      expect(geometry.overflow).toBe(false);
      expect(geometry.editorWidth).toBeGreaterThanOrEqual(geometry.rowWidth - 18);
      expect(geometry.left).toBeLessThanOrEqual(9);
      expect(geometry.titleWidth).toBeGreaterThan(geometry.rowWidth / 2);
      expect(
        await editor.locator('.publication-fields').evaluate((fields) => {
          const evidence = fields.parentElement?.querySelector('.publication-batch-evidence');
          if (!evidence) throw Error('Missing source disclosure');
          return fields.getBoundingClientRect().bottom <= evidence.getBoundingClientRect().top;
        }),
      ).toBe(true);
      await editor.scrollIntoViewIfNeeded();
      await expect(dialog.getByRole('button', { name: '取消本批', exact: true })).toBeInViewport();
      await expect(
        dialog.getByRole('button', { name: '确认并进入10秒倒计时', exact: true }),
      ).toBeDisabled();
      await dialog.screenshot({ path: info.outputPath(`review-editor-${theme}-${width}.png`) });
      if (width === 1280) {
        await page.setViewportSize({ width, height: 1000 });
        await editor.evaluate((element) => {
          const row = element.closest('li');
          const body = element.closest('.dialog-content');
          if (!row || !body) throw Error('Missing review scroll surface');
          body.scrollTop += row.getBoundingClientRect().top - body.getBoundingClientRect().top;
        });
        await dialog.screenshot({ path: info.outputPath(`review-title-${theme}-1280.png`) });
        await page.setViewportSize({ width, height: 560 });
      }
    }
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole('button', { name: '查看本批进度', exact: true })).toBeFocused();
  });
}

async function install(
  page: Page,
  configured = true,
  sourceMode?: SourceMode,
  direct = false,
  progressCapable = false,
  selectionCapable = false,
  pipelineCapable: boolean | 3 = false,
  youtube = false,
  binding:
    | 'bound'
    | 'unbound'
    | 'ambiguous'
    | 'unset-theater'
    | 'unset-audience'
    | 'previous-audience' = 'bound',
  catalogProbe = false,
) {
  await installBridge(page, true, (snapshot) => {
    snapshot.account.session_scope = 'automation-scope';
    if (youtube) snapshot.account.workspace_provider = 'youtube';
    if (catalogProbe) snapshot.workspace_features.push('catalog_probe_v1');
    snapshot.workspace_features.push('resource_automation_v1');
    if (pipelineCapable)
      snapshot.workspace_features.push(
        pipelineCapable === 3 ? 'automation_pipeline_v3' : 'automation_pipeline_v2',
      );
    if (selectionCapable) snapshot.workspace_features.push('automation_selection_policy_v1');
    if (progressCapable) snapshot.workspace_features.push('automation_preparation_progress_v1');
    if (sourceMode) snapshot.workspace_features.push('source_metadata_v1', 'publication_copy_v1');
    if (direct) snapshot.workspace_features.push('original_publication_v1');
    if (!snapshot.settings) throw Error('settings');
    snapshot.settings.google_accounts = [
      {
        id: 'one',
        label: channel.account_label,
        state: 'connected',
        updated_at: 1,
        channels: [
          {
            id: channel.channel_id,
            name: channel.channel_name,
            account_id: 'one',
            account_label: channel.account_label,
          },
        ],
      },
    ];
    snapshot.settings.channels = snapshot.settings.google_accounts[0].channels;
    if (youtube) {
      snapshot.settings.selected_google_account = binding === 'unbound' ? '' : 'one';
      snapshot.settings.selected_channel = binding === 'unbound' ? '' : channel.channel_id;
      if (!['unbound', 'ambiguous', 'unset-theater'].includes(binding))
        snapshot.settings.channel_theater = { channel_id: channel.channel_id, theater: 'zh' };
      if (binding === 'bound')
        snapshot.settings.channel_audience = { channel_id: channel.channel_id, audience: 'kids' };
      if (binding === 'previous-audience')
        snapshot.settings.channel_audience = { channel_id: 'UC-previous', audience: 'general' };
      if (binding === 'bound' || binding === 'ambiguous') {
        snapshot.settings.google_accounts.push({
          id: 'previous',
          label: '历史账号',
          updated_at: 1,
          state: binding === 'bound' ? 'disconnected' : 'connected',
          channels: [
            {
              id: 'UC-previous',
              name: '历史频道',
              account_id: 'previous',
              account_label: '历史账号',
            },
          ],
        });
      }
      if (binding === 'unbound') {
        snapshot.settings.channels = [];
        snapshot.settings.google_accounts = [];
      }
    }
    snapshot.automation = {
      config: { channels: configured ? [channel] : [] },
      batch: null,
      usage: [],
      daily: [
        {
          channel_id: channel.channel_id,
          target: 10,
          uploaded: 2,
          unknown: 0,
          reserved: 0,
          external: 0,
          remaining: 8,
        },
      ],
      day: '2026-11-04',
      trusted_time: true,
      preparing: false,
      seconds_left: 0,
    };
  });
  await page.goto('/');
  await page.evaluate(
    ({ template, catalog, manualJob, sourceMode }) => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw Error('bridge');
      const invoke: unknown = Reflect.get(bridge, 'invoke');
      if (typeof invoke !== 'function') throw Error('invoke');
      Reflect.set(
        bridge,
        'invoke',
        async (
          name: string,
          args: {
            command?: AutomationCommand;
            query?: { kind: string; board?: string };
            scope?: string;
            request?: string;
          } = {},
        ) => {
          const state = window.__publisherTest;
          if (!state?.snapshot.automation) throw Error('state');
          const automation = state.snapshot.automation;
          if (name === 'publisher_catalog_probe' || name === 'publisher_resource_cancel') {
            state.calls.push({ command: name, args });
            if (name === 'publisher_resource_cancel') return;
            const report = Reflect.get(window, '__catalogReport');
            if (report === 'removed') {
              if (Reflect.get(args, 'id') !== 'BBBBBBBBBBB') throw { code: 'resource_not_found' };
              return { youtube: 'ok', source: 'ok' };
            }
            if (report === 'mixed') {
              const index = Number(String(Reflect.get(args, 'id')).slice(1));
              if (index < 12) return { youtube: 'ok', source: 'bot_challenge' };
              if (index === 12) return { youtube: 'connection', source: null };
              return { youtube: 'ok', source: 'ok' };
            }
            if (report === 'denied') throw { code: 'resource_access' };
            if (report === 'busyOnce') {
              Reflect.set(window, '__catalogReport', { youtube: 'ok', source: 'ok' });
              throw { code: 'resource_busy' };
            }
            if (report === 'pending') {
              return new Promise((resolve) =>
                Reflect.set(window, '__resolveCatalogProbe', resolve),
              );
            }
            return report ?? { youtube: 'ok', source: 'bot_challenge' };
          }
          if (name === 'publisher_publication') {
            if (state.snapshot.account.workspace_provider === 'youtube')
              state.calls.push({ command: name, args });
            return {
              settings: {
                version: 1,
                profiles: [
                  {
                    scope: '',
                    revision: 1,
                    profile: {
                      resource_mode: sourceMode,
                      template: '自己的频道说明',
                      fixed_tags: [],
                      tag_target: 15,
                      ai_title: false,
                      ai_intro: false,
                      ai_tags: false,
                    },
                  },
                ],
              },
              draft: null,
              job: null,
              description: null,
            };
          }
          if (
            name === 'youtube_access' &&
            Reflect.get(Object(args.command), 'action') === 'resource_query'
          ) {
            state.calls.push({ command: name, args });
            const params = Reflect.get(Object(args.command), 'params');
            if (params.kind === 'discovery' && !Reflect.get(window, '__catalogPages'))
              return { error_code: 'resource_discovery_unsupported' };
            if (
              (params.kind === 'videos' || params.kind === 'discovery') &&
              Reflect.get(window, '__catalogPages')
            ) {
              const reply = structuredClone(catalog.videos);
              const one = reply.data.items[0];
              const current = Number(params.page);
              reply.data.page = current;
              reply.data.total = 40;
              reply.data.items = Array.from({ length: 20 }, (_, i) => {
                const index = 20 * (current - 1) + i;
                const id = 'A' + String(index).padStart(10, '0');
                return {
                  ...one,
                  id,
                  url: 'https://www.youtube.com/watch?v=' + id,
                  curatedTitle: '分页合成剧 ' + index,
                };
              });
              if (params.kind === 'discovery')
                return {
                  ...reply,
                  discovery: {
                    version: 1,
                    board: params.board,
                    asOf: reply.serverTime,
                    windowStart: '2026-10-27T00:00:00.000Z',
                    metrics: reply.data.items.map((item, i) => ({
                      id: item.id,
                      rank: i + 1,
                      checkedAt: null,
                      growth: null,
                      observedFrom: null,
                      observedTo: null,
                    })),
                  },
                };
              return reply;
            }
            if (params.kind === 'videos' && Reflect.get(window, '__moreCatalogSamples')) {
              const reply = structuredClone(catalog.videos);
              const one = reply.data.items[0];
              reply.data.items.push({
                ...one,
                id: 'BBBBBBBBBBB',
                url: 'https://www.youtube.com/watch?v=BBBBBBBBBBB',
                curatedTitle: '第二条合成剧',
              });
              reply.data.total = reply.data.items.length;
              return reply;
            }
            return params.kind === 'video' ? catalog.video : catalog.videos;
          }
          if (name === 'publisher_resource_query') {
            if (state.snapshot.account.workspace_provider === 'youtube')
              throw Error('YouTube routed to the legacy catalog');
            const kind = args.query?.kind || 'videos';
            if (kind === 'video')
              return {
                scope: args.scope,
                request_id: args.request,
                result: { kind, data: catalog.video.data },
              };
            return {
              scope: args.scope,
              request_id: args.request,
              result: {
                kind,
                data: {
                  ...catalog.videos.data,
                  items:
                    kind === 'videos' && Reflect.get(window, '__automationResource')
                      ? catalog.videos.data.items
                      : [],
                  total: kind === 'videos' && Reflect.get(window, '__automationResource') ? 1 : 0,
                  serverTime: catalog.videos.serverTime,
                  validUntil: catalog.videos.validUntil,
                  validForMs: 300000,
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
          if (name !== 'publisher_automation') {
            const reply = await Reflect.apply(invoke, bridge, [name, args]);
            if (name === 'publisher_snapshot') {
              state.snapshot.background_work.tasks =
                !!Reflect.get(window, '__automationDraining') ||
                ['running', 'countdown'].includes(automation.batch?.state || '');
              return structuredClone(state.snapshot);
            }
            return reply;
          }
          state.calls.push({ command: name, args });
          const command = args.command;
          if (!command) throw Error('command');
          if (
            command.kind === 'manual' ||
            command.kind === 'direct_publish' ||
            command.kind === 'publish_original'
          ) {
            if (command.kind === 'direct_publish' && Reflect.get(window, '__rejectYouTubeDraft'))
              throw { code: 'resource_not_found', message: '该资源当前不可见，请刷新列表。' };
            if (
              command.kind === 'publish_original' &&
              Reflect.get(window, '__failOriginalPublication')
            )
              throw { code: 'operation_failed', message: '合成启动失败，请重试。' };
            if (!state.snapshot.jobs.some((job) => job.id === manualJob.id))
              state.snapshot.jobs.push({
                ...structuredClone(manualJob),
                ...(command.kind === 'direct_publish'
                  ? {
                      state: 'queued',
                      action: 'resource_publish',
                      material_mode: 'ai_regenerate',
                      rights: true,
                      publish_enqueue_nonce: crypto.randomUUID().replaceAll('-', ''),
                      duration:
                        catalog.video.data.items.find((video) => video.id === command.resource)
                          ?.durationSeconds ?? null,
                      title: '',
                      description: '',
                      video_path: '',
                      video_available: false,
                      cover_available: false,
                    }
                  : {}),
                ...(sourceMode
                  ? {
                      source_mode:
                        command.kind === 'direct_publish'
                          ? undefined
                          : command.kind === 'manual'
                            ? (command.source_mode ?? sourceMode)
                            : 'source_original',
                    }
                  : {}),
              });
            if (!automation.usage.some((entry) => entry.job_id === manualJob.id))
              automation.usage.push({
                resource_id: command.resource,
                job_id: manualJob.id,
                channel_id: command.channel,
                state: 'assigned',
                message: '已添加到任务工作台',
              });
            if (
              command.kind === 'publish_original' &&
              Reflect.get(window, '__failOriginalAfterCreate')
            )
              throw { code: 'operation_failed', message: '合成启动失败，请重试。' };
            return { automation, job_id: manualJob.id };
          }
          if (command.kind === 'save') {
            if (Reflect.get(window, '__failAutomationSave'))
              throw { code: 'operation_failed', message: '保存失败，请重试。' };
            automation.config = command.config;
          }
          if (command.kind === 'prepare') {
            if (Reflect.get(window, '__screeningExhausted')) {
              throw {
                code: 'automation_input',
                message:
                  '片源预检通过 0 条，跳过 8 条（人机验证 6 条，拒绝访问 2 条，其他不可用 0 条）。暂无可用候选，请核对来源访问和选片条件后重新准备。',
              };
            }
            automation.preparing = true;
            automation.preparation_request = command.request;
            if (Reflect.get(window, '__delayAutomationPrepare'))
              await new Promise<void>((resolve) =>
                Reflect.set(window, '__releaseAutomationPrepare', resolve),
              );
            automation.batch = structuredClone(template);
            automation.batch.request_id = command.request;
            if (Reflect.get(window, '__cancelledAutomationPrepare'))
              automation.batch.state = 'ended';
            automation.preparing = false;
          }
          if (command.kind === 'preparation_progress') {
            return {
              automation,
              job_id: null,
              preparation_progress: Reflect.get(window, '__preparationProgress')
                ? { ...Reflect.get(window, '__preparationProgress'), request: command.request }
                : null,
            };
          }
          if (command.kind === 'cancel_preparation') {
            Reflect.set(window, '__cancelledAutomationPrepare', true);
            automation.preparing = false;
            automation.preparation_request = null;
            const release: unknown = Reflect.get(window, '__releaseAutomationPrepare');
            if (typeof release === 'function') release();
          }
          if (command.kind === 'confirm' && automation.batch) {
            if (!command.rights || !command.reviewed || command.digest !== template.digest)
              throw Error('invalid confirmation');
            const youtube = state.snapshot.account.workspace_provider === 'youtube';
            automation.batch.state = youtube ? 'running' : 'countdown';
            automation.batch.revision++;
            automation.seconds_left = youtube ? 0 : 10;
          }
          if (command.kind === 'control' && automation.batch) {
            automation.batch.state =
              command.action === 'cancel' || command.action === 'end'
                ? 'ended'
                : command.action === 'pause'
                  ? 'paused'
                  : state.snapshot.account.workspace_provider === 'youtube'
                    ? 'running'
                    : 'countdown';
            if (state.snapshot.account.workspace_provider === 'youtube')
              automation.seconds_left = 0;
            automation.batch.revision++;
          }
          if (command.kind === 'retry' && automation.batch) {
            if (Reflect.get(window, '__failAutomationRetry'))
              throw { code: 'automation_input', message: '任务状态已变化，请重新核对。' };
            automation.batch.manual_retry = {
              members: command.members,
              return_state: automation.batch.state === 'ended' ? 'ended' : 'paused',
            };
            automation.batch.members.forEach((member) => {
              if (command.members.includes(member.id)) member.state = 'pending';
            });
            automation.batch.state = 'running';
            automation.batch.revision++;
          }
          return { automation, job_id: null };
        },
      );
    },
    {
      template: batch,
      sourceMode,
      catalog: fixture,
      manualJob: {
        ...previewJob('manual-resource', '山野影像 · 合成资源'),
        google_account_id: 'one',
        channel_id: 'UC-one',
        source_url: fixture.videos.data.items[0].url,
        resource: {
          id: 'AAAAAAAAAAA',
          url: fixture.videos.data.items[0].url,
          title: '山野影像 · 合成资源',
          description: '原资源简介',
          thumbnail: 'https://i.ytimg.com/vi/AAAAAAAAAAA/hqdefault.jpg',
          published_at: '2026-11-03T00:00:00Z',
          fetched_at: '2026-11-04T00:00:00Z',
        },
      },
    },
  );
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  if (!youtube) await page.getByRole('button', { name: '自动处理', exact: true }).click();
}

for (const theme of ['soft', 'contrast', 'dark'] as const) {
  test(`资源库上批结果与新批入口区分，查看上批不重新准备 ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({
      colorScheme: theme === 'dark' ? 'dark' : 'light',
      reducedMotion: 'reduce',
    });
    await page.addInitScript(
      (tone) => localStorage.setItem('vb-desktop-rail-tone', tone),
      theme === 'contrast' ? 'contrast' : 'soft',
    );
    await install(page, true, undefined, false, false, true, false, true);
    await page.evaluate((template) => {
      const automation = window.__publisherTest!.snapshot.automation!;
      template.state = 'ended';
      template.members[0].state = 'done';
      template.members[1].state = 'attention';
      automation.batch = template;
      automation.config.selection_defaults = {
        hot_percent: 60,
        min_duration_seconds: 2400,
        max_duration_seconds: 4800,
      };
      window.dispatchEvent(new Event('focus'));
    }, batch);
    await page.getByRole('button', { name: '自动处理', exact: true }).click();
    const bar = page.locator('.automation-batch-bar');
    const history = bar.getByRole('button', { name: '查看上批进度' });
    await expect(bar).toContainText('上次自动批次');
    await expect(bar.getByRole('status')).toContainText('已结束');
    await expect(bar.getByRole('status')).toContainText('完成 1 / 2 条');
    await expect(bar.getByRole('status')).toContainText('1 条待处理');
    await expect(bar.getByRole('button', { name: '准备本批清单' })).toBeEnabled();
    await page.evaluate(() => document.fonts.ready);
    for (const width of [2560, 1280, 760, 1536]) {
      await page.setViewportSize({
        width,
        height: width === 2560 ? 1392 : width === 760 ? 560 : 900,
      });
      await expect(history).toBeInViewport({ ratio: 1 });
      const region = page.getByRole('region', { name: '片源目录' });
      expect(await region.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      const top = await region.boundingBox();
      const header = await page.locator('.resource-catalog-header').boundingBox();
      await page.screenshot({
        path: info.outputPath(`catalog-${theme}-${width}.png`),
        clip: { ...top!, height: header!.y + header!.height - top!.y },
      });
    }
    await history.click();
    await expect(page.getByRole('dialog', { name: '本批处理进度' })).toBeVisible();
    expect(
      await page.evaluate(() =>
        window.__publisherTest!.calls.some(
          ({ command, args }) =>
            command === 'publisher_automation' &&
            Reflect.get(Object(args), 'command')?.kind === 'prepare',
        ),
      ),
    ).toBe(false);
    await page.keyboard.press('Escape');
    await expect(history).toBeFocused();
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`已删除任务的资源展示历史防重，不冒充批次预留 ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await install(page, true, 'channel_rules');
    await page.getByRole('button', { name: '手动操作', exact: true }).click();
    await page.evaluate(() => {
      Reflect.set(window, '__automationResource', true);
      const automation = window.__publisherTest?.snapshot.automation;
      if (!automation) throw Error('automation');
      automation.usage = [
        {
          resource_id: 'AAAAAAAAAAA',
          job_id: null,
          channel_id: '',
          state: 'deleted',
          message: '任务已删除，来源防重记录保留',
        },
      ];
    });
    await page.locator('.resource-catalog-card').scrollIntoViewIfNeeded();
    await page.getByRole('button', { name: '刷新资源', exact: true }).click();
    await expect(page.locator('.resource-usage-badge')).toHaveText('原任务已删除');
    await page.getByRole('button', { name: '查看详情：山野影像 · 合成资源', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: '资源详情', exact: true });
    const actions = drawer.getByRole('region', { name: '资源任务', exact: true });
    await expect(actions.getByRole('status')).toContainText('原任务已删除');
    await expect(actions).toContainText('来源防重记录仍保留');
    await expect(actions.getByRole('button')).toHaveCount(0);
    await expect(actions.getByLabel('本任务的目标频道')).toHaveCount(0);
    await expect(actions).not.toContainText('已由自动批次预留');
    for (const width of [1280, 760]) {
      await page.setViewportSize({ width, height: width === 760 ? 560 : 900 });
      await actions.scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await actions.screenshot({
        path: test.info().outputPath(`deleted-resource-${theme}-${width}.png`),
      });
    }
    await page.evaluate(() => {
      const usage = window.__publisherTest?.snapshot.automation?.usage[0];
      if (usage) {
        usage.state = 'assigned';
        usage.message = '已由自动批次预留';
      }
    });
    await expect(actions).toContainText('该资源已由自动批次预留');
    await expect(actions.getByLabel('本任务的目标频道', { exact: true })).toBeDisabled();
  });

  test(`完整沿用确认后连续发布并留在资源页，失败可重试 ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 760, height: 560 });
    await install(page, true, 'source_original', true);
    await page.getByRole('button', { name: '手动操作', exact: true }).click();
    await page.evaluate(() => Reflect.set(window, '__automationResource', true));
    await page.locator('.resource-catalog-card').scrollIntoViewIfNeeded();
    await page.getByRole('button', { name: '刷新资源', exact: true }).click();
    await page.getByRole('button', { name: '查看详情：山野影像 · 合成资源', exact: true }).click();
    const drawer = page.getByRole('dialog', { name: '资源详情', exact: true });
    await chooseOption(
      drawer.getByLabel('本任务的目标频道', { exact: true }),
      JSON.stringify(['one', 'UC-one']),
    );
    const start = drawer.getByRole('button', { name: '准备并发布', exact: true });
    await start.click();
    const form = drawer.getByRole('region', { name: '确认发布设置', exact: true });
    await expect(form).toBeVisible();
    await expect(form.getByRole('button', { name: '开始准备并上传', exact: true })).toBeDisabled();
    await form.getByRole('button', { name: '取消', exact: true }).click();
    await expect(start).toBeFocused();
    await start.click();
    await chooseOption(drawer.getByLabel('儿童内容设置', { exact: true }), 'general');
    await drawer.getByLabel('我拥有本视频及封面的发布授权', { exact: true }).check();
    await drawer.getByLabel('我确认完整沿用原资料，并按以上设置发布', { exact: true }).check();
    await page.screenshot({ path: info.outputPath('original-publication-confirmation.png') });
    await page.evaluate(() => Reflect.set(window, '__failOriginalAfterCreate', true));
    await drawer.getByRole('button', { name: '开始准备并上传', exact: true }).click();
    await expect(drawer.getByRole('alert')).toHaveText('合成启动失败，请重试。');
    await expect(drawer.getByLabel('我拥有本视频及封面的发布授权')).toBeChecked();
    await page.evaluate(() => Reflect.set(window, '__failOriginalAfterCreate', false));
    await drawer.getByRole('button', { name: '开始准备并上传', exact: true }).click();
    await expect(drawer.getByRole('button', { name: '查看任务进度', exact: true })).toBeVisible();
    await expect(page.locator('.job-editor h1')).toHaveCount(0);
    const commands = await page.evaluate(() =>
      window.__publisherTest?.calls
        .filter((call) => call.command === 'publisher_automation')
        .map((call) => Reflect.get(Object(call.args), 'command')),
    );
    expect(commands?.filter((command) => command.kind === 'publish_original')).toHaveLength(2);
    expect(commands?.[0].request).toBe(commands?.[1].request);
    expect(commands?.[1]).toMatchObject({
      visibility: 'private',
      audience: 'general',
      rights: true,
      reviewed: true,
    });
  });
}

test('来源人机验证保留原片，只有用户继续才请求原批次复核', async ({ page }, info) => {
  await install(page, true, undefined, false, false, false, 3, true);
  const value = automaticBatch();
  if (!value.pipeline) throw Error('pipeline');
  value.pipeline.version = 3;
  value.state = 'paused';
  const message =
    '读取原视频资料时来源网站要求人机验证。沿用系统网络，检测到系统代理配置。继续时会先复核原片。';
  value.message =
    '本批已暂停，后续清单与已有结果已保留。' +
    message +
    ' 请在「应用设置」核对网络与代理，恢复访问后，点击“继续原批次”。';
  const job = previewJob('source-check', '原片');
  job.state = 'error';
  job.error_code = 'source_metadata_bot_challenge';
  job.message = message;
  value.members[0] = { ...value.members[0], job_id: job.id, state: 'attention', message };
  await page.evaluate(
    ({ value, job }) => {
      const snapshot = window.__publisherTest?.snapshot;
      if (!snapshot?.automation) throw Error('automation');
      snapshot.jobs = [job];
      snapshot.automation.batch = value;
    },
    { value, job },
  );
  const verification = page.getByRole('dialog', { name: '需要验证 YouTube 访问' });
  await expect(verification).toBeVisible({ timeout: 6000 });
  await expect(verification).toContainText('不会读取浏览器的登录信息');
  const opened = () =>
    page.evaluate(() =>
      window.__publisherTest?.calls
        .filter((call) => call.command === 'open_source_verification')
        .map((call) => call.args),
    );
  expect(await opened()).toEqual([]);
  await verification.getByRole('button', { name: '稍后处理' }).click();
  const overview = page.getByRole('region', { name: '资源自动处理' });
  await expect(
    overview.getByText(value.message.replace('点击“继续原批次”', '点击“验证来源访问”'), {
      exact: true,
    }),
  ).toBeVisible();
  await overview.getByRole('button', { name: '查看本批进度', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('先复核原片');
  await expect(dialog.getByText(/已跳过的资源/)).toHaveCount(0);
  await dialog.getByRole('button', { name: '验证来源访问' }).click();
  await expect(verification).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(verification).toHaveCount(0);
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  const controls = () =>
    page.evaluate(() =>
      window.__publisherTest?.calls
        .filter((call) => call.command === 'publisher_automation')
        .map((call) => call.args?.command),
    );
  expect(await controls()).toEqual([]);
  await overview.screenshot({ path: info.outputPath('challenge-paused.png') });
  await overview.getByRole('button', { name: '验证来源访问', exact: true }).click();
  await expect(verification).toBeVisible();
  await verification.getByRole('button', { name: '打开 YouTube' }).click();
  await expect(verification).toContainText('已打开浏览器');
  expect(await opened()).toEqual([{ id: job.id, sessionScope: 'automation-scope' }]);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  expect(await controls()).toEqual([]);
  await verification.screenshot({ path: info.outputPath('verification.png') });
  await verification.getByRole('button', { name: '重新检测并继续' }).click();
  expect(await controls()).toEqual([
    { kind: 'control', id: value.id, revision: value.revision, action: 'resume' },
  ]);
});

for (const [theme, mode] of [
  ['light', 'replace'],
  ['dark', 'release'],
  ['contrast', 'limit'],
] as const) {
  test(`人机验证跳过只处理原片位并保留暂停 ${theme}`, async ({ page }, info) => {
    await page.setViewportSize({ width: theme === 'dark' ? 780 : 1280, height: 720 });
    await page.emulateMedia({
      colorScheme: theme === 'dark' ? 'dark' : 'light',
      reducedMotion: 'reduce',
    });
    await page.addInitScript(
      (tone) => localStorage.setItem('vb-desktop-rail-tone', tone),
      theme === 'contrast' ? 'contrast' : 'soft',
    );
    await install(page, true, undefined, false, false, false, 3, true);
    const value = automaticBatch();
    if (!value.pipeline) throw Error('pipeline');
    value.pipeline.version = 3;
    value.state = 'paused';
    const job = previewJob('blocked-source', '原片');
    job.state = 'error';
    job.error_code = 'download_bot_challenge';
    job.message = '下载视频时来源网站要求人机验证。下载器已指定应用代理。';
    value.members[0] = {
      ...value.members[0],
      job_id: job.id,
      state: 'attention',
      message: job.message,
    };
    await page.evaluate(
      ({ value, job, mode }) => {
        const snapshot = window.__publisherTest?.snapshot;
        if (!snapshot?.automation) throw Error('automation');
        snapshot.jobs = [job];
        snapshot.automation.batch = value;
        snapshot.automation.source_skip = { job: job.id, mode };
      },
      { value, job, mode },
    );
    const dialog = page.getByRole('dialog', { name: '需要验证 YouTube 访问' });
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText('下载视频');
    await expect(dialog).toContainText('应用代理');
    const calls = () =>
      page.evaluate(() =>
        window.__publisherTest?.calls
          .filter((c) => c.command === 'publisher_automation')
          .map((c) => c.args?.command),
      );
    await dialog.screenshot({ path: info.outputPath(`source-${theme}.png`) });
    const skip = dialog.getByRole('button', { name: '跳过本片', exact: true });
    if (mode === 'limit') {
      await expect(skip).toHaveCount(0);
      await expect(dialog).toContainText('已跳过 2 部');
      expect(await calls()).toEqual([]);
      return;
    }
    await skip.click();
    const confirm = page.getByRole('dialog', { name: '确认跳过本片' });
    await expect(confirm).toContainText(mode === 'release' ? '本名额留空' : '补选');
    await confirm.screenshot({ path: info.outputPath(`confirm-${theme}.png`) });
    await confirm.getByRole('button', { name: '返回' }).click();
    expect(await calls()).toEqual([]);
    await skip.click();
    await confirm
      .getByRole('button', { name: mode === 'release' ? '跳过并留空' : '跳过并补选' })
      .click();
    await expect(confirm).toHaveCount(0);
    expect(await calls()).toEqual([
      {
        kind: 'skip_challenged',
        scope: 'automation-scope',
        id: value.id,
        revision: value.revision,
        job: job.id,
        release: mode === 'release',
      },
    ]);
  });
}
test('手动下载人机验证仅恢复原任务，打开官网失败不发起恢复', async ({ page }) => {
  await install(page, true, undefined, false, false, false, 3, true);
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  const job = previewJob('manual-check', '手动原片');
  job.state = 'error';
  job.action = 'resource_publish';
  job.video_path = '';
  job.resource = batch.members[0].resource;
  job.error_code = 'download_bot_challenge';
  job.message = '下载时需要人机验证。';
  await page.evaluate((job) => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    if (typeof invoke !== 'function') throw Error('invoke');
    Reflect.set(bridge, 'invoke', async (name: string, args: unknown) => {
      if (name === 'open_source_verification')
        throw { code: 'open_failed', message: '无法打开默认浏览器。' };
      return invoke(name, args);
    });
    window.__publisherTest!.snapshot.jobs = [job];
  }, job);
  const verification = page.getByRole('dialog', { name: '需要验证 YouTube 访问' });
  await expect(verification).toContainText('继续处理并发布这条任务');
  await verification.getByRole('button', { name: '打开 YouTube' }).click();
  await expect(verification.getByRole('alert')).toBeVisible();
  await expect(verification).not.toContainText('已打开浏览器');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '验证访问', exact: true }).click();
  const publishes = () =>
    page.evaluate(() =>
      window
        .__publisherTest!.calls.filter((call) => call.command === 'publish_manual_tasks')
        .map((call) => call.args),
    );
  expect(await publishes()).toEqual([]);
  await verification.getByRole('button', { name: '重新检测并继续' }).evaluate((el) => {
    el.click();
    el.click();
  });
  await expect(verification).toHaveCount(0);
  expect(await publishes()).toEqual([{ ids: [job.id], sessionScope: 'automation-scope' }]);
  expect(
    await page.evaluate(() => window.__publisherTest!.snapshot.jobs.map((j) => [j.id, j.state])),
  ).toEqual([[job.id, 'queued']]);
});

test('来源验证等待资源详情关闭，批次修订变化撤销旧确认且不重复弹出', async ({ page }) => {
  await page.route('https://i.ytimg.com/**', (route) => route.abort());
  await install(page, true, 'source_with_channel', false, false, false, 3, true);
  await page.getByRole('button', { name: '查看详情：山野影像 · 合成资源', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: '资源详情' });
  await expect(drawer).toBeVisible();
  const job = previewJob('waiting-verification', '受阻的原片');
  job.state = 'error';
  job.error_code = 'download_bot_challenge';
  const value = automaticBatch();
  value.state = 'paused';
  value.members[0] = { ...value.members[0], job_id: job.id, state: 'attention' };
  await page.evaluate(
    ({ job, value }) => {
      const snapshot = window.__publisherTest!.snapshot;
      snapshot.jobs = [job];
      snapshot.automation!.batch = value;
    },
    { job, value },
  );
  const verification = page.getByRole('dialog', { name: '需要验证 YouTube 访问' });
  const entry = page
    .getByRole('region', { name: '资源自动处理' })
    .getByRole('button', { name: '验证来源访问', exact: true });
  await expect(entry).toBeAttached();
  await expect(verification).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await expect(verification).toBeVisible({ timeout: 6500 });
  await page.evaluate(() => {
    const batch = window.__publisherTest!.snapshot.automation!.batch!;
    batch.revision++;
    batch.message = '批次修订已更新';
  });
  await expect(page.getByText('批次修订已更新', { exact: true })).toBeAttached();
  await expect(verification).toHaveCount(0, { timeout: 3500 });
  await entry.click();
  await verification.getByRole('button', { name: '重新检测并继续' }).click();
  expect(
    await page.evaluate(() =>
      window
        .__publisherTest!.calls.filter((c) => c.command === 'publisher_automation')
        .map((c) => c.args?.command),
    ),
  ).toEqual([{ kind: 'control', id: value.id, revision: value.revision + 1, action: 'resume' }]);
});

test('单条重试完成后的八条完成两条等待明确通过原批次继续', async ({ page }) => {
  await install(page);
  await page.evaluate((template) => {
    const snapshot = window.__publisherTest?.snapshot;
    if (!snapshot?.automation) throw Error('automation');
    Reflect.set(window, '__automationDraining', false);
    snapshot.automation.batch = {
      ...template,
      state: 'paused',
      message: '选中任务的重试已处理，其余任务保持暂停。',
      members: Array.from({ length: 10 }, (_, index) => ({
        ...template.members[0],
        id: `continuation-${index}`,
        job_id: null,
        state: index < 8 ? 'done' : 'pending',
      })),
    };
  }, batch);
  const overview = page.getByRole('region', { name: '资源自动处理' });
  await expect(overview.locator('.automation-summary-counts')).toContainText('8 / 10');
  await expect(overview).toContainText('点击“继续原批次”接续所有剩余任务。');
  const resume = overview.getByRole('button', { name: '继续原批次', exact: true });
  await expect(resume).toHaveClass(/primary/);
  await resume.click();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls
        .filter((call) => call.command === 'publisher_automation')
        .map((call) => call.args?.command),
    ),
  ).toEqual([{ kind: 'control', id: batch.id, revision: batch.revision, action: 'resume' }]);
  await expect(overview.getByText('准备启动', { exact: true })).toBeVisible();
});

test('暂停完成后更新提示并通过原批次恢复，保留具体暂停原因', async ({ page }) => {
  await install(page);
  await page.evaluate((template) => {
    const snapshot = window.__publisherTest?.snapshot;
    if (!snapshot?.automation) throw Error('automation');
    Reflect.set(window, '__automationDraining', false);
    snapshot.automation.batch = {
      ...template,
      state: 'paused',
      message: '正在安全暂停，任务与文件会保留。',
      members: template.members.map((member, index) => ({
        ...member,
        state: index === 0 ? 'attention' : 'pending',
        message: index === 0 ? '已暂停，可稍后继续' : '',
      })),
    };
  }, batch);
  const resume = page.getByRole('button', { name: '继续原批次', exact: true });
  await expect(resume).toBeEnabled();
  await expect(
    page.getByText('已暂停，任务与文件已保留。点击“继续原批次”恢复处理。', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('正在安全暂停，任务与文件会保留。', { exact: true })).toHaveCount(0);
  await page.evaluate(() => Reflect.set(window, '__automationDraining', true));
  await expect(resume).toBeDisabled();
  await expect(
    page.getByText('本批已暂停，等待当前任务停止后可继续原批次。', { exact: true }),
  ).toBeVisible();
  await page.evaluate(() => Reflect.set(window, '__automationDraining', false));
  await expect(resume).toBeEnabled();
  await page.evaluate(() => {
    const current = window.__publisherTest?.snapshot.automation?.batch;
    if (current) current.message = '项目上传配额不足，上传调度已暂停。';
  });
  await expect(page.getByText('项目上传配额不足，上传调度已暂停。', { exact: true })).toBeVisible();
  await resume.click();
  expect(
    await page.evaluate(() =>
      window.__publisherTest?.calls
        .filter((call) => call.command === 'publisher_automation')
        .map((call) => call.args?.command),
    ),
  ).toEqual([{ kind: 'control', id: batch.id, revision: batch.revision, action: 'resume' }]);
  await expect(page.getByText('准备启动', { exact: true })).toBeVisible();
});

async function failedBatch(page: Page) {
  await install(page);
  await page.evaluate((template) => {
    const snapshot = window.__publisherTest?.snapshot;
    if (!snapshot?.automation) throw Error('automation');
    snapshot.workspace_features.push('automation_retry_v1');
    const members = [
      ...template.members,
      { ...template.members[0], id: 'already-done' },
      { ...template.members[0], id: 'still-pending' },
    ];
    snapshot.automation.batch = {
      ...template,
      state: 'paused',
      members: members.map((member, index) => ({
        ...member,
        state: index < 2 ? 'attention' : index === 2 ? 'done' : 'pending',
        message: index < 2 ? '网络中断，原任务和文件保留' : '',
      })),
    };
  }, batch);
  await page.getByRole('button', { name: '查看本批进度', exact: true }).click();
}

for (const theme of ['light', 'dark'] as const) {
  test(`批次摘要与弹窗随任务状态同步，批次版本不变 ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({
      colorScheme: theme,
      reducedMotion: 'reduce',
    });
    await install(page);
    await page.evaluate(
      ({ template, job }) => {
        const snapshot = window.__publisherTest?.snapshot;
        if (!snapshot?.automation) throw Error('automation');
        snapshot.jobs = [
          job,
          { ...job, id: 'sync-paused', title: '同步样本2', state: 'paused', message: '已暂停。' },
        ];
        snapshot.automation.batch = {
          ...template,
          state: 'paused',
          message: '正在安全暂停，任务与文件会保留。',
          members: Array.from({ length: 10 }, (_, index) => ({
            ...template.members[index % 2],
            id: `sync-member-${index}`,
            resource: { ...template.members[0].resource, title: `同步样本${index + 1}` },
            job_id: index === 0 ? job.id : index === 1 ? 'sync-paused' : null,
            state: index < 5 ? 'attention' : 'pending',
            message: index < 5 ? '旧资料读取失败，请核对来源。' : '',
          })),
        };
      },
      {
        template: batch,
        job: {
          ...previewJob('sync-job', '同步样本1'),
          state: 'error',
          message: '旧资料读取失败，请核对来源。',
        },
      },
    );
    const overview = page.getByRole('region', { name: '资源自动处理', exact: true });
    const summaryCount = (label: string) =>
      overview
        .locator('.automation-summary-counts > div')
        .filter({ has: page.getByText(label, { exact: true }) })
        .locator('dd');
    await expect(summaryCount('待处理')).toHaveText('5');
    const statistics = await overview.locator('.automation-summary-counts').evaluate((element) => ({
      available: element.clientWidth,
      widths: [...element.children].map((item) => item.getBoundingClientRect().width),
    }));
    expect(Math.max(...statistics.widths) - Math.min(...statistics.widths)).toBeLessThan(2);
    expect(statistics.widths.reduce((sum, width) => sum + width, 0)).toBeGreaterThan(
      statistics.available * 0.95,
    );
    await overview
      .locator('.automation-work-surface')
      .screenshot({ path: info.outputPath(`statistics-${theme}-1280.png`) });
    await overview.getByRole('button', { name: '查看本批进度', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '本批处理进度', exact: true });
    const dialogCount = (label: string) =>
      dialog
        .locator('.automation-progress-counts > div')
        .filter({ has: page.getByText(label, { exact: true }) })
        .locator('dd');
    await expect(dialogCount('需处理')).toHaveText('5');
    await page.evaluate(() => {
      const job = window.__publisherTest?.snapshot.jobs[0];
      if (!job) throw Error('job');
      Object.assign(job, { state: 'done', stage: 'complete', message: '发布核验完成。' });
    });
    await expect(dialogCount('已完成')).toHaveText('1');
    await expect(dialogCount('需处理')).toHaveText('4');
    await page.screenshot({ path: info.outputPath('same-snapshot.png') });
    await expect(summaryCount('已完成')).toHaveText('1 / 10');
    await expect(summaryCount('待处理')).toHaveText('4');
    const completed = dialog
      .locator('li')
      .filter({ has: page.getByText('同步样本1', { exact: true }) });
    await expect(completed).toContainText('发布核验完成。');
    await expect(completed).not.toContainText('旧资料读取失败');
    await expect(dialog).not.toContainText('正在安全暂停');
    await expect(overview.locator('.automation-issue-summary')).toContainText('4 条待处理资源');
    for (const state of ['queued', 'waiting', 'error'] as const) {
      await page.evaluate((state) => {
        const job = window.__publisherTest?.snapshot.jobs[1];
        if (!job) throw Error('job');
        Object.assign(job, { state, message: `最新任务消息：${state}` });
      }, state);
      await expect(summaryCount('处理中')).toHaveText(state === 'error' ? '0' : '1');
      await expect(dialogCount('处理中')).toHaveText(state === 'error' ? '0' : '1');
      await expect(summaryCount('待处理')).toHaveText(state === 'error' ? '4' : '3');
      await expect(dialogCount('需处理')).toHaveText(state === 'error' ? '4' : '3');
      await expect(dialog).toContainText(`最新任务消息：${state}`);
    }
    await page.evaluate(() => {
      const snapshot = window.__publisherTest?.snapshot;
      const current = snapshot?.automation?.batch;
      if (!snapshot || !current) throw Error('snapshot');
      Reflect.set(window, '__automationDraining', true);
      current.members[0].state = 'running';
      current.members[1].state = 'running';
      Object.assign(snapshot.jobs[1], { state: 'paused', message: '正在保留原检查点。' });
    });
    await expect(
      overview.locator('.automation-run-summary').getByText('正在暂停', { exact: true }),
    ).toBeVisible();
    await expect(dialog.getByText('正在暂停', { exact: true })).toBeVisible();
    await expect(overview.getByRole('region', { name: '当前自动任务', exact: true })).toContainText(
      '同步样本2',
    );
    await expect(overview.getByRole('button', { name: '继续原批次', exact: true })).toBeDisabled();
    await page.evaluate(() => Reflect.set(window, '__automationDraining', false));
    const pausedMessage = '已暂停，任务与文件已保留。点击“继续原批次”恢复处理。';
    await expect(dialog.getByText(pausedMessage, { exact: true })).toBeVisible();
    await expect(
      overview.locator('.automation-run-summary').getByText(pausedMessage, { exact: true }),
    ).toBeVisible();
    await expect(overview.getByRole('region', { name: '当前自动任务', exact: true })).toHaveCount(
      0,
    );
    await expect(summaryCount('已完成')).toHaveText('1 / 10');
    await expect(summaryCount('待开始')).toHaveText('5');
    await expect(summaryCount('待处理')).toHaveText('4');
    await chooseOption(dialog.getByLabel('任务状态', { exact: true }), 'done');
    await expect(dialog.locator('.automation-progress-list > li')).toHaveCount(1);
    await chooseOption(dialog.getByLabel('任务状态', { exact: true }), 'attention');
    await expect(dialog.locator('.automation-progress-list > li')).toHaveCount(4);
    await chooseOption(dialog.getByLabel('任务状态', { exact: true }), 'all');
    await page.setViewportSize({ width: theme === 'light' ? 1280 : 608, height: 900 });
    await page.screenshot({ path: info.outputPath('synchronized-paused.png') });
    await dialog.getByRole('button', { name: '返回', exact: true }).click();
    await overview.locator('.automation-issue-summary').click();
    await expect(overview.locator('.automation-issue-groups')).not.toContainText('同步样本1');
    await expect(overview.locator('.automation-issue-groups')).toContainText('正在保留原检查点。');
    await expect(overview.getByRole('button', { name: '继续原批次', exact: true })).toBeEnabled();
    expect(
      await page.evaluate(() => window.__publisherTest?.snapshot.automation?.batch?.revision),
    ).toBe(batch.revision);
  });
}

async function endedBatch(page: Page, supported = true) {
  await failedBatch(page);
  await page.evaluate(
    ({ job, supported }) => {
      const snapshot = window.__publisherTest?.snapshot;
      const current = snapshot?.automation?.batch;
      if (!snapshot || !current) throw Error('batch');
      if (supported) snapshot.workspace_features.push('automation_ended_retry_v1');
      current.state = 'ended';
      current.message = '本批已结束，已有文件和上传记录保留。';
      current.members.forEach((member, index) => {
        member.state = index === 3 ? 'released' : 'pending';
        member.job_id = index === 3 ? null : `existing-${index}`;
        member.message = '';
      });
      snapshot.jobs = [0, 1, 2].map((index) => ({
        ...job,
        id: `existing-${index}`,
        state: index === 2 ? 'done' : 'error',
        stage: index === 2 ? 'complete' : 'uploading',
        message: index === 2 ? '已完成发布核验。' : '上传网络中断，原任务和检查点保留。',
      }));
    },
    { job: previewJob('existing', '原任务'), supported },
  );
  await expect(page.getByRole('dialog', { name: '本批处理进度' })).toContainText(
    '本批已结束，已有文件和上传记录保留。',
  );
}

test('已结束批次按原任务显示失败和完成，单条与批量重试保留原绑定', async ({ page }) => {
  await endedBatch(page);
  const panel = page.getByRole('dialog', { name: '本批处理进度' });
  await expect(panel.getByText('失败待处理', { exact: true })).toHaveCount(2);
  await expect(panel.getByText('待开始', { exact: true })).toHaveCount(0);
  await expect(panel.getByRole('checkbox')).toHaveCount(2);
  const trigger = panel.getByRole('button', { name: '重试 确认资源1', exact: true });
  await trigger.click();
  const confirmation = page.getByRole('dialog', { name: '确认重试此任务' });
  await expect(confirmation).toContainText('完成后本批保持结束');
  await expect(confirmation.getByRole('button', { name: '确认重试 1 条' })).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await panel.getByRole('button', { name: '重试全部失败（2）', exact: true }).click();
  await page
    .getByRole('dialog', { name: '确认批量重试' })
    .getByRole('button', { name: '确认重试 2 条', exact: true })
    .click();
  const current = await page.evaluate(() => window.__publisherTest?.snapshot.automation?.batch);
  expect(current?.manual_retry?.return_state).toBe('ended');
  expect(current?.manual_retry?.members).toEqual(batch.members.map((member) => member.id));
  expect(current?.members[2].job_id).toBe('existing-2');
  expect(current?.members[3].state).toBe('released');
});

test('旧后台显示结束批次的失败及明确重开原因，执行中的任务不提供重试', async ({ page }) => {
  await endedBatch(page, false);
  const panel = page.getByRole('dialog', { name: '本批处理进度' });
  await expect(panel.getByRole('button', { name: '重试 确认资源1', exact: true })).toBeDisabled();
  await expect(panel).toContainText('当前版本需在任务安全停止并重开应用后');
  await page.evaluate(() => {
    const snapshot = window.__publisherTest!.snapshot;
    snapshot.workspace_features.push('automation_ended_retry_v1');
    snapshot.jobs[0].state = 'waiting';
    snapshot.jobs[0].stage = 'processing';
    Reflect.set(window, '__automationDraining', true);
  });
  await expect(panel.getByRole('button', { name: '重试 确认资源1', exact: true })).toHaveCount(0);
  await expect(panel.locator('.automation-member-step').first()).toHaveText('等待发布平台处理');
  await expect(panel.getByRole('button', { name: '重试 确认资源2', exact: true })).toBeDisabled();
  await expect(panel).toContainText('请等待当前任务安全停止后');
});

for (const theme of ['light', 'dark']) {
  test(`进度清单状态筛选及紧凑布局在宽窄缩放下可操作 ${theme}`, async ({ page }, info) => {
    await endedBatch(page);
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    const panel = page.getByRole('dialog', { name: '本批处理进度' });
    const longTitle =
      '长中文任务标题，包含人物、剧情与发布标签，需要保持两行阅读并保留完整资料。'.repeat(4);
    await page.evaluate((title) => {
      const member = window.__publisherTest?.snapshot.automation?.batch?.members[1];
      if (member) {
        member.resource.title = title;
        const job = window.__publisherTest?.snapshot.jobs.find((job) => job.id === member.job_id);
        if (job) job.title = title;
      }
    }, longTitle);
    await expect(panel.getByText(longTitle, { exact: true })).toBeAttached();
    await chooseOption(panel.getByRole('button', { name: '任务状态', exact: true }), 'attention');
    await expect(panel.locator('.automation-progress-list > li')).toHaveCount(2);
    await panel.getByRole('checkbox', { name: '选择重试 确认资源1', exact: true }).check();
    await chooseOption(panel.getByRole('button', { name: '任务状态', exact: true }), 'all');
    await expect(panel.locator('.automation-progress-list > li')).toHaveCount(4);
    await expect(panel.getByRole('button', { name: '重试所选（1）' })).toBeEnabled();
    for (const width of [1280, 760]) {
      await page.setViewportSize({ width, height: 720 });
      const geometry = await panel.evaluate((element) => ({
        overflow: element.scrollWidth > element.clientWidth,
        rows: [...element.querySelectorAll('.automation-progress-list > li')].every(
          (row) => row.scrollWidth <= row.clientWidth,
        ),
        listHeight: element.querySelector('.automation-progress-list')!.getBoundingClientRect()
          .height,
        rowsHeight: [...element.querySelectorAll('.automation-progress-list > li')].reduce(
          (total, row) => total + row.getBoundingClientRect().height,
          0,
        ),
        thumbnailsFit: [...element.querySelectorAll('.resource-image-fallback')].every(
          (fallback) =>
            fallback.getBoundingClientRect().height <=
            fallback.parentElement!.getBoundingClientRect().height,
        ),
        summaryHeight: element
          .querySelector('.automation-progress-summary')!
          .getBoundingClientRect().height,
        channelHeight: element
          .querySelector('.automation-progress-channels')!
          .getBoundingClientRect().height,
      }));
      expect(geometry.overflow).toBe(false);
      expect(geometry.rows).toBe(true);
      expect(geometry.listHeight).toBeGreaterThanOrEqual(geometry.rowsHeight - 1);
      expect(geometry.thumbnailsFit).toBe(true);
      expect(geometry.summaryHeight).toBeLessThan(110);
      expect(geometry.channelHeight).toBeLessThan(110);
      await expect(panel.getByRole('button', { name: '返回', exact: true })).toBeInViewport();
      await panel.screenshot({ path: info.outputPath(`progress-${theme}-${width}.png`) });
    }
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => (document.documentElement.style.zoom = '1.25'));
    const bounds = await panel.boundingBox();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(1280);
    await expect(panel.getByRole('button', { name: '返回', exact: true })).toBeInViewport();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole('button', { name: '查看本批进度', exact: true })).toBeFocused();
  });
}

test('本批失败成员可单条确认重试且不再次确认整批启动', async ({ page }) => {
  await failedBatch(page);
  const panel = page.getByRole('dialog', { name: '本批处理进度' });
  const trigger = panel.getByRole('button', { name: '重试 确认资源1', exact: true });
  await trigger.click();
  const confirmation = page.getByRole('dialog', { name: '确认重试此任务' });
  await expect(confirmation).toContainText('其余待开始任务继续保持暂停');
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await confirmation.getByRole('button', { name: '确认重试 1 条', exact: true }).click();
  const calls = await page.evaluate(() =>
    window.__publisherTest?.calls
      .filter((call) => call.command === 'publisher_automation')
      .map((call) => call.args),
  );
  expect(calls).toEqual([
    {
      command: {
        kind: 'retry',
        id: batch.id,
        revision: batch.revision,
        members: [batch.members[0].id],
      },
    },
  ]);
  await expect(panel.getByText('已安排 1 条手动重试，按原队列串行执行。')).toBeVisible();
  await expect(panel.getByRole('button', { name: '确认并进入10秒倒计时' })).toHaveCount(0);
});

test('批量重试只包含失败成员，失败保留选择和确认弹框', async ({ page }) => {
  await failedBatch(page);
  const panel = page.getByRole('dialog', { name: '本批处理进度' });
  await panel.getByRole('checkbox', { name: '选择重试 确认资源1', exact: true }).check();
  await panel.getByRole('checkbox', { name: '选择重试 确认资源2', exact: true }).check();
  await panel.getByRole('button', { name: '重试所选（2）', exact: true }).click();
  const confirmation = page.getByRole('dialog', { name: '确认批量重试' });
  await page.evaluate(() => Reflect.set(window, '__failAutomationRetry', true));
  await confirmation.getByRole('button', { name: '确认重试 2 条', exact: true }).click();
  await expect(confirmation.getByRole('alert')).toContainText('任务状态已变化');
  await expect(confirmation).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(
    panel.getByRole('checkbox', { name: '选择重试 确认资源1', exact: true }),
  ).toBeChecked();
  await page.evaluate(() => Reflect.set(window, '__failAutomationRetry', false));
  await panel.getByRole('button', { name: '重试全部失败（2）', exact: true }).click();
  await page
    .getByRole('dialog', { name: '确认批量重试' })
    .getByRole('button', { name: '确认重试 2 条', exact: true })
    .click();
  const current = await page.evaluate(() => window.__publisherTest?.snapshot.automation?.batch);
  expect(current?.manual_retry?.members).toEqual(
    batch.members.slice(0, 2).map((member) => member.id),
  );
  expect(current?.members[2].state).toBe('done');
  expect(current?.members[3].state).toBe('pending');
});

for (const theme of ['light', 'dark'] as const) {
  test(`重试全部失败跨分页并在宽窄${theme}主题保持确认可达`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await failedBatch(page);
    await page.evaluate(() => {
      const current = window.__publisherTest?.snapshot.automation?.batch;
      if (!current) throw Error('batch');
      current.members = Array.from({ length: 25 }, (_, index) => ({
        ...current.members[0],
        id: `failed-${index}`,
        resource: { ...current.members[0].resource, title: `合成失败任务${index + 1}` },
      }));
      current.revision++;
    });
    const panel = page.getByRole('dialog', { name: '本批处理进度' });
    await panel.getByRole('button', { name: '重试全部失败（25）', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: '确认批量重试' });
    await expect(confirmation.getByText('合成失败任务25', { exact: true })).toBeAttached();
    for (const width of [760, 1280]) {
      await page.setViewportSize({ width, height: 720 });
      await expect(
        confirmation.getByRole('button', { name: '确认重试 25 条', exact: true }),
      ).toBeInViewport();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
      await confirmation.screenshot({
        path: test.info().outputPath(`retry-${theme}-${width}.png`),
      });
    }
    await confirmation.getByRole('button', { name: '取消', exact: true }).click();
    await expect(
      panel.getByRole('button', { name: '重试全部失败（25）', exact: true }),
    ).toBeFocused();
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`自动批次展示固定序号与当前频道，暂停和失败原因分层 ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await install(page);
    await page.evaluate(
      ({ template, job }) => {
        const snapshot = window.__publisherTest?.snapshot;
        if (!snapshot?.automation) throw Error('automation');
        snapshot.jobs = [
          {
            ...job,
            state: 'running',
            action: 'resource_publish',
            stage: 'download',
            message: '正在下载视频',
            progress: 28,
            progress_known: true,
          },
          {
            ...job,
            id: 'context-paused',
            state: 'paused',
            message: '已暂停，已完成的结果和文件会保留。',
          },
        ];
        snapshot.automation.batch = {
          ...template,
          state: 'running',
          members: Array.from({ length: 10 }, (_, index) => ({
            ...template.members[0],
            id: `context-${index}`,
            target:
              index % 2 === 0
                ? { ...template.members[0].target, channel_name: '东方影像频道' }
                : {
                    ...template.members[0].target,
                    channel_id: 'UC-two',
                    channel_name: '第二个合成频道',
                  },
            resource: {
              ...template.members[0].resource,
              title: `素材${index + 1}：长标题与频道名称完整换行，保持内容和处理信息清楚。`.repeat(
                2,
              ),
            },
            state: [0, 1, 3, 5].includes(index)
              ? 'done'
              : [2, 4, 8].includes(index)
                ? 'attention'
                : index === 6
                  ? 'running'
                  : 'pending',
            job_id: index === 6 ? job.id : index === 4 ? 'context-paused' : null,
            message: [2, 8].includes(index)
              ? '原视频限制了可访问地区，请核对来源和网络出口后重新读取。'
              : '',
          })),
        };
      },
      { template: batch, job: previewJob('context-running', '合成当前任务') },
    );
    const panel = page.getByRole('region', { name: '资源自动处理', exact: true });
    const current = panel.getByRole('region', { name: '当前自动任务', exact: true });
    await expect(
      current.getByRole('group', { name: '本批第7条，共10条', exact: true }),
    ).toBeVisible();
    await expect(current.getByText('当前频道', { exact: true })).toBeVisible();
    await expect(current.getByText('东方影像频道', { exact: true })).toBeVisible();
    await expect(current).toContainText('频道内第 4 / 5 条');
    await panel.locator('.automation-issue-summary').click();
    const issues = panel.locator('.automation-issue-groups');
    await expect(issues.locator('section[data-tone="neutral"]')).toContainText('已暂停');
    await expect(issues.locator('section[data-tone="error"]')).toContainText('2 条');
    await expect(issues.locator('.automation-issue-number')).toHaveText(['#03', '#09', '#05']);
    for (const width of [2560, 1280, 760, 608]) {
      await page.setViewportSize({ width, height: 560 });
      await expect(
        current.getByRole('group', { name: '本批第7条，共10条', exact: true }),
      ).toBeVisible();
      expect(await current.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
      expect(await issues.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
      await current.scrollIntoViewIfNeeded();
      await current.screenshot({
        path: info.outputPath(`current-${theme}-${width}.png`),
      });
      for (const tone of ['error', 'neutral']) {
        const group = issues.locator(`section[data-tone="${tone}"]`);
        await group.scrollIntoViewIfNeeded();
        await group.screenshot({
          path: info.outputPath(`issue-${tone}-${theme}-${width}.png`),
        });
      }
    }
    const toggle = panel.locator('.automation-issue-summary');
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(panel.locator('.automation-issues')).not.toHaveAttribute('open');
    await page.keyboard.press('Enter');
    await expect(panel.locator('.automation-issues')).toHaveAttribute('open');
    await page.getByRole('button', { name: '任务工作台', exact: true }).click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByRole('region', { name: '任务列表', exact: true })).toBeVisible();
  });

  test(`自动当前任务进度铺满并在双入口保持指标和过程 ${theme}`, async ({ page }, info) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await install(page);
    const at = Date.now() / 1000;
    const job: JobView = {
      ...previewJob('automatic-layout', '自动任务进度验收'),
      state: 'running',
      action: 'resource_publish',
      stage: 'download',
      stage_started_at: at - 69,
      progress: 4,
      progress_known: true,
      message: '正在下载视频',
      process: {
        steps: [
          {
            stage: 'download',
            started_at: at - 69,
            ended_at: null,
            state: 'running',
            message: '正在下载视频',
            transfer: null,
          },
        ],
        transfer: {
          measurement_version: 2,
          direction: 'download',
          transfer_active: true,
          received_bytes: '29360128',
          total_bytes: '605762355',
          total_estimated: false,
          local_bytes: null,
          speed_bps: 510464,
          average_bps: 503808,
          eta_seconds: 1130,
          updated_at: at,
          confirmed_at: null,
          retry: 0,
          retry_at: null,
          warning: false,
        },
        cleanup: null,
      },
    };
    await page.evaluate(
      ({ template, job }) => {
        const snapshot = window.__publisherTest?.snapshot;
        if (!snapshot?.automation) throw Error('automation');
        snapshot.jobs = [job];
        snapshot.automation.batch = {
          ...template,
          state: 'running',
          members: template.members.map((member, index) => ({
            ...member,
            resource: {
              ...member.resource,
              title: '当前执行资源的完整名称，长标题换行仍然保留清楚的频道与进度信息'.repeat(3),
            },
            state: index === 0 ? 'running' : 'pending',
            job_id: index === 0 ? job.id : null,
          })),
        };
      },
      { template: batch, job },
    );
    const summary = page.locator('.automation-run-summary');
    const activity = summary.getByRole('region', { name: '任务进度', exact: true });
    await expect(activity).toBeVisible();
    for (const width of [2560, 1280, 760, 608]) {
      await page.setViewportSize({ width, height: 560 });
      const geometry = await summary.evaluate((element) => {
        const activity = element.querySelector('.job-activity');
        const bar = activity?.querySelector('.activity-bar');
        const metrics = activity?.querySelector('.process-metrics');
        if (!activity || !bar || !metrics) throw Error('activity missing');
        return {
          available: (() => {
            const surface = activity.closest('.automation-current-task') ?? element;
            const style = getComputedStyle(surface);
            return (
              surface.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
            );
          })(),
          width: activity.getBoundingClientRect().width,
          barWidth: bar.getBoundingClientRect().width,
          barBottom: bar.getBoundingClientRect().bottom,
          metricsTop: metrics.getBoundingClientRect().top,
          overflow: element.scrollWidth > element.clientWidth,
          metricRows: [...activity.querySelectorAll('.process-metrics > div')].map(
            (node) => node.getBoundingClientRect().top,
          ),
        };
      });
      expect(geometry.overflow).toBe(false);
      expect(geometry.width).toBeGreaterThan(geometry.available * 0.9);
      expect(geometry.barWidth).toBeGreaterThan(geometry.available * 0.85);
      expect(geometry.barBottom).toBeLessThan(geometry.metricsTop);
      if (width >= 1280)
        expect(Math.max(...geometry.metricRows) - Math.min(...geometry.metricRows)).toBeLessThan(2);
      await expect(activity.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '4');
      await expect(activity).toContainText('498.5 KiB/s');
      await summary.screenshot({ path: info.outputPath(`automatic-${theme}-${width}.png`) });
      if (width === 608) {
        await page.setViewportSize({ width, height: 1000 });
        const current = summary.getByRole('region', { name: '当前自动任务', exact: true });
        await current.scrollIntoViewIfNeeded();
        await current.screenshot({ path: info.outputPath(`automatic-current-${theme}-608.png`) });
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await expect(activity).toContainText('本次平均速度');
    await expect(activity).toContainText('预计剩余传输');
    const trigger = activity.getByRole('button', { name: '查看过程', exact: true });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: '任务处理过程', exact: true });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(trigger).toBeFocused();
    await page.getByRole('button', { name: '任务工作台', exact: true }).click();
    await expect(summary).toHaveCount(0);
    await expect(page.getByRole('region', { name: '任务列表', exact: true })).toBeVisible();
    await page.getByRole('button', { name: '资源库', exact: true }).click();
    await expect(summary.getByRole('region', { name: '任务进度', exact: true })).toContainText(
      '498.5 KiB/s',
    );
    await page.evaluate(() => {
      const job = window.__publisherTest?.snapshot.jobs[0];
      if (!job?.process?.transfer) throw Error('transfer missing');
      Object.assign(job, { stage: 'uploading', progress: 99, progress_known: false });
      Object.assign(job.process.transfer, {
        direction: 'upload',
        received_bytes: '62914560',
        total_bytes: '629145600',
        local_bytes: '67108864',
      });
    });
    await expect(activity.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '10');
    await expect(activity).toContainText('发布平台已确认');
    await expect(activity).toContainText('平均确认速度');
    await expect(activity).not.toContainText('本机提交量包含等待确认的数据');
    await activity.getByRole('button', { name: '查看过程', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '任务处理过程', exact: true })).toContainText(
      '本机提交量包含等待确认的数据',
    );
    await page.keyboard.press('Escape');
    for (const width of [1280, 608]) {
      await page.setViewportSize({ width, height: 1000 });
      const current = summary.getByRole('region', { name: '当前自动任务', exact: true });
      await current.scrollIntoViewIfNeeded();
      await current.screenshot({ path: info.outputPath(`automatic-upload-${theme}-${width}.png`) });
    }
    await page.evaluate(() => {
      const job = window.__publisherTest?.snapshot.jobs[0];
      if (job) Object.assign(job, { stage: 'processing', state: 'waiting' });
    });
    await expect(activity).toContainText('等待发布平台处理');
    await expect(activity.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
    await expect(activity.getByLabel('传输指标')).toHaveCount(0);
  });
}

test('自动批次展示已确认的上传进度并区分海报与处理阶段', async ({ page }, testInfo) => {
  await install(page);
  await page.evaluate(
    ({ template, job }) => {
      const snapshot = window.__publisherTest?.snapshot;
      if (!snapshot?.automation) throw Error('automation');
      snapshot.jobs = [job];
      snapshot.automation.batch = {
        ...template,
        state: 'running',
        members: template.members.map((member, index) => ({
          ...member,
          state: index === 0 ? 'running' : 'pending',
          job_id: index === 0 ? job.id : null,
        })),
      };
    },
    {
      template: batch,
      job: {
        ...previewJob('upload-feedback', '上传反馈合成资源'),
        state: 'running',
        action: 'resource_publish',
        stage: 'uploading',
        progress: 13,
        progress_known: false,
        message: '正在上传视频',
        stage_started_at: Date.now() / 1000 - 1200,
      },
    },
  );
  const activity = page.getByRole('region', { name: '任务进度' });
  await expect(activity.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '13');
  await expect(activity).toContainText('13%');
  await expect(activity).toContainText('本次处理用时');
  await expect(activity).toContainText('视频传完后上传封面');
  for (const theme of ['light', 'dark']) {
    await page.evaluate((value) => (document.documentElement.dataset.theme = value), theme);
    for (const width of [1280, 760]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await activity.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
      await activity.screenshot({ path: testInfo.outputPath(`upload-${theme}-${width}.png`) });
    }
  }
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) job.progress = 15;
  });
  await expect(activity.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '15');
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) Object.assign(job, { stage: 'thumbnail', progress: 94 });
  });
  await expect(activity).toContainText('上传封面');
  await expect(activity.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
  await expect(activity).not.toContainText('视频传完后上传封面');
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) Object.assign(job, { stage: 'processing', progress: 96 });
  });
  await expect(activity).toContainText('等待发布平台处理');
  await expect(activity.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job) Object.assign(job, { stage: 'uploading', progress: 0 });
  });
  await expect(activity.getByRole('progressbar')).not.toHaveAttribute('aria-valuenow');
  await expect(activity).not.toContainText('0%');
  await page.evaluate(() => {
    const job = window.__publisherTest?.snapshot.jobs[0];
    if (job)
      Object.assign(job, {
        progress: 24,
        progress_known: true,
        message: '正在上传视频 · YouTube 已确认 181.5 MiB / 749.6 MiB',
      });
  });
  await expect(activity.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '24');
  await expect(activity).toContainText('发布平台已确认 181.5 MiB / 749.6 MiB');
  await expect(activity).toContainText('上传视频');
});

test('正在停止的原批次保持暂停中并等待队列安全退出', async ({ page }) => {
  await install(page);
  await page.evaluate(
    ({ template, job }) => {
      const snapshot = window.__publisherTest?.snapshot;
      if (!snapshot?.automation) throw Error('automation');
      Reflect.set(window, '__automationDraining', true);
      snapshot.jobs = [job];
      snapshot.automation.batch = {
        ...template,
        state: 'paused',
        message: '正在安全暂停，任务与文件会保留。',
        members: template.members.map((member, index) => ({
          ...member,
          state: index === 0 ? 'running' : 'pending',
          job_id: index === 0 ? job.id : null,
        })),
      };
    },
    {
      template: batch,
      job: {
        ...previewJob('draining-upload', '暂停中的资源'),
        state: 'running',
        stage: 'uploading',
      },
    },
  );
  await expect(page.getByText('正在暂停', { exact: true })).toBeVisible();
  await expect(page.getByText('正在安全暂停，任务与文件会保留。', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '继续原批次', exact: true })).toBeDisabled();
});

test('批次确认绑定资料、授权与计数，倒计时Esc取消并归还焦点', async ({ page }) => {
  await install(page);
  await page.getByRole('button', { name: '准备本批清单', exact: true }).click();
  const review = page.getByRole('dialog', { name: '确认本批资源与发布设置' });
  await expect(review).toBeVisible();
  const confirm = review.getByRole('button', { name: '确认并进入10秒倒计时' });
  await expect(confirm).toBeDisabled();
  await review.getByText('查看本条资料', { exact: true }).first().click();
  await expect(review.getByText('该条资源对应的完整简介').first()).toBeVisible();
  await review.getByRole('spinbutton', { name: '影像频道今日额外上传数量' }).fill('1');
  for (const box of await review.getByRole('checkbox').all()) await box.check();
  await confirm.click();
  const countdown = page.getByRole('dialog', { name: '即将开始自动处理' });
  await expect(countdown.locator('.automation-countdown-number')).toHaveText('10');
  await expect(countdown.locator('.brand-loading-mark')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(countdown).toHaveCount(0);
  expect(await page.evaluate(() => window.__publisherTest?.snapshot.jobs.length)).toBe(0);
  const commands = await page.evaluate(() =>
    window.__publisherTest?.calls.filter((call) => call.command === 'publisher_automation'),
  );
  expect(commands?.at(-1)?.args).toMatchObject({ command: { kind: 'control', action: 'cancel' } });
});

test('准备中取消，迟到清单不能弹出确认或启动任务', async ({ page }) => {
  await install(page);
  await page.evaluate(() => Reflect.set(window, '__delayAutomationPrepare', true));
  await page.getByRole('button', { name: '准备本批清单', exact: true }).click();
  await page
    .getByRole('dialog', { name: '准备本批资源' })
    .getByRole('button', { name: '取消准备' })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await page.evaluate(() => window.__publisherTest?.snapshot.automation?.batch?.state)).toBe(
    'ended',
  );
});

for (const width of [760, 1280, 2560]) {
  test(`配置与批次确认在${width}宽窗口无横向溢出`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: width === 760 ? 560 : 900 });
    await page.emulateMedia({
      colorScheme: width === 1280 ? 'dark' : 'light',
      reducedMotion: 'reduce',
    });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await install(page);
    await page.getByRole('button', { name: '修改频道规则', exact: true }).click();
    await expect(page.getByRole('heading', { name: '自动选片规则', exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath('automation-config.png'), fullPage: true });
    await page.getByRole('button', { name: '资源库', exact: true }).click();
    await page.getByRole('button', { name: '自动处理', exact: true }).click();
    await page.getByRole('button', { name: '准备本批清单', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '确认本批资源与发布设置' })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: info.outputPath('automation-review.png'), fullPage: true });
    expect(errors).toEqual([]);
  });
}

test('暂停批次完整显示成员错误，查看进度不会再次确认或修改预留', async ({ page }) => {
  await install(page);
  await page.evaluate((template) => {
    if (!window.__publisherTest?.snapshot.automation) throw Error('state');
    template.state = 'attention';
    template.members[0].state = 'attention';
    template.members[0].message = '资源下载失败，请在原任务核对网络与来源。'.repeat(10);
    window.__publisherTest.snapshot.automation.batch = template;
  }, structuredClone(batch));
  await page.getByRole('button', { name: '查看本批进度', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '本批处理进度' });
  await expect(
    dialog.getByText('资源下载失败，请在原任务核对网络与来源。'.repeat(10), { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: '确认并进入10秒倒计时' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => window.__publisherTest?.snapshot.automation?.batch?.state)).toBe(
    'attention',
  );
});

test('重新进入页面后仍能取消后台准备请求', async ({ page }) => {
  await install(page);
  const request = '0caa1c3e-f9e5-4b35-b905-7c3fd226f3f8';
  await page.evaluate((request) => {
    const automation = window.__publisherTest?.snapshot.automation;
    if (!automation) throw Error('state');
    automation.preparing = true;
    automation.preparation_request = request;
  }, request);
  const dialog = page.getByRole('dialog', { name: '准备本批资源' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '取消准备' }).click();
  await expect(dialog).toHaveCount(0);
  const calls = await page.evaluate(() =>
    window.__publisherTest?.calls.filter((call) => call.command === 'publisher_automation'),
  );
  expect(calls?.at(-1)?.args).toEqual({ command: { kind: 'cancel_preparation', request } });
});

test('手动详情创建固定频道任务，返回资源后标记并定位原任务', async ({ page }) => {
  await install(page);
  await page.getByRole('button', { name: '手动操作', exact: true }).click();
  await page.evaluate(() => Reflect.set(window, '__automationResource', true));
  await page.locator('.resource-catalog-card').scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: '刷新资源', exact: true }).click();
  await page.getByRole('button', { name: '查看详情：山野影像 · 合成资源', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await chooseOption(
    dialog.getByLabel('本任务的目标频道', { exact: true }),
    JSON.stringify(['one', 'UC-one']),
  );
  await expect(
    dialog.getByText(
      '添加后进入任务详情，手动下载并确认发布设置后上传。自动模式会按确认清单连续下载和上传。',
      { exact: true },
    ),
  ).toBeVisible();
  await dialog.getByRole('button', { name: '添加到任务工作台', exact: true }).click();
  await expect(page.locator('.job-editor h1')).toBeVisible();
  await expect(page.getByLabel('目标频道', { exact: true })).toBeDisabled();
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  await page.locator('.resource-catalog-card').scrollIntoViewIfNeeded();
  await expect(page.locator('.resource-usage-badge')).toHaveText('已分配');
  await page.getByRole('button', { name: '查看详情：山野影像 · 合成资源', exact: true }).click();
  await expect(page.getByRole('button', { name: '查看关联任务', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '添加到任务工作台', exact: true })).toHaveCount(0);
  const calls = await page.evaluate(() => window.__publisherTest?.calls);
  expect(
    calls?.filter((call) => call.command === 'run_job' || call.command === 'run_batch'),
  ).toHaveLength(0);
  expect(calls?.filter((call) => call.command === 'publisher_automation')).toHaveLength(1);
});

for (const width of [760, 1280]) {
  for (const theme of ['light', 'dark'] as const) {
    test(`手动资源入口说明下载与确认上传，${width}宽${theme}主题`, async ({ page }, info) => {
      await page.setViewportSize({ width, height: width === 760 ? 560 : 900 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await install(page);
      await page.getByRole('button', { name: '手动操作', exact: true }).click();
      await page.evaluate(() => Reflect.set(window, '__automationResource', true));
      await page.locator('.resource-catalog-card').scrollIntoViewIfNeeded();
      await page.getByRole('button', { name: '刷新资源', exact: true }).click();
      await page
        .getByRole('button', { name: '查看详情：山野影像 · 合成资源', exact: true })
        .click();
      const dialog = page.getByRole('dialog', { name: '资源详情', exact: true });
      const target = dialog.getByLabel('本任务的目标频道', { exact: true });
      await chooseOption(target, JSON.stringify(['one', 'UC-one']));
      await expect(target).toHaveAccessibleDescription(
        '添加后进入任务详情，手动下载并确认发布设置后上传。自动模式会按确认清单连续下载和上传。',
      );
      const add = dialog.getByRole('button', { name: '添加到任务工作台', exact: true });
      await add.scrollIntoViewIfNeeded();
      await expect(add).toBeEnabled();
      expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
        true,
      );
      await page.screenshot({ path: info.outputPath('manual-resource-entry.png') });
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      expect(
        await page.evaluate(() =>
          window.__publisherTest?.calls.filter(
            (call) =>
              call.command === 'run_job' ||
              call.command === 'run_batch' ||
              call.command === 'publisher_automation',
          ),
        ),
      ).toHaveLength(0);
      expect(errors).toEqual([]);
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  test(`three-module automation layout ${theme}`, async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await install(page);
    await expect(page.getByRole('region', { name: '资源自动处理' })).toContainText(
      '自动选片与发布',
    );
    const prepare = page.getByRole('button', { name: '准备本批清单', exact: true });
    await prepare.focus();
    await page.keyboard.press('Enter');
    const review = page.getByRole('dialog', { name: '确认本批资源与发布设置' });
    await expect(review).toBeVisible();
    for (const size of [
      { width: 1280, height: 900 },
      { width: 760, height: 560 },
    ]) {
      await page.setViewportSize(size);
      expect(await review.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await page.screenshot({
        path: `${process.env.VP_UI_EVIDENCE ?? 'artifacts/three-module-ui-20261104/after'}/automation-review-${theme}-${size.width}.png`,
      });
    }
    await page.keyboard.press('Escape');
    await expect(review).toHaveCount(0);
    await expect(prepare).toBeFocused();
    expect(errors).toEqual([]);
  });
}

test('统一清理在资源页准备、预览和连续发布，创建不隐式生成', async ({ page }) => {
  await install(page, true, 'source_original', true);
  await page.evaluate(() => {
    const state = window.__publisherTest;
    if (!state) throw Error('state');
    state.snapshot.workspace_features.push('source_cleanup_v2');
    state.snapshot.has_api_key = true;
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__'),
      original = Reflect.get(bridge, 'invoke');
    Reflect.set(
      bridge,
      'invoke',
      async (name: string, args: { command?: { kind: string; job?: string } } = {}) => {
        if (name === 'publisher_automation') {
          const reply = await original(name, args);
          if (args.command?.kind === 'manual') {
            const job = state.snapshot.jobs.at(-1);
            if (!job) throw Error('job');
            job.text_policy = 'ai_source_cleanup_v1';
            job.google_account_id = 'one';
            job.channel_id = 'UC-one';
          }
          return reply;
        }
        if (name !== 'publisher_publication') return original(name, args);
        state.calls.push({ command: name, args });
        const profile = {
          text_policy: 'ai_source_cleanup_v1',
          append_template: false,
          resource_mode: 'source_original',
          template: '',
          fixed_tags: [],
          tag_target: 15,
          ai_title: false,
          ai_intro: false,
          ai_tags: false,
        };
        const reply = {
          settings: { version: 2, profiles: [{ scope: '', revision: 1, profile }] },
          draft: null,
          job: null,
          description: null,
        };
        if (args.command?.kind === 'apply' || args.command?.kind === 'publish_cleaned') {
          const job = state.snapshot.jobs.find((j) => j.id === args.command?.job);
          if (!job) throw Error('job');
          if (args.command.kind === 'apply') {
            job.title = '清理后的剧情标题';
            job.description = '仅保留本视频的剧情资料';
            job.hashtags = ['剧情'];
            job.cleanup_approval = 'a'.repeat(64);
          } else {
            job.state = 'queued';
            job.message = '已按确认文字加入上传队列';
          }
          const {
            upload_locked: _lock,
            process: _process,
            video_available: _video,
            cover_available: _cover,
            ...raw
          } = job;
          return { ...reply, job: raw };
        }
        return reply;
      },
    );
  });
  await page.getByRole('button', { name: '手动操作', exact: true }).click();
  await page.evaluate(() => Reflect.set(window, '__automationResource', true));
  await page.getByRole('button', { name: '刷新资源', exact: true }).click();
  await page.getByRole('button', { name: '查看详情：山野影像 · 合成资源', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: '资源详情', exact: true });
  await chooseOption(
    drawer.getByLabel('本任务的目标频道', { exact: true }),
    JSON.stringify(['one', 'UC-one']),
  );
  await expect(drawer.getByLabel('本任务的处理方式')).toHaveCount(0);
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest?.calls.filter(
          (c) =>
            c.command === 'publisher_publication' &&
            JSON.stringify(c.args).includes('"kind":"apply"'),
        ).length,
    ),
  ).toBe(0);
  await expect(drawer.getByRole('group', { name: '选择添加方式' })).toContainText(
    '只保存任务草稿，不调用 AI',
  );
  await expect(drawer.getByRole('group', { name: '选择添加方式' })).toContainText(
    '确认发布设置后才下载和上传',
  );
  await drawer.getByRole('button', { name: '准备素材并预览', exact: true }).click();
  const form = drawer.getByRole('region', { name: '确认发布设置', exact: true });
  await expect(form).toContainText('清理后的剧情标题');
  await expect(form).toContainText('仅保留本视频的剧情资料');
  await expect(form.getByRole('button', { name: '开始准备并上传', exact: true })).toBeDisabled();
  await chooseOption(form.getByLabel('儿童内容设置', { exact: true }), 'general');
  await form.getByLabel('我拥有本视频及封面的发布授权', { exact: true }).check();
  await form.getByLabel('我已检查以上发布文字，并按以上设置发布', { exact: true }).check();
  await form.getByRole('button', { name: '开始准备并上传', exact: true }).click();
  await expect(drawer.getByRole('button', { name: '查看任务进度', exact: true })).toBeVisible();
  await expect(page.locator('.job-editor h1')).toHaveCount(0);
  const calls = await page.evaluate(() => window.__publisherTest?.calls);
  expect(
    calls?.filter(
      (c) =>
        c.command === 'publisher_automation' && JSON.stringify(c.args).includes('"kind":"manual"'),
    ),
  ).toHaveLength(1);
  expect(
    calls?.filter(
      (c) =>
        c.command === 'publisher_publication' && JSON.stringify(c.args).includes('"kind":"apply"'),
    ),
  ).toHaveLength(1);
  expect(
    calls?.filter(
      (c) =>
        c.command === 'publisher_publication' &&
        JSON.stringify(c.args).includes('"kind":"publish_cleaned"'),
    ),
  ).toHaveLength(1);
});

for (const origin of ['associated', 'created'] as const) {
  for (const outcome of ['success', 'failure'] as const) {
    test(`resource task return keeps the drawer during foreground work and unlocks after ${outcome} (${origin})`, async ({
      page,
    }) => {
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.emulateMedia({
        colorScheme: origin === 'created' ? 'dark' : 'light',
        reducedMotion: 'reduce',
      });
      if (origin === 'created') await page.setViewportSize({ width: 760, height: 560 });
      await install(page, true, 'channel_rules');
      await page.evaluate(
        ({ job, origin }) => {
          Reflect.set(window, '__automationResource', true);
          const state = window.__publisherTest;
          if (!state?.snapshot.automation) throw Error('automation');
          state.snapshot.workspace_features.push('source_cleanup_v2');
          if (origin === 'created') return;
          state.snapshot.jobs = [
            {
              ...job,
              text_policy: 'ai_source_cleanup_v1',
              google_account_id: 'one',
              channel_id: 'UC-one',
            },
          ];
          state.snapshot.automation.usage = [
            {
              resource_id: 'AAAAAAAAAAA',
              job_id: job.id,
              channel_id: 'UC-one',
              state: 'assigned',
              message: '已保存任务',
            },
          ];
        },
        { job: previewJob('return-resource', '山野影像 · 合成资源'), origin },
      );
      await page.getByRole('button', { name: '手动操作', exact: true }).click();
      await page.locator('.resource-catalog-card').scrollIntoViewIfNeeded();
      await page.getByRole('button', { name: '刷新资源', exact: true }).click();
      await page
        .getByRole('button', { name: '查看详情：山野影像 · 合成资源', exact: true })
        .click();
      const drawer = page.getByRole('dialog', { name: '资源详情', exact: true });
      const open = drawer.getByRole('button', {
        name: origin === 'created' ? '查看任务进度' : '查看关联任务',
        exact: true,
      });
      if (origin === 'associated') await expect(open).toBeEnabled();
      else
        await chooseOption(
          drawer.getByLabel('本任务的目标频道', { exact: true }),
          JSON.stringify(['one', 'UC-one']),
        );
      await page.evaluate((result) => {
        const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
        const original = Reflect.get(bridge, 'invoke');
        if (typeof original !== 'function') throw Error('invoke');
        Reflect.set(
          bridge,
          'invoke',
          async (name: string, args: { command?: { kind: string } } = {}) => {
            if (name === 'publisher_publication' && args.command?.kind === 'apply') {
              await new Promise<void>((resolve) =>
                Reflect.set(window, '__releaseResourceWork', resolve),
              );
              if (result === 'failure')
                throw { code: 'operation_failed', message: '合成准备失败，请重试。' };
            }
            return Reflect.apply(original, bridge, [name, args]);
          },
        );
      }, outcome);
      await drawer
        .getByRole('button', {
          name: origin === 'created' ? '准备素材并预览' : '继续准备并预览',
          exact: true,
        })
        .click();
      await expect(page.getByRole('button', { name: '任务工作台', exact: true })).toBeDisabled();
      await open.scrollIntoViewIfNeeded();
      const bounds = await open.boundingBox();
      if (!bounds) throw Error('task return bounds');
      await page.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
      await page.screenshot({
        path: `${process.env.VP_UI_EVIDENCE ?? 'artifacts/navigation-resource-return-20261106-1527'}/return-${origin}-${outcome}.png`,
      });
      await expect(drawer).toBeVisible();
      await expect(open).toBeDisabled();
      expect(await drawer.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await expect(
        page.getByRole('status').filter({ hasText: '当前操作尚未完成，请稍候。' }),
      ).toHaveCount(0);
      await page.evaluate(() => {
        Reflect.set(window, '__automationDraining', true);
        const release: unknown = Reflect.get(window, '__releaseResourceWork');
        if (typeof release !== 'function') throw Error('release');
        release();
      });
      await expect(open).toBeEnabled();
      if (outcome === 'failure')
        await expect(
          drawer.getByRole('alert').filter({ hasText: '合成准备失败，请重试。' }),
        ).toBeVisible();
      expect(
        await page.evaluate(() => window.__publisherTest?.snapshot.background_work.tasks),
      ).toBe(true);
      await open.click();
      await expect(drawer).toHaveCount(0);
      await expect(page.locator('.job-editor h1')).toBeVisible();
      await expect(page.getByRole('region', { name: '当前任务', exact: true })).toContainText(
        '山野影像 · 合成资源',
      );
      await expect(
        page.getByRole('status').filter({ hasText: '当前操作尚未完成，请稍候。' }),
      ).toHaveCount(0);
      expect(errors).toEqual([]);
    });
  }
}

for (const theme of ['light', 'dark'] as const) {
  test(`resource detail offers two clear compact choices and preserves full metadata ${theme}`, async ({
    page,
  }, info) => {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await install(page, true, 'source_original', true);
    await page.evaluate(() => {
      Reflect.set(window, '__automationResource', true);
      const state = window.__publisherTest;
      if (!state) throw Error('state');
      state.snapshot.workspace_features.push('source_cleanup_v2', 'publisher_material_modes_v1');
      const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
      const original = Reflect.get(bridge, 'invoke');
      Reflect.set(bridge, 'invoke', async (name: string, args: unknown) => {
        const reply = await Reflect.apply(original, bridge, [name, args]);
        if (name === 'publisher_publication' && reply.settings) {
          reply.settings.version = 3;
          for (const record of reply.settings.profiles)
            if (record.profile) record.profile.material_mode = 'reuse_source';
        }
        return reply;
      });
    });
    await page.getByRole('button', { name: '手动操作', exact: true }).click();
    await page.getByRole('button', { name: '刷新资源', exact: true }).click();
    const open = page.getByRole('button', { name: '查看详情：山野影像 · 合成资源', exact: true });
    await open.click();
    const dialog = page.getByRole('dialog', { name: '资源详情', exact: true });
    await chooseOption(
      dialog.getByLabel('本任务的目标频道', { exact: true }),
      JSON.stringify(['one', 'UC-one']),
    );
    const choices = dialog.getByRole('group', { name: '选择添加方式' });
    await expect(choices).toContainText('不调用 AI');
    await expect(choices).toContainText('确认发布设置后才下载和上传');
    await expect(
      choices.getByRole('button', { name: '添加到任务工作台', exact: true }),
    ).toBeEnabled();
    await expect(
      choices.getByRole('button', { name: '准备素材并预览', exact: true }),
    ).toBeEnabled();
    expect(
      await page.evaluate(
        () =>
          window.__publisherTest?.calls.filter(
            (c) =>
              c.command === 'run_job' ||
              (c.command === 'publisher_publication' &&
                JSON.stringify(c.args).includes('"kind":"apply"')),
          ).length,
      ),
    ).toBe(0);
    for (const size of [
      { width: 1280, height: 900 },
      { width: 760, height: 560 },
    ]) {
      await page.setViewportSize(size);
      await dialog.locator('.dialog-content').evaluate((el) => {
        el.scrollTop = 0;
      });
      await expect(dialog.locator('.resource-detail-hero')).toBeInViewport();
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      const card = dialog.locator('.resource-start-option').first();
      await expect(card).toHaveCSS('border-left-width', '0px');
      await page.screenshot({ path: info.outputPath(`resource-overview-${size.width}.png`) });
      await choices.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath(`resource-choices-${size.width}.png`) });
      await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeInViewport();
    }
    await expect(dialog.getByText('可见截止', { exact: true })).toHaveCount(0);
    await dialog.locator('.resource-original-title > summary').click();
    await expect(dialog.locator('.resource-original-title p')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(open).toBeFocused();
    expect(errors).toEqual([]);
  });
}

for (const returnState of ['paused', 'ended'] as const) {
  test(`已接受重试优先显示等待，随后采用新执行结果 ${returnState}`, async ({ page }) => {
    await failedBatch(page);
    await page.evaluate(
      ({ job, returnState }) => {
        const snapshot = window.__publisherTest?.snapshot;
        const current = snapshot?.automation?.batch;
        if (!snapshot || !current) throw Error('batch');
        snapshot.workspace_features.push('automation_ended_retry_v1');
        snapshot.jobs = [
          { ...job, state: 'error', error_code: 'ai_health_failed', message: '上次图片能力不可用' },
        ];
        current.state = returnState;
        current.members[0].job_id = job.id;
      },
      { job: previewJob('retry-original', '确认资源1'), returnState },
    );
    const panel = page.getByRole('dialog', { name: '本批处理进度' });
    await expect(panel).toContainText('上次执行失败 · 上次图片能力不可用');
    await panel.getByRole('button', { name: '重试 确认资源1', exact: true }).click();
    await page
      .getByRole('dialog', { name: '确认重试此任务' })
      .getByRole('button', { name: '确认重试 1 条', exact: true })
      .click();
    await expect(panel.getByText('等待重试', { exact: true })).toBeVisible();
    await expect(panel.getByText('上次执行失败 · 上次图片能力不可用')).toHaveCount(0);
    await page.evaluate(() => {
      const job = window.__publisherTest?.snapshot.jobs[0];
      if (job) {
        job.state = 'queued';
        job.message = '原任务已入队';
      }
    });
    await expect(panel.getByText('已排队', { exact: true })).toBeVisible();
    await page.evaluate(() => {
      const snapshot = window.__publisherTest?.snapshot;
      const job = snapshot?.jobs[0];
      if (job && snapshot?.automation?.batch) {
        job.state = 'error';
        job.message = '本次连接超时';
        snapshot.automation.batch.members[0].state = 'attention';
      }
    });
    await expect(panel).toContainText('上次执行失败 · 本次连接超时');
    await expect(panel.getByText('等待重试', { exact: true })).toHaveCount(0);
  });
}

test('YouTube member queues a published resource without leaving the catalog', async ({
  page,
}, info) => {
  await page.route('https://i.ytimg.com/**', (route) => route.abort());
  await install(page, false, 'source_with_channel', false, false, false, false, true);
  await expect(page.getByRole('button', { name: '自动处理', exact: true })).toBeVisible();
  await page.locator('.resource-catalog-card').scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: '查看详情：山野影像 · 合成资源', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: '资源详情', exact: true });
  await expect(drawer.getByLabel('本任务的目标频道')).toHaveCount(0);
  const add = drawer.getByRole('button', { name: '一键处理并发布', exact: true });
  await expect(add).toBeEnabled();
  await expect(drawer.getByRole('button', { name: '准备并发布', exact: true })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('youtube-resource-draft-entry.png') });

  await page.evaluate(() => Reflect.set(window, '__rejectYouTubeDraft', true));
  await add.click();
  await expect(drawer.getByRole('alert')).toContainText('该资源当前不可见');
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__publisherTest?.snapshot.jobs.find((job) => job.id === 'manual-resource'),
      ),
    )
    .toBeUndefined();
  await page.evaluate(() => Reflect.set(window, '__rejectYouTubeDraft', false));
  await add.click();
  await expect(drawer).toContainText('已加入全自动发布队列');
  await expect(drawer).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () => window.__publisherTest!.snapshot.jobs.find((j) => j.id === 'manual-resource')?.action,
      ),
    )
    .toBe('resource_publish');
  await drawer.getByRole('button', { name: '查看任务对照详情' }).click();
  await expect(drawer).toHaveCount(0);
  await expect(page.locator('.job-editor h1')).toBeVisible();
  await page.getByRole('button', { name: '返回任务列表', exact: true }).click();
  const newTask = page.getByRole('row').filter({ hasText: '山野影像 · 合成资源' });
  await expect(newTask.locator('.task-thumb-duration')).toHaveText('20:00');
  await expect(newTask.locator('.task-config-column')).toContainText('手动');
  expect(
    await page.evaluate(
      () =>
        window.__publisherTest!.snapshot.jobs.find((job) => job.id === 'manual-resource')
          ?.video_path,
    ),
  ).toBe('');
  await page.evaluate(() => {
    const snapshot = window.__publisherTest!.snapshot;
    snapshot.workspace_features.push('source_cleanup_v2');
    const job = snapshot.jobs.find((item) => item.id === 'manual-resource')!;
    job.material_mode = 'reuse_source';
  });
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  await page.getByRole('button', { name: '查看详情：山野影像 · 合成资源', exact: true }).click();
  const actions = drawer.getByRole('region', { name: '资源任务' });
  await expect(actions.getByRole('button')).toHaveText(['查看任务对照详情']);
  await actions.getByRole('button', { name: '查看任务对照详情' }).click();
  await expect(page.locator('.job-editor h1')).toBeVisible();
  const calls = await page.evaluate(() => window.__publisherTest?.calls ?? []);
  expect(calls.some((call) => call.command === 'publisher_resource_query')).toBe(false);
  expect(
    calls.some(
      (call) =>
        call.command === 'youtube_access' &&
        JSON.stringify(call.args).includes('"videoId":"AAAAAAAAAAA"'),
    ),
  ).toBe(true);
  expect(calls.filter((call) => call.command === 'publish_manual_tasks')).toEqual([]);
  const drafts = calls.filter((call) => call.command === 'publisher_automation');
  expect(drafts).toHaveLength(2);
  for (const call of drafts)
    expect(Reflect.get(Object(call.args), 'command')).toMatchObject({
      kind: 'direct_publish',
      resource: 'AAAAAAAAAAA',
      scope: 'automation-scope',
      account: 'one',
      channel: 'UC-one',
    });
});

for (const binding of ['unbound', 'ambiguous', 'unset-audience', 'previous-audience'] as const) {
  test(`YouTube resource follows the single channel and defaults its audience with ${binding}`, async ({
    page,
  }) => {
    await install(page, false, undefined, false, false, true, 3, true, binding);
    const needsBinding = binding === 'unbound' || binding === 'ambiguous';
    await page.getByRole('button', { name: '查看详情：山野影像 · 合成资源' }).click();
    const detail = page.getByRole('dialog', { name: '资源详情' });
    await detail.getByRole('button', { name: '一键处理并发布' }).click();
    if (needsBinding) {
      await expect(detail.getByRole('alert')).toContainText('请先绑定 YouTube 频道');
      await detail.getByRole('button', { name: '去绑定' }).click();
      await expect(page.getByRole('heading', { name: '发布频道', exact: true })).toBeVisible();
    } else {
      await expect(detail).toContainText('已加入全自动发布队列');
      await detail.getByRole('button', { name: '关闭', exact: true }).click();
    }
    await page.getByRole('button', { name: '资源库', exact: true }).click();
    await page.getByRole('button', { name: '自动处理', exact: true }).click();
    const panel = page.getByRole('region', { name: '资源自动处理' });
    const prepare = panel.getByRole('button', { name: '准备本批清单' });
    if (needsBinding) {
      await expect(panel).toContainText('请先绑定 YouTube 频道');
      await expect(prepare).toBeDisabled();
    } else {
      await expect(panel.getByLabel('当前频道生效规则')).toContainText('非儿童制作');
      await expect(prepare).toBeEnabled();
    }
    await panel.getByRole('button', { name: '修改频道规则', exact: true }).click();
    await expect(page.getByRole('heading', { name: '发布频道', exact: true })).toBeVisible();
    const calls = await page.evaluate(() =>
      window.__publisherTest?.calls
        .filter((call) => call.command === 'publisher_automation')
        .map((call) => Reflect.get(Object(call.args), 'command')),
    );
    if (needsBinding) expect(calls).toEqual([]);
    else
      expect(calls).toEqual([
        expect.objectContaining({ kind: 'direct_publish', account: 'one', channel: 'UC-one' }),
      ]);
  });
}

test('频道选片规则校验、保存失败和放弃后，资源摘要继续显示已生效规则', async ({ page }) => {
  await openChannelPolicy(page);
  const hot = page.getByRole('spinbutton', { name: '热度比例', exact: true });
  const min = page.getByRole('spinbutton', { name: '最短时长（分钟）', exact: true });
  const max = page.getByRole('spinbutton', { name: '最长时长（分钟）', exact: true });
  const save = page.getByRole('button', { name: '保存频道配置', exact: true });
  await hot.fill('70');
  await min.fill('30');
  await max.fill('10');
  await expect(page.getByText('最长时长不能小于最短时长。')).toBeVisible();
  await expect(save).toBeDisabled();
  await max.fill('120');
  await page.evaluate(() => Reflect.set(window, '__failChannelPolicySave', true));
  await save.click();
  await expect(page.locator('.channel-strategy').getByRole('alert')).toContainText(
    '合成频道配置保存失败',
  );
  await expect(hot).toHaveValue('70');
  await expect(min).toHaveValue('30');
  await expect(max).toHaveValue('120');
  await expect(save).toBeEnabled();
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  const unsaved = page.getByRole('dialog', { name: '保存当前修改？' });
  await unsaved.getByRole('button', { name: '放弃修改', exact: true }).click();
  await page.getByRole('button', { name: '自动处理', exact: true }).click();
  await expect(page.getByLabel('当前频道生效规则')).toContainText('热度 60% / 新片 40% · 时长不限');
  await page.getByRole('button', { name: '修改频道规则', exact: true }).click();
  await expect(hot).toHaveValue('60');
  await expect(save).toBeDisabled();
});

test('工作台上的自动上传断点仅返回原批次，不触发手动确认或重试', async ({ page }) => {
  await install(page);
  await page.evaluate(
    ({ template, job }) => {
      const snapshot = window.__publisherTest!.snapshot;
      if (!snapshot.automation) throw Error('automation');
      job.state = 'paused';
      job.action = 'resource_publish';
      job.upload_locked = true;
      snapshot.jobs = [job];
      template.state = 'paused';
      template.members[0].state = 'attention';
      template.members[0].job_id = job.id;
      snapshot.automation.batch = template;
    },
    { template: batch, job: previewJob('a'.repeat(32), '原自动批次上传断点') },
  );
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await page.getByLabel('选择当前页任务').check();
  await expect(page.getByRole('button', { name: '批量重试 (0)' })).toBeDisabled();
  await page.getByRole('button', { name: '查看原批次', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '本批处理进度' })).toContainText(
    '原自动批次上传断点',
  );
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter(({ command }) =>
        [
          'confirm_task_publish',
          'preview_task_publish',
          'run_job',
          'run_batch',
          'publisher_automation',
        ].includes(command),
      ),
    ),
  ).toEqual([]);
});

async function setupOwnedTask(page: Page, state: AutomationBatch['state'], youtube = false) {
  await install(page, true, undefined, false, false, false, false, youtube);
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await page.evaluate(
    ({ template, task, state }) => {
      const snapshot = window.__publisherTest!.snapshot;
      if (!snapshot.automation) throw Error('automation');
      snapshot.workspace_features.push(
        'automation_ended_retry_v1',
        'automation_retry_v1',
        'local_workspace_v1',
      );
      template.state = state;
      const member = template.members[0];
      member.state = 'attention';
      member.job_id = task.id;
      task.automation_member = member.id;
      task.upload_locked = true;
      task.state = 'error';
      task.stage = 'creating';
      snapshot.jobs = [task];
      snapshot.automation.batch = template;
    },
    { template: batch, task: previewJob('a'.repeat(32), '批次受控任务'), state },
  );
}

test('自动批次成品单独展示发布话题标签和计数，保持只读', async ({ page }) => {
  await setupOwnedTask(page, 'ended', true);
  const tags = ['Drama', 'Romance', 'Finale', 'Series', 'Movies', 'Reunion', 'ShortDrama'];
  await page.evaluate((hashtags) => {
    Object.assign(window.__publisherTest!.snapshot.jobs[0], {
      title: 'The Last Letter',
      description: 'Episode 1',
      hashtags,
      state: 'done',
      stage: 'complete',
      message: '发布核验完成。',
    });
  }, tags);
  await page.getByRole('button', { name: '详情', exact: true }).click();
  const detail = page.getByRole('region', { name: '自动批次任务详情' });
  const output = detail.getByRole('region', { name: 'AI 爆款成品' });
  await expect(output).toContainText('#Drama');
  await expect(detail.getByRole('textbox')).toHaveCount(0);
  const topics = output.getByRole('group', { name: '发布话题标签' });
  await expect(topics).toBeVisible();
  await expect(topics).toContainText('7 / 60');
  await expect(topics).toContainText(tags.map((tag) => '#' + tag).join(' '));
});

test('已传远端视频的自动任务在原批次停止后只开放补传封面', async ({ page }) => {
  await setupOwnedTask(page, 'paused', true);
  await page.evaluate(() => {
    const test = window.__publisherTest!;
    Object.assign(test.snapshot.jobs[0], {
      youtube_id: 'ABCDEFGHIJK',
      stage: 'thumbnail',
      cover_uploaded: false,
      video_available: false,
    });
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    Reflect.set(bridge, 'invoke', async (command: string, args: unknown) => {
      if (command !== 'choose_image') return Reflect.apply(invoke, bridge, [command, args]);
      test.calls.push({ command, args });
      return null;
    });
  });
  await page.getByRole('button', { name: '详情', exact: true }).click();
  const detail = page.getByRole('region', { name: '自动批次任务详情' });
  const cover = detail.getByRole('button', { name: '导入补传封面' });
  await expect(detail.getByRole('textbox')).toHaveCount(0);
  await cover.click();
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter(({ command }) =>
        ['choose_image', 'save_job', 'run_job', 'publish_manual_tasks'].includes(command),
      ),
    ),
  ).toEqual([{ command: 'choose_image', args: { id: 'a'.repeat(32), kind: 'cover' } }]);
  await page.evaluate(() => {
    window.__publisherTest!.snapshot.automation!.batch!.state = 'running';
  });
  await expect(cover).toHaveCount(0);
});

for (const status of ['preview', 'countdown', 'running', 'paused', 'attention', 'ended'] as const) {
  test(`步骤4 工作台成员只读与稳定态 Studio 核对 ${status}`, async ({ page }) => {
    await setupOwnedTask(page, status);
    const stable = ['paused', 'attention', 'ended'].includes(status);
    await page.getByLabel('选择当前页任务').check();
    for (const label of ['批量准备', '批量发布', '批量重试'])
      await expect(page.getByRole('button', { name: label + ' (0)', exact: true })).toBeDisabled();
    if (status !== 'ended')
      await expect(page.getByRole('button', { name: '删除所选 (1)' })).toBeDisabled();
    await page.getByRole('button', { name: '详情', exact: true }).click();
    const detail = page.getByRole('region', { name: '自动批次任务详情' });
    await expect(detail.getByRole('textbox')).toHaveCount(0);
    await expect(
      detail.getByRole('button', { name: /准备素材|发布到|生成封面|取帧|保存草稿/ }),
    ).toHaveCount(0);
    await expect(detail.getByRole('button', { name: '删除任务' })).toHaveCount(
      status === 'ended' ? 1 : 0,
    );
    const recover = detail.getByRole('button', { name: '核对上传结果' });
    await expect(recover).toHaveCount(stable ? 1 : 0);
    if (stable) {
      await recover.click();
      const dialog = page.getByRole('dialog', { name: '核对上传结果' });
      await expect(dialog).toContainText('原批次重新批准上传');
      await page.keyboard.press('Escape');
    }
    await detail.getByRole('button', { name: '去资源库自动批次处理' }).click();
    await expect(
      page.getByRole('dialog', {
        name:
          status === 'countdown'
            ? '即将开始自动处理'
            : status === 'preview'
              ? '确认本批资源与发布设置'
              : '本批处理进度',
      }),
    ).toBeVisible();
    expect(
      await page.evaluate(() =>
        window.__publisherTest!.calls.filter((c) =>
          [
            'archive_jobs',
            'preview_task_publish',
            'confirm_task_publish',
            'run_job',
            'run_batch',
            'choose_image',
            'save_job',
          ].includes(c.command),
        ),
      ),
    ).toEqual([]);
  });
}

for (const recovery of ['bound_video', 'requires_approval', 'already_approved'] as const) {
  test(`步骤4 已结束原批次按恢复结果批准重试 ${recovery}`, async ({ page }) => {
    await setupOwnedTask(page, 'ended');
    await page.evaluate((recovery) => {
      const snapshot = window.__publisherTest!.snapshot;
      const member = snapshot.automation!.batch!.members[0];
      const job = snapshot.jobs[0];
      if (recovery === 'already_approved') {
        job.state = 'paused';
        job.action = 'upload';
        job.reviewed = true;
      } else {
        member.upload_recovery = recovery;
        job.state = recovery === 'bound_video' ? 'paused' : 'draft';
      }
    }, recovery);
    await page.getByRole('button', { name: '查看原批次', exact: true }).click();
    const original = page.getByRole('dialog', { name: '本批处理进度' });
    await original.getByRole('button', { name: '重试 确认资源1', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '确认重试此任务' });
    const confirm = dialog.getByRole('button', { name: '确认重试 1 条' });
    if (recovery === 'requires_approval') {
      await expect(confirm).toBeDisabled();
      await dialog.getByRole('checkbox', { name: /批准/ }).check();
    } else {
      if (recovery === 'bound_video') await expect(dialog).toContainText('仅补做封面和发布核验');
      await expect(dialog.getByRole('checkbox')).toHaveCount(0);
    }
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        window
          .__publisherTest!.calls.filter((c) => c.command === 'publisher_automation')
          .map((c) => c.args),
      ),
    ).toEqual([{ command: { kind: 'retry', id: batch.id, revision: 1, members: ['member-0'] } }]);
  });
}

for (const retry of [true, false]) {
  test(`步骤4 原批次按原 key 裁决付费请求 retry=${retry}`, async ({ page }) => {
    await setupOwnedTask(page, 'paused');
    await page.evaluate((retry) => {
      const state = window.__publisherTest!;
      const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
      const original = Reflect.get(bridge, 'invoke');
      Reflect.set(bridge, 'invoke', async (name: string, args: { command?: { kind: string } }) => {
        if (
          name === 'publisher_publication' &&
          ['paid_status', 'batch_resolve_paid'].includes(args.command?.kind ?? '')
        ) {
          state.calls.push({ command: name, args });
          return {
            settings: { version: 1, profiles: [] },
            draft: null,
            job: null,
            description: null,
            paid_requests:
              args.command?.kind === 'paid_status'
                ? [
                    {
                      target: retry ? 'draft_cover' : 'task_text',
                      ...(retry
                        ? { ai_preset: 'volcengine_ark', image_fetch_state: 'available' }
                        : {}),
                      key: 'previous-key',
                      upstream_request_id: 'synthetic-trace',
                    },
                  ]
                : [],
          };
        }
        return Reflect.apply(original, bridge, [name, args]);
      });
    }, retry);
    await page.getByRole('button', { name: '查看原批次', exact: true }).click();
    await page.getByRole('button', { name: '核对付费请求', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: '核对本批付费请求' });
    await expect(dialog).toContainText(retry ? '火山方舟' : 'AI 任务文案待核对');
    if (!retry) {
      await dialog.getByRole('button', { name: '核对原请求' }).click();
      const review = page.getByRole('dialog', { name: '核对 AI 原请求' });
      await expect(review).toContainText('synthetic-trace');
      await review.getByRole('button', { name: '返回' }).click();
      await expect(review).toHaveCount(0);
    }
    await dialog.getByRole('button', { name: retry ? /继续读取原图片/ : '放弃本次生成' }).click();
    await expect(dialog).toHaveCount(0);
    expect(
      await page.evaluate(() =>
        window
          .__publisherTest!.calls.filter((c) => c.command === 'publisher_publication')
          .map((c) => c.args)
          .filter((args) => JSON.stringify(args).includes('resolve_paid')),
      ),
    ).toEqual([
      {
        command: {
          kind: 'batch_resolve_paid',
          batch: batch.id,
          revision: batch.revision,
          member: 'member-0',
          job: 'a'.repeat(32),
          target: retry ? 'draft_cover' : 'task_text',
          key: 'previous-key',
          retry,
        },
      },
    ]);
  });
}

test('步骤4 已结束成员归档后仍只读且退出原批次重试列表', async ({ page }) => {
  await setupOwnedTask(page, 'ended');
  await page.evaluate(() => {
    const job = window.__publisherTest!.snapshot.jobs[0];
    job.upload_locked = false;
    job.youtube_id = '';
  });
  await page.getByRole('button', { name: '详情', exact: true }).click();
  await page.getByRole('button', { name: '归档任务', exact: true }).click();
  await expect(page.getByRole('button', { name: '归档任务', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '去资源库自动批次处理' }).click();
  await expect(page.getByRole('dialog', { name: '本批处理进度' })).toBeVisible();
  await expect(page.getByRole('button', { name: '重试 确认资源1', exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => window.__publisherTest!.snapshot.jobs[0].archived)).toBe(true);
});

test('步骤4 工作区已有新批次时按 job 查询历史批次，保留归属和状态', async ({ page }) => {
  await setupOwnedTask(page, 'ended');
  await page.evaluate(() => {
    const state = window.__publisherTest!;
    const automation = state.snapshot.automation!;
    const original = structuredClone(automation.batch!);
    original.message = '历史批次已结束';
    delete state.snapshot.jobs[0].automation_member;
    state.snapshot.jobs[0].batch_owned = true;
    automation.batch = {
      ...original,
      id: 'different',
      state: 'paused',
      members: [],
      message: '当前新批次',
    };
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__'),
      invoke = Reflect.get(bridge, 'invoke');
    Reflect.set(bridge, 'invoke', async (name: string, args: { command?: AutomationCommand }) => {
      if (name === 'publisher_automation' && args.command?.kind === 'job_batch') {
        state.calls.push({ command: name, args });
        return { automation: { ...automation, batch: original }, job_id: null };
      }
      return Reflect.apply(invoke, bridge, [name, args]);
    });
  });
  await expect(page.getByRole('button', { name: '编辑', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '详情', exact: true }).click();
  await expect(page.getByRole('button', { name: '删除任务', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '去资源库自动批次处理' }).click();
  const dialog = page.getByRole('dialog', { name: '本批处理进度' });
  await expect(dialog).toContainText('历史批次已结束');
  await expect(dialog).not.toContainText('当前新批次');
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.some(
        (c) =>
          c.command === 'publisher_automation' &&
          Reflect.get(Object(c.args), 'command')?.kind === 'job_batch',
      ),
    ),
  ).toBe(true);
});

test('YouTube 片源卡直接创建并入队一次，原滚动位置保持且可直达任务', async ({ page }) => {
  await install(page, false, undefined, false, false, true, 3, true);
  const card = page.locator('.resource-card').filter({ hasText: '山野影像 · 合成资源' });
  const start = card.getByRole('button', { name: '一键发布：山野影像 · 合成资源' });
  await start.scrollIntoViewIfNeeded();
  const scrollTop = () => page.getByRole('main').evaluate((main) => main.scrollTop);
  const before = await scrollTop();
  await expect(start).toHaveCSS('height', '28px');
  await start.click();
  const task = card.getByRole('button', { name: '查看任务：山野影像 · 合成资源' });
  await expect(task).toBeEnabled();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(await scrollTop()).toBe(before);
  const writes = await page.evaluate(() =>
    window.__publisherTest!.calls.filter(
      ({ command, args }) =>
        command === 'publish_manual_tasks' ||
        (command === 'publisher_automation' &&
          Reflect.get(Object(args?.command), 'kind') === 'direct_publish'),
    ),
  );
  expect(writes).toEqual([
    expect.objectContaining({
      command: 'publisher_automation',
      args: {
        command: expect.objectContaining({
          kind: 'direct_publish',
          resource: 'AAAAAAAAAAA',
          account: 'one',
          channel: 'UC-one',
          scope: 'automation-scope',
          theater: 'zh',
        }),
      },
    }),
  ]);
  await task.click();
  await expect(page.locator('.job-editor h1')).toBeVisible();
});

for (const config of ['unbound', 'theater'] as const) {
  test(`YouTube 卡片直发在缺少${config === 'unbound' ? '绑定频道' : '剧场'}时给出对应入口`, async ({
    page,
  }) => {
    await install(
      page,
      false,
      undefined,
      false,
      false,
      true,
      3,
      true,
      config === 'unbound' ? 'unbound' : 'unset-theater',
    );
    if (config === 'theater')
      await expect(page.getByText('中文剧场预览 · 请到发布频道设置内容剧场')).toBeVisible();
    const card = page.locator('.resource-card').first();
    await card.getByRole('button', { name: /^一键发布：/ }).click();
    await expect(card.getByRole('alert')).toContainText(
      config === 'unbound' ? '请先绑定 YouTube 频道' : '设置内容剧场',
    );
    await card.getByRole('button', { name: config === 'unbound' ? '去绑定' : '去设置' }).click();
    await expect(page.getByRole('heading', { name: '发布频道', exact: true })).toBeVisible();
    expect(
      await page.evaluate(() =>
        window.__publisherTest!.calls.filter(
          ({ command, args }) =>
            command === 'publish_manual_tasks' ||
            (command === 'publisher_automation' &&
              Reflect.get(Object(args?.command), 'kind') === 'direct_publish'),
        ),
      ),
    ).toEqual([]);
  });
}

test('已有手动草稿入队失败后从详情继续，复用原任务且不重新建单', async ({ page }) => {
  await install(page, false, undefined, false, false, true, 3, true);
  await page.evaluate(async () => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = bridge.invoke;
    await Reflect.apply(invoke, bridge, [
      'publisher_automation',
      {
        command: {
          kind: 'manual',
          resource: 'AAAAAAAAAAA',
          channel: 'UC-one',
          account: 'one',
          scope: 'automation-scope',
          theater: 'zh',
          request: crypto.randomUUID(),
        },
      },
    ]);
    const job = window.__publisherTest!.snapshot.jobs.find((j) => j.id === 'manual-resource')!;
    Object.assign(job, {
      state: 'draft',
      video_path: '',
      video_available: false,
      cover_available: false,
      material_mode: 'ai_regenerate',
      title: '',
      description: '',
    });
    let reject = true;
    bridge.invoke = (command: string, args: object) => {
      if (command === 'publish_manual_tasks' && reject) {
        window.__publisherTest!.calls.push({ command, args });
        reject = false;
        return Promise.reject({ code: 'operation_failed', message: '合成入队暂不可用，请重试。' });
      }
      return Reflect.apply(invoke, bridge, [command, args]);
    };
    window.dispatchEvent(new Event('focus'));
  });
  const card = page.locator('.resource-card').first();
  await expect(card.getByRole('button', { name: /^查看任务：/ })).toBeEnabled();
  await card.getByRole('button', { name: /^查看详情：/ }).click();
  const detail = page.getByRole('dialog', { name: '资源详情' });
  const submit = detail.getByRole('button', { name: '一键处理并发布', exact: true });
  await submit.click();
  await expect(detail.getByRole('alert')).toContainText('合成入队暂不可用');
  await submit.click();
  await expect(detail).toContainText('已加入全自动发布队列');
  const calls = await page.evaluate(() => window.__publisherTest!.calls);
  expect(calls.filter(({ command }) => command === 'publisher_automation')).toHaveLength(1);
  expect(
    calls.filter(({ command }) => command === 'publish_manual_tasks').map(({ args }) => args),
  ).toEqual(Array(2).fill({ sessionScope: 'automation-scope', ids: ['manual-resource'] }));
});

async function openYouTubePreview(page: Page, theater: 'zh' | 'en', shortfall = false) {
  await install(page, true, undefined, false, false, true, 3, true);
  const preview = structuredClone(batch);
  const target = {
    ...channel,
    channel_name: theater === 'zh' ? '海港短剧' : 'Harbor Drama',
    theater,
    audience: 'kids' as const,
    visibility: 'unlisted' as const,
  };
  preview.theater = theater;
  if (shortfall) {
    preview.requested = 5;
    preview.warnings = [
      '片源预检通过 2 条，跳过 6 条（人机验证 4 条，拒绝访问 2 条，其他不可用 0 条）。',
    ];
  } else {
    preview.warnings = ['1 条候选缺少可用海报，已跳过'];
  }
  preview.selection_config = {
    channels: [target],
    selection_defaults: {
      hot_percent: 65,
      min_duration_seconds: 2460,
      max_duration_seconds: 10800,
    },
  };
  preview.pipeline = {
    version: 3,
    settings_fingerprint: 'synthetic-settings',
    replacements: [],
    attempts: [],
    retries: {},
    retry_not_before: {},
    check_seconds: {},
  };
  for (const member of preview.members) {
    member.target = target;
    member.publication = publicationDraftSchema.parse({
      id: member.id,
      revision: 1,
      fingerprint: 'frozen-publication',
      profile_revision: 1,
      profile: {
        ...publicationFixture.profile,
        resource_mode: 'channel_rules',
        material_mode: 'ai_regenerate',
        title_prefix: theater === 'zh' ? '【全集搶先看】' : '[FULL EPISODE]',
        cover_badge_policy: theater === 'zh' ? 'ONGOING_ZH' : 'NONE',
      },
      input: { ...publicationFixture.input, theater },
      state: 'pending',
      content: publicationFixture.content,
      message: '',
    });
  }
  await page.evaluate((preview) => {
    const state = window.__publisherTest!.snapshot;
    state.automation!.batch = preview;
    state.automation!.daily[0].external = 2;
    state.settings!.channel_theater = { channel_id: 'UC-one', theater: preview.theater };
  }, preview);
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await page.getByRole('button', { name: '自动批次准备 (2)', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '确认自动处理与发布设置', exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

test('YouTube 工作台跳转自动展开冻结预览，一键运行与继续均无倒计时', async ({ page }) => {
  const preview = await openYouTubePreview(page, 'zh');
  const policy = preview.getByRole('region', { name: '本批冻结频道策略' });
  await expect(policy).toContainText('海港短剧');
  await expect(policy).toContainText('中文剧场（繁體）');
  await expect(policy).toContainText('【全集搶先看】');
  await expect(policy).toContainText('全集連載');
  await expect(policy).toContainText('热度 65% / 新片 35% · 41～180分钟');
  await expect(policy).toContainText('不公开列出');
  await expect(policy).toContainText('为儿童制作');
  await expect(preview.getByText('确认资源1', { exact: true })).toBeVisible();
  await expect(preview.getByText('日均播放增量参考', { exact: false }).first()).toBeVisible();
  await expect(preview.getByText('选片说明（1）')).toBeVisible();
  await expect(preview.getByRole('spinbutton', { name: /今日额外上传数量/ })).toHaveCount(0);
  await expect(preview.getByRole('checkbox')).toHaveCount(0);
  await expect(preview.getByText(/标签规则|10秒倒计时|使用各自已保存/)).toHaveCount(0);
  const start = preview.getByRole('button', { name: '立即开始自动处理', exact: true });
  await expect(start).toBeEnabled();
  await start.click();
  const calls = () =>
    page.evaluate(() =>
      window
        .__publisherTest!.calls.filter((entry) => entry.command === 'publisher_automation')
        .map((entry) => Reflect.get(Object(entry.args), 'command')),
    );
  const batchState = () =>
    page.evaluate(() => ({
      state: window.__publisherTest!.snapshot.automation!.batch!.state,
      seconds: window.__publisherTest!.snapshot.automation!.seconds_left,
    }));
  await expect.poll(batchState).toEqual({ state: 'running', seconds: 0 });
  await expect(page.getByLabel('本批冻结规则').locator('.selection-mix')).toHaveText(
    '热度 65% / 新片 35% · 41～180分钟',
  );
  expect((await calls()).at(-1)).toMatchObject({
    kind: 'confirm',
    id: 'batch-one',
    revision: 1,
    digest: 'frozen-digest',
    rights: true,
    reviewed: true,
    baselines: [{ channel_id: 'UC-one', count: 2, acknowledge_unknown: true }],
  });
  await expect(page.getByRole('dialog', { name: '即将开始自动处理' })).toHaveCount(0);
  const progress = page.getByRole('dialog', { name: '本批处理进度' });
  if (await progress.isVisible()) await page.keyboard.press('Escape');
  await page
    .getByRole('button', { name: /暂停当前批次|暂停当前任务|暂停本批|暂停自动处理/ })
    .click();
  await expect.poll(batchState).toEqual({ state: 'paused', seconds: 0 });
  await page.getByRole('button', { name: '继续原批次', exact: true }).click();
  await expect.poll(batchState).toEqual({ state: 'running', seconds: 0 });
  await expect(page.getByRole('dialog', { name: '即将开始自动处理' })).toHaveCount(0);
});

for (const { name, scheme } of [
  { name: 'soft', scheme: 'light' },
  { name: 'warm-stone', scheme: 'light' },
  { name: 'obsidian', scheme: 'dark' },
] as const) {
  for (const { width, height, scale } of [
    { width: 2560, height: 1392, scale: 1 },
    { width: 1280, height: 900, scale: 2 },
    { width: 760, height: 560, scale: 2 },
  ]) {
    for (const theater of ['zh', 'en'] as const) {
      test.describe('批次预览像素 ' + name + ' ' + width + ' ' + theater, () => {
        test.use({
          viewport: { width, height },
          deviceScaleFactor: scale,
          colorScheme: scheme,
          reducedMotion: 'reduce',
        });
        test('冻结策略与一键启动页脚', async ({ page }, info) => {
          const modal = await openYouTubePreview(page, theater);
          if (name === 'warm-stone') {
            // Preview the requested alternate neutral palette without changing saved appearance.
            await page.addStyleTag({
              content:
                ':root { --surface: #fffefa; --border: #e8e3db; --muted: #685e54; --surface-muted: #f6f2eb; --subtle: #f3eee6; }',
            });
          }
          await page.evaluate(() => document.fonts.ready);
          const policy = modal.getByRole('region', { name: '本批冻结频道策略' });
          await expect(policy).toContainText(theater === 'zh' ? '中文剧场（繁體）' : '英文剧场');
          await expect(policy).toContainText(
            theater === 'zh' ? '【全集搶先看】' : '[FULL EPISODE]',
          );
          await expect(policy).toContainText(theater === 'zh' ? '全集連載' : '不加角标');
          await expect(policy).toHaveCSS('border-top-width', '1px');
          await expect(policy).toHaveCSS('box-shadow', 'none');
          await expect(modal.getByRole('checkbox')).toHaveCount(0);
          await expect(modal.getByRole('spinbutton', { name: /今日额外上传数量/ })).toHaveCount(0);
          const start = modal.getByRole('button', { name: '立即开始自动处理', exact: true });
          await expect(start).toBeEnabled();
          await expect(start).toBeInViewport({ ratio: 1 });
          expect(await modal.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
          expect(await page.evaluate(() => devicePixelRatio)).toBe(scale);
          await page.screenshot({
            path: info.outputPath(
              ['batch-preview', name, theater, width + 'x' + height + '@' + scale + 'x.png'].join(
                '-',
              ),
            ),
          });
        });
      });
    }
  }
}

test('YouTube 已删除手动任务的片源可再次一键建单，使用新的请求和任务', async ({ page }) => {
  await install(page, false, undefined, false, false, true, 3, true);
  await page.evaluate(() => {
    const mock = window.__publisherTest!;
    mock.snapshot.workspace_features.push('local_workspace_v1');
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = bridge.invoke;
    let created = 0;
    bridge.invoke = async (
      command: string,
      args: { ids?: string[]; command?: { kind: string } },
    ) => {
      if (command === 'deletion_preview') {
        return {
          ids: args.ids,
          names: ['山野影像 · 合成资源'],
          files: [],
          token: 'synthetic-restart',
        };
      }
      if (command === 'delete_jobs') {
        mock.snapshot.jobs = mock.snapshot.jobs.filter((job) => !args.ids?.includes(job.id));
        // Simulate a usage read that has not yet caught up with deletion.
        return { deleted: 1, records: [] };
      }
      if (command === 'deleted_jobs') return [];
      const value = await Reflect.apply(invoke, bridge, [command, args]);
      if (command === 'publisher_automation' && args.command?.kind === 'direct_publish') {
        const job = mock.snapshot.jobs.find(({ id }) => id === 'manual-resource')!;
        const id = (++created === 1 ? 'a' : 'b').repeat(32);
        const usage = mock.snapshot.automation!.usage.find(({ job_id }) => job_id === job.id)!;
        job.id = id;
        usage.job_id = id;
        mock.snapshot.automation!.usage = [usage];
        return { ...value, job_id: id };
      }
      return value;
    };
  });
  const card = page.locator('.resource-card').first();
  const start = card.getByRole('button', { name: /^一键发布：/ });
  await start.click();
  await expect(card.getByRole('button', { name: /^查看任务：/ })).toBeEnabled();
  await page.evaluate(() => {
    const job = window.__publisherTest!.snapshot.jobs[0];
    job.state = 'paused';
    job.action = null;
    job.message = '已暂停';
  });
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await expect(page.getByText('已暂停', { exact: true }).first()).toBeVisible();
  await page.locator('.task-row-more').click();
  await page.getByRole('menuitem', { name: '删除任务', exact: true }).click();
  await page
    .getByRole('dialog', { name: '删除所选任务？' })
    .getByRole('button', { name: '删除任务', exact: true })
    .click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.getByRole('button', { name: '资源库', exact: true }).click();
  await expect(start).toBeEnabled();
  await start.click();
  await expect(card.getByRole('button', { name: /^查看任务：/ })).toBeEnabled();
  const writes = await page.evaluate(() => window.__publisherTest!.calls);
  const creation = writes.filter(
    ({ command, args }) =>
      command === 'publisher_automation' &&
      Reflect.get(Object(args?.command), 'kind') === 'direct_publish',
  );
  expect(creation).toHaveLength(2);
  expect(creation[0].args?.command).not.toEqual(creation[1].args?.command);
  expect(
    writes.filter(({ command }) => command === 'publish_manual_tasks').map(({ args }) => args?.ids),
  ).toEqual([]);
  expect(
    await page.evaluate(() => window.__publisherTest!.snapshot.jobs.map((j) => [j.id, j.state])),
  ).toEqual([['b'.repeat(32), 'queued']]);
});

test('首单后台运行时片源直发第二单，建单待回期间立即切页也提交原会话入队', async ({ page }) => {
  await install(page, false, undefined, false, false, true, 3, true);
  await page.evaluate(
    (first) => {
      const mock = window.__publisherTest!;
      mock.snapshot.jobs = [{ ...first, state: 'running', stage: 'download' }];
      mock.snapshot.active = first.id;
      mock.snapshot.background_work.tasks = true;
      const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
      const invoke = bridge.invoke;
      bridge.invoke = async (name: string, args: { command?: AutomationCommand }) => {
        if (name === 'publisher_automation' && args.command?.kind === 'direct_publish') {
          await new Promise<void>((resolve) =>
            Reflect.set(window, '__finishSecondCreation', resolve),
          );
        }
        return Reflect.apply(invoke, bridge, [name, args]);
      };
    },
    previewJob('first-job', '第一条正在后台处理'),
  );
  await page
    .locator('.resource-card')
    .first()
    .getByRole('button', { name: /^一键发布：/ })
    .click();
  await expect
    .poll(() => page.evaluate(() => typeof Reflect.get(window, '__finishSecondCreation')))
    .toBe('function');
  await page.getByRole('button', { name: '任务工作台', exact: true }).click();
  await page.evaluate(() => Reflect.get(window, '__finishSecondCreation')());
  await expect
    .poll(() =>
      page.evaluate(() =>
        window.__publisherTest!.snapshot.jobs.map(({ id, state }) => [id, state]),
      ),
    )
    .toEqual([
      ['first-job', 'running'],
      ['manual-resource', 'queued'],
    ]);
  expect(
    await page.evaluate(() =>
      window.__publisherTest!.calls.filter((call) => call.command === 'publish_manual_tasks'),
    ),
  ).toEqual([]);
  expect(
    await page.evaluate(() =>
      window
        .__publisherTest!.calls.filter((c) => c.command === 'publisher_automation')
        .map((c) => c.args),
    ),
  ).toMatchObject([
    { command: { kind: 'direct_publish', scope: 'automation-scope', resource: 'AAAAAAAAAAA' } },
  ]);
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
    test.describe('批次进度像素 ' + theme.name + ' ' + width, () => {
      test.use({
        viewport: { width, height },
        deviceScaleFactor: scale,
        colorScheme: theme.scheme,
        reducedMotion: 'reduce',
      });
      test('无未决回执时隐藏核对入口，通过当前修订继续并暂停', async ({ page }, info) => {
        await page.addInitScript(
          (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
          theme.rail,
        );
        // Select the workspace before mounting so a polling tick cannot remount the open dialog.
        await setupOwnedTask(page, 'paused', true);
        await page.getByRole('button', { name: '查看原批次', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: '本批处理进度' });
        const resume = dialog.getByRole('button', { name: '继续原批次', exact: true });
        await expect(resume).toBeEnabled();
        await expect(resume).toBeInViewport({ ratio: 1 });
        await expect(dialog.getByRole('button', { name: '核对付费请求', exact: true })).toHaveCount(
          0,
        );
        expect(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
        await page.evaluate(() => document.fonts.ready);
        expect(await page.evaluate(() => devicePixelRatio)).toBe(scale);
        await page.screenshot({
          path: info.outputPath(`batch-progress-${theme.name}-${width}x${height}@${scale}x.png`),
        });
        await resume.click();
        await dialog.getByRole('button', { name: '暂停本批', exact: true }).click();
        await expect(resume).toBeEnabled();
        const actions = await page.evaluate(() =>
          window
            .__publisherTest!.calls.filter(
              ({ command, args }) =>
                command === 'publisher_automation' &&
                Reflect.get(Object(args?.command), 'kind') === 'control',
            )
            .map(({ args }) => args?.command),
        );
        expect(actions).toEqual([
          { kind: 'control', action: 'resume', id: batch.id, revision: batch.revision },
          { kind: 'control', action: 'pause', id: batch.id, revision: batch.revision + 1 },
        ]);
      });
    });
  }
}

test('直发事务提交失败无半成品和占位，重试只入队一次', async ({ page }) => {
  await install(page, false, undefined, false, false, true, 3, true);
  await page.evaluate(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = bridge.invoke;
    let reject = true;
    bridge.invoke = (name: string, args: { command?: { kind: string } }) => {
      if (reject && (name === 'publish_manual_tasks' || args?.command?.kind === 'direct_publish')) {
        reject = false;
        throw { code: 'operation_failed', message: '合成事务提交失败' };
      }
      return Reflect.apply(invoke, bridge, [name, args]);
    };
  });
  const card = page.locator('.resource-card').first();
  const start = card.getByRole('button', { name: /^一键发布：/ });
  await start.click();
  await expect(card.getByRole('alert')).toContainText('合成事务提交失败');
  const saved = () =>
    page.evaluate(() => {
      const s = window.__publisherTest!.snapshot;
      return [
        s.jobs.filter((j) => j.id === 'manual-resource').map((j) => j.state),
        s.automation?.usage.filter((u) => u.job_id === 'manual-resource').length,
      ];
    });
  expect(await saved()).toEqual([[], 0]);
  await start.click();
  await expect(card.getByRole('button', { name: /^查看任务：/ })).toBeEnabled();
  expect(await saved()).toEqual([['queued'], 1]);
});

test.describe('断网恢复', () => {
  test.use({ deviceScaleFactor: 2 });
  for (const theme of ['soft', 'contrast', 'dark'] as const) {
    test('派发前断网可见等待数量、下次检查和暂停入口 ' + theme, async ({ page }, info) => {
      await page.emulateMedia({
        colorScheme: theme === 'dark' ? 'dark' : 'light',
        reducedMotion: 'reduce',
      });
      await page.addInitScript(
        (rail) => localStorage.setItem('vb-desktop-rail-tone', rail),
        theme === 'contrast' ? 'contrast' : 'soft',
      );
      await install(page, true, undefined, false, false, true, 3, true);
      await page.evaluate((template) => {
        const state = window.__publisherTest!.snapshot;
        const auto = state.automation!;
        auto.batch = structuredClone(template);
        auto.batch.state = 'running';
        auto.recovery_wait = { stage: 'channel', seconds_left: 30, affected: 2 };
        state.background_work.tasks = true;
        window.dispatchEvent(new Event('focus'));
      }, batch);
      const wait = page.getByText('频道连接中断 · 2 项等待中 · 约 30 秒后自动重试，可暂停任务');
      await expect(wait.first()).toBeVisible();
      await page.getByRole('button', { name: '任务工作台', exact: true }).click();
      await expect(wait.first()).toBeVisible();
      await expect(page.getByText('队列空闲待命')).toHaveCount(0);
      await expect(
        page.getByRole('button', { name: '暂停任务', exact: true }).first(),
      ).toBeEnabled();
      for (const width of [1280, 760]) {
        await page.setViewportSize({ width, height: width === 760 ? 560 : 900 });
        await expect(wait.first()).toBeInViewport();
        await page.screenshot({ path: info.outputPath('wait-' + theme + '-' + width + '.png') });
      }
      await page.evaluate(() => {
        const state = window.__publisherTest!.snapshot;
        delete state.automation!.recovery_wait;
        state.automation!.batch!.state = 'paused';
        state.background_work.tasks = false;
        window.dispatchEvent(new Event('focus'));
      });
      await expect(wait).toHaveCount(0);
    });
  }
});

test.describe('新批次连续受阻保护', () => {
  test.use({ deviceScaleFactor: 2 });
  for (const tone of ['soft', 'contrast', 'dark']) {
    for (const width of [780, 1440]) {
      test(`连续受阻保留原片并可确认改选 ${tone} ${width}`, async ({ page }, info) => {
        await page.setViewportSize({ width, height: width === 780 ? 600 : 900 });
        await page.emulateMedia({
          colorScheme: tone === 'dark' ? 'dark' : 'light',
          reducedMotion: 'reduce',
        });
        await page.addInitScript(
          (tone) =>
            localStorage.setItem('vb-desktop-rail-tone', tone === 'contrast' ? 'contrast' : 'soft'),
          tone,
        );
        await install(page, true, undefined, false, false, false, 3, true);
        const value = automaticBatch();
        if (!value.pipeline) throw Error('pipeline');
        value.pipeline.version = 3;
        value.state = 'running';
        value.message = '已跳过 1 条受限片源，正在补选。';
        value.pipeline.attempts.push({
          slot: value.members[0].id,
          resource: 'first',
          job: 'first',
          code: 'source_metadata_bot_challenge',
          message: '来源访问受限，已自动补选。',
        });
        const job = previewJob('recheck', '原片');
        job.state = 'error';
        job.error_code = 'source_metadata_bot_challenge';
        job.message = '读取原视频资料时来源网站要求人机验证。';
        const release = tone === 'dark';
        const alternative = release ? '留空本名额' : '换一部';
        const setBatch = async (paused: boolean) =>
          page.evaluate(
            ({ value, job, paused, release }) => {
              const snapshot = window.__publisherTest?.snapshot;
              if (!snapshot?.automation) throw Error('automation');
              snapshot.jobs = paused ? [job] : [];
              snapshot.automation.batch = value;
              if (paused)
                snapshot.automation.source_skip = {
                  job: job.id,
                  mode: release ? 'release' : 'replace',
                };
              snapshot.automation.source_access = {
                streak: paused ? 3 : 1,
                pinned: paused ? job.id : null,
                replacements: paused ? 2 : 1,
              };
            },
            { value, job, paused, release },
          );
        await setBatch(false);
        const region = page.getByRole('region', { name: '资源自动处理' });
        await expect(region).toContainText('自动补选 1 次');
        await expect(page.getByRole('dialog')).toHaveCount(0);
        value.state = 'paused';
        value.message = '连续 3 条片源访问受限，已暂停。当前片源和已完成任务已保留。';
        value.pipeline.attempts.push({
          ...value.pipeline.attempts[0],
          resource: 'second',
          job: 'second',
        });
        value.members[0] = {
          ...value.members[0],
          state: 'attention',
          job_id: job.id,
          message: job.message,
        };
        await setBatch(true);
        const dialog = page.getByRole('dialog', { name: '连续 3 条片源访问受限' });
        await expect(dialog).toBeVisible();
        await expect(dialog.getByRole('button', { name: alternative, exact: true })).toBeVisible();
        await expect(dialog.getByRole('button', { name: '结束本批' })).toBeVisible();
        await expect(dialog).toContainText('自动补选 2 次');
        const diagnostic = dialog.getByRole('button', { name: '网络诊断', exact: true });
        await diagnostic.click();
        const checks = page.getByRole('dialog', { name: '片源网络诊断' });
        await expect(checks).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(checks).toHaveCount(0);
        await expect(dialog).toBeVisible();
        await expect(diagnostic).toBeFocused();
        const panel = dialog.locator('.dialog-content');
        expect(await panel.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(
          1,
        );
        await page.screenshot({ path: info.outputPath(`recovery-${tone}-${width}@2x.png`) });
        await dialog.getByRole('button', { name: alternative, exact: true }).click();
        const choice = page.getByRole('dialog', {
          name: release ? '确认留空本名额' : '确认更换片源',
        });
        await expect(choice).toContainText(release ? '本名额留空' : '仍暂停');
        await choice.getByRole('button', { name: '返回', exact: true }).click();
        await dialog.getByRole('button', { name: '结束本批' }).click();
        await page.getByRole('button', { name: '返回', exact: true }).click();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        const calls = () =>
          page.evaluate(() =>
            window.__publisherTest?.calls
              .filter((c) => c.command === 'publisher_automation')
              .map((c) => c.args?.command),
          );
        expect(await calls()).toEqual([]);
        await expect(region).toContainText('自动补选 2 次');
        await expect(region).toContainText('已过滤 2 条');
        await region.getByRole('button', { name: '验证来源访问', exact: true }).click();
        if (width === 780) {
          await dialog.getByRole('button', { name: alternative, exact: true }).click();
          await choice.getByRole('button', { name: release ? '跳过并留空' : '确认换片' }).click();
          expect(await calls()).toEqual([
            {
              kind: 'defer_source',
              scope: expect.any(String),
              id: value.id,
              revision: value.revision,
              job: job.id,
              release,
            },
          ]);
          return;
        }
        await dialog.getByRole('button', { name: '重新检测并继续' }).click();
        expect(await calls()).toEqual([
          { kind: 'control', id: value.id, revision: value.revision, action: 'resume' },
        ]);
      });
    }
  }
});

test.describe('确认清单前的来源预检', () => {
  test.use({ deviceScaleFactor: 2 });
  for (const theme of ['light', 'dark', 'contrast'] as const) {
    test('筛选显示人机验证与补选数量 ' + theme, async ({ page }, info) => {
      await page.emulateMedia({
        colorScheme: theme === 'dark' ? 'dark' : 'light',
        reducedMotion: 'reduce',
      });
      await page.addInitScript(
        (tone) => localStorage.setItem('vb-desktop-rail-tone', tone),
        theme === 'contrast' ? 'contrast' : 'soft',
      );
      await install(page, true, undefined, false, true, true, 3, true);
      await page.getByRole('button', { name: '自动处理', exact: true }).click();
      await page.evaluate(() => {
        Reflect.set(window, '__delayAutomationPrepare', true);
        Reflect.set(window, '__preparationProgress', {
          stage: 'catalog',
          processed: 0,
          total: null,
          catalog_pages: 4,
          catalog_count: 34,
          channel: null,
          resource: null,
        });
      });
      await page.getByRole('button', { name: '准备本批清单', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: '准备本批资源' });
      await expect(dialog).toContainText('人机验证');
      await page.evaluate(() =>
        Reflect.set(window, '__preparationProgress', {
          stage: 'source_check',
          processed: 3,
          total: 10,
          catalog_pages: 4,
          catalog_count: 34,
          channel: '影像频道',
          resource: '第十部合成片源',
          screening: { skipped: 6, challenged: 4, denied: 2 },
        }),
      );
      await expect(dialog.getByRole('status')).toHaveText('检查片源访问');
      await expect(dialog.locator('[aria-current="step"]')).toHaveText('1筛选资源');
      await expect(dialog).toContainText('第十部合成片源');
      await expect(dialog).toContainText('已跳过 6 条');
      await expect(dialog).toContainText('预检最多 30 分钟');
      await expect(dialog).toContainText('人机验证 4 条');
      await expect(dialog).toContainText('拒绝访问 2 条');
      await expect(dialog).not.toContainText('连续 3 条受限时暂停');
      await expect(dialog).toContainText('继续补选');
      await expect(dialog.getByRole('progressbar')).toHaveAttribute('value', '3');
      await expect(dialog.getByRole('progressbar')).toHaveAttribute('max', '10');
      await page.evaluate(() =>
        Reflect.set(window, '__preparationProgress', {
          stage: 'source_check',
          processed: 4,
          total: 10,
          catalog_pages: 19,
          catalog_count: 160,
          channel: '影像频道',
          resource: '下一轮合成片源',
          screening: {
            round: 3,
            skipped: 98,
            challenged: 93,
            denied: 2,
            high_restriction: true,
            consecutive_blocked: 33,
          },
        }),
      );
      await expect(dialog).toContainText('第 3 轮');
      await expect(dialog).toContainText('已检查 102 条');
      await expect(dialog).toContainText('人机验证 93 条');
      await expect(dialog).toContainText('拒绝访问 2 条');
      await expect(dialog).toContainText('上一轮受限比例达到 90%');
      await expect(dialog).toContainText('继续补选');
      await expect(dialog).toContainText('连续受限 33 / 100 条');
      const diagnostic = dialog.getByRole('button', { name: '网络诊断', exact: true });
      await diagnostic.click();
      const checks = page.getByRole('dialog', { name: '片源网络诊断' });
      await expect(checks).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(checks).toHaveCount(0);
      await expect(dialog).toBeVisible();
      await expect(diagnostic).toBeFocused();
      await expect(dialog).toContainText('已跳过 98 条');
      await expect(dialog.getByRole('progressbar')).toHaveAttribute('value', '4');
      await page.evaluate(() =>
        Reflect.set(window, '__preparationProgress', {
          stage: 'source_check',
          processed: 4,
          total: 10,
          catalog_pages: 19,
          catalog_count: 160,
          channel: '影像频道',
          resource: '慢响应恢复检查',
          screening: {
            round: 3,
            skipped: 102,
            challenged: 93,
            denied: 2,
            timed_out: 4,
            probe_seconds: 60,
            high_restriction: true,
            consecutive_blocked: 0,
          },
        }),
      );
      await expect(dialog).toContainText('已检查 106 条');
      await expect(dialog).toContainText('人机验证 93 条');
      await expect(dialog).toContainText('超时 4 条');
      await expect(dialog).toContainText('本条最多等待 60 秒');
      await expect(dialog).not.toContainText('连续受限 33');
      await expect(dialog).toContainText('连续 2 分钟无响应');
      await expect(dialog).not.toContainText('准备进度暂未读取');
      await expect(dialog.getByRole('progressbar')).toHaveAttribute('value', '4');
      for (const width of [2560, 1440, 1280, 780, 760]) {
        const height = width === 760 ? 560 : width === 780 ? 600 : width === 2560 ? 1392 : 900;
        await page.setViewportSize({ width, height });
        await expect(dialog.getByRole('button', { name: '取消准备' })).toBeInViewport();
        expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        await dialog.screenshot({
          path: info.outputPath('screening-' + theme + '-' + width + '@2x.png'),
        });
      }
      await page.evaluate(() =>
        Reflect.set(window, '__preparationProgress', {
          stage: 'source_check',
          processed: 5,
          total: 10,
          catalog_pages: 19,
          catalog_count: 160,
          channel: 'A'.repeat(96),
          resource: '已恢复响应',
          screening: {
            round: 3,
            skipped: 102,
            challenged: 93,
            denied: 2,
            timed_out: 4,
            probe_seconds: 15,
          },
        }),
      );
      await expect(dialog).toContainText('本条最多等待 15 秒');
      const current = dialog.locator('.automation-preparation-current');
      expect(await current.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await expect(dialog.getByRole('progressbar')).toHaveAttribute('value', '5');
      expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      await dialog.getByRole('button', { name: '取消准备' }).click();
      await expect(dialog).toHaveCount(0);
      const commands = await page.evaluate(() =>
        window.__publisherTest?.calls
          .filter((c) => c.command === 'publisher_automation')
          .map((c) => Reflect.get(c.args?.command ?? {}, 'kind')),
      );
      expect(commands?.filter((x) => x === 'cancel_preparation')).toHaveLength(1);
      expect(commands).not.toContain('confirm');
    });
  }
  test('多条受限后缺额清单可确认，保留通过项和完整跳过原因', async ({ page }) => {
    const dialog = await openYouTubePreview(page, 'zh', true);
    await expect(dialog).toContainText('1个频道 · 2条任务');
    await expect(dialog).toContainText('本轮目标5条 · 待补足3条');
    await expect(dialog).toContainText('从本批资源库备选中补选');
    await expect(dialog).not.toContainText('最多检查100条候选');
    await expect(dialog.getByText(/片源预检通过 2 条.*人机验证 4 条.*拒绝访问 2 条/)).toBeVisible();
    await expect(dialog.getByRole('button', { name: '立即开始自动处理' })).toBeEnabled();
  });
  test('候选全部受限时显示完整统计并保留重新准备入口', async ({ page }) => {
    await install(page, true, undefined, false, true, true, 3, true);
    await page.getByRole('button', { name: '自动处理', exact: true }).click();
    await page.evaluate(() => Reflect.set(window, '__screeningExhausted', true));
    const prepare = page.getByRole('button', { name: '准备本批清单', exact: true });
    await prepare.click();
    await expect(page.getByRole('region', { name: '资源自动处理' })).toContainText(
      '人机验证 6 条，拒绝访问 2 条',
    );
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '网络诊断' })).toBeEnabled();
    await expect(prepare).toBeEnabled();
    await page.evaluate(() => Reflect.set(window, '__screeningExhausted', false));
    await prepare.click();
    await expect(page.getByRole('dialog', { name: '确认本批资源与发布设置' })).toBeVisible();
  });
});

test.describe('资源库按需整页检测', () => {
  const calls = (page: Page) =>
    page.evaluate(() =>
      window.__publisherTest!.calls.filter((c) => c.command === 'publisher_catalog_probe'),
    );
  const load = (page: Page) =>
    install(page, false, 'source_with_channel', false, false, false, false, true, 'bound', true);
  const ids = (start: number) =>
    Array.from({ length: 20 }, (_, i) => 'A' + String(start + i).padStart(10, '0'));
  test('浏览翻页和刷新不主动检查片源', async ({ page }) => {
    await page.addInitScript(() => Reflect.set(window, '__catalogPages', true));
    await load(page);
    await expect(page.locator('.resource-card')).toHaveCount(20);
    await page.getByRole('button', { name: '下一页资源', exact: true }).click();
    await expect(page.getByRole('button', { name: '上一页资源', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: '刷新资源', exact: true }).click();
    await expect(page.locator('.resource-card')).toHaveCount(20);
    await page.waitForTimeout(500);
    expect(await calls(page)).toHaveLength(0);
    await expect(page.locator('.catalog-card-probe')).toHaveCount(0);
  });
  const detect = (page: Page) =>
    page.getByRole('button', { name: '检测本页', exact: true }).click();
  test('手动检测可停止，迟到结果不能继续下一条', async ({ page }) => {
    await page.addInitScript(() => {
      Reflect.set(window, '__moreCatalogSamples', true);
      Reflect.set(window, '__catalogReport', 'pending');
    });
    await load(page);
    await detect(page);
    await expect.poll(async () => (await calls(page)).length).toBe(1);
    await page.getByRole('button', { name: '停止检测' }).click();
    await page.evaluate(() =>
      Reflect.get(window, '__resolveCatalogProbe')({ youtube: 'ok', source: 'ok' }),
    );
    await expect(page.getByRole('button', { name: '检测本页' })).toBeVisible();
    await expect(page.locator('.catalog-card-probe')).toHaveCount(0);
    expect(await calls(page)).toHaveLength(1);
  });
  test('标识复用的结果，主动刷新逐片重新检测', async ({ page }) => {
    await page.addInitScript(() => Reflect.set(window, '__moreCatalogSamples', true));
    await page.addInitScript(() =>
      Reflect.set(window, '__catalogReport', { youtube: 'ok', source: 'ok', cached: true }),
    );
    await load(page);
    await detect(page);
    const badges = page.locator('.catalog-card-probe');
    await expect(badges).toHaveText(['上次 · 资料可读', '上次 · 资料可读']);
    expect((await calls(page)).every((c) => !Reflect.get(Object(c.args), 'refresh'))).toBeTruthy();
    await page.evaluate(() =>
      Reflect.set(window, '__catalogReport', { youtube: 'ok', source: 'bot_challenge' }),
    );
    await page.getByRole('button', { name: '刷新资源', exact: true }).click();
    await detect(page);
    await expect(badges).toHaveText(['要求人机验证', '要求人机验证']);
    expect((await calls(page)).slice(2).map((c) => Reflect.get(Object(c.args), 'refresh'))).toEqual(
      [true, true],
    );
  });
  test('两页逐片发起，连续受限仍检查余项，回翻重新检测', async ({ page }, info) => {
    await page.addInitScript(() => {
      Reflect.set(window, '__catalogPages', true);
      Reflect.set(window, '__catalogReport', 'mixed');
    });
    await load(page);
    await detect(page);
    const status = page.getByRole('status', { name: '本页片源检测' });
    const badges = page.locator('.catalog-card-probe');
    const pageIds = async () => (await calls(page)).map((c) => Reflect.get(Object(c.args), 'id'));
    await expect.poll(pageIds, { timeout: 12000 }).toEqual(ids(0));
    await expect(status).toContainText('已检测 20 / 20');
    await expect(status).toContainText('资料可读 7');
    await expect(status).toContainText('人机验证 12');
    await expect(badges).toHaveText([
      ...Array(12).fill('要求人机验证'),
      '站点连接失败',
      ...Array(7).fill('资料可读'),
    ]);
    await page.screenshot({ path: info.outputPath('page-mixed.png') });
    await page.getByRole('button', { name: '下一页资源', exact: true }).click();
    await detect(page);
    await expect.poll(pageIds, { timeout: 12000 }).toEqual([...ids(0), ...ids(20)]);
    await expect(badges).toHaveText(Array(20).fill('资料可读'));
    await expect(status).not.toContainText('人机验证');
    await page.getByRole('button', { name: '上一页资源', exact: true }).click();
    await detect(page);
    await expect.poll(pageIds, { timeout: 12000 }).toEqual([...ids(0), ...ids(20), ...ids(0)]);
    expect(
      new Set((await calls(page)).map((c) => Reflect.get(Object(c.args), 'request'))).size,
    ).toBe(60);
  });
  test('翻页中止旧队列，旧响应不污染新页，站点失败不冒充人机', async ({ page }) => {
    await page.addInitScript(() => {
      Reflect.set(window, '__catalogPages', true);
      Reflect.set(window, '__catalogReport', 'pending');
    });
    await load(page);
    await detect(page);
    await expect.poll(async () => (await calls(page)).length).toBe(1);
    const request = Reflect.get(Object((await calls(page))[0].args), 'request');
    const badges = page.locator('.catalog-card-probe');
    await expect(badges.first()).toHaveText('检测中');
    await expect(badges.last()).toHaveText('待检测');
    await page.evaluate(() =>
      Reflect.set(window, '__catalogReport', { youtube: 'ok', source: 'ok' }),
    );
    await page.getByRole('button', { name: '下一页资源', exact: true }).click();
    await detect(page);
    await expect
      .poll(() =>
        page.evaluate(() =>
          window
            .__publisherTest!.calls.filter((c) => c.command === 'publisher_resource_cancel')
            .map((c) => c.args),
        ),
      )
      .toContainEqual({ request });
    await page.evaluate(() =>
      Reflect.get(window, '__resolveCatalogProbe')({ youtube: 'ok', source: 'bot_challenge' }),
    );
    await expect(badges).toHaveText(Array(20).fill('资料可读'), { timeout: 12000 });
    expect((await calls(page)).map((c) => Reflect.get(Object(c.args), 'id'))).toEqual([
      ids(0)[0],
      ...ids(20),
    ]);
  });
  test('切换榜单后即使片源相同也按新列表检测，榜单翻页检查完整一页', async ({ page }) => {
    await page.addInitScript(() => {
      Reflect.set(window, '__catalogPages', true);
      Reflect.set(window, '__catalogReport', { youtube: 'ok', source: 'ok' });
    });
    await load(page);
    await detect(page);
    const count = async () => (await calls(page)).length;
    await expect.poll(count, { timeout: 12000 }).toBe(20);
    const badges = page.locator('.catalog-card-probe');
    for (const [index, tab] of ['最新上架', '总播放榜', '近 7 天飙升'].entries()) {
      await page.getByRole('tab', { name: tab, exact: true }).click();
      await detect(page);
      await expect.poll(count, { timeout: 12000 }).toBe((index + 2) * 20);
      await expect(badges).toHaveText(Array(20).fill('资料可读'));
    }
    await page.getByRole('button', { name: /^下一页/ }).click();
    await detect(page);
    await expect.poll(count, { timeout: 12000 }).toBe(100);
    expect((await calls(page)).slice(-20).map((c) => Reflect.get(Object(c.args), 'id'))).toEqual(
      ids(20),
    );
  });
  test('明确限流暂停，未检测卡片不误报，刷新可重新检测', async ({ page }) => {
    await page.addInitScript(() => {
      Reflect.set(window, '__moreCatalogSamples', true);
      Reflect.set(window, '__catalogReport', { youtube: 'ok', source: 'rate_limited' });
    });
    await load(page);
    await detect(page);
    await expect(page.getByRole('status', { name: '本页片源检测' })).toContainText(
      '请求频率受限，已暂停',
    );
    const badges = page.locator('.catalog-card-probe');
    await expect(badges).toHaveText(['请求频率受限', '已暂停']);
    expect(await calls(page)).toHaveLength(1);
    await page.evaluate(() => Reflect.set(window, '__catalogReport', 'busyOnce'));
    await page.getByRole('button', { name: '刷新资源', exact: true }).click();
    await detect(page);
    await expect(badges).toHaveText(['资料可读', '资料可读']);
    expect((await calls(page)).map((c) => Reflect.get(Object(c.args), 'id'))).toEqual([
      ...Array(3).fill(fixture.videos.data.items[0].id),
      'BBBBBBBBBBB',
    ]);
  });
  for (const theme of ['soft', 'dark', 'contrast'] as const) {
    test('主动逐片检测，区分站点与单片 ' + theme, async ({ page }, info) => {
      await page.emulateMedia({
        colorScheme: theme === 'dark' ? 'dark' : 'light',
        reducedMotion: 'reduce',
      });
      await page.addInitScript(
        (tone) => localStorage.setItem('vb-desktop-rail-tone', tone),
        theme === 'contrast' ? 'contrast' : 'soft',
      );
      await load(page);
      await detect(page);
      const status = page.getByRole('status', { name: '本页片源检测' });
      await expect(status).toContainText('YouTube 已连通', { timeout: 5000 });
      await expect(status).toContainText('已检测 1 / 1');
      await expect(page.locator('.resource-card')).toContainText('要求人机验证');
      await expect(status).toContainText('未测试下载');
      expect(await calls(page)).toEqual([
        {
          command: 'publisher_catalog_probe',
          args: {
            scope: 'automation-scope',
            theater: 'zh',
            request: expect.stringMatching(/^[\da-f-]{36}$/),
            id: fixture.videos.data.items[0].id,
          },
        },
      ]);
      for (const [width, height] of [
        [760, 560],
        [1280, 900],
        [2560, 1392],
      ]) {
        await page.setViewportSize({ width, height });
        await expect(status).toBeInViewport();
        const header = page.locator('.resource-library > .page-header');
        expect(await header.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
        expect(
          await page
            .locator('.resource-cover')
            .first()
            .evaluate((cover) => {
              const badge = cover.querySelector('.catalog-card-probe');
              const duration = cover.querySelector('.resource-duration');
              return (
                badge &&
                duration &&
                badge.scrollWidth <= badge.clientWidth &&
                badge.getBoundingClientRect().right < duration.getBoundingClientRect().left
              );
            }),
        ).toBe(true);
        await page.screenshot({ path: info.outputPath('probe-' + theme + '-' + width + '.png') });
      }
      await page.evaluate(() => {
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('focus'));
      });
      await expect(page.locator('.resource-card')).toContainText('要求人机验证');
      expect(await calls(page)).toHaveLength(1);
      const commands = await page.evaluate(() =>
        window.__publisherTest!.calls.map((c) => c.command),
      );
      expect(commands).not.toContain('publisher_source_network');
      expect(commands).not.toContain('publisher_automation');
      expect(await page.evaluate(() => window.__publisherTest!.snapshot.jobs)).toHaveLength(0);
    });
  }
  test('刷新后手动更新结果，站点失败、超时和异常回包不计入人机验证', async ({ page }) => {
    await load(page);
    await detect(page);
    const status = page.getByRole('status', { name: '本页片源检测' });
    await expect(page.locator('.resource-card')).toContainText('要求人机验证', { timeout: 5000 });
    for (const [report, text] of [
      [{ youtube: 'connection', source: null }, '站点连接失败'],
      [{ youtube: 'ok', source: 'connection_timeout' }, '连接超时'],
      [{ youtube: 'ok', source: 'content_blocked' }, '版权受限'],
      [{ youtube: 'ok', source: 'ok' }, '资料可读'],
      [{ youtube: 'timeout', source: 'bot_challenge' }, '检测未完成'],
    ] as const) {
      await page.evaluate((value) => Reflect.set(window, '__catalogReport', value), report);
      await page.getByRole('button', { name: '刷新资源', exact: true }).click();
      await detect(page);
      await expect(page.locator('.resource-card')).toContainText(text);
      await expect(status).not.toContainText('人机验证');
      await expect(status).not.toContainText('可以下载');
    }
    expect(await calls(page)).toHaveLength(6);
  });
  test('服务端下架只移除目标，继续检测剩余卡片，授权失效撤显整页', async ({ page }) => {
    await page.addInitScript(() => {
      Reflect.set(window, '__moreCatalogSamples', true);
      Reflect.set(window, '__catalogReport', 'removed');
    });
    await load(page);
    await detect(page);
    await expect(page.getByText('该资源已不可见', { exact: false })).toBeVisible();
    await expect(page.locator('.resource-card')).toHaveCount(1);
    await expect(page.locator('.resource-card')).toContainText('第二条合成剧');
    await expect(page.locator('.resource-card')).toContainText('资料可读');
    await page.evaluate(() => Reflect.set(window, '__catalogReport', 'denied'));
    await page.getByRole('button', { name: '刷新资源', exact: true }).click();
    await detect(page);
    await expect(page.getByText('当前账号无权读取资源库', { exact: false }).first()).toBeVisible();
    await expect(page.locator('.resource-card')).toHaveCount(0);
    expect(await calls(page)).toHaveLength(3);
  });
  test('离线时取消在途请求，恢复联网后手动检测本页全部', async ({ page }) => {
    await page.addInitScript(() => {
      Reflect.set(window, '__moreCatalogSamples', true);
      Reflect.set(window, '__catalogReport', 'pending');
    });
    await load(page);
    await detect(page);
    await expect.poll(async () => (await calls(page)).length).toBe(1);
    await page.context().setOffline(true);
    await expect(page.getByText('当前离线，暂不检测片源')).toBeVisible();
    await page.evaluate(() => {
      Reflect.get(window, '__resolveCatalogProbe')({ youtube: 'ok', source: 'bot_challenge' });
      Reflect.set(window, '__catalogReport', { youtube: 'ok', source: 'ok' });
    });
    await expect(page.getByText('当前离线，暂不检测片源')).toBeVisible();
    await page.context().setOffline(false);
    await detect(page);
    await expect(page.getByRole('status', { name: '本页片源检测' })).toContainText('资料可读 2');
    await expect(page.locator('.catalog-card-probe')).toHaveText(['资料可读', '资料可读']);
    expect(await calls(page)).toHaveLength(3);
  });
  test('切页取消原请求，迟到的人机结果不污染新页面', async ({ page }) => {
    await page.addInitScript(() => Reflect.set(window, '__catalogReport', 'pending'));
    await load(page);
    await detect(page);
    await expect.poll(async () => (await calls(page)).length, { timeout: 5000 }).toBe(1);
    const request = await page.evaluate(() =>
      Reflect.get(
        Object(
          window.__publisherTest!.calls.find((c) => c.command === 'publisher_catalog_probe')?.args,
        ),
        'request',
      ),
    );
    await page.getByRole('button', { name: '任务工作台', exact: true }).click();
    await expect
      .poll(() =>
        page.evaluate(() =>
          window
            .__publisherTest!.calls.filter((c) => c.command === 'publisher_resource_cancel')
            .map((c) => c.args),
        ),
      )
      .toContainEqual({ request });
    await page.evaluate(() =>
      Reflect.set(window, '__catalogReport', { youtube: 'ok', source: 'ok' }),
    );
    await page.getByRole('button', { name: '资源库', exact: true }).click();
    await detect(page);
    const status = page.getByRole('status', { name: '本页片源检测' });
    await expect(status).toContainText('资料可读 1');
    await expect(page.locator('.catalog-card-probe')).toHaveText('资料可读');
    await page.evaluate(() =>
      Reflect.get(window, '__resolveCatalogProbe')({ youtube: 'ok', source: 'bot_challenge' }),
    );
    await expect(status).toContainText('资料可读 1');
    await expect(page.locator('.catalog-card-probe')).toHaveText('资料可读');
    expect(await calls(page)).toHaveLength(2);
  });
});
