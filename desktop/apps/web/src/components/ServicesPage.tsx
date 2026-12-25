import { PageHeader } from './PageHeader';
import type { PublisherState } from '../hooks/usePublisher';
import { ServicePanel } from './ServicePanel';
import { YoutubeServiceConnections } from './YoutubeServiceConnections';

export function ServicesPage({
  publisher,
  reportDirty,
  checkingModels = false,
}: {
  publisher: PublisherState;
  reportDirty: (value: boolean) => void;
  checkingModels?: boolean;
}) {
  const snapshot = publisher.snapshot;
  if (snapshot?.account.workspace_provider === 'youtube') {
    if (!snapshot.settings) return null;
    return (
      <YoutubeServiceConnections
        key={snapshot.account.session_scope ?? snapshot.account.profile_key ?? 'youtube'}
        settings={snapshot.settings}
        publisher={publisher}
        reportDirty={reportDirty}
        checkingModels={checkingModels}
      />
    );
  }
  return (
    <div className="services-page-stack">
      <PageHeader
        title="服务连接"
        description="模型网关与生成通道 · 配置文字与封面生成接口并核验服务连通状态"
      />
      {snapshot?.settings && (
        <ServicePanel
          settings={snapshot.settings}
          hasKey={snapshot.has_api_key}
          state={publisher}
          reportDirty={reportDirty}
        />
      )}
    </div>
  );
}
