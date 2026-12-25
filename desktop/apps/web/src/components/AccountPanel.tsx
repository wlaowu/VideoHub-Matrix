import { useEffect, useState } from 'react';
import { ChevronDown, FileKey2 } from 'lucide-react';
import { AccountPanelLayout, expiry } from './AccountPanelLayout';
import type { AccountStatus } from '../../../../contracts/publisher';
import { publisherApi } from '../api/publisher';
import type { PublisherState } from '../hooks/usePublisher';
import { Button } from './ui';
import { LicenseImport } from './LicenseImport';
import { LicenseRecoveryDialog } from './LicenseRecoveryDialog';
import { useLicenseStatus } from '../hooks/useLicenseStatus';
export function AccountPanel({
  account,
  state,
  standalone = false,
}: {
  account: AccountStatus;
  state: PublisherState;
  standalone?: boolean;
}) {
  const access = account.access;
  const [expanded, setExpanded] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const license = useLicenseStatus(account, state.busy);
  const deviceMismatch = license.data?.reason === 'device_mismatch';
  const recoveryRelevant =
    !access?.canStart && (license.data?.recoveryAvailable || access?.state === 'active');
  useEffect(() => setRecoveryOpen(false), [account.session_scope]);
  const preciseLabel =
    license.data?.reason === 'device_mismatch'
      ? '原授权绑定在其他设备'
      : license.data?.reason === 'expired'
        ? '发布授权已到期'
        : license.data?.reason === 'revoked'
          ? '授权文件已撤销'
          : license.data?.reason === 'registered'
            ? '发布业务尚未开通'
            : license.data?.reason === 'available' && !access?.canStart
              ? '授权有效，请刷新账号状态'
              : null;
  const accessLabel =
    preciseLabel ??
    (!access
      ? '授权状态未知'
      : access.operatorExempt
        ? '管理员授权'
        : access.state === 'suspended'
          ? '授权已暂停'
          : access.canStart
            ? '发布业务已开通'
            : '发布业务未开通或已到期');
  const accessTone = !access
    ? 'unknown'
    : access.operatorExempt
      ? 'allowed'
      : access.state === 'suspended'
        ? 'warning'
        : access.canStart
          ? 'allowed'
          : 'warning';
  const licenseOperation = (
    <section className="account-license-operation" aria-label="授权文件">
      <div className="account-license-file-row">
        <FileKey2 size={22} aria-hidden="true" />
        <div>
          <strong>
            {access?.canStart || deviceMismatch ? '管理授权文件' : '使用授权文件激活'}
          </strong>
          <p>选择平台签发的 Publisher LIC 文件，联网校验后生效。</p>
        </div>
        {(access?.canStart || deviceMismatch) && (
          <Button
            disabled={state.busy}
            aria-expanded={expanded}
            aria-controls="publisher-license-import"
            onClick={() => setExpanded(!expanded)}
          >
            更新授权
            <ChevronDown size={16} className={expanded ? 'is-expanded' : ''} aria-hidden="true" />
          </Button>
        )}
      </div>
      {((!access?.canStart && !deviceMismatch) || expanded) && (
        <div id="publisher-license-import">
          <LicenseImport
            key={account.session_scope}
            busy={state.busy}
            sessionScope={account.session_scope}
            submit={async (content, scope) =>
              (await state.perform(() => publisherApi.importLicense(content, scope))).ok
            }
          />
        </div>
      )}
    </section>
  );
  return (
    <>
      <AccountPanelLayout
        account={account}
        standalone={standalone}
        busy={state.busy}
        refresh={() => void state.perform(publisherApi.refresh)}
        error={state.error || undefined}
        message={account.message || undefined}
        accessLabel={accessLabel}
        accessTone={accessTone}
        accessExpiry={
          access?.operatorExempt
            ? '不受业务期限限制'
            : access?.canStart && access.expiresAt === null
              ? '长期有效'
              : expiry(access?.expiresAt)
        }
        workspaceReady={state.snapshot?.workspace_ready}
        loginExpiresAt={account.expires_at}
        authorizationControls={
          <>
            {!standalone &&
              access &&
              !access.canStart &&
              !access.operatorExempt &&
              !deviceMismatch && (
                <p className="hint">
                  导入服务提供方签发的 Publisher 授权文件，验证后开通发布业务。
                </p>
              )}
            {recoveryRelevant && (
              <div className="account-recovery-entry">
                <p className="hint">
                  {license.data?.reason === 'device_mismatch'
                    ? '原有效期仍保留。验证账号与邮箱后，可恢复到当前电脑。'
                    : '重装或更换电脑后，可验证账号与邮箱，恢复原有效授权。'}
                </p>
                <Button
                  variant={deviceMismatch ? 'primary' : 'secondary'}
                  disabled={state.busy || !account.online}
                  onClick={() => setRecoveryOpen(true)}
                >
                  恢复此设备授权
                </Button>
              </div>
            )}
            {licenseOperation}
            {license.error && !access?.canStart && (
              <p className="hint">授权详情暂不可用：{license.error}</p>
            )}
          </>
        }
      />
      {recoveryOpen && (
        <LicenseRecoveryDialog
          state={state}
          email={account.account?.email ?? ''}
          close={() => setRecoveryOpen(false)}
        />
      )}
    </>
  );
}
