import { createContext, useContext, useEffect, useRef, type ReactNode } from 'react';
import { usePublisherBilling, type PublisherBillingState } from '../hooks/usePublisherBilling';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import { Button as PrimitiveButton } from './ui/primitives/button';
const Context = createContext<{
  billing: PublisherBillingState;
  youtube: boolean;
  aiBase: string;
  exempt: boolean;
  openCenter: () => void;
} | null>(null);
export function useBillingCenter() {
  const value = useContext(Context);
  if (!value) throw new Error('积分中心上下文尚未就绪。');
  return value.billing;
}
export function PublisherBillingPrices({
  account,
  profile,
  ready,
  workspaceReady,
  capable,
  session,
  aiBase,
  exempt,
  openCenter,
  onBusyChange,
  snapshot,
  children,
}: {
  account: string;
  profile: string;
  ready: boolean;
  workspaceReady: boolean;
  capable: boolean;
  session: string;
  aiBase: string;
  exempt: boolean;
  openCenter: () => void;
  onBusyChange: (busy: boolean) => void;
  snapshot: PublisherSnapshot | null;
  children: ReactNode;
}) {
  const billing = usePublisherBilling(account, profile, ready, workspaceReady, capable, session);
  const activity = JSON.stringify([
    snapshot?.jobs.map((j) => [
      j.id,
      j.state,
      j.stage,
      j.history.length,
      j.publication?.revision,
      j.cleanup_approval,
    ]),
    snapshot?.account.workspace_provider !== 'youtube' &&
      snapshot?.settings?.channel_branding?.state,
    snapshot?.settings?.ai_last_generation,
    snapshot?.background_work.tasks,
    snapshot?.background_work.branding,
  ]);
  const previous = useRef(activity);
  useEffect(() => {
    if (previous.current !== activity) {
      previous.current = activity;
      billing.invalidate();
    }
  }, [activity]);
  useEffect(() => {
    onBusyChange(billing.mutationBusy);
    return () => onBusyChange(false);
  }, [billing.mutationBusy, onBusyChange]);
  return (
    <Context.Provider
      value={{
        billing,
        youtube: snapshot?.account.workspace_provider === 'youtube',
        aiBase,
        exempt,
        openCenter,
      }}
    >
      {children}
    </Context.Provider>
  );
}
const names = { title: '文案', cover: '封面', avatar: '头像', banner: '横幅' };
export function GenerationFee({
  operations,
  compact = false,
}: {
  operations: (keyof typeof names)[];
  compact?: boolean;
}) {
  const context = useContext(Context);
  if (context?.youtube)
    return <p className="hint publisher-generation-fee">费用由已配置的模型服务结算。</p>;
  const centerLink = context && (
    <PrimitiveButton
      type="button"
      variant="ghost"
      size="none"
      className="publisher-center-link"
      onClick={context.openCenter}
    >
      查看积分中心
    </PrimitiveButton>
  );
  const v = context
    ? {
        data: context.billing.config
          ? {
              tariff: context.billing.config,
            }
          : null,
        error: context.billing.statuses.config.error,
        aiBase: context.aiBase,
        exempt: context.exempt,
      }
    : { data: null, error: '', aiBase: '', exempt: false };
  if (!v.data)
    return (
      <p className="hint publisher-generation-fee">
        {v.error
          ? '平台价格暂未读取，可到积分中心重试；外部服务按各自规则计费。'
          : '正在读取平台生成价格…'}
        {centerLink}
      </p>
    );
  if (v.aiBase.replace(/\/+$/, '') !== v.data.tariff.managedAiBase)
    return (
      <p className="hint publisher-generation-fee">
        当前连接外部服务，不扣平台积分；服务费用以对应 API 为准。
        {centerLink}
      </p>
    );
  const c = v.data.tariff;
  return (
    <p className="hint publisher-generation-fee">
      {v.exempt
        ? '内部豁免，不扣平台积分'
        : c.mode === 'trial'
          ? '试算，不扣平台积分'
          : '新生成按成功成果计费'}
      ：
      {operations
        .map(
          (k) =>
            `${names[k]} ${c.prices[k] === null ? '未配置' : c.prices[k] === 0 ? '免费' : `${c.prices[k]} 积分/${k === 'title' ? '次' : '张'}`}`,
        )
        .join('；')}
      。
      {!compact && (
        <span className="publisher-billing-id" translate="no">
          版本 {c.version}
        </span>
      )}
      {centerLink}
    </p>
  );
}
