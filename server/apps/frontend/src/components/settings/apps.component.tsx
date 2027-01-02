'use client';

import { FC, useState } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { DeveloperComponent } from '@gitroom/frontend/components/developer/developer.component';
import { ApprovedAppsComponent } from '@gitroom/frontend/components/approved-apps/approved-apps.component';
import { Button } from '@gitroom/frontend/components/matrix/ui';

export const AppsComponent: FC<{ canManageApps: boolean }> = ({ canManageApps }) => {
  const t = useT();
  const [subTab, setSubTab] = useState<'apps' | 'approved_apps'>('apps');
  const current = canManageApps ? subTab : 'approved_apps';

  return (
    <div className="flex flex-col gap-[20px]">
      <h3 className="text-[20px]">{t('apps', 'Apps')}</h3>
      {canManageApps && (
        <div className="flex gap-[6px]">
          {(['apps', 'approved_apps'] as const).map((tab) => (
            <Button
              key={tab}
              type="button"
              onClick={() => setSubTab(tab)}
              secondary={current !== tab}
            >
              {tab === 'apps' ? t('apps', 'Apps') : t('approved_apps', 'Approved Apps')}
            </Button>
          ))}
        </div>
      )}
      {current === 'apps' && <DeveloperComponent />}
      {current === 'approved_apps' && <ApprovedAppsComponent />}
    </div>
  );
};
