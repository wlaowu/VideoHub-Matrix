import type { Page } from '@playwright/test';
import type { PublicationProfile, PublicationSettings } from '../../contracts/publication-copy';
import type { AutomationConfig } from '../../contracts/resource-automation';
import { installBridge } from './bridge';
import { previewJob } from './fixtures';

const id = 'UC1234567890123456789012';
export const policyChannel = {
  id,
  name: '海港短劇 · Harbor Stories',
  account_id: 'one',
  account_label: '自然影像工作室',
};

export async function openChannelPolicy(page: Page, bound = true, job = false, youtube = true) {
  await installBridge(page, true, (snapshot) => {
    if (youtube) snapshot.account.workspace_provider = 'youtube';
    snapshot.workspace_features.push('resource_automation_v1', 'publisher_material_modes_v1');
    if (!snapshot.settings) throw Error('Missing settings');
    if (bound) {
      snapshot.settings.channels = [policyChannel];
      snapshot.settings.google_accounts = [
        {
          id: 'one',
          label: policyChannel.account_label,
          channels: [policyChannel],
          state: 'connected',
          updated_at: 1,
        },
      ];
      snapshot.settings.selected_channel = id;
      snapshot.settings.selected_google_account = 'one';
      snapshot.settings.channel_theater = { channel_id: id, theater: 'zh' };
      snapshot.settings.channel_audience = { channel_id: id, audience: 'general' };
    }
    snapshot.automation = {
      config: { channels: [] },
      batch: null,
      usage: [],
      daily: [],
      day: '2026-12-13',
      trusted_time: true,
      preparing: false,
      seconds_left: 0,
    };
    if (job)
      snapshot.jobs = [
        {
          ...previewJob('1'.repeat(32), '她在即將離開時揭穿真相'),
          channel_id: id,
          google_account_id: 'one',
          theater: 'zh',
          material_mode: 'ai_regenerate',
          source_url: 'https://www.youtube.com/watch?v=ABCDEFGHIJK',
          hashtags: ['劇情反轉'],
          description: '她看見了那封信。',
        },
      ];
  });
  await page.addInitScript(() => {
    const bridge = Reflect.get(window, '__TAURI_INTERNALS__');
    const invoke = Reflect.get(bridge, 'invoke');
    const storageKey = 'channel-policy-test-profiles';
    const saved = sessionStorage.getItem(storageKey);
    const settings: PublicationSettings = saved
      ? JSON.parse(saved)
      : { version: 4, profiles: [], migration_sources: {} };
    Reflect.set(
      bridge,
      'invoke',
      async (
        name: string,
        args?: {
          command?: {
            kind: string;
            scope: string;
            revision: number;
            profile: PublicationProfile;
            config: AutomationConfig;
          };
        },
      ) => {
        const scope = window.__publisherTest;
        const command = args?.command;
        if (scope && command && name === 'publisher_publication' && command.kind === 'read') {
          scope.calls.push({ command: name, args });
          return {
            settings: structuredClone(settings),
            draft: null,
            job: null,
            description: null,
            paid_requests: [],
          };
        }
        if (
          scope?.snapshot.automation &&
          scope.snapshot.settings &&
          command?.kind === 'save_strategy' &&
          name === 'publisher_automation'
        ) {
          scope.calls.push({ command: name, args: structuredClone(args) });
          const target = command.config.channels[0];
          const id = target.channel_id;
          const key = target.theater === 'en' ? 'theater:en:' + id : id;
          const current = settings.profiles.find((entry) => entry.scope === key);
          if ((current?.revision ?? 0) !== command.revision) throw Error('stale revision');
          const profile = { ...command.profile };
          if (profile.title_prefix === '【全集抢先看】') profile.title_prefix = '【全集搶先看】';
          if (Reflect.get(window, '__failChannelPolicySave'))
            throw { code: 'automation_validation', message: '合成频道配置保存失败，请重试。' };
          if (!target.audience || !target.theater) throw Error('missing strategy');
          settings.profiles = settings.profiles.filter((entry) => entry.scope !== key);
          settings.profiles.push({ scope: key, revision: command.revision + 1, profile });
          sessionStorage.setItem(storageKey, JSON.stringify(settings));
          scope.snapshot.settings.channel_theater = { channel_id: id, theater: target.theater };
          scope.snapshot.settings.channel_audience = { channel_id: id, audience: target.audience };
          scope.snapshot.automation.config = command.config;
          return {
            automation: scope.snapshot.automation,
            job_id: null,
            publication_settings: structuredClone(settings),
          };
        }
        if (name === 'publisher_resource_cancel') return null;
        return Reflect.apply(invoke, bridge, [name, args]);
      },
    );
  });
  await page.goto('/');
  await page.getByRole('button', { name: '发布频道', exact: true }).click();
}
