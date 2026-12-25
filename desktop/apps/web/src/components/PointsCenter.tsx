import { useLayoutEffect, useRef, type ReactNode, type Ref } from 'react';
import { RefreshCw } from 'lucide-react';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import { PageHeader } from './PageHeader';
import { Button } from './ui';
import { PublisherBilling } from './PublisherBilling';
import { useBillingCenter } from './PublisherBillingPrices';
import './publisher-billing.css';
export function PointsCenterLayout({
  root,
  refresh,
  refreshDisabled,
  children,
  description = '实时结算与消费账本 · 查看视频发布业务的积分余额、模型生成与订单记录',
}: {
  root?: Ref<HTMLDivElement>;
  refresh?: () => void;
  description?: string;
  refreshDisabled?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="points-center" ref={root}>
      <PageHeader
        title="积分中心"
        description={description}
        actions={
          refresh && (
            <Button disabled={refreshDisabled} onClick={refresh}>
              <RefreshCw size={15} aria-hidden="true" />
              刷新积分
            </Button>
          )
        }
      />
      {children}
    </div>
  );
}

export function PointsCenter({
  snapshot,
  openJob,
}: {
  snapshot: PublisherSnapshot;
  openJob: (id: string) => void;
}) {
  const billing = useBillingCenter();
  const root = useRef<HTMLDivElement>(null);
  const capable = snapshot.workspace_features.includes('publisher_billing_center_v1');
  const suspended = snapshot.account.access?.state === 'suspended';
  useLayoutEffect(() => {
    const main = root.current?.closest('main');
    let listening = false;
    const save = () => {
      if (main && listening) billing.scroll.current = main.scrollTop;
    };
    const frame = requestAnimationFrame(() => {
      // The shared hook installs its session generation in its mount effect first.
      if (capable) billing.enter();
      if (main) {
        main.scrollTop = billing.scroll.current;
        listening = true;
        main.addEventListener('scroll', save);
      }
    });
    return () => {
      cancelAnimationFrame(frame);
      save();
      main?.removeEventListener('scroll', save);
      billing.leave();
    };
  }, []);
  return (
    <PointsCenterLayout
      root={root}
      refresh={capable ? billing.refresh : undefined}
      refreshDisabled={billing.mutationBusy || suspended}
    >
      {suspended ? (
        <p className="notice" role="alert">
          当前视频发布业务账号已停用，请联系管理员后重新同步账号状态。
        </p>
      ) : capable ? (
        <PublisherBilling
          workspaceReady={snapshot.workspace_ready}
          exempt={snapshot.account.access?.operatorExempt === true}
          openJob={(id) => {
            if (snapshot.jobs.some((job) => job.id === id)) openJob(id);
          }}
          jobIds={snapshot.jobs.map((job) => job.id)}
          publicationJobs={Object.fromEntries(
            snapshot.jobs.flatMap((job) =>
              job.publication ? [[job.publication.draft_id, job.id]] : [],
            ),
          )}
        />
      ) : (
        <p className="notice">当前后台需更新后使用积分中心，请在任务安全停止后重开应用。</p>
      )}
    </PointsCenterLayout>
  );
}
