import type { ServiceSettings } from '../../../../contracts/publisher';

type Channel = ServiceSettings['channels'][number];
function identity(channel: Channel) {
  const name = channel.name || channel.id;
  return channel.account_label && channel.account_label !== name
    ? `${name}（${channel.account_label}）`
    : name;
}

export function channelOptionLabel(channel: Channel, channels: readonly Channel[]) {
  const label = identity(channel);
  const sameLabels = channels.filter((item) => identity(item) === label);
  if (sameLabels.length < 2) return label;
  const duplicateIds = sameLabels.filter((item) => item.id === channel.id).length > 1;
  return `${label} · ${channel.id}${duplicateIds ? ` · ${channel.account_id}` : ''}`;
}
