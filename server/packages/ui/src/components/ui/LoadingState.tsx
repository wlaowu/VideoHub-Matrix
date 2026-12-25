import '../../styles/loading.css';
import { Spinner } from './Spinner';
export function LoadingState({
  label = '加载中…',
  layout = 'block',
  announce = true,
}: {
  label?: string;
  /** @deprecated Retained for source compatibility; loading now uses a spinner. */
  rows?: number;
  layout?: 'block' | 'inline';
  announce?: boolean;
}) {
  return (
    <div
      className={`ui-loading-state ui-loading-${layout}`}
      role={announce ? 'status' : undefined}
      aria-live={announce ? 'polite' : 'off'}
      aria-busy="true"
    >
      <Spinner size={layout === 'inline' ? 16 : 28} />
      <span>{label}</span>
    </div>
  );
}
