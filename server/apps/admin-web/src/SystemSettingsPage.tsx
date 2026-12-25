import { PageHeader } from './shared';
import { ReviewContactsPage } from './ReviewContactsPage';

export function SystemSettingsPage() {
  return (
    <>
      <PageHeader title="系统设置" description="管理桌面客户端的注册审核设置。" />
      <ReviewContactsPage />
    </>
  );
}
