'use client';

import React, { FC, useCallback, useRef, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import useSWR from 'swr';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { VideoFrame } from '@gitroom/react/helpers/video.frame';
import { Button, Pagination, paginationLabels } from '@gitroom/frontend/components/matrix/ui';
import { MediaLoadError, readMediaPage } from '../media/media-load-error';

const ThirdPartyMediaLibraryBrowser: FC<{
  integration: any;
  onImported: () => void;
}> = ({ integration, onImported }) => {
  const fetch = useFetch();
  const t = useT();
  const toaster = useToaster();
  const modals = useModals();
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<any[]>([]);
  const [importing, setImporting] = useState(false);

  const loadMedia = useCallback(async () => {
    return readMediaPage(
      await fetch(`/third-party/function/${integration.id}/listMedia`, {
        body: JSON.stringify({ page: page + 1 }),
        method: 'POST',
      }),
    );
  }, [integration.id, page]);

  const {
    data: pageData,
    mutate,
    isLoading,
    isValidating,
    error,
  } = useSWR(`media-library-${integration.id}-${page}`, loadMedia, {
    keepPreviousData: true,
    shouldRetryOnError: false,
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
  });

  const resultsRef = useRef<HTMLDivElement>(null);
  const data = isLoading || error ? undefined : pageData;

  const toggleSelect = useCallback(
    (item: any) => {
      const exists = selected.find((s) => s.id === item.id);
      if (exists) {
        setSelected(selected.filter((s) => s.id !== item.id));
      } else {
        setSelected([...selected, item]);
      }
    },
    [selected],
  );

  const importSelected = useCallback(async () => {
    if (!selected.length) return;
    setImporting(true);
    try {
      await fetch(`/third-party/${integration.id}/import`, {
        method: 'POST',
        body: JSON.stringify({
          items: selected.map((s) => ({ url: s.url, name: s.name })),
        }),
      });
      toaster.show(t('media_imported_successfully', 'Media imported successfully'), 'success');
      onImported();
      modals.closeCurrent();
    } catch {
      toaster.show(t('media_import_failed', 'Failed to import media'), 'warning');
    } finally {
      setImporting(false);
    }
  }, [selected, integration.id]);

  return (
    <div className="flex flex-col gap-[16px] h-full">
      <div className="text-[14px] font-[600]">
        {t('select_media_to_import', 'Select media to import from')} {integration.title}:{' '}
        {integration.name}
      </div>
      <div className="flex-1 relative">
        <div
          ref={resultsRef}
          role="region"
          aria-label={t('media_library', 'Media Library')}
          tabIndex={-1}
          className="absolute left-0 top-0 w-full h-full overflow-x-hidden overflow-y-auto scrollbar scrollbar-thumb-newColColor scrollbar-track-newBgColorInner focus-visible:!outline focus-visible:!outline-2 focus-visible:!outline-offset-[-3px]"
        >
          {error && (
            <MediaLoadError
              retrying={isValidating}
              onRetry={() => {
                resultsRef.current?.focus();
                void mutate();
              }}
            />
          )}
          {!error && isLoading && (
            <div className="grid grid-cols-4 mobile:grid-cols-3 gap-[8px]">
              {[...new Array(8)].map((_, i) => (
                <div key={i} className="aspect-square bg-newSep rounded-[6px] animate-pulse" />
              ))}
            </div>
          )}
          {!error && !isLoading && !data?.results?.length && (
            <div className="flex items-center justify-center h-full text-textColor/60">
              {t('no_media_found', 'No media found')}
            </div>
          )}
          {!isLoading && !!data?.results?.length && (
            <div className="grid grid-cols-4 mobile:grid-cols-3 gap-[8px]">
              {data.results.map((item: any, index: number) => {
                const isSelected = !!selected.find((s) => s.id === item.id);
                return (
                  <Button
                    key={item.id}
                    variant="toolbar"
                    className="aspect-square min-w-0 relative group"
                    aria-label={item.name || `${t('media', 'Media')} ${index + 1}`}
                    aria-pressed={isSelected}
                    onClick={() => toggleSelect(item)}
                  >
                    <span className="absolute inset-[4px] overflow-hidden rounded-[4px]">
                      {item.type === 'video' ? (
                        <VideoFrame url={item.thumbnail || item.url} />
                      ) : (
                        <img
                          className="w-full h-full object-cover"
                          src={item.thumbnail || item.url}
                          alt=""
                        />
                      )}
                    </span>
                    {isSelected && (
                      <span className="absolute top-[8px] end-[8px] flex size-[24px] items-center justify-center rounded-full bg-forth text-white">
                        {selected.findIndex((s) => s.id === item.id) + 1}
                      </span>
                    )}
                    {item.name && (
                      <span className="absolute bottom-[8px] start-[8px] max-w-[90%] truncate rounded bg-black/70 px-[4px] text-[12px] text-white">
                        {item.name}
                      </span>
                    )}
                  </Button>
                );
              })}
            </div>
          )}
        </div>
      </div>
      {(pageData?.pages || 0) > 1 && (
        <div className="mt-[15px]">
          <Pagination
            labels={paginationLabels(t)}
            page={page + 1}
            totalPages={pageData.pages}
            disabled={isLoading}
            onChange={(next) => setPage(next - 1)}
          />
        </div>
      )}
      <div className="flex flex-wrap justify-end gap-[8px]">
        <Button secondary onClick={() => modals.closeCurrent()}>
          {t('cancel', 'Cancel')}
        </Button>
        <Button onClick={importSelected} disabled={!selected.length || importing} loading={importing}>
          {t('import_selected', 'Import Selected')} ({selected.length})
        </Button>
      </div>
    </div>
  );
};

const ThirdPartyMediaLibraryPicker: FC<{
  integrations: any[];
  onImported: () => void;
}> = ({ integrations, onImported }) => {
  const [selected, setSelected] = useState<any>(null);
  const t = useT();

  if (selected) {
    return (
      <div className="flex flex-col h-full">
        <Button variant="quiet" className="mb-[12px] self-start" onClick={() => setSelected(null)}>
          <span aria-hidden="true" className="me-[4px]">‹</span>
          {t('back', 'Back')}
        </Button>
        <ThirdPartyMediaLibraryBrowser integration={selected} onImported={onImported} />
      </div>
    );
  }

  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,240px),1fr))] gap-[12px]">
      {integrations.map((p: any) => (
        <Button
          key={p.id}
          variant="toolbar"
          className="w-full min-w-0 text-start"
          onClick={() => setSelected(p)}
        >
          <span className="flex min-w-0 flex-1 flex-col gap-[8px] p-[12px] [overflow-wrap:anywhere]">
            <img
              className="w-[32px] h-[32px] rounded-full"
              src={`/icons/third-party/${p.identifier}.png`}
              alt=""
            />
            <span>{p.title}: {p.name}</span>
            <span className="whitespace-pre-wrap font-normal">{p.description}</span>
          </span>
        </Button>
      ))}
    </div>
  );
};

export const ThirdPartyMediaLibrary: FC<{
  onImported: () => void;
}> = ({ onImported }) => {
  const fetch = useFetch();
  const t = useT();
  const modals = useModals();

  const loadThirdParties = useCallback(async () => {
    return (await (await fetch('/third-party')).json()).filter(
      (f: any) => f.position === 'media-library',
    );
  }, []);

  const { data, isLoading } = useSWR('third-party-media-library', loadThirdParties, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    revalidateOnMount: true,
  });

  if (isLoading || !data?.length) {
    return null;
  }

  return (
    <Button
      secondary
      innerClassName="gap-[8px]"
      onClick={() => {
        modals.openModal({
          title: t('import_from', 'Import From'),
          fullScreen: true,
          size: 'calc(100% - 80px)',
          height: 'calc(100% - 80px)',
          children: () => (
            <ThirdPartyMediaLibraryPicker integrations={data} onImported={onImported} />
          ),
        });
      }}
    >
      <svg
        aria-hidden="true"
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        <path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z" fill="currentColor" />
      </svg>
      {t('import', 'Import')}
    </Button>
  );
};
