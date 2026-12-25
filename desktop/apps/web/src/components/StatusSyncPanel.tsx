import {
  Clock3,
  Info,
  ListVideo,
  Radio,
  RefreshCw,
  ShieldCheck,
  Users,
  Youtube,
} from 'lucide-react';
import type { ServiceSettings } from '../../../../contracts/publisher';
import { publisherApi } from '../api/publisher';
import type { PublisherState } from '../hooks/usePublisher';
import { CheckboxInput } from './ui';
import { Button as PrimitiveButton } from './ui/primitives/button';

const fields = [
  { icon: Users, label: '发布账号的授权状态', description: '查看发布账号当前的连接状态' },
  { icon: Youtube, label: '已连接的频道名称', description: '识别账号下的发布频道' },
  { icon: ListVideo, label: '本机任务数量', description: '汇总各处理状态的任务数量' },
];

export function StatusSyncPanel({
  settings,
  state,
}: {
  settings: ServiceSettings;
  state: PublisherState;
}) {
  return (
    <section className="channel-sync-card" aria-labelledby="sync-heading" aria-busy={state.busy}>
      <header className="channel-section-heading sync-heading">
        <div className="sync-heading-copy">
          <span className="sync-heading-icon">
            <Radio size={20} aria-hidden="true" />
          </span>
          <div>
            <h2 id="sync-heading">管理台状态同步</h2>
            <p>将发布账号与任务摘要同步到当前 AI 管理台。</p>
          </div>
        </div>
        <label className="sync-consent">
          <span className="sync-consent-copy">
            <strong>同步开关</strong>
            <small>{settings.google_status_sync ? '已开启' : '已关闭'}</small>
          </span>
          <span className="sync-switch">
            <CheckboxInput
              aria-label="允许向当前 AI 管理台同步状态"
              aria-describedby="sync-default"
              checked={settings.google_status_sync}
              disabled={state.busy}
              onChange={(event) => {
                const enabled = event.currentTarget.checked;
                void state.perform(() => publisherApi.syncGoogleStatus(enabled));
              }}
              name="google-status-sync"
            />
            <span className="sync-switch-track" aria-hidden="true" />
          </span>
        </label>
      </header>
      <div className="sync-overview">
        <div className="sync-scope">
          <h3>同步哪些信息</h3>
          <p id="sync-default">默认关闭，开启后仅同步以下状态摘要。</p>
          <ul className="sync-scope-list">
            {fields.map(({ icon: Icon, label, description }) => (
              <li key={label}>
                <Icon size={18} aria-hidden="true" />
                <div>
                  <strong>{label}</strong>
                  <span>{description}</span>
                </div>
              </li>
            ))}
          </ul>
        </div>
        <div className="sync-record">
          <h3>
            <Clock3 size={17} aria-hidden="true" />
            同步记录
          </h3>
          <dl className="channel-sync-facts">
            <div>
              <dt>最近成功同步</dt>
              <dd>
                {settings.google_status_synced_at
                  ? new Date(settings.google_status_synced_at * 1000).toLocaleString('zh-CN')
                  : '尚无成功同步记录'}
              </dd>
            </div>
          </dl>
          <div className="sync-feedback">
            <Info size={17} aria-hidden="true" />
            <div>
              <h4>当前反馈</h4>
              <p role="status" aria-atomic="true">
                {settings.google_status_notice ||
                  (settings.google_status_sync
                    ? '已开启同步，等待首次同步结果。'
                    : '尚未开启同步。')}
              </p>
            </div>
          </div>
          {state.error && (
            <p className="error" role="alert">
              {state.error}
            </p>
          )}
        </div>
      </div>
      <footer className="sync-actions">
        <p>
          <ShieldCheck size={17} aria-hidden="true" />
          <span>同步不会开始视频发布。目标频道和可见性仍由你确认。</span>
        </p>
        <PrimitiveButton
          variant="default"
          disabled={state.busy}
          onClick={() => void state.perform(() => publisherApi.syncGoogleStatus(null))}
        >
          <RefreshCw size={16} aria-hidden="true" />
          {state.busy ? '处理中…' : '立即同步状态'}
        </PrimitiveButton>
      </footer>
    </section>
  );
}
