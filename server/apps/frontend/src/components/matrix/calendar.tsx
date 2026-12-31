'use client';

import { useUser } from '@gitroom/frontend/components/layout/user.context';
import {
  AccessDeniedState,
  Button,
  MatrixLoadingState,
} from '@gitroom/frontend/components/matrix/ui';
import { Eye, TriangleAlert } from 'lucide-react';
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
        <div className="vh-box vh-date-message" role="alert">
          <TriangleAlert size={24} aria-hidden />
          <strong>{t('channel_load_error', 'Unable to load channels.')}</strong>
          <Button secondary loading={isValidating} onClick={() => void mutate()}>
            {t('try_again', 'Try again')}
          </Button>
        </div>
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

export function MembersPage() {
  const user = useUser();
  if (!isMatrixAdmin(user))
    return (
      <AccessDeniedState
        title="无法管理成员与频道"
        description="当前账号没有成员和频道管理权限。"
      />
    );
  return <MemberTools orgName={user.orgName} />;
}
function MemberTools({ orgName }: { orgName: string }) {
  const { isLoading, error, data, mutate } = useIntegrationList();
  if (isLoading) return <MatrixLoadingState label="正在核对频道权限…" />;
  if (error) return <p role="alert">无法核实频道权限。</p>;
  return (
    <>
      <div className="vh-heading">
        <div>
          <h1>成员与频道</h1>
          <p>管理运营账号与已有频道的负责人</p>
        </div>
      </div>
      <div className="vh-box">
        <AccessPanel orgName={orgName} channels={data} reload={() => mutate()} standalone />
      </div>
    </>
  );
}
