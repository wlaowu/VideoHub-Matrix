import { useId } from 'react';
import appIcon from '../../../../crates/desktop-shell/icons/source.svg';

/** The desktop and admin builds use the same geometry and their own theme colors. */
export function VideoHubWordmark() {
  const gradient = `videohub-${useId().replaceAll(':', '')}`;
  return (
    <svg
      className="brand-wordmark-svg"
      viewBox="0 0 158 26"
      fill="none"
      fillRule="evenodd"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={gradient} x1="0%" y1="0%" x2="100%" y2="80%">
          <stop stopColor="var(--wordmark-accent-start)" />
          <stop offset="1" stopColor="var(--wordmark-accent-end)" />
        </linearGradient>
      </defs>
      <g fill="var(--wordmark-ink)">
        <path d="M0 1.5h6.2l6 17.6L18.3 1.5h6L15 25.5H9.4Z" />
        <path d="M25.2 7.5h5.1v18h-5.1Z" />
        <path d="M46.4 0h5.1v25.5h-4.9v-2.2a7 7 0 0 1-5.8 2.7c-4.9 0-8.5-4-8.5-9.5S36 7 40.8 7c2.4 0 4.3.9 5.6 2.5Zm-4.4 11.5c-2.7 0-4.5 2.1-4.5 5s1.8 5 4.5 5 4.6-2.1 4.6-5-1.9-5-4.6-5Z" />
        <path d="M71.8 18.1H58.5c.5 2.4 2.2 3.8 4.9 3.8 1.9 0 3.3-.7 4.5-2l3 2.8c-1.9 2.2-4.4 3.3-7.7 3.3-5.8 0-9.8-3.9-9.8-9.5S57.4 7 62.8 7c5.6 0 9.1 4 9.1 9.4 0 .6 0 1.2-.1 1.7Zm-13.3-3.3H67c-.3-2.3-1.9-3.8-4.2-3.8s-3.9 1.5-4.3 3.8Z" />
        <path d="M92.5 16.5a9.75 9.5 0 1 1-19.5 0 9.75 9.5 0 1 1 19.5 0ZM80.2 12.4a.7.7 0 0 1 1.1-.6l6.3 4.1a.7.7 0 0 1 0 1.2l-6.3 4.1a.7.7 0 0 1-1.1-.6Z" />
      </g>
      <circle cx="27.75" cy="3" r="2.95" fill="var(--wordmark-accent-start)" />
      <g fill={`url(#${gradient})`}>
        <path d="M95 1.5h5.5v9.3h10V1.5h5.5v24h-5.5v-9.8h-10v9.8H95Z" />
        <path d="M119.2 7.5h5.1v10.1c0 2.4 1.2 3.8 3.4 3.8 2.4 0 3.9-1.7 3.9-4.2V7.5h5.1v18h-4.9v-2.3a7.1 7.1 0 0 1-5.9 2.8c-4.2 0-6.7-2.8-6.7-7.3Z" />
        <path d="M139.8 0h5.1v9.5A7 7 0 0 1 150.4 7c4.6 0 7.6 4 7.6 9.5s-3.1 9.5-7.7 9.5a6.9 6.9 0 0 1-5.6-2.7v2.2h-4.9Zm9 11.5c-2.5 0-4.2 2.1-4.2 5s1.7 5 4.2 5 4.2-2.1 4.2-5-1.7-5-4.2-5Z" />
      </g>
    </svg>
  );
}

/** Animate only the four tiles over the canonical asset; never redraw the product mark. */
export function BrandLoadingMark({ active = true }: { active?: boolean }) {
  return (
    <span className="brand-loading-mark" data-active={active} aria-hidden="true">
      <img src={appIcon} width={36} height={36} alt="" draggable={false} />
      {[0, 1, 2, 3].map((tile) => (
        <span className="brand-loading-tile" key={tile} />
      ))}
    </span>
  );
}

export function BrandLockup({
  className = '',
  loading = false,
  tagline = '视频创作与发布工作台',
}: {
  className?: string;
  loading?: boolean;
  tagline?: string;
} = {}) {
  return (
    <div className={`brand-lockup ${className}`} data-loading={loading}>
      <span className="brand-mark">
        <BrandLoadingMark active={loading} />
      </span>
      <span className="brand-label">
        <strong className="brand-wordmark" translate="no">
          <VideoHubWordmark />
          VideoHub
        </strong>
        {tagline && <small>{tagline}</small>}
      </span>
    </div>
  );
}
