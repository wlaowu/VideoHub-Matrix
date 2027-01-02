'use client';

import { MatrixLoadingState, ReadFailure } from '@gitroom/frontend/components/matrix/ui';
import { Eye } from 'lucide-react';

import { Calendar } from '@gitroom/frontend/components/launches/calendar';
import {
  CalendarWeekProvider,
  type Integrations,
} from '@gitroom/frontend/components/launches/calendar.context';
import { Filters } from '@gitroom/frontend/components/launches/filters';
import { DNDProvider } from '@gitroom/frontend/components/launches/helpers/dnd.provider';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import '@gitroom/frontend/components/launches/calendar.schedule.css';

// Mount just the Postiz calendar and list. The upstream launch page also
// installs onboarding, channel authorization and publishing actions.
export function MatrixCalendar() {
  const t = useT();

  const { isLoading, isValidating, error, data, mutate } = useIntegrationList();
  const channels: Integrations[] = data;
  return (
    <div className="vh-calendar">
      <div className="vh-heading">
        <div className="min-w-0">
          <div className="vh-date-title">
            <h1>发布日历</h1>
            <span>
              <Eye size={14} aria-hidden />
              {t('read_only', 'Read only')}
            </span>
          </div>
          {!isLoading && !error && (
            <p>
              YouTube ·{' '}
              {channels.length === 0
                ? t('no_channels', 'No channels yet')
                : channels.length === 1
                ? channels[0].name
                : '已授权频道 ' + channels.length}
            </p>
          )}
        </div>
      </div>
      {isLoading ? (
        <MatrixLoadingState label="正在读取频道…" />
      ) : error ? (
        <ReadFailure
          description={t('channel_load_error', '无法读取频道。')}
          label={t('try_again', '重试')}
          busy={isValidating}
          onRetry={() => void mutate()}
        />
      ) : (
        <DNDProvider>
          <CalendarWeekProvider integrations={channels} readOnly defaultDisplay="day">
            <div className="vh-calendar-content vh-box" data-matrix-theme="emerald">
              <Filters />
              <div className="vh-date-viewport">
                <Calendar />
              </div>
            </div>
          </CalendarWeekProvider>
        </DNDProvider>
      )}
    </div>
  );
}
