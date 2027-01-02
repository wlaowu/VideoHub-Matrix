'use client';

import React, {
  ChangeEvent,
  ClipboardEvent,
  FC,
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Button,
  Input,
  Pagination,
  paginationLabels,
} from '@gitroom/frontend/components/matrix/ui';
import { MediaLoadError, readMediaPage } from './media-load-error';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { hasExtension } from '@gitroom/helpers/utils/has.extension';
import { Media } from '@prisma/client';
import { useMediaDirectory } from '@gitroom/react/helpers/use.media.directory';
import { useSettings } from '@gitroom/frontend/components/launches/helpers/use.values';
import EventEmitter from 'events';
import { useToaster } from '@gitroom/react/toaster/toaster';
import clsx from 'clsx';
import { VideoFrame } from '@gitroom/react/helpers/video.frame';
import { useUppyUploader } from '@gitroom/frontend/components/media/new.uploader';
import dynamic from 'next/dynamic';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { AiImage } from '@gitroom/frontend/components/launches/ai.image';
import { DropFiles } from '@gitroom/frontend/components/layout/drop.files';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { ThirdPartyMedia } from '@gitroom/frontend/components/third-parties/third-party.media';
import { ReactSortable } from 'react-sortablejs';
import { MediaComponentInner } from '@gitroom/frontend/components/launches/helpers/media.settings.component';
import { AiVideo } from '@gitroom/frontend/components/launches/ai.video';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { ThirdPartyMediaLibrary } from '@gitroom/frontend/components/third-parties/third-party.media-library';
import { Dashboard } from '@uppy/react';
import {
  PlusIcon,
  DeleteCircleIcon,
  ExpandIcon,
  CloseCircleIcon,
  DragHandleIcon,
  MediaSettingsIcon,
  InsertMediaIcon,
  DesignMediaIcon,
  VerticalDividerIcon,
  NoMediaIcon,
  TrashIcon,
} from '@gitroom/frontend/components/ui/icons';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import { useShallow } from 'zustand/react/shallow';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { useDebouncedCallback } from 'use-debounce';
const Polonto = dynamic(() => import('@gitroom/frontend/components/launches/polonto'));
const showModalEmitter = new EventEmitter();
// on phones the media library takes the whole screen
export const mediaLibrarySize = () =>
  window.matchMedia('(max-width: 1025px)').matches ? '100%' : 'calc(100% - 80px)';

export const ShowMediaBoxModal: FC = () => {
  const modals = useModals();
  const t = useT();
  useEffect(() => {
    showModalEmitter.on('show-modal', (cCallback) => {
      modals.openModal({
        title: t('media_library', 'Media Library'),
        askClose: false,
        closeOnEscape: true,
        fullScreen: true,
        size: mediaLibrarySize(),
        height: mediaLibrarySize(),
        children: (close) => (
          <MediaBox setMedia={(media) => cCallback(media[0])} closeModal={close} />
        ),
      });
    });
    return () => {
      showModalEmitter.removeAllListeners('show-modal');
    };
  }, []);
  return null;
};
export const showMediaBox = (callback: (params: { id: string; path: string }) => void) => {
  showModalEmitter.emit('show-modal', callback);
};
const CHUNK_SIZE = 1024 * 1024;
const MAX_UPLOAD_SIZE = 1024 * 1024 * 1024; // 1 GB
export const MediaBox: FC<{
  setMedia: (params: { id: string; path: string }[]) => void;
  standalone?: boolean;
  type?: 'image' | 'image-static' | 'video';
  closeModal: () => void;
}> = ({ type, standalone, setMedia }) => {
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const applySearch = useDebouncedCallback((value: string) => {
    if (value === debouncedSearch) return;
    setDebouncedSearch(value);
    setPage(0);
  }, 300);
  const fetch = useFetch();
  const modals = useModals();
  const toaster = useToaster();
  const loadMedia = useCallback(async () => {
    const params = new URLSearchParams({ page: String(page + 1) });
    if (debouncedSearch) {
      params.set('search', debouncedSearch);
    }
    return readMediaPage(await fetch(`/media?${params.toString()}`));
  }, [page, debouncedSearch]);
  const {
    data: pageData,
    mutate,
    isLoading,
    isValidating,
    error,
  } = useSWR(`get-media-${page}-${debouncedSearch}`, loadMedia, {
    keepPreviousData: true,
    shouldRetryOnError: false,
  });
  const resultsRef = useRef<HTMLDivElement>(null);
  const data = isLoading || error ? undefined : pageData;
  const empty = !isLoading && !error && !data?.results?.length;
  const [selected, setSelected] = useState([]);
  const t = useT();
  const searchLabel = t('search_media_by_name', 'Search by file name');
  const uploaderRef = useRef<any>(null);
  const mediaDirectory = useMediaDirectory();
  const [loading, setLoading] = useState(false);

  const uppy = useUppyUploader({
    allowedFileTypes:
      type == 'image'
        ? 'image/*'
        : type == 'image-static'
        ? 'image/jpeg,image/png'
        : type == 'video'
        ? 'video/mp4'
        : 'image/*,video/mp4',
    onUploadSuccess: async (arr) => {
      await mutate();
      if (standalone) {
        return;
      }
      setSelected((prevSelected) => {
        return [...prevSelected, ...arr];
      });
    },
    onStart: () => setLoading(true),
    onEnd: () => setLoading(false),
  });

  // uploader messages (errors, processing warnings) stay after the upload ends
  const [uploadInfo, setUploadInfo] = useState(false);
  useEffect(() => {
    const show = () => setUploadInfo(true);
    const hide = () => setUploadInfo(false);
    uppy.on('info-visible', show);
    uppy.on('info-hidden', hide);
    return () => {
      uppy.off('info-visible', show);
      uppy.off('info-hidden', hide);
    };
  }, [uppy]);

  const addRemoveSelected = useCallback(
    (media: any) => () => {
      if (standalone) {
        return;
      }
      const exists = selected.find((p: any) => p.id === media.id);
      if (exists) {
        setSelected(selected.filter((f: any) => f.id !== media.id));
        return;
      }
      setSelected([...selected, media]);
    },
    [selected],
  );

  const addMedia = useCallback(async () => {
    if (standalone) {
      return;
    }
    // @ts-ignore
    setMedia(selected);
    modals.closeCurrent();
  }, [selected]);

  const addToUpload = useCallback(
    async (e: ChangeEvent<HTMLInputElement>) => {
      const files = Array.from(e.target.files || []);
      const totalSize = files.reduce((acc, file) => acc + file.size, 0);

      if (totalSize > MAX_UPLOAD_SIZE) {
        toaster.show(
          t(
            'upload_size_limit_exceeded',
            'Upload size limit exceeded. Maximum 1 GB per upload session.',
          ),
          'warning',
        );
        return;
      }

      setLoading(true);

      // @ts-ignore
      uppy.addFiles(files);
    },
    [toaster, t],
  );

  const dragAndDrop = useCallback(
    async (event: ClipboardEvent<HTMLDivElement> | File[]) => {
      // @ts-ignore
      const clipboardItems = event.map((p) => ({
        kind: 'file',
        getAsFile: () => p,
      }));
      if (!clipboardItems) {
        return;
      }

      const files: File[] = [];
      // @ts-ignore
      for (const item of clipboardItems) {
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) {
            files.push(file);
          }
        }
      }

      const totalSize = files.reduce((acc, file) => acc + file.size, 0);

      if (totalSize > MAX_UPLOAD_SIZE) {
        toaster.show(
          t(
            'upload_size_limit_exceeded',
            'Upload size limit exceeded. Maximum 1 GB per upload session.',
          ),
          'warning',
        );
        return;
      }

      setLoading(true);

      for (const file of files) {
        uppy.addFile(file);
      }
    },
    [toaster, t],
  );

  const maximize = useCallback(
    (media: Media) => async (e: any) => {
      e.stopPropagation();
      modals.openModal({
        title: '',
        top: 10,
        children: (
          <div className="w-full h-full p-[50px]">
            {hasExtension(media.path, 'mp4') ? (
              <VideoFrame autoplay={true} url={mediaDirectory.set(media.path)} />
            ) : (
              <img
                width="100%"
                height="100%"
                className="w-full h-full max-h-[100%] max-w-[100%] object-cover"
                src={mediaDirectory.set(media.path)}
                alt="media"
              />
            )}
          </div>
        ),
      });
    },
    [],
  );

  const deleteImage = useCallback(
    (media: Media) => async (e: any) => {
      e.stopPropagation();
      if (
        !(await deleteDialog(
          t(
            'are_you_sure_you_want_to_delete_the_image',
            'Are you sure you want to delete the image?',
          ),
        ))
      ) {
        return;
      }
      await fetch(`/media/${media.id}`, {
        method: 'DELETE',
      });
      mutate();
    },
    [mutate],
  );

  // phones have no hover, so the selected media are deleted together
  const deleteSelected = useCallback(async () => {
    if (
      !(await deleteDialog(
        t(
          'are_you_sure_you_want_to_delete_selected_media',
          'Are you sure you want to delete the selected media?',
        ),
      ))
    ) {
      return;
    }
    const toDelete = selected;
    setSelected([]);
    try {
      await Promise.all(
        toDelete.map((media: any) =>
          fetch(`/media/${media.id}`, {
            method: 'DELETE',
          }),
        ),
      );
    } finally {
      const result = await mutate();
      // deleting a whole last page leaves nothing to show there
      if (page >= (result?.pages || 1)) {
        setPage(Math.max(0, (result?.pages || 1) - 1));
      }
    }
  }, [selected, mutate, page, t]);

  const btn = useMemo(() => {
    return (
      <Button
        type="button"
        loading={loading}
        innerClassName="gap-[8px]"
        onClick={() => uploaderRef?.current?.click()}
      >
        <PlusIcon size={14} aria-hidden="true" />
        {t('upload', 'Upload')}
      </Button>
    );
  }, [t, loading]);

  return (
    <DropFiles disabled={loading} className="flex flex-col flex-1" onDrop={dragAndDrop}>
      <div className="flex flex-col flex-1">
        <div
          className={clsx(
            'flex items-center gap-[12px] mobile:flex-wrap',
            empty && !debouncedSearch && 'hidden',
          )}
        >
          <div className="flex-1 mobile:basis-full">
            <Input
              type="search"
              name="media-search"
              disableForm
              removeError
              label=""
              aria-label={searchLabel}
              placeholder={searchLabel}
              autoComplete="off"
              spellCheck={false}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                applySearch(e.target.value.trim());
              }}
            />
          </div>
          <input
            type="file"
            ref={uploaderRef}
            onChange={addToUpload}
            className="hidden"
            multiple={true}
          />
          <div className={clsx('flex gap-[8px]', !standalone && 'mobile:hidden')}>
            {btn}
            <ThirdPartyMediaLibrary onImported={() => mutate()} />
          </div>
          {!standalone && !!data?.results?.length && (
            <div className="hidden mobile:block basis-full text-[14px] font-[600]">
              {t(
                'select_or_upload_pictures_max_1gb',
                'Select or upload pictures (maximum 1 GB per upload).',
              )}
            </div>
          )}
          {!!selected.length && (
            <div className="hidden mobile:flex basis-full justify-center">
              <Button variant="danger" onClick={deleteSelected} innerClassName="gap-[8px]">
                <TrashIcon size={18} aria-hidden="true" />
                {t('delete_selected', 'Delete Selected')} ({selected.length})
              </Button>
            </div>
          )}
        </div>
        <div
          className={clsx(
            'w-full pointer-events-none relative mt-[5px] mb-[5px]',
            // phones only keep the upload progress while there is something to show
            !loading && !uploadInfo && 'mobile:hidden',
          )}
        >
          <div className="w-full h-[46px] overflow-hidden absolute left-0 bg-newBgColorInner uppyChange">
            <Dashboard
              height={46}
              uppy={uppy}
              id={`uploader`}
              showProgressDetails={true}
              hideUploadButton={true}
              hideRetryButton={true}
              hidePauseResumeButton={true}
              hideCancelButton={true}
              hideProgressAfterFinish={true}
            />
          </div>
          <div className="w-full h-[46px] uppyChange" />
        </div>
        <div className={clsx('flex-1 relative', empty && 'bg-newTextColor/[0.02] rounded-[12px]')}>
          <div
            ref={resultsRef}
            role="region"
            aria-label={t('media_library', 'Media Library')}
            tabIndex={-1}
            className={clsx(
              'absolute -left-[3px] -top-[3px] withp3 h-full overflow-x-hidden overflow-y-auto scrollbar scrollbar-thumb-newColColor scrollbar-track-newBgColorInner mobile:-left-[6px] mobile:-top-[6px] mobile:!w-[calc(100%+12px)] mobile:!h-[calc(100%+12px)]',
              'focus-visible:!outline focus-visible:!outline-2 focus-visible:!outline-offset-[-3px]',
              empty && 'flex justify-center items-center gap-[20px] flex-col',
            )}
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
            {empty && (
              <>
                <NoMediaIcon />
                <div className="text-[20px] font-[600]">
                  {debouncedSearch
                    ? t('no_media_match_search', 'No media matches your search')
                    : t('you_dont_have_any_media_yet', "You don't have any media yet")}
                </div>
                <div className="whitespace-pre-line text-newTextColor/[0.6] text-center">
                  {t(
                    'select_or_upload_pictures_max_1gb',
                    'Select or upload pictures (maximum 1 GB per upload).',
                  )}{' '}
                  {'\n'}
                  {t('you_can_drag_drop_pictures', 'You can also drag & drop pictures.')}
                </div>
                <div className="forceChange flex gap-[8px] mobile:w-full mobile:max-w-[300px] mobile:child:flex-1">
                  {btn}
                  <ThirdPartyMediaLibrary onImported={() => mutate()} />
                </div>
              </>
            )}
            {!error && isLoading && (
              <>
                {[...new Array(16)].map((_, i) => (
                  <div
                    className={clsx(
                      'px-[3px] py-[3px] mobile:p-[6px] float-left rounded-[6px] cursor-pointer w8-max mobile:!w-1/2 mobile:!max-w-[50%] aspect-square',
                    )}
                    key={i}
                  >
                    <div className="w-full h-full bg-newSep rounded-[6px] animate-pulse" />
                  </div>
                ))}
              </>
            )}
            {data?.results
              ?.filter((f: any) => {
                if (type === 'video') {
                  return hasExtension(f.path, 'mp4');
                } else if (type === 'image') {
                  return !hasExtension(f.path, 'mp4');
                } else if (type === 'image-static') {
                  return ['jpg', 'jpeg', 'png'].some((ext) => hasExtension(f.path, ext));
                }
                return true;
              })
              .map((media: any, index: number) => {
                const order = selected.findIndex((item: any) => item.id === media.id) + 1;
                const name = media.originalName || `${t('media', 'Media')} ${index + 1}`;
                const thumbnail = (
                  <span className="absolute inset-[4px] overflow-hidden rounded-[6px]">
                    {hasExtension(media.path, 'mp4') ? (
                      <VideoFrame url={mediaDirectory.set(media.path)} />
                    ) : (
                      <img
                        width="100%"
                        height="100%"
                        className="w-full h-full object-cover"
                        src={mediaDirectory.set(media.path)}
                        alt={standalone ? name : ''}
                      />
                    )}
                    <span
                      className={clsx(
                        'absolute bottom-[8px] start-[8px] end-[8px] truncate text-end text-[12px] rounded-[4px] px-[6px] bg-black/70 text-white',
                        !standalone && 'mobile:hidden',
                      )}
                    >
                      {media.originalName}
                    </span>
                  </span>
                );
                return (
                  <div
                    key={media.id}
                    className="group p-[3px] mobile:p-[6px] float-left w8-max mobile:!w-1/2 mobile:!max-w-[50%] aspect-square"
                  >
                    <div className="relative h-full w-full">
                      {standalone ? (
                        thumbnail
                      ) : (
                        <Button
                          variant="toolbar"
                          className="!absolute inset-0 w-full"
                          aria-label={name}
                          aria-pressed={order > 0}
                          onClick={addRemoveSelected(media)}
                        >
                          {thumbnail}
                          {order > 0 && (
                            <span className="absolute top-[8px] end-[8px] flex size-[24px] items-center justify-center rounded-full bg-forth text-white">
                              {order}
                            </span>
                          )}
                        </Button>
                      )}
                      {!order && (
                        <div
                          className={clsx(
                            'absolute top-0 end-0 rounded-full bg-newBgColorInner opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto',
                            standalone ? 'mobile:opacity-100 mobile:pointer-events-auto' : 'mobile:hidden',
                          )}
                        >
                          <Button
                            variant="icon"
                            aria-label={`${t('delete', 'Delete')} ${name}`}
                            onClick={deleteImage(media)}
                          >
                            <DeleteCircleIcon aria-hidden="true" />
                          </Button>
                        </div>
                      )}
                      <div
                        className={clsx(
                          'absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-[8px] bg-newBgColorInner opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto',
                          standalone ? 'mobile:opacity-100 mobile:pointer-events-auto' : 'mobile:hidden',
                        )}
                      >
                        <Button
                          variant="icon"
                          aria-label={`${t('preview', 'Preview')} ${name}`}
                          onClick={maximize(media)}
                        >
                          <ExpandIcon size={20} aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                  </div>
                );
              })}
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
        {!standalone && (
          <div className="flex justify-end mt-[32px] gap-[8px] mobile:flex-col mobile:mt-[16px] mobile:gap-[12px]">
            {!isLoading && !!data?.results?.length && (
              <div className="hidden mobile:flex gap-[8px] mobile:child:flex-1">
                {btn}
                <ThirdPartyMediaLibrary onImported={() => mutate()} />
              </div>
            )}
            <Button secondary onClick={() => modals.closeCurrent()} className="mobile:hidden">
              {t('cancel', 'Cancel')}
            </Button>
            {!isLoading && !!data?.results?.length && (
              <Button
                onClick={standalone ? () => {} : addMedia}
                disabled={selected.length === 0}
              >
                {t('add_selected_media', 'Add selected media')}
              </Button>
            )}
          </div>
        )}
      </div>
    </DropFiles>
  );
};
export const MultiMediaComponent: FC<{
  label: string;
  description: string;
  mediaNotAvailable?: boolean;
  dummy: boolean;
  allData: {
    content: string;
    id?: string;
    image?: Array<{
      id: string;
      path: string;
    }>;
  }[];
  value?: Array<{
    path: string;
    id: string;
  }>;
  text: string;
  name: string;
  error?: any;
  onOpen?: () => void;
  onClose?: () => void;
  toolBar?: React.ReactNode;
  // after the tools, outside of their scroll
  toolBarEnd?: React.ReactNode;
  toolsClassName?: string;
  toolsStyle?: React.CSSProperties;
  information?: React.ReactNode;
  insertInContent?: (media: Array<{ id: string; path: string }>) => void;
  onChange: (event: {
    target: {
      name: string;
      value?: Array<{
        id: string;
        path: string;
        alt?: string;
        thumbnail?: string;
        thumbnailTimestamp?: number;
      }>;
    };
  }) => void;
}> = (props) => {
  const {
    name,
    error,
    text,
    onChange,
    value,
    allData,
    dummy,
    toolBar,
    toolBarEnd,
    toolsClassName,
    toolsStyle,
    information,
    mediaNotAvailable,
    insertInContent,
  } = props;
  const user = useUser();
  const modals = useModals();
  const t = useT();
  useEffect(() => {
    if (value) {
      setCurrentMedia(value);
    }
  }, [value]);

  const [currentMedia, setCurrentMedia] = useState(value);
  const mediaDirectory = useMediaDirectory();
  const changeMedia = useCallback(
    (
      m:
        | {
            path: string;
            id: string;
          }
        | {
            path: string;
            id: string;
          }[],
    ) => {
      const mediaArray = Array.isArray(m) ? m : [m];
      if (insertInContent) {
        insertInContent(mediaArray);
        return;
      }

      const newMedia = [...(currentMedia || []), ...mediaArray];
      setCurrentMedia(newMedia);
      onChange({
        target: {
          name,
          value: newMedia,
        },
      });
    },
    [currentMedia, insertInContent],
  );
  const showModal = useCallback(() => {
    modals.openModal({
      title: t('media_library', 'Media Library'),
      askClose: false,
      closeOnEscape: true,
      fullScreen: true,
      size: mediaLibrarySize(),
      height: mediaLibrarySize(),
      children: (close) => (
        <MediaBox
          setMedia={changeMedia}
          closeModal={close}
          type={insertInContent ? 'image' : undefined}
        />
      ),
    });
  }, [changeMedia, insertInContent, t]);

  const clearMedia = useCallback(
    (topIndex: number) => () => {
      const newMedia = currentMedia?.filter((f, index) => index !== topIndex);
      setCurrentMedia(newMedia);
      onChange({
        target: {
          name,
          value: newMedia,
        },
      });
    },
    [currentMedia],
  );

  const designMedia = useCallback(() => {
    if (!!user?.tier?.ai && !dummy) {
      modals.openModal({
        askClose: false,
        title: t('design_media', 'Design Media'),
        size: '80%',
        children: (close) => <Polonto setMedia={changeMedia} closeModal={close} />,
      });
    }
  }, [changeMedia, t]);

  return (
    <>
      <div className="b1 flex flex-col gap-[8px] mobile:gap-[16px] rounded-bl-[8px] select-none w-full">
        <div className="flex gap-[10px] px-[12px] mobile:px-0 mobile:empty:hidden">
          {!!currentMedia?.length && (
            <ReactSortable
              list={currentMedia}
              setList={(value) => onChange({ target: { name: 'upload', value } })}
              className="flex gap-[10px] sortable-container"
              animation={200}
              swap={true}
              handle=".dragging"
            >
              {currentMedia.map((media, index) => (
                <div
                  key={media.id}
                  className="cursor-pointer rounded-[5px] w-[40px] h-[40px] mobile:w-[60px] mobile:h-[60px] mobile:rounded-[8px] border-2 mobile:border-0 border-tableBorder relative flex transition-[color,background-color,border-color,opacity,transform]"
                >
                  <DragHandleIcon className="z-[20] dragging absolute pe-[1px] pb-[3px] -start-[4px] -top-[4px] cursor-move" />

                  <div className="w-full h-full relative group">
                    <div
                      onClick={async () => {
                        modals.openModal({
                          title: t('media_settings', 'Media Settings'),
                          size: '720px',
                          children: (close) => (
                            <MediaComponentInner
                              media={media as any}
                              onClose={close}
                              onSelect={(value: any) => {
                                onChange({
                                  target: {
                                    name: 'upload',
                                    value: currentMedia.map((p) => {
                                      if (p.id === media.id) {
                                        return {
                                          ...p,
                                          ...value,
                                        };
                                      }
                                      return p;
                                    }),
                                  },
                                });
                              }}
                            />
                          ),
                        });
                      }}
                      className="absolute top-[50%] left-[50%] -translate-x-[50%] -translate-y-[50%] bg-black/80 rounded-[10px] opacity-0 group-hover:opacity-100 transition-opacity z-[9]"
                    >
                      <MediaSettingsIcon className="cursor-pointer relative z-[200]" />
                    </div>
                    {hasExtension(media?.path, 'mp4') ? (
                      <VideoFrame url={mediaDirectory.set(media?.path)} />
                    ) : (
                      <img
                        className="w-full h-full object-cover rounded-[4px] mobile:rounded-[8px]"
                        src={mediaDirectory.set(media?.path)}
                      />
                    )}
                  </div>

                  <CloseCircleIcon
                    onClick={clearMedia(index)}
                    className="absolute -end-[4px] -top-[4px] mobile:-end-[8px] mobile:-top-[8px] mobile:w-[24px] mobile:h-[24px] z-[20] rounded-full bg-white"
                  />
                </div>
              ))}
            </ReactSortable>
          )}
        </div>
        {/* on phones the info stays with the post, the tools can move to the bottom */}
        {information && <div className="hidden mobile:flex justify-end">{information}</div>}
        <div
          className={clsx(
            'flex gap-[8px] px-[12px] mobile:px-0 border-t border-newColColor mobile:border-t-0 w-full b1 text-textColor',
            toolsClassName,
          )}
          style={toolsStyle}
        >
          <div className="flex gap-[8px] mobile:gap-[4px] mobile:flex-1 mobile:min-w-0 mobile:overflow-x-auto mobile:scrollbar-none b1">
            {!mediaNotAvailable && (
              <div className="flex py-[10px] mobile:py-0 mobile:shrink-0 b2 items-center gap-[4px]">
                <div
                  onClick={showModal}
                  className="cursor-pointer h-[30px] mobile:h-[40px] mobile:min-w-[40px] rounded-[6px] mobile:rounded-[8px] justify-center items-center flex bg-newColColor mobile:bg-newSettings px-[8px]"
                >
                  <div className="flex gap-[8px] items-center">
                    <div>
                      <InsertMediaIcon className="mobile:w-[20px] mobile:h-[20px]" />
                    </div>
                    <div className="text-[10px] font-[600] maxMedia:hidden block">
                      {t('insert_media', 'Insert Media')}
                    </div>
                  </div>
                </div>
                <div
                  onClick={designMedia}
                  className="cursor-pointer h-[30px] rounded-[6px] justify-center items-center flex bg-newColColor px-[8px] mobile:hidden"
                >
                  <div className="flex gap-[5px] items-center">
                    <div>
                      <DesignMediaIcon />
                    </div>
                    <div className="text-[10px] font-[600] iconBreak:hidden block">
                      {t('design_media', 'Design Media')}
                    </div>
                  </div>
                </div>

                {!insertInContent && <ThirdPartyMedia allData={allData} onChange={changeMedia} />}

                {!!user?.tier?.ai && (
                  <>
                    <AiImage value={text} onChange={changeMedia} />
                    {!insertInContent && <AiVideo value={text} onChange={changeMedia} />}
                  </>
                )}
              </div>
            )}
            {!mediaNotAvailable && (
              <div
                className={clsx(
                  'text-newColColor h-full flex items-center mobile:shrink-0 mobile:px-[4px]',
                  !toolBar && 'mobile:hidden',
                )}
              >
                <VerticalDividerIcon />
              </div>
            )}
            {!!toolBar && (
              <div className="flex py-[10px] mobile:py-0 mobile:shrink-0 b2 items-center gap-[4px]">
                {toolBar}
              </div>
            )}
            {!!toolBar && (
              <div className="hidden mobile:block sticky end-0 shrink-0 w-[40px] pointer-events-none bg-gradient-to-l rtl:bg-gradient-to-r from-newBgColorInner" />
            )}
          </div>
          {toolBarEnd}
          {information && (
            <div className="flex-1 justify-end flex py-[10px] mobile:hidden b2 items-center gap-[4px]">
              {information}
            </div>
          )}
        </div>
      </div>
      <div className="text-[12px] text-red-400">{error}</div>
    </>
  );
};
export const MediaComponent: FC<{
  label: string;
  description: string;
  value?: {
    path: string;
    id: string;
  };
  name: string;
  onChange: (event: {
    target: {
      name: string;
      value?: {
        id: string;
        path: string;
      };
    };
  }) => void;
  type?: 'image' | 'video';
  width?: number;
  height?: number;
}> = (props) => {
  const t = useT();

  const { name, type, label, description, onChange, value, width, height } = props;
  const { getValues } = useSettings();
  const user = useUser();
  useEffect(() => {
    const settings = getValues()[props.name];
    if (settings) {
      setCurrentMedia(settings);
    }
  }, []);
  const [currentMedia, setCurrentMedia] = useState(value);
  const modals = useModals();
  const mediaDirectory = useMediaDirectory();

  const showDesignModal = useCallback(() => {
    modals.openModal({
      title: t('media_editor', 'Media Editor'),
      askClose: false,
      closeOnEscape: true,
      fullScreen: true,
      size: 'calc(100% - 80px)',
      height: 'calc(100% - 80px)',
      children: (close) => (
        <Polonto width={width} height={height} setMedia={changeMedia} closeModal={close} />
      ),
    });
  }, [t]);
  const changeMedia = useCallback((m: { path: string; id: string }[]) => {
    setCurrentMedia(m[0]);
    onChange({
      target: {
        name,
        value: m[0],
      },
    });
  }, []);
  const showModal = useCallback(() => {
    modals.openModal({
      title: t('media_library', 'Media Library'),
      askClose: false,
      closeOnEscape: true,
      fullScreen: true,
      size: mediaLibrarySize(),
      height: mediaLibrarySize(),
      children: (close) => <MediaBox setMedia={changeMedia} closeModal={close} type={type} />,
    });
  }, [t]);
  const clearMedia = useCallback(() => {
    setCurrentMedia(undefined);
    onChange({
      target: {
        name,
        value: undefined,
      },
    });
  }, [value]);
  return (
    <div className="flex flex-col gap-[8px]">
      <div className="text-[14px]">{label}</div>
      <div className="text-[12px]">{description}</div>
      {!!currentMedia && (
        <div className="my-[20px] cursor-pointer w-[200px] h-[200px] border-2 border-tableBorder">
          <img
            className="w-full h-full object-cover"
            src={currentMedia.path}
            onClick={() => window.open(mediaDirectory.set(currentMedia.path))}
          />
        </div>
      )}
      <div className="flex gap-[5px]">
        <Button onClick={showModal}>{t('select', 'Select')}</Button>
        <Button variant="editor" onClick={showDesignModal} className="mobile:hidden">
          {t('editor', 'Editor')}
        </Button>
        <Button secondary={true} onClick={clearMedia}>
          {t('clear', 'Clear')}
        </Button>
      </div>
    </div>
  );
};
