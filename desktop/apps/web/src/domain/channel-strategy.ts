import type {
  CoverBadgePolicy,
  PublicationProfile,
  PublicationSettings,
} from '../../../../contracts/publication-copy';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import type { Theater } from '../../../../contracts/resource-library';
import type { AutomationChannel } from '../../../../contracts/resource-automation';
import { activeBoundChannel, publicationScope, selectedTheater } from './channel-binding';
import { defaultSelectionPolicy, selectionFor } from './automation-selection';

export const channelPrefixes = {
  zh: ['【全集搶先看】', '【精選全集短劇】', '🔥【完結爽劇全集】', '🎬【精選全集漫劇】'],
  en: [
    '[FULL MOVIE]',
    '»FULL MOVIE« 💤',
    '»FULL MOVIE« 🏍',
    '»FULL MOVIE« 💍',
    '[FULL DRAMA]',
    '[COMPLETE SERIES]',
  ],
};

export const channelBadgePolicies = {
  zh: ['AUTO', 'HOT', 'VIRAL_ZH', 'ONGOING_ZH', 'COMPLETE_ZH', 'TOP_1', 'NEW_ZH', 'NONE'],
  en: ['AUTO', 'HOT', 'FULL', 'FULL_EP', 'TOP_1', 'NEW', 'NONE'],
} satisfies Record<Theater, CoverBadgePolicy[]>;

const fixedBadgeLabels = {
  HOT: '🔥 HOT',
  TOP_1: '👑 TOP 1',
  VIRAL_ZH: '🔥 爆款',
  ONGOING_ZH: '🎬 全集連載',
  COMPLETE_ZH: '🎬 全集完結',
  NEW_ZH: '✨ 最新熱播',
  FULL: '🎬 FULL',
  FULL_EP: '🎬 FULL EP',
  NEW: '✨ NEW',
};

export function channelBadgeLabel(theater: Theater, policy: CoverBadgePolicy, compact = false) {
  if (policy === 'AUTO')
    return compact
      ? 'AI 智能匹配'
      : theater === 'zh'
        ? 'AI 智能匹配（推荐）'
        : 'AI Auto-Match（AI 智能匹配）';
  if (policy === 'NONE')
    return compact ? '无' : theater === 'zh' ? '不加角标' : 'No Badge（不加角标）';
  return fixedBadgeLabels[policy];
}

export const channelVisibility = { public: '公开', unlisted: '不公开', private: '私享' };
export const channelAudience = { general: '非儿童制作', kids: '为儿童制作' };
export const channelGenre = {
  all: '不限类型',
  live_action: '真人短剧',
  animation: '漫剧 / 动画',
  ai_animation: 'AI漫剧',
};

export function channelPublicationPolicy(
  settings: PublicationSettings | null,
  theater: Theater,
  id: string,
) {
  const record = settings?.profiles.find((item) => item.scope === publicationScope(theater, id));
  const badge = record?.profile?.cover_badge_policy ?? 'AUTO';
  const options: CoverBadgePolicy[] = channelBadgePolicies[theater];
  return {
    revision: record?.revision ?? 0,
    prefix: record?.profile ? (record.profile.title_prefix ?? '') : channelPrefixes[theater][0],
    badge: options.includes(badge) ? badge : ('AUTO' as const),
  };
}

export function channelCopyProfile(prefix: string, badge?: CoverBadgePolicy): PublicationProfile {
  return {
    ...(prefix ? { title_prefix: prefix } : {}),
    ...(badge ? { cover_badge_policy: badge } : {}),
    material_mode: 'ai_regenerate',
    text_policy: 'material_modes_v1',
    resource_mode: 'channel_rules',
    append_template: false,
    template: '',
    fixed_tags: [],
    tag_target: 15,
    ai_title: true,
    ai_intro: true,
    ai_tags: false,
  };
}

export function channelStrategy(snapshot: PublisherSnapshot, id?: string) {
  const bound = activeBoundChannel(snapshot.settings);
  const channelId = id ?? bound?.id;
  const config = snapshot.automation?.config;
  const target = config?.channels.find((channel) => channel.channel_id === channelId);
  return {
    theater: selectedTheater(snapshot.settings) ?? 'zh',
    audience:
      snapshot.settings?.channel_audience?.channel_id === channelId
        ? (snapshot.settings?.channel_audience?.audience ?? 'general')
        : 'general',
    visibility: target?.visibility ?? 'public',
    target: target?.target ?? 10,
    genre: target?.genre ?? null,
    selection: target && config ? selectionFor(config, target) : defaultSelectionPolicy,
  } satisfies {
    theater: Theater;
    audience: keyof typeof channelAudience;
    visibility: AutomationChannel['visibility'];
    target: number;
    genre: AutomationChannel['genre'];
    selection: typeof defaultSelectionPolicy;
  };
}
