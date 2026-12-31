'use client';

import { useUser } from '@gitroom/frontend/components/layout/user.context';
import {
  AccessDeniedState,
  MatrixLoadingState,
  ReadFailure,
} from '@gitroom/frontend/components/matrix/ui';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { isMatrixAdmin } from '@gitroom/frontend/matrix/web';
import { AccessPanel } from './access';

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
  const { isLoading, isValidating, error, data, mutate } = useIntegrationList();
  if (isLoading) return <MatrixLoadingState heading="成员与频道" label="正在核对频道权限…" />;
  if (error)
    return (
      <ReadFailure
        heading="成员与频道"
        description="无法核实频道权限。"
        busy={isValidating}
        onRetry={() => void mutate()}
      />
    );
  return (
    <>
      <div className="vh-heading">
        <h1>成员与频道</h1>
      </div>
      <div className="vh-box">
        <AccessPanel orgName={orgName} channels={data} reload={() => mutate()} standalone />
      </div>
    </>
  );
}
