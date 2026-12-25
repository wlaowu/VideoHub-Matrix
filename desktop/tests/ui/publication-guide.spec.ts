import { test, expect, type Page } from '@playwright/test';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';
import type { PublicationCommand, PublicationSettings } from '../../contracts/publication-copy';

declare global {
  interface Window {
    __copyGuide?: {
      settings: PublicationSettings;
      failSave: boolean;
      conflict: boolean;
      failRead: boolean;
      delayReads: boolean;
      releaseReads: (() => void)[];
    };
  }
}
async function open(
  page: Page,
  options: {
    configured?: boolean;
    ai?: boolean;
    ready?: boolean;
    locked?: boolean;
    failRead?: boolean;
    delayReads?: boolean;
  } = {},
) {
  await installBridge(page, true, (s) => {
    s.workspace_features.push('publication_copy_v1', 'local_workspace_v1', 'source_metadata_v1');
    s.has_api_key = true;
    if (s.settings)
      s.settings.channels = [
        { id: 'UC-test', name: '合成频道', account_id: 'test-account', account_label: '' },
      ];
    s.jobs = [
      {
        ...previewJob('guide-task', '原始视频标题'),
        source_title: '原始视频标题',
        description: options.ready ? '用户已编辑的说明' : '',
        source_mode: 'channel_rules',
        publication_required: true,
        upload_locked: options.locked ?? false,
      },
    ];
  });
  await page.goto('/');
  await page.evaluate(
    (settings) => {
      const bridge: unknown = Reflect.get(window, '__TAURI_INTERNALS__');
      if (!bridge || typeof bridge !== 'object') throw Error('bridge');
      const original: unknown = Reflect.get(bridge, 'invoke');
      if (typeof original !== 'function') throw Error('invoke');
      window.__copyGuide = {
        settings: settings.value,
        failSave: false,
        conflict: false,
        failRead: settings.failRead,
        delayReads: settings.delayReads,
        releaseReads: [],
      };
      Reflect.set(
        bridge,
        'invoke',
        async (name: string, args: { command?: PublicationCommand } = {}) => {
          if (name !== 'publisher_publication')
            return Reflect.apply(original, bridge, [name, args]);
          const harness = window.__copyGuide,
            state = window.__publisherTest,
            c = args.command;
          if (!harness || !state || !c) throw Error('harness');
          state.calls.push({ command: name, args });
          const reply = {
            settings: structuredClone(harness.settings),
            draft: null,
            job: null,
            description: null,
          };
          if (c.kind === 'read') {
            if (harness.failRead) throw { code: 'operation_failed', message: '合成读取失败' };
            if (harness.delayReads)
              await new Promise<void>((resolve) => harness.releaseReads.push(resolve));
            return reply;
          }
          if (c.kind === 'save') {
            if (harness.failSave) throw { code: 'storage', message: '合成保存失败，输入保留' };
            if (harness.conflict) {
              harness.conflict = false;
              harness.settings.profiles = [
                {
                  scope: '',
                  revision: 4,
                  profile: {
                    template: '另一窗口的说明',
                    fixed_tags: [],
                    tag_target: 15,
                    ai_title: false,
                    ai_intro: false,
                    ai_tags: false,
                  },
                },
              ];
              throw { code: 'publication_conflict', message: '配置已更新，请重新核对' };
            }
            const previous = harness.settings.profiles.find((r) => r.scope === c.scope);
            if ((previous?.revision ?? 0) !== c.revision)
              throw { code: 'publication_conflict', message: '版本冲突' };
            harness.settings.profiles = harness.settings.profiles
              .filter((r) => r.scope !== c.scope)
              .concat({ scope: c.scope, revision: c.revision + 1, profile: c.profile });
            return { ...reply, settings: structuredClone(harness.settings) };
          }
          if (c.kind === 'apply') {
            const job = state.snapshot.jobs.find((j) => j.id === c.job);
            if (!job) throw Error('job');
            job.title = '整理后的发布标题';
            job.description = '视频导语\n\n自己的频道说明';
            job.hashtags = ['剧情'];
            job.publication = {
              draft_id: 'guide-draft',
              revision: 1,
              channel_id: job.channel_id,
              profile_revision: 1,
            };
            return {
              ...reply,
              job: Object.fromEntries(
                Object.entries(job).filter(
                  ([k]) =>
                    !['upload_locked', 'process', 'video_available', 'cover_available'].includes(k),
                ),
              ),
            };
          }
          if (c.kind === 'render')
            return {
              ...reply,
              description:
                c.content.body + '\n\n' + c.content.hashtags.map((t) => '#' + t).join(' '),
            };
          return reply;
        },
      );
    },
    {
      failRead: options.failRead ?? false,
      delayReads: options.delayReads ?? false,
      value: {
        version: 1,
        profiles: options.configured
          ? [
              {
                scope: '',
                revision: 1,
                profile: {
                  template: '自己的频道说明',
                  fixed_tags: ['固定标签'],
                  tag_target: 15,
                  ai_title: options.ai ?? false,
                  ai_intro: false,
                  ai_tags: options.ai ?? false,
                },
              },
            ]
          : [],
      },
    },
  );
  await page.getByRole('button', { name: /^(编辑|详情)$/ }).click();
}
async function calls(page: Page, kind: string) {
  return page.evaluate(
    (kind) =>
      window.__publisherTest?.calls.filter((r) => {
        if (r.command !== 'publisher_publication' || !r.args || typeof r.args !== 'object')
          return false;
        return (
          'command' in r.args &&
          typeof r.args.command === 'object' &&
          r.args.command !== null &&
          'kind' in r.args.command &&
          r.args.command.kind === kind
        );
      }).length ?? 0,
    kind,
  );
}

test('重新应用频道模板需确认已有文案，取消后保留编辑内容', async ({ page }) => {
  await open(page, { configured: true, ai: true, ready: true });
  const description = page.getByLabel('视频简介');
  await description.fill('保留下来的手写简介');
  const apply = page.getByRole('button', { name: '应用频道模板', exact: true });
  await apply.click();
  await expect(page.getByRole('status').filter({ hasText: '请先保存草稿修改' })).toBeVisible();
  expect(await calls(page, 'apply')).toBe(0);
  await page.getByRole('button', { name: '保存草稿', exact: true }).click();
  await apply.click();
  const dialog = page.getByRole('dialog', { name: '确认更新已有文案' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(apply).toBeFocused();
  await expect(description).toHaveValue('保留下来的手写简介');
  expect(await calls(page, 'apply')).toBe(0);
});

test('上传锁定详情收起模板和素材生成入口', async ({ page }) => {
  await open(page, { configured: true, locked: true });
  await expect(page.getByRole('button', { name: '应用频道模板', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '频道文案模板', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('发布标题')).toBeDisabled();
  for (const name of [
    'AI 一键生成素材',
    '重新 AI 生成素材',
    '仅重写文案',
    'AI 生成封面',
    '导入封面',
  ]) {
    const action = page.getByRole('button', { name, exact: true });
    if (await action.count()) await expect(action).toBeDisabled();
    else await expect(action).toHaveCount(0);
  }
  expect(await calls(page, 'apply')).toBe(0);
});

test('2.0 上传锁定时仍可对照原片和成品，编辑入口收起', async ({ page }) => {
  await installBridge(page, true, (snapshot) => {
    snapshot.account.workspace_provider = 'youtube';
    snapshot.jobs = [
      {
        ...previewJob('locked-ai', '原片对照'),
        cover_available: true,
        upload_locked: true,
        state: 'paused',
      },
    ];
  });
  await page.goto('/');
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await expect(page.getByRole('region', { name: '原片信息' })).toBeVisible();
  const output = page.getByRole('region', { name: 'AI 爆款成品' });
  await expect(output.getByLabel('发布标题')).not.toBeEditable();
  await expect(output.getByLabel('视频简介')).not.toBeEditable();
  for (const name of ['重绘封面', '导入封面'])
    await expect(output.getByRole('button', { name, exact: true })).toHaveCount(0);
  await expect(output.getByRole('button', { name: '重写文案' })).toBeDisabled();
});
