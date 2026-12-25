import { useState } from 'react';
import { api, type QueryState } from './member-api';
import { Alert, Badge, Button, Card, Modal, Notice, useMutation } from './shared';

export interface AuthorizationResponse {
  state: 'active' | 'inactive' | 'missing' | 'unavailable' | 'not_provisioned' | 'binding_conflict';
  account_state?: string;
  key_active?: boolean;
  awaiting_card?: boolean;
}

const states: Record<AuthorizationResponse['state'], string> = {
  active: 'Key 可用',
  inactive: 'Key 不可用',
  missing: '绑定不可见',
  unavailable: '暂时无法查询',
  not_provisioned: '尚未确认开户',
  binding_conflict: '中转账户绑定冲突',
};

export function ModelAccess({
  path,
  authorization,
  syncPending,
  revokeCardId,
  bindingConflict,
  hasKey,
  canOpen,
  refresh,
}: {
  path: string;
  authorization: QueryState<AuthorizationResponse>;
  syncPending: boolean;
  revokeCardId?: string;
  bindingConflict: boolean;
  hasKey: boolean;
  canOpen: boolean;
  refresh: () => void;
}) {
  const [title, setTitle] = useState<string | null>(null);
  const [message, setMessage] = useState('');
  const [warning, setWarning] = useState('');
  const mutation = useMutation();
  const remote = authorization.data;
  const status =
    remote?.account_state === 'deleted'
      ? '账户已删除'
      : remote?.account_state === 'disabled'
        ? '账户已停用'
        : remote?.state === 'inactive' && remote.awaiting_card
          ? '已开户（待绑卡激活）'
          : remote
            ? states[remote.state]
            : bindingConflict
              ? states.binding_conflict
              : states.unavailable;
  const action = revokeCardId ? '重试撤权' : hasKey && syncPending ? '重试同步' : '确认中转开户';

  function reconcile() {
    setMessage('');
    setWarning('');
    void mutation.run(async () => {
      try {
        if (revokeCardId) {
          const result = await api<{ sync_pending: boolean }>('/cards/' + revokeCardId + '/sync', {
            data: {},
          });
          if (result.sync_pending) setWarning('中转撤权待核对，请稍后刷新。');
          else setMessage('中转已确认当前授权状态。');
          return;
        }
        const result = await api<{ key_ready: boolean; key_error?: string }>(path + '/open', {
          data: {},
        });
        if (!result.key_ready) setWarning(result.key_error || '中转开户或授权待核对，请稍后刷新。');
        else setMessage('中转已开户，授权同步状态已刷新。');
      } finally {
        refresh();
      }
    });
  }

  return (
    <>
      <div className="vb-tray">
        <Card
          title="PowerTokens 授权"
          actions={
            (canOpen || revokeCardId) && (
              <Button
                onClick={() => {
                  setTitle(action);
                  reconcile();
                }}
              >
                {action}
              </Button>
            )
          }
        >
          <div className="story-status-row" aria-live="polite">
            {authorization.loading ? (
              <span className="subtle" role="status">
                正在查询授权…
              </span>
            ) : (
              <Badge tone={status === states.active && !syncPending ? 'success' : 'warning'}>
                {status}
              </Badge>
            )}
            {syncPending && (
              <Badge tone="warning">
                {revokeCardId ? '中转撤权待核对' : hasKey ? '授权待同步' : '开户待确认'}
              </Badge>
            )}
          </div>
          <Alert>{authorization.error}</Alert>
        </Card>
      </div>
      {title && (
        <Modal title={title} closeDisabled={mutation.pending} onClose={() => setTitle(null)}>
          <div className="modal-body story-form-stack" aria-live="polite">
            {mutation.pending ? (
              <p role="status">正在核对 PowerTokens 开户与授权…</p>
            ) : warning ? (
              <Notice tone="warning">{warning}</Notice>
            ) : message ? (
              <Notice tone="success">{message}</Notice>
            ) : (
              <Alert>{mutation.error}</Alert>
            )}
          </div>
          <div className="modal-footer">
            <Button onClick={() => setTitle(null)} disabled={mutation.pending}>
              关闭
            </Button>
            {mutation.error && (
              <Button variant="primary" onClick={reconcile} busy={mutation.pending}>
                重试核对
              </Button>
            )}
          </div>
        </Modal>
      )}
    </>
  );
}
