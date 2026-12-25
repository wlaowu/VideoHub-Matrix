import { Clapperboard, Crown, Flame, Sparkles, type LucideIcon } from 'lucide-react';

const badgeIcons: Partial<Record<string, LucideIcon>> = {
  '🔥': Flame,
  '👑': Crown,
  '🎬': Clapperboard,
  '✨': Sparkles,
};

export function ChannelBadgeText({ label }: { label: string }) {
  const separator = label.indexOf(' ');
  const symbol = label.slice(0, separator);
  const Icon = badgeIcons[symbol];
  if (!Icon) return <span translate="no">{label}</span>;
  return (
    <span className="channel-badge-text" translate="no">
      <Icon size={14} strokeWidth={1.8} aria-hidden="true" />
      <span className="sr-only">{symbol} </span>
      <span>{label.slice(separator + 1)}</span>
    </span>
  );
}
