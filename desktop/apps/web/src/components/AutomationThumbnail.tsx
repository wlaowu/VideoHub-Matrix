import type { JobView } from '../../../../contracts/publisher';
import { useJobPreview } from '../hooks/useJobPreview';
import { ResourceThumbnail } from './ResourcePresentation';

export function AutomationThumbnail({
  job,
  title,
  primary,
  fallback,
}: {
  job?: JobView;
  title: string;
  primary?: string | null;
  fallback: string;
}) {
  const preview = useJobPreview(job?.id || '', job?.cover_path || '');
  return (
    <ResourceThumbnail
      url={preview.image || primary || fallback || null}
      fallbacks={[primary, fallback]}
      title={title}
    />
  );
}
