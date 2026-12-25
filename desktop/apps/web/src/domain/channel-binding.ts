import type {
  PublicationSettings,
  PublicationProfile,
} from '../../../../contracts/publication-copy';
import type { ServiceSettings } from '../../../../contracts/publisher';

export function activeBoundChannel(settings: ServiceSettings | null | undefined) {
  if (!settings?.selected_channel || !settings.selected_google_account) return undefined;
  const connected = settings.google_accounts.filter((account) => account.state === 'connected');
  if (connected.length !== 1) return undefined;
  const [account] = connected;
  if (
    settings.channels.length !== 1 ||
    account.id !== settings.selected_google_account ||
    account.channels.length !== 1 ||
    !account.channels.some((channel) => channel.id === settings.selected_channel)
  )
    return undefined;
  return settings.channels.find(
    (channel) => channel.id === settings.selected_channel && channel.account_id === account.id,
  );
}

export function selectedTheater(settings: ServiceSettings | null | undefined) {
  return settings?.selected_channel &&
    settings.selected_google_account &&
    settings.channel_theater?.channel_id === settings.selected_channel
    ? settings.channel_theater.theater
    : undefined;
}
export function publicationScope(theater: 'zh' | 'en' | undefined, channel = '') {
  return theater === 'en' ? (channel ? 'theater:en:' + channel : 'theater:en') : channel;
}

const englishDefault: PublicationProfile = {
  template: '',
  fixed_tags: [],
  tag_target: 15,
  ai_title: true,
  ai_intro: true,
  ai_tags: false,
  material_mode: 'ai_regenerate',
  resource_mode: 'channel_rules',
  text_policy: 'material_modes_v1',
  append_template: false,
};

export function publicationProfile(
  settings: PublicationSettings | null | undefined,
  theater: 'zh' | 'en' | undefined,
  channel = '',
) {
  return (
    settings?.profiles.find((p) => p.scope === publicationScope(theater, channel))?.profile ??
    settings?.profiles.find((p) => p.scope === publicationScope(theater))?.profile ??
    (settings && theater === 'en' ? englishDefault : undefined)
  );
}
