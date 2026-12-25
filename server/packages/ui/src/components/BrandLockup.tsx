import { Scan } from 'lucide-react';
import '../styles/brand.css';

/** One brand identity for the account pages and the workspace navigation. */
export function BrandLockup({ className = '' }: { className?: string }) {
  return (
    <span className={`brand-lockup ${className}`}>
      <span className="brand-mark">
        <Scan className="brand-frame" strokeWidth={1} aria-hidden="true" />
        <img src="/assets/videohub-logo.svg" alt="" width={56} height={56} />
      </span>
      <span className="brand-label">
        <strong className="brand-wordmark" translate="no">
          VideoHub
        </strong>
        <small className="brand-tagline">「视频送检，化繁为简」</small>
      </span>
    </span>
  );
}
