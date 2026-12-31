'use client';

import React from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import dynamic from 'next/dynamic';
import AuthenticationComponent from '@gitroom/frontend/components/settings/authentication.component';
import EmailNotificationsComponent from '@gitroom/frontend/components/settings/email-notifications.component';
import ShortlinkPreferenceComponent from '@gitroom/frontend/components/settings/shortlink-preference.component';
import AutoLinkPreviewComponent from '@gitroom/frontend/components/settings/auto-link-preview.component';
import DeleteAccountComponent from '@gitroom/frontend/components/settings/delete-account.component';
import './settings.css';

const MetricComponent = dynamic(
  () => import('@gitroom/frontend/components/settings/metric.component'),
  {
    ssr: false,
  },
);

export const GlobalSettings = () => {
  const t = useT();
  return (
    <main className="vh-settings-page">
      <h1 className="vh-settings-title">{t('global_settings', 'Global Settings')}</h1>
      <AuthenticationComponent />
      <MetricComponent />
      <EmailNotificationsComponent />
      <ShortlinkPreferenceComponent />
      <AutoLinkPreviewComponent />
      <DeleteAccountComponent />
    </main>
  );
};
