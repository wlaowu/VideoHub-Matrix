'use client';

import { isMatrixProvider } from '@gitroom/helpers/matrix/runtime';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useCallback } from 'react';
import useSWR from 'swr';

export const useIntegrationList = () => {
  const fetch = useFetch();

  const load = useCallback(async (path: string) => {
    const response = await fetch(path);
    if (!response.ok) throw new Error('Cannot load channels');
    const { integrations } = await response.json();
    return integrations.filter((channel: { identifier: string }) =>
      isMatrixProvider(channel?.identifier)
    );
  }, [fetch]);

  return useSWR('/integrations/list', load, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    revalidateIfStale: false,
    revalidateOnMount: true,
    refreshWhenHidden: false,
    refreshWhenOffline: false,
    fallbackData: [],
  });
};