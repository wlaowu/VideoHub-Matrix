'use client';

import { FC, useCallback, useMemo } from 'react';
import { UtcToLocalDateRender } from '@gitroom/react/helpers/utc.date.render';
import { Button, Pagination, paginationLabels, Table } from '@gitroom/frontend/components/matrix/ui';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import ReactLoading from '@gitroom/frontend/components/layout/loading';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export const UpDown: FC<{
  name: string;
  param: string;
}> = (props) => {
  const { name, param } = props;
  const router = useRouter();
  const searchParams = useSearchParams();
  const state = useMemo(() => {
    const newName = searchParams.get('key');
    const newState = searchParams.get('state');
    if (newName != param) {
      return 'none';
    }
    return newState as 'asc' | 'desc';
  }, [searchParams, name, param]);
  const changeStateUrl = useCallback(
    (newState: string) => {
      const query =
        newState === 'none' ? `` : `?key=${param}&state=${newState}`;
      router.replace(`/analytics${query}`);
    },
    [state, param]
  );
  const changeState = useCallback(() => {
    changeStateUrl(
      state === 'none' ? 'desc' : state === 'desc' ? 'asc' : 'none'
    );
  }, [state, param]);
  return (
    <Button variant="toolbar" onClick={changeState}>
      <span>{name}</span>
      <svg
        width="12"
        height="16"
        viewBox="0 0 12 16"
        fill="currentColor"
        aria-hidden="true"
        className="shrink-0"
      >
        {state !== 'desc' && <path d="M1 7 6 2l5 5z" />}
        {state !== 'asc' && <path d="m1 9 5 5 5-5z" />}
      </svg>
    </Button>
  );
};
export const StarsTableComponent = () => {
  const t = useT();
  const fetch = useFetch();
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedPage = Number(searchParams.get('page'));
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const key = searchParams.get('key');
  const state = searchParams.get('state');
  const { data: stars, isLoading: loading } = useSWR(
    ['/analytics/stars', page, key, state] as const,
    async ([path]) => {
      const response = await fetch(path, {
        body: JSON.stringify({ page, ...(key && state ? { key, state } : {}) }),
        method: 'POST',
      });
      return response.json();
    },
    {
      revalidateOnReconnect: false,
      revalidateOnFocus: false,
      refreshWhenHidden: false,
      revalidateIfStale: false,
    }
  );
  const renderMediaLink = useCallback((date: string) => {
    const local = fromUtc(date);
    const weekNumber = local.isoWeek();
    const year = local.year();
    return `/launches?week=${weekNumber}&year=${year}`;
  }, []);
  const changePage = (next: number) => {
    const query = new URLSearchParams(searchParams.toString());
    query.set('page', String(next));
    router.replace(`/analytics?${query.toString()}`, { scroll: false });
  };
  const title = t('stars_per_day', 'Stars per day');
  const columns = [
    ['login', t('repository', 'Repository')],
    ['date', t('date', 'Date')],
    ['totalStars', t('total_stars', 'Total Stars')],
    ['totalForks', t('total_forks', 'Total Forks')],
    ['stars', t('stars', 'Stars')],
    ['forks', t('forks', 'Forks')],
  ];
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-[16px] min-h-[426px]">
      <div className="text-textColor flex flex-wrap gap-[8px] items-center select-none">
        <h2 className="text-[24px]">{title}</h2>
        <Pagination
          variant="compact"
          labels={paginationLabels(t)}
          page={page}
          hasNextPage={stars?.stars?.length === 10}
          disabled={loading}
          onChange={changePage}
        />
        <div>
          {loading && (
            <ReactLoading type="spin" color="#fff" width={20} height={20} />
          )}
        </div>
      </div>
      <div className="min-w-0 flex-1" aria-busy={loading}>
        {stars?.stars?.length ? (
          <Table label={title} minWidth={860}>
            <thead>
              <tr>
                {columns.map(([param, name]) => (
                  <th
                    key={param}
                    scope="col"
                    aria-sort={
                      key === param && (state === 'asc' || state === 'desc')
                        ? state === 'asc' ? 'ascending' : 'descending'
                        : undefined
                    }
                  >
                    <UpDown name={name} param={param} />
                  </th>
                ))}
                <th scope="col">
                  <span className="flex min-h-[32px] items-center">{t('media', 'Media')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {stars?.stars?.map((p: any) => (
                <tr key={p.date}>
                  <td>{p.login}</td>
                  <td>
                    <UtcToLocalDateRender date={p.date} format="DD/MM/YYYY" />
                  </td>
                  <td>{p.totalStars}</td>
                  <td>{p.totalForks}</td>

                  <td>{p.stars}</td>
                  <td>{p.forks}</td>
                  <td>
                    <Link href={renderMediaLink(p.date)} className="underline">
                      {t('check_launch', 'Check Launch')}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        ) : loading ? null : (
          <div className="py-[24px] px-[16px]">
            {t(
              'load_your_github_repository_from_settings_to_see_analytics',
              'Load your GitHub repository from settings to see analytics'
            )}
          </div>
        )}
      </div>
    </div>
  );
};
