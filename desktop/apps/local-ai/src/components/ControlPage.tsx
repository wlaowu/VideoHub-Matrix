import { SelectControl, Textarea } from '../../../web/src/components/ui';
import { Button as PrimitiveButton } from '../../../web/src/components/ui/primitives/button';
import { Cable, ShieldCheck } from 'lucide-react';
import { ConfirmationDialog } from '../../../web/src/components/ConfirmationDialog';
import { useControl } from '../hooks/useControl';
import { BrandLoadingMark } from '../../../web/src/components/BrandLockup';

export function ControlPage() {
  const control = useControl();
  const { status, busy } = control;
  const unavailable = !status || !!busy || status.busy;
  return (
    <main className="local-control">
      <header className="local-header">
        <div className="local-heading">
          <BrandLoadingMark active={false} />
          <div>
            <p className="breadcrumb">VideoHub / 本人本机 AI</p>
            <h1>连接你的 ChatGPT 订阅</h1>
            <p className="secondary">为本机软件生成标题、简介与创作文本。</p>
          </div>
        </div>
        <span className="local-badge">
          <ShieldCheck size={18} aria-hidden="true" />
          仅本机访问
        </span>
      </header>
      <div className="local-notice" role="status">
        {control.notice}
      </div>
      <section className="local-card local-connection" aria-labelledby="connection-heading">
        <div>
          <p className="breadcrumb">01 / 连接账号</p>
          <h2 id="connection-heading">
            {!status
              ? control.readState === 'loading'
                ? '正在读取本机状态…'
                : '本机状态暂不可用'
              : status.connected
                ? status.account_label || '已连接 ChatGPT'
                : '尚未连接 ChatGPT'}
          </h2>
          <p className="secondary">
            {!status
              ? '刷新本机状态后，再查看连接与授权情况。'
              : status.plan_enabled
                ? '仅调用当前账号可用的订阅模型；你可以随时断开连接。'
                : '在官方页面登录并授权使用套餐，软件不接触你的密码。'}
          </p>
          <p className="local-badge">
            {!status
              ? control.readState === 'loading'
                ? '正在读取状态'
                : '状态读取失败'
              : status.plan_enabled
                ? '已连接 · 使用 ChatGPT 套餐'
                : status?.connected
                  ? '尚未授予套餐权限'
                  : '等待授权'}{' '}
            · 不自动切换到 API 计费
          </p>
        </div>
        <div className="local-actions">
          <PrimitiveButton variant="default" disabled={unavailable} onClick={control.connect}>
            {busy === 'connect' ? '正在打开授权…' : 'Continue with ChatGPT'}
          </PrimitiveButton>
          <PrimitiveButton
            disabled={unavailable || !status?.connected}
            onClick={() => control.ask('disconnect')}
          >
            断开授权
          </PrimitiveButton>
          <PrimitiveButton disabled={!!busy} onClick={() => void control.refresh()}>
            刷新状态
          </PrimitiveButton>
        </div>
      </section>
      <div className="local-columns">
        <section className="local-card" aria-labelledby="generate-heading">
          <p className="breadcrumb">02 / 验证一次生成</p>
          <h2 id="generate-heading">先从一个小任务开始</h2>
          <label htmlFor="model">可用模型</label>
          <SelectControl
            id="model"
            aria-label="可用模型"
            value={control.model}
            disabled={unavailable || !control.models.length}
            onValueChange={(selectedValue) => control.setModel(selectedValue)}
            name="model"
            autoComplete="off"
          >
            {!control.models.length && (
              <option value="">
                {status?.plan_enabled ? '当前没有可用模型' : '连接账号后加载'}
              </option>
            )}
            {control.models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.display_name || model.id}
              </option>
            ))}
          </SelectControl>
          <label htmlFor="prompt">输入内容</label>
          <Textarea
            id="prompt"
            rows={6}
            value={control.prompt}
            disabled={!!busy}
            onChange={(event) => control.setPrompt(event.target.value)}
            name="prompt"
            autoComplete="off"
          />
          <div className="local-generation">
            <span className="secondary">执行会使用授权的 ChatGPT 套餐用量。</span>
            <PrimitiveButton
              variant="default"
              disabled={unavailable || !status?.plan_enabled || !control.model}
              onClick={control.generate}
            >
              {busy === 'generate' ? '正在生成…' : '生成文字'}
            </PrimitiveButton>
          </div>
          <pre className="local-output" aria-label="生成结果">
            {control.output}
          </pre>
          <p className="secondary" aria-live="polite">
            {control.usage}
          </p>
        </section>
        <section className="local-card" aria-labelledby="integration-heading">
          <p className="breadcrumb">03 / 接入你的软件</p>
          <h2 id="integration-heading">
            <Cable size={22} aria-hidden="true" /> 一套本机接口
          </h2>
          <p>Base URL</p>
          <code className="local-code">{status?.base_url ?? '等待本机服务确认'}</code>
          <p>接口 Key</p>
          <div className="local-key">
            <code aria-label="Key 已隐藏">••••••••••••••••</code>
            <PrimitiveButton disabled={!status || !!busy} onClick={control.copyKey}>
              复制 Key
            </PrimitiveButton>
          </div>
          <PrimitiveButton disabled={!status || !!busy} onClick={() => control.ask('rotate')}>
            重置本机 Key
          </PrimitiveButton>
          <dl>
            <dt>获取模型</dt>
            <dd>GET /v1/models</dd>
            <dt>生成文字</dt>
            <dd>POST /v1/responses</dd>
          </dl>
          <p className="secondary">
            此控制页验证文字订阅通道。图片能力以本机能力接口为准，独立启动时可启用订阅封面功能。
          </p>
          <p className="secondary">
            这个 Key 只用于访问你电脑上的接口。ChatGPT 授权令牌不会交给调用方。
          </p>
          <p>
            <a href="https://chatgpt.com/#settings" target="_blank" rel="noopener noreferrer">
              在 ChatGPT 查看用量与应用权限
            </a>
          </p>
        </section>
      </div>
      <footer className="secondary">
        本机服务运行时可用。达到套餐或应用限额会停止请求；如已在 ChatGPT 开启额外
        credits，按该账号设置执行。凭据由 Windows 加密保护。
      </footer>
      {control.confirmation && (
        <ConfirmationDialog
          title={control.confirmation === 'disconnect' ? '断开 ChatGPT 授权' : '重置本机 Key'}
          busy={!!busy}
          cancel={control.cancel}
          confirm={control.confirm}
        >
          <p>
            {control.confirmation === 'disconnect'
              ? '断开 ChatGPT 授权并清除本机令牌？'
              : '重置后，旧的本机接口 Key 将立即失效。继续？'}
          </p>
          {control.dialogError && (
            <p role="alert" className="error-message">
              {control.dialogError}
            </p>
          )}
        </ConfirmationDialog>
      )}
    </main>
  );
}
