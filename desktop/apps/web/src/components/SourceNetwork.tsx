import { useState } from 'react';
import { Activity, Globe2, Radio, Video } from 'lucide-react';
import type { PublisherSnapshot } from '../../../../contracts/publisher';
import type { Measurement } from '../../../../contracts/source-network';
import {
  comparePlayback,
  formatElapsed,
  probeRoute,
  probeStatus,
  sourceReasons,
} from '../domain/source-network';
import { useSourceNetwork } from '../hooks/useSourceNetwork';
import { Button, ConfirmationDialog, Select } from './ui';
import '../styles/source-network.css';

export function SourceNetworkButton({
  snapshot,
  disabled = false,
}: {
  snapshot?: PublisherSnapshot | null;
  disabled?: boolean;
}) {
  const scope = snapshot?.account.session_scope;
  if (!scope || !snapshot?.settings || snapshot.account.workspace_provider !== 'youtube')
    return null;
  return (
    <ScopedTrigger
      key={JSON.stringify([scope, snapshot.settings.proxy, disabled])}
      disabled={disabled}
      scope={scope}
    />
  );
}

function ScopedTrigger({ scope, disabled }: { scope: string; disabled: boolean }) {
  const [opened, setOpened] = useState(false);
  return (
    <>
      <Button
        type="button"
        className="source-network-trigger"
        disabled={disabled}
        onClick={() => setOpened(true)}
      >
        <Activity size={15} aria-hidden="true" />
        网络诊断
      </Button>
      {opened && !disabled && <NetworkDialog scope={scope} close={() => setOpened(false)} />}
    </>
  );
}

function BrowserCompare() {
  const [guest, setGuest] = useState('');
  const [account, setAccount] = useState('');
  const options = (
    <>
      <option value="">请选择结果</option>
      <option value="play">可以播放</option>
      <option value="challenge">要求验证</option>
      <option value="blocked">其他原因无法播放</option>
    </>
  );
  return (
    <details className="source-network-compare">
      <summary tabIndex={0}>浏览器同片对照</summary>
      <p>
        在同一网络下，用无痕未登录窗口和已登录窗口试播同一部有权观看的视频。尽量选择受阻原片，其他视频仅供参考。只在官网登录。
      </p>
      <div>
        <Select label="未登录窗口" value={guest} onValueChange={setGuest}>
          {options}
        </Select>
        <Select label="已登录窗口" value={account} onValueChange={setAccount}>
          {options}
        </Select>
      </div>
      <p role="status">
        {comparePlayback(guest, account) || '手动选择结果即可对照。关闭后清空，不读取浏览器数据。'}
      </p>
    </details>
  );
}

function ProbeRow({ egress = false, result }: { egress?: boolean; result?: Measurement }) {
  const info = result?.identity;
  const country =
    info?.country && new Intl.DisplayNames('zh-CN', { type: 'region' }).of(info.country);
  const Icon = egress ? Globe2 : Video;
  return (
    <div className="source-network-row">
      <Icon size={16} aria-hidden="true" />
      <div>
        <strong>{egress ? '检测站出口' : 'YouTube 连通性'}</strong>
        {result && (
          <span>
            {probeRoute[result.route]} · {formatElapsed(result.elapsed_ms)}
          </span>
        )}
      </div>
      <div className="source-network-value" data-state={result?.status}>
        {info ? (
          <>
            <strong className="ui-technical-text" translate="no">
              {info.ip}
            </strong>
            <span>{[country, info.org].filter(Boolean).join(' · ') || '归属信息暂不可用'}</span>
          </>
        ) : (
          <strong>{result ? probeStatus[result.status] : '未检测'}</strong>
        )}
      </div>
    </div>
  );
}

function NetworkDialog({ scope, close }: { scope: string; close: () => void }) {
  const { report, phase, error, probe, change } = useSourceNetwork(scope);
  const context = report?.context;
  const latest = context?.latest;
  const checks = report?.checks;
  const stage = { preflight: '筛选预检', metadata: '读取资料', download: '下载原视频' };
  const different =
    checks &&
    checks.egress.route !== checks.youtube.route &&
    ![checks.egress.route, checks.youtube.route].includes('unknown');
  return (
    <ConfirmationDialog
      title="片源网络诊断"
      className="source-network-dialog"
      busy={false}
      icon={<Activity size={20} aria-hidden="true" />}
      cancel={close}
      cancelLabel="关闭"
      extraActions={
        <Button
          variant="primary"
          disabled={phase === 'local'}
          busy={phase === 'testing'}
          busyLabel="正在检测…"
          onClick={probe}
        >
          <Radio size={15} aria-hidden="true" />
          {checks || error ? '重新检测' : '开始检测'}
        </Button>
      }
    >
      <section className="source-network-local" aria-label="本机下载器">
        <div>
          <span>当前工作区最近一次片源请求</span>
          <strong data-blocked={latest && latest.reason !== 'ok'}>
            {latest ? sourceReasons[latest.reason] : phase === 'local' ? '读取中…' : '暂无记录'}
          </strong>
        </div>
        {latest && (
          <p>
            {stage[latest.stage]} · {formatElapsed(latest.elapsed_ms)} ·{' '}
            {new Date(latest.at * 1000).toLocaleString('zh-CN', { hour12: false })}
          </p>
        )}
        {context && (
          <p>
            yt-dlp{' '}
            {context.downloader_version === 'unknown' ? '版本未知' : context.downloader_version} ·{' '}
            {context.network_hint}
          </p>
        )}
      </section>
      <div
        className="source-network-results"
        role="status"
        aria-live="polite"
        aria-busy={phase === 'testing'}
      >
        <ProbeRow egress result={checks?.egress} />
        <ProbeRow result={checks?.youtube} />
        {change && <p>检测站出口 IP {change}</p>}
        {different && <p>两个站点的检测路径不同，请核对代理分流规则。</p>}
      </div>
      <p className="source-network-hint">
        {checks
          ? 'IP 仅代表 ipinfo.io 看到的出口。YouTube 可能走其他线路，连通不代表视频可以播放。'
          : '点击检测将访问 ipinfo.io 和 YouTube，两站可见各自的出口 IP。不会发送片源、账号或 Cookie。'}
      </p>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      <BrowserCompare />
    </ConfirmationDialog>
  );
}
