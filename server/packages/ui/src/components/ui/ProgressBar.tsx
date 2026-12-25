import '../../styles/progress.css';

export function ProgressBar({
  value,
  max = 100,
  label,
  state,
}: {
  value: number;
  max?: number;
  label: string;
  state?: string;
}) {
  const limit = Math.max(1, max);
  const bounded = Math.min(limit, Math.max(0, value));
  return (
    <div
      className="progress-track"
      role="progressbar"
      aria-label={label}
      aria-valuenow={bounded}
      aria-valuemin={0}
      aria-valuemax={limit}
      data-state={state}
    >
      <span style={{ transform: `scaleX(${bounded / limit})` }} />
    </div>
  );
}
