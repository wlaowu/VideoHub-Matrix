'use client';

import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { isMatrixAdmin } from '@gitroom/frontend/matrix/web';
import { AccessPanel } from './access';
import { Calendar } from '@gitroom/frontend/components/launches/calendar';
import {
  CalendarWeekProvider,
  type Integrations,
} from '@gitroom/frontend/components/launches/calendar.context';
import { Filters } from '@gitroom/frontend/components/launches/filters';
import { DNDProvider } from '@gitroom/frontend/components/launches/helpers/dnd.provider';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

// Mount just the Postiz calendar and list. The upstream launch page also
// installs onboarding, channel authorization and publishing actions.
export function MatrixCalendar() {
  const t = useT();
  const user = useUser();
  const { isLoading, error, data, mutate } = useIntegrationList();
  if (isLoading) return <LoadingComponent />;
  if (error) {
    return <div role="alert">{t('channel_load_error', 'Unable to load channels.')}</div>;
  }
  const channels: Integrations[] = data;
  return (
    <DNDProvider>
      <CalendarWeekProvider integrations={channels} readOnly>
        <div
          data-matrix-theme="emerald"
          className="flex-1 min-w-0 flex-col flex p-[20px] mobile:p-[12px] gap-[12px] mobile:min-h-[600px]"
        >
          <div className="text-[14px]">
            YouTube · {t('read_only', 'Read only')} ·{' '}
            {channels.length === 0
              ? t('no_channels', 'No channels yet')
              : channels.length === 1
              ? channels[0].name
              : t('channels', 'Channels') + ' (' + channels.length + ')'}
          </div>
          {isMatrixAdmin(user) && (
            <AccessPanel orgName={user.orgName} channels={data} reload={() => mutate()} />
          )}
          <Filters />
          <div className="flex-1 flex">
            <Calendar />
          </div>
        </div>
      </CalendarWeekProvider>
    </DNDProvider>
  );
}
