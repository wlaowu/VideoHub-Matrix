'use client';

import React, { FC, useCallback, useMemo, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { useDebounce } from 'use-debounce';
import { Button, Input } from '@gitroom/frontend/components/matrix/ui';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import {
  CalendarContext,
  useCalendar,
} from '@gitroom/frontend/components/launches/calendar.context';
import {
  CalendarItem,
  usePostActions,
} from '@gitroom/frontend/components/launches/calendar';
import { SelectCustomer } from '@gitroom/frontend/components/launches/select.customer';
import { SelectChannels } from '@gitroom/frontend/components/launches/select.channels';
import { DNDProvider } from '@gitroom/frontend/components/launches/helpers/dnd.provider';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import {
  fromUtc,
  newDayjs,
} from '@gitroom/frontend/components/layout/set.timezone';
import { isUSCitizen } from '@gitroom/frontend/components/launches/helpers/isuscitizen.utils';

const useSearchPosts = (params: string) => {
  const fetch = useFetch();
  const load = useCallback(async () => {
    return (await fetch(`/posts/search?${params}`)).json();
  }, [params]);
  return useSWR(`/posts-search-${params}`, load, {
    revalidateOnFocus: false,
  });
};

const SearchPostsPage: FC<{
  params: string;
  cursor: number;
  isLast: boolean;
  onMutate: () => void;
  loadMore: (cursor: number) => void;
}> = ({ params, cursor, isLast, onMutate, loadMore }) => {
  const t = useT();
  const user = useUser();
  const { integrations } = useCalendar();
  const modal = useModals();
  const { data, isLoading } = useSearchPosts(`${params}&cursor=${cursor}`);
  const {
    editPost,
    deletePost,
    copyDebugJson,
    openStatistics,
    openMissingRelease,
    openPost,
  } = usePostActions(onMutate, () => modal.closeById('add-edit-modal'));

  if (isLoading) {
    return (
      <div className="text-textColor text-center py-[20px]">
        {t('loading', 'Loading...')}
      </div>
    );
  }

  if (!data?.posts?.length && !data?.hasMore) {
    return (
      <div className="text-textColor text-center py-[20px]">
        {cursor
          ? t('no_more_posts_found', 'No more posts found')
          : t('no_posts_found', 'No posts found')}
      </div>
    );
  }

  return (
    <>
      {(data?.posts || []).map((post: any) => (
        <div key={post.id} className="flex flex-col gap-[4px]">
          <div className="text-textColor/50 text-[12px]">
            {fromUtc(post.publishDate).format(
              isUSCitizen() ? 'MM/DD/YYYY hh:mm A' : 'DD/MM/YYYY HH:mm'
            )}
          </div>
          <CalendarItem
            display="day"
            isBeforeNow={false}
            date={fromUtc(post.publishDate)}
            state={post.state}
            statistics={openStatistics(post.id)}
            missingRelease={openMissingRelease(post.id)}
            openPost={openPost(post)}
            editPost={editPost(post, false)}
            duplicatePost={editPost(post, true)}
            copyDebugJson={user?.isSuperAdmin ? copyDebugJson(post) : undefined}
            post={post}
            integrations={integrations}
            deletePost={deletePost(post)}
          />
        </div>
      ))}
      {isLast && data?.hasMore && (
        <Button secondary className="self-center" onClick={() => loadMore(data.cursor)}>
          {t('load_more', 'Load more')}
        </Button>
      )}
    </>
  );
};

const SearchPostsContent: FC = () => {
  const t = useT();
  const calendar = useCalendar();
  const [keywords, setKeywords] = useState('');
  const [debouncedKeywords] = useDebounce(keywords.trim(), 300);
  const [customer, setCustomer] = useState(calendar.customer);
  const [selectedChannels, setSelectedChannels] = useState(
    calendar.selectedChannels
  );
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const { mutate } = useSWRConfig();

  const params = useMemo(() => {
    return new URLSearchParams({
      keywords: debouncedKeywords,
      customer: customer || '',
      ...(selectedChannels ? { integrations: selectedChannels.join(',') } : {}),
      ...(startDate
        ? { startDate: newDayjs(startDate).startOf('day').utc().format() }
        : {}),
      ...(endDate
        ? { endDate: newDayjs(endDate).endOf('day').utc().format() }
        : {}),
    }).toString();
  }, [debouncedKeywords, customer, selectedChannels, startDate, endDate]);

  const [paging, setPaging] = useState({ params, cursors: [0] });
  const cursors = paging.params === params ? paging.cursors : [0];
  const loadMore = useCallback(
    (next: number) => setPaging({ params, cursors: [...cursors, next] }),
    [params, cursors]
  );

  const changeCustomer = useCallback((value: string) => {
    setCustomer(value);
    setSelectedChannels(null);
  }, []);

  const onMutate = useCallback(() => {
    setPaging({ params, cursors: [0] });
    mutate(
      (key: string) =>
        typeof key === 'string' && key.startsWith('/posts-search-'),
      undefined,
      { revalidate: true }
    );
  }, [mutate, params]);

  const searchLabel = t('search_posts_placeholder', 'Search posts by keywords');
  const filterButtons = (
    <>
      <SelectCustomer
        customer={customer as string}
        onChange={changeCustomer}
        integrations={calendar.integrations}
      />
      <SelectChannels />
    </>
  );

  return (
    <CalendarContext.Provider
      value={{
        ...calendar,
        customer,
        selectedChannels,
        setSelectedChannels,
      }}
    >
      <div className="flex flex-col gap-[16px] text-textColor">
        <div className="flex flex-row gap-[8px] items-center">
          <div className="min-w-0 flex-1">
            <Input
              name="post-keywords"
              label=""
              aria-label={searchLabel}
              disableForm
              removeError
              type="text"
              autoFocus
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              placeholder={searchLabel}
            />
          </div>
          <div className="hidden mobile:contents">{filterButtons}</div>
        </div>
        <div className="flex flex-row flex-wrap gap-[8px] items-end">
          <div className="contents mobile:hidden">{filterButtons}</div>
          <div className="flex min-w-0 flex-wrap gap-[8px] mobile:w-full">
            <div className="min-w-0 flex-1 basis-[152px]">
              <Input
                type="date"
                name="post-start-date"
                label={t('search_posts_from', 'From')}
                disableForm
                removeError
                value={startDate}
                max={endDate || undefined}
                onChange={(e) => setStartDate(e.target.value)}
              />
            </div>
            <div className="min-w-0 flex-1 basis-[152px]">
              <Input
                type="date"
                name="post-end-date"
                label={t('search_posts_to', 'To')}
                disableForm
                removeError
                value={endDate}
                min={startDate || undefined}
                onChange={(e) => setEndDate(e.target.value)}
              />
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-[10px] max-h-[60vh] overflow-auto -mx-[10px] px-[10px] pb-[2px] scrollbar scrollbar-thumb-fifth scrollbar-track-newBgColor">
          {debouncedKeywords.length < 2 ? (
            <div className="text-textColor/50 text-center py-[20px]">
              {t(
                'search_posts_hint',
                'Type at least 2 characters to search your posts'
              )}
            </div>
          ) : (
            cursors.map((cursor, index) => (
              <SearchPostsPage
                key={cursor}
                params={params}
                cursor={cursor}
                isLast={index === cursors.length - 1}
                onMutate={onMutate}
                loadMore={loadMore}
              />
            ))
          )}
        </div>
      </div>
    </CalendarContext.Provider>
  );
};

export const SearchPostsModal: FC<{ calendar: any }> = ({ calendar }) => {
  return (
    <CalendarContext.Provider value={calendar}>
      <DNDProvider>
        <SearchPostsContent />
      </DNDProvider>
    </CalendarContext.Provider>
  );
};
