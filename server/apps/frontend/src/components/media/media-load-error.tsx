import { Button } from '@gitroom/frontend/components/matrix/ui';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export async function readMediaPage(response: Response) {
  if (!response.ok) throw new Error(`Media request failed (${response.status})`);
  const page = await response.json();
  if (
    !Array.isArray(page?.results) ||
    !Number.isSafeInteger(page.pages) ||
    page.pages < 0
  ) {
    throw new Error('Invalid media page');
  }
  return page;
}

export function MediaLoadError({
  retrying,
  onRetry,
}: {
  retrying: boolean;
  onRetry: () => void;
}) {
  const t = useT();
  return (
    <div className="flex min-h-full flex-col items-center justify-center gap-[12px] p-[12px] text-center text-textColor">
      <p role="alert">
        {t('media_library_load_failed', 'Could not load the media library.')}
      </p>
      <Button loading={retrying} onClick={onRetry}>
        {t('try_again', 'Try again')}
      </Button>
    </div>
  );
}
