import { useState } from 'react';
import type { ServiceSettings } from '../../../../contracts/publisher';

export function ChannelAvatar({
  channel,
  label,
}: {
  channel?: ServiceSettings['channels'][number];
  label: string;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const url = channel?.thumbnail_url;
  return (
    <span className="account-avatar">
      {url && failed !== url ? (
        <img
          key={url}
          src={url}
          alt={`${channel.name}的频道头像`}
          width={52}
          height={52}
          loading="lazy"
          crossOrigin="anonymous"
          referrerPolicy="no-referrer"
          onError={() => setFailed(url)}
        />
      ) : (
        <span aria-hidden="true">{Array.from((channel?.name || label).trim())[0] || '频'}</span>
      )}
    </span>
  );
}
