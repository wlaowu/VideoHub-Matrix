import type { ServiceSettings } from '../../../../contracts/publisher';
import { Button, StatusLabel } from './ui';
import '../styles/ai-service-status.css';

export function AiServiceStatus({
  health,
  busy,
  check,
}: {
  health: ServiceSettings['ai_health'];
  busy: boolean;
  check: () => void;
}) {
  return (
    <section className="ai-service-status" aria-label="最近AI服务检测">
      <div>
        <strong>最近服务检测</strong>
        <span className="hint">
          {health && health.checked_at > 0
            ? new Date(health.checked_at * 1000).toLocaleString()
            : '尚未检测'}
        </span>
      </div>
      <div className="ai-service-status-parts">
        {(['text', 'image'] as const).map((kind) => (
          <StatusLabel
            key={kind}
            tone={
              !health || health.state === 'checking'
                ? 'neutral'
                : health[kind].ok
                  ? 'success'
                  : 'warning'
            }
          >
            {kind === 'text' ? '文字' : '图片'} ·{' '}
            {!health
              ? '未检测'
              : health.state === 'checking'
                ? '检测中'
                : health[kind].ok
                  ? '可用'
                  : '暂不可用'}
          </StatusLabel>
        ))}
        <Button variant="ghost" disabled={busy} onClick={check}>
          重新检测服务
        </Button>
      </div>
      <p className="hint">
        检测反映最近的连接与能力状态。进入 AI 步骤时会重新核对，执行结果保存在处理记录中。
      </p>
    </section>
  );
}
