import { Trophy } from 'lucide-react';
import '../../styles/rank-badge.css';

/** A placement marker, separate from success/error status labels. */
export function RankBadge({ rank }: { rank: number }) {
  return (
    <span
      className="ui-rank-badge"
      data-podium={rank <= 3 ? rank : undefined}
      role="img"
      aria-label={`第${rank}名`}
    >
      {rank <= 3 && <Trophy size={14} aria-hidden="true" />}
      <strong aria-hidden="true">{String(rank).padStart(2, '0')}</strong>
    </span>
  );
}
