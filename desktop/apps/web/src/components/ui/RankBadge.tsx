import { Trophy } from 'lucide-react';
import '../../styles/rank-badge.css';

/** 显示名次，前三名额外显示奖杯。 */
export function RankBadge({ rank }: { rank: number }) {
  return (
    <span
      className="ui-rank-badge"
      data-podium={rank <= 3 ? rank : undefined}
      role="img"
      aria-label={`第${rank}名`}
      translate="no"
    >
      {rank <= 3 && <Trophy size={13} aria-hidden="true" />}
      <strong aria-hidden="true">{String(rank).padStart(2, '0')}</strong>
    </span>
  );
}
