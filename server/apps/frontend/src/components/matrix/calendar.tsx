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

  const { isLoading, error, data, mutate } = useIntegrationList();
  if (isLoading) return <LoadingComponent />;
  if (error) {
    return <div role="alert">{t('channel_load_error', 'Unable to load channels.')}</div>;
  }
  const channels: Integrations[] = data;
  return (
    <DNDProvider>
      <CalendarWeekProvider integrations={channels} readOnly defaultDisplay="day">
        <div className="vh-calendar">
          <div className="vh-heading">
            <div>
              <h1>发布日历</h1>
              <p>
                YouTube · {t('read_only', 'Read only')} ·{' '}
                {channels.length === 0
                  ? t('no_channels', 'No channels yet')
                  : channels.length === 1
                  ? channels[0].name
                  : '已授权频道 ' + channels.length}
              </p>
            </div>
          </div>
          <div className="vh-calendar-content vh-box" data-matrix-theme="emerald">
            <Filters />
            <div className="flex-1 flex">
              <Calendar />
            </div>
          </div>
        </div>
      </CalendarWeekProvider>
    </DNDProvider>
  );
}

export function MembersPage() {
  const user = useUser();
  if (!isMatrixAdmin(user)) return <p role="alert">仅矩阵管理员可管理成员与频道。</p>;
  return <MemberTools orgName={user.orgName} />;
}
function MemberTools({ orgName }: { orgName: string }) {
  const { isLoading, error, data, mutate } = useIntegrationList();
  if (isLoading) return <LoadingComponent />;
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
