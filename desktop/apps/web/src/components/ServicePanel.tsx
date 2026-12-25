import { Button, Input, ModelInput, SelectControl, Textarea } from './ui';
import { Button as PrimitiveButton } from './ui/primitives/button';
import { useEffect, useRef, useState } from 'react';
import { ClipboardPaste, KeyRound, Save, Type, Image } from 'lucide-react';
import { ServiceDiagnostics } from './ServiceDiagnostics';
import type { ServiceSettings } from '../../../../contracts/publisher';
import { publisherApi } from '../api/publisher';
import type { PublisherState } from '../hooks/usePublisher';
import { ConfirmationDialog } from './ConfirmationDialog';
import { useDraftRegistration } from '../hooks/useDraftNavigation';
import { useTransientMessage } from '../hooks/useTransientMessage';

function editable(settings: ServiceSettings) {
  return {
    text_provider: settings.text_provider,
    ai_base_url: settings.ai_base_url,
    text_model: settings.text_model,
    image_model: settings.image_model,
  };
}
export function ServicePanel({
  settings,
  hasKey,
  state,
  reportDirty,
}: {
  settings: ServiceSettings;
  hasKey: boolean;
  state: PublisherState;
  reportDirty: (value: boolean) => void;
}) {
  const [draft, setDraft] = useState(() => editable(settings));
  const [key, setKey] = useState('');
  const [configuration, setConfiguration] = useState('');
  const [importing, setImporting] = useState(false);
  const [importAttempted, setImportAttempted] = useState(false);
  const [notice, setNotice] = useTransientMessage();
  const [diagnosticNotice, setDiagnosticNotice] = useTransientMessage();
  const [clearing, setClearing] = useState(false);
  const feedback = useRef<HTMLParagraphElement>(null);
  const wasBusy = useRef(state.busy);
  const baseline = JSON.stringify(editable(settings));
  const historical = settings.text_provider !== 'api';
  const changed = JSON.stringify(draft) !== baseline || key !== '';
  const addressChanged = draft.ai_base_url.trim() !== settings.ai_base_url.trim();
  const dirty = changed || configuration !== '';
  const taskBusy =
    state.snapshot?.jobs.some((j) => ['queued', 'running', 'waiting'].includes(j.state)) === true ||
    (state.snapshot?.account.workspace_provider === 'youtube'
      ? state.backgroundWork?.branding || state.backgroundWork?.tasks
      : settings.channel_branding?.state === 'running');
  const busy = state.busy || !!taskBusy;
  useEffect(() => {
    reportDirty(dirty);
    return () => reportDirty(false);
  }, [dirty, reportDirty]);
  useEffect(() => {
    // Background polling must not steal focus from another settings form.
    if (state.error && wasBusy.current) feedback.current?.focus();
    wasBusy.current = state.busy;
  }, [state.error, state.busy]);
  const update = <K extends keyof typeof draft>(field: K, value: (typeof draft)[K]) => {
    setDraft((current) => ({ ...current, [field]: value }));
    setNotice('');
    setDiagnosticNotice('');
    state.dismissError();
  };
  const save = async () => {
    setNotice('');
    setDiagnosticNotice('');
    const result = await state.perform(() => publisherApi.saveServices(draft, key));
    if (result.ok) {
      setDraft(editable(result.value));
      setKey('');
      setNotice('AI 服务配置已保存');
    }
    return result.ok;
  };
  useEffect(() => {
    if (!dirty) setDraft(editable(settings));
  }, [baseline]);
  useDraftRegistration(
    dirty,
    async () => {
      if (configuration) {
        setNotice('请先完成或取消配置导入。');
        return false;
      }
      return save();
    },
    () => {
      setDraft(editable(settings));
      setKey('');
      setConfiguration('');
      setImporting(false);
    },
  );
  const importConfiguration = async () => {
    if (!configuration.trim() || busy) return;
    const submitted = configuration;
    // The original import flow clears pasted credentials before making the request.
    setConfiguration('');
    setImportAttempted(true);
    setNotice('');
    const result = await state.perform(() => publisherApi.importAi(submitted));
    if (result.ok) {
      setDraft((current) => ({
        ...current,
        text_provider: result.value.text_provider,
        ai_base_url: result.value.ai_base_url,
        text_model: result.value.text_model,
        image_model: result.value.image_model,
      }));
      setKey('');
      setImporting(false);
      setNotice('配置已连接；实际生成结果需单独核验。');
    }
  };
  const checkAi = async () => {
    setDiagnosticNotice('');
    const result = await state.perform(publisherApi.checkAi);
    if (result.ok)
      setDiagnosticNotice(
        `AI 服务检测完成。文字${result.value.text.ok ? '可用' : '需处理'}，图片${result.value.image.ok ? '可用' : '需处理'}。`,
      );
  };
  const checkConnections = async () => {
    setDiagnosticNotice('');
    const result = await state.perform(publisherApi.checkServices);
    if (result.ok)
      setDiagnosticNotice(
        `连接检测完成，共 ${result.value.checks.length} 项，${result.value.checks.filter((check) => !check.ok).length} 项需处理。`,
      );
  };
  return (
    <section className="service-panel services-workspace" aria-label="AI 服务配置与诊断">
      {taskBusy && <p className="notice">请先暂停并等待任务结束，再修改服务配置。</p>}
      <div className="service-layout">
        <form
          noValidate
          onInvalidCapture={(event) => event.preventDefault()}
          className="service-settings-form"
          aria-label="AI 服务配置"
          onSubmit={(event) => {
            event.preventDefault();
            if (changed && !busy) void save();
          }}
        >
          <header className="service-sheet-header">
            <div className="service-section-title">
              <h2>AI 服务配置</h2>
            </div>
            <Button
              type="button"
              disabled={busy || changed}
              onClick={() => {
                state.dismissError();
                setConfiguration('');
                setImportAttempted(false);
                setImporting(true);
              }}
            >
              <ClipboardPaste size={16} aria-hidden="true" />
              {historical ? '为当前账号重新连接 AI 服务' : '粘贴管理台配置并连接'}
            </Button>
          </header>
          <div className="service-form-body">
            {changed && <p className="hint">请先保存或放弃下方配置修改，再导入管理台配置。</p>}
            <div className="service-form-sections">
              <fieldset
                disabled={busy}
                aria-labelledby="service-connection-heading"
                className={`service-connection-fields${historical ? ' is-historical' : ''}`}
              >
                <h3 id="service-connection-heading" className="service-group-title">
                  接入与凭据
                </h3>
                <div className="field service-provider-field">
                  <label htmlFor="text-provider">接入方式</label>
                  <SelectControl
                    disabled={busy}
                    id="text-provider"
                    aria-label="接入方式"
                    className="ui-input"
                    value={draft.text_provider}
                    onValueChange={(selectedValue) => {
                      const provider = selectedValue;
                      if (provider === 'api' || provider === 'local' || provider === 'platform') {
                        update('text_provider', provider);
                        setKey('');
                      }
                    }}
                    name="text-provider"
                    autoComplete="off"
                  >
                    {settings.text_provider === 'local' && (
                      <option value="local" disabled>
                        历史订阅文字直连（已停用）
                      </option>
                    )}
                    <option value="api">统一 API 服务</option>
                    {settings.text_provider === 'platform' && (
                      <option value="platform" disabled>
                        历史软件会话 AI（已停用）
                      </option>
                    )}
                  </SelectControl>
                  <p className="hint">
                    {draft.text_provider === 'api'
                      ? '文字与图片共用 API 地址和密钥，同时需要有效的软件发布授权。'
                      : draft.text_provider === 'platform'
                        ? '历史配置仅供回读。请明确选择 API 服务并保存访问密钥，软件登录不能替代密钥。'
                        : '原有订阅直连仅支持文字，不支持图片生成。软件账号模式不能共用本机个人订阅，请明确选择并连接自己的 AI 服务。'}
                  </p>
                </div>
                {historical && (
                  <p className="notice">
                    {settings.text_provider === 'local'
                      ? '历史订阅文字直连已停用。'
                      : '历史软件会话 AI 已停用。'}
                    旧任务、已完成素材和请求记录会保留；请为当前账号重新连接 AI
                    服务，成功后才切换配置。后续主动生成将使用新服务额度，旧生成结果未确认时请先核对。
                  </p>
                )}
                <div className="service-credentials" hidden={draft.text_provider !== 'api'}>
                  <div className="field">
                    <label htmlFor="ai-base">AI 服务地址</label>
                    <Input
                      id="ai-base"
                      className="ui-input"
                      value={draft.ai_base_url}
                      onChange={(e) => update('ai_base_url', e.target.value)}
                      spellCheck={false}
                      aria-describedby="ai-base-hint"
                      name="ai-base"
                      autoComplete="off"
                      type="url"
                    />
                    <p className="hint" id="ai-base-hint">
                      填写服务提供方给出的完整 API 地址。
                    </p>
                  </div>
                  <div className="field">
                    <div className="service-key-label">
                      <div className="service-key-heading">
                        <label htmlFor="ai-key">访问密钥</label>
                        <span className="service-key-status">{hasKey ? '已保存' : '待配置'}</span>
                      </div>
                      <PrimitiveButton
                        variant="link"
                        className="service-key-clear"
                        type="button"
                        disabled={dirty || !hasKey}
                        onClick={() => {
                          state.dismissError();
                          setClearing(true);
                        }}
                      >
                        清除 AI 密钥
                      </PrimitiveButton>
                    </div>
                    <Input
                      id="ai-key"
                      className="ui-input"
                      type="password"
                      autoComplete="off"
                      value={key}
                      onChange={(e) => {
                        setKey(e.target.value);
                        setNotice('');
                        setDiagnosticNotice('');
                        state.dismissError();
                      }}
                      placeholder={hasKey ? '已保存；留空保持现有密钥' : '输入服务访问密钥'}
                      aria-describedby="ai-key-hint"
                      name="ai-key"
                      spellCheck={false}
                    />
                    <p className="hint" id="ai-key-hint">
                      <KeyRound size={13} aria-hidden="true" />
                      Windows 加密保存。
                      {addressChanged && '地址已更改，请填写对应服务的新密钥。'}
                    </p>
                  </div>
                </div>
              </fieldset>
              <fieldset
                disabled={busy}
                aria-labelledby="service-model-heading"
                className="service-model-section"
              >
                <h3 id="service-model-heading" className="service-group-title">
                  生成模型
                </h3>
                <div className="form-grid service-model-grid">
                  <div className="field">
                    <label htmlFor="text-model">
                      <Type size={16} aria-hidden="true" />
                      文字模型
                    </label>
                    <ModelInput
                      disabled={busy}
                      id="text-model"
                      label="文字模型"
                      value={draft.text_model}
                      onValueChange={(value) => update('text_model', value)}
                      options={settings.diagnostics?.text_models ?? []}
                      describedBy="text-model-hint"
                    />
                    <p className="hint" id="text-model-hint">
                      用于简介处理与文案生成，AI重新生成素材需支持图片输入。
                    </p>
                  </div>
                  <div className="field" hidden={draft.text_provider === 'local'}>
                    <label htmlFor="image-model">
                      <Image size={16} aria-hidden="true" />
                      图片模型
                    </label>
                    <ModelInput
                      disabled={busy}
                      id="image-model"
                      label="图片模型"
                      value={draft.image_model}
                      onValueChange={(value) => update('image_model', value)}
                      options={settings.diagnostics?.image_models ?? []}
                      describedBy="image-model-hint"
                    />
                    <p className="hint" id="image-model-hint">
                      用于视频封面、频道头像与横幅。
                    </p>
                  </div>
                </div>
                {draft.text_provider === 'local' && (
                  <div className="field">
                    <Button
                      type="button"
                      onClick={() => void state.perform(publisherApi.openLocalAi)}
                    >
                      连接／查看 ChatGPT 订阅授权
                    </Button>
                    <p className="hint">
                      独立本机 AI 有单独入口；当前软件账号不能直接使用其他账号的个人授权。
                    </p>
                  </div>
                )}
              </fieldset>
            </div>
            {state.error && !importing && !clearing && (
              <p className="error" role="alert" tabIndex={-1} ref={feedback}>
                {state.error}
              </p>
            )}
          </div>
          <footer className="form-footer service-save-footer">
            <span role="status" aria-live="polite">
              {notice || (dirty ? '有尚未保存的服务配置' : '配置未修改')}
            </span>
            <div className="form-actions">
              {dirty && (
                <Button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setDraft(editable(settings));
                    setKey('');
                    setConfiguration('');
                    setNotice('');
                    setDiagnosticNotice('');
                    state.dismissError();
                  }}
                >
                  放弃服务修改
                </Button>
              )}
              <Button variant="primary" type="submit" disabled={!changed || busy}>
                <Save size={16} aria-hidden="true" />
                {state.busy ? '正在处理…' : '保存 AI 配置'}
              </Button>
            </div>
          </footer>
        </form>
        <ServiceDiagnostics
          settings={settings}
          busy={busy}
          dirty={dirty}
          authorizationWaiting={state.snapshot?.google_authorization?.waiting === true}
          announcement={diagnosticNotice}
          checkAi={() => void checkAi()}
          checkConnections={() => void checkConnections()}
        />
      </div>
      {importing && (
        <ConfirmationDialog
          title={historical ? '转换历史订阅配置' : '连接标题、简介和封面服务'}
          className="dialog-wide"
          icon={<ClipboardPaste size={20} aria-hidden="true" />}
          busy={busy}
          confirmLabel={historical ? '连接当前账号服务并切换' : '连接并读取模型'}
          confirmDisabled={!configuration.trim()}
          confirm={() => void importConfiguration()}
          cancel={() => {
            setConfiguration('');
            setImporting(false);
          }}
        >
          <div className="field">
            <label htmlFor="ai-configuration">管理台配置</label>
            <Textarea
              id="ai-configuration"
              rows={7}
              value={configuration}
              disabled={busy}
              onChange={(e) => setConfiguration(e.target.value)}
              placeholder="粘贴管理台复制的搬运软件配置…"
              autoComplete="off"
              spellCheck={false}
              name="ai-configuration"
            />
          </div>
          <p className="hint">连接后自动读取文字和图片模型，密钥使用 Windows 加密保存。</p>
          {historical && (
            <p className="notice">
              连接成功后切换到当前账号的统一 API
              服务。旧任务和请求记录保留，后续主动生成将使用新服务额度。请先核对旧生成结果；连接本身只读取模型，不会开始生成。
            </p>
          )}
          {importAttempted && state.error && (
            <p className="error" role="alert" tabIndex={-1} ref={feedback}>
              {state.error}
            </p>
          )}
        </ConfirmationDialog>
      )}
      {clearing && (
        <ConfirmationDialog
          title="清除 AI 密钥"
          icon={<KeyRound size={20} aria-hidden="true" />}
          busy={state.busy}
          cancel={() => setClearing(false)}
          confirmLabel="清除密钥"
          confirm={() =>
            void (async () => {
              if ((await state.perform(publisherApi.clearApiKey)).ok) setClearing(false);
            })()
          }
        >
          <p>清除本工作区保存的 AI 访问密钥，后续生成需要重新连接服务。</p>
          {state.error && (
            <p className="error" role="alert">
              {state.error}
            </p>
          )}
        </ConfirmationDialog>
      )}
    </section>
  );
}
