import {
  CheckCircle2,
  CircleHelp,
  CircleAlert,
  ScanLine,
  RefreshCw,
  History,
  ShieldCheck,
} from 'lucide-react';
import type { ServiceSettings } from '../../../../contracts/publisher';
import { Button } from './ui';

export function ServiceDiagnostics({
  settings,
  busy,
  dirty,
  authorizationWaiting,
  announcement,
  checkAi,
  checkConnections,
}: {
  settings: ServiceSettings;
  busy: boolean;
  dirty: boolean;
  authorizationWaiting: boolean;
  announcement: string;
  checkAi: () => void;
  checkConnections: () => void;
}) {
  const health = settings.ai_health;
  const diagnostics = settings.diagnostics;
  const generation = settings.ai_last_generation;
  const sharedMessage =
    health && health.text.message === health.image.message ? health.text.message : '';
  const groups: { names: string[]; ok: boolean; message: string }[] = [];
  for (const check of diagnostics?.checks ?? []) {
    const group = groups.find((item) => item.ok === check.ok && item.message === check.message);
    if (group) group.names.push(check.name);
    else groups.push({ names: [check.name], ok: check.ok, message: check.message });
  }
  return (
    <aside className="service-inspector" aria-label="服务检测与诊断">
      <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {announcement}
      </p>
      <section className="service-health-section" aria-labelledby="service-health-heading">
        <header className="service-diagnostic-header">
          <h2 id="service-health-heading">连接与生成状态</h2>
          <Button disabled={busy || dirty} onClick={checkAi}>
            <RefreshCw size={15} aria-hidden="true" />
            检测 AI 服务
          </Button>
        </header>
        <p className="hint service-check-hint">
          {dirty
            ? '请先保存配置修改，再检测已保存的服务。'
            : '配置保存、模型可见和实际生成分别核验；本次只读取模型信息，不会开始生成。'}
        </p>
        <div className="service-health-parts">
          {(['text', 'image'] as const).map((kind) => {
            const result = health?.[kind];
            const Icon = !result ? CircleHelp : result.ok ? CheckCircle2 : CircleAlert;
            return (
              <div className="service-health-part" key={kind}>
                <div className="service-result-heading">
                  <strong>{kind === 'text' ? '文字服务' : '图片服务'}</strong>
                  <span
                    className={`service-result-state ${!result ? '' : result.ok ? 'is-ok' : 'needs-action'}`}
                  >
                    <Icon size={14} aria-hidden="true" />
                    {!result ? '未检测' : result.ok ? '模型可见' : '需处理'}
                  </span>
                </div>
                {result && !sharedMessage && <p>{result.message}</p>}
              </div>
            );
          })}
        </div>
        {sharedMessage && <p className="service-shared-feedback">{sharedMessage}</p>}
        {!health && <p className="service-shared-feedback">尚未检测当前服务配置。</p>}
        {health && (
          <p className="service-checked-at">
            服务检测：
            <time dateTime={new Date(health.checked_at * 1000).toISOString()} translate="no">
              {new Date(health.checked_at * 1000).toLocaleString('zh-CN', { hour12: false })}
            </time>
          </p>
        )}
        <div className="service-generation-record">
          <History size={16} aria-hidden="true" />
          <div>
            <span>最近生成</span>
            <p>
              {generation
                ? `${generation.step === 'channel_profile' ? '频道名称与介绍' : generation.step === 'text' ? '文案' : '图片'}${generation.state === 'success' ? '已完成' : '未完成，请查看对应草稿或任务记录'}`
                : '尚无实际生成记录'}
            </p>
            {generation && (
              <small>
                <time dateTime={new Date(generation.at * 1000).toISOString()} translate="no">
                  {new Date(generation.at * 1000).toLocaleString('zh-CN', { hour12: false })}
                </time>
              </small>
            )}
          </div>
        </div>
      </section>
      <section className="service-diagnostic-section" aria-labelledby="diagnostic-heading">
        <header className="service-diagnostic-header">
          <h2 id="diagnostic-heading">连接检测结果</h2>
          <Button disabled={busy || dirty || authorizationWaiting} onClick={checkConnections}>
            <ScanLine size={16} aria-hidden="true" />
            检测连接与可用模型
          </Button>
        </header>
        <p className="hint">检查服务、可用模型及发布环境。</p>
        {authorizationWaiting && <p className="hint">请先完成或取消 Google 授权，再检测连接。</p>}
        {diagnostics ? (
          <>
            <p className="service-checked-at">
              检测时间：
              <time dateTime={new Date(diagnostics.checked_at * 1000).toISOString()} translate="no">
                {new Date(diagnostics.checked_at * 1000).toLocaleString('zh-CN', { hour12: false })}
              </time>
              <span className="service-check-count">
                <span translate="no">{diagnostics.checks.length}</span> 项检查
              </span>
            </p>
            <ul className="service-diagnostic-results">
              {groups.map((check) => (
                <li key={JSON.stringify(check.names)}>
                  <div className="service-result-heading">
                    <strong>{check.names.join('、')}</strong>
                    <span className={`service-result-state ${check.ok ? 'is-ok' : 'needs-action'}`}>
                      {check.ok ? (
                        <CheckCircle2 size={14} aria-hidden="true" />
                      ) : (
                        <CircleAlert size={14} aria-hidden="true" />
                      )}
                      {check.ok ? '已通过' : '需处理'}
                    </span>
                  </div>
                  <p>{check.message}</p>
                </li>
              ))}
            </ul>
            {diagnostics.checks.length === 0 && (
              <p className="service-shared-feedback">本次检测未返回检查项目，请重新检测。</p>
            )}
          </>
        ) : (
          <div className="service-diagnostics-empty">
            <ScanLine size={23} strokeWidth={1.5} aria-hidden="true" />
            <div>
              <strong>尚未检测连接</strong>
              <p>保存配置后检测，结果会显示在这里。</p>
            </div>
          </div>
        )}
        <p className="service-diagnostic-note">
          <ShieldCheck size={14} aria-hidden="true" />
          实际生成与发布结果，以对应任务记录为准。
        </p>
      </section>
    </aside>
  );
}
