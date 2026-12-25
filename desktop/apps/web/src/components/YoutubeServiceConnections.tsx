import { CircleAlert, Coins, KeyRound, Link2, RefreshCw, Save } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import type {
  AiChannel,
  AiChannelKeys,
  AiChannels,
  AiRole,
} from '../../../../contracts/ai-channels';
import type { ServiceSettings } from '../../../../contracts/publisher';
import { publisherApi } from '../api/publisher';
import {
  aiProviderDefaults,
  aiProviderNames,
  compatibleImageReference,
  customAiPresets,
} from '../domain/ai-providers';
import { useDraftRegistration } from '../hooks/useDraftNavigation';
import type { PublisherState } from '../hooks/usePublisher';
import {
  Button,
  Card,
  Field,
  ModelInput,
  Notice,
  PageHeader,
  Select,
  StatusLabel,
  TextField,
  Toggle,
} from './ui';

const platform: AiChannel = { preset: 'platform' };
const noKeys = { text: '', image: '' };
type ChannelKeys = typeof noKeys;
type Health = NonNullable<ServiceSettings['ai_health']>;

function configured(settings: ServiceSettings): AiChannels {
  return settings.ai_channels ?? { text: platform, image: platform };
}

function normalize(channel: AiChannel): AiChannel {
  if (channel.preset === 'platform') return platform;
  const { base_url, image_download_host, ...other } = channel;
  return {
    ...other,
    model: channel.model?.trim(),
    ...(!channel.share_text_key ? { base_url: base_url?.trim() } : {}),
    ...(image_download_host?.trim() ? { image_download_host: image_download_host.trim() } : {}),
  };
}

export function YoutubeServiceConnections({
  settings,
  publisher,
  reportDirty,
  checkingModels,
}: {
  settings: ServiceSettings;
  publisher: PublisherState;
  reportDirty: (dirty: boolean) => void;
  checkingModels: boolean;
}) {
  const [draft, setDraft] = useState(() => configured(settings));
  const [keys, setKeys] = useState<ChannelKeys>(noKeys);
  const [models, setModels] = useState<Partial<Record<AiRole, string[]>>>({});
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const saved = configured(settings);
  const baseline = JSON.stringify(saved);
  const changed = JSON.stringify(draft) !== baseline;
  const dirty = changed || Boolean(keys.text || keys.image);
  const scope = publisher.snapshot?.account.session_scope ?? undefined;
  const work = publisher.backgroundWork;
  const busy = publisher.busy || checkingModels || work?.branding === true || work?.tasks === true;

  useEffect(() => {
    reportDirty(dirty);
    return () => reportDirty(false);
  }, [dirty, reportDirty]);

  useEffect(() => {
    if (!dirty) setDraft(configured(settings));
  }, [baseline]);

  function reset() {
    setDraft(saved);
    setKeys(noKeys);
    setModels({});
    setMessage('');
    setError('');
  }

  async function save() {
    if (busy) return false;
    const channels = { text: normalize(draft.text), image: normalize(draft.image) };
    const submitted: AiChannelKeys = {};
    if (channels.text.preset !== 'platform' && keys.text) submitted.text = keys.text.trim();
    if (channels.image.preset !== 'platform' && !channels.image.share_text_key && keys.image)
      submitted.image = keys.image.trim();
    setMessage('');
    setError('');
    const result = await publisher.perform(
      () => publisherApi.saveServices({ ai_channels: channels }, '', submitted),
      setError,
      scope,
    );
    if (result.ok) {
      setDraft(configured(result.value));
      setKeys(noKeys);
      setMessage('服务连接已保存');
    }
    return result.ok;
  }

  useDraftRegistration(dirty, save, reset);

  function change(role: AiRole, next: AiChannel) {
    if (next.preset !== draft[role].preset || next.base_url !== draft[role].base_url) {
      setKeys((previous) => ({ ...previous, [role]: '' }));
      setModels((previous) => ({ ...previous, [role]: [] }));
    }
    setDraft((previous) => {
      const result = { ...previous, [role]: next };
      if (result.image.share_text_key && result.image.preset !== result.text.preset) {
        const preset = result.image.preset;
        result.image = {
          ...result.image,
          share_text_key: false,
          base_url: preset === 'platform' ? undefined : aiProviderDefaults[preset].base,
        };
      }
      return result;
    });
    setMessage('');
    setError('');
  }

  async function detect() {
    if (dirty || busy) return;
    setChecking(true);
    setError('');
    try {
      await publisher.perform(publisherApi.checkAi, setError, scope);
    } finally {
      setChecking(false);
    }
  }

  async function list(role: AiRole) {
    if (dirty || busy) return;
    setError('');
    setMessage('');
    const result = await publisher.perform(() => publisherApi.listAiModels(role), setError, scope);
    if (result.ok) {
      setModels((previous) => ({ ...previous, [role]: result.value }));
      setMessage(result.value.length ? '模型列表已更新' : '厂商未列出模型，可手动填写名称');
    }
  }

  return (
    <section className="youtube-ai-services" aria-label="模型服务">
      <PageHeader
        title="服务连接"
        description="分别设置标题文案与封面图片使用的 AI 服务"
        actions={
          <>
            <Button
              disabled={dirty || busy}
              busy={checking || checkingModels}
              onClick={() => void detect()}
            >
              <RefreshCw size={15} aria-hidden="true" />
              检测连接
            </Button>
            {dirty && (
              <>
                <Button disabled={busy} variant="ghost" onClick={reset}>
                  放弃修改
                </Button>
                <Button disabled={busy} variant="primary" onClick={() => void save()}>
                  <Save size={15} aria-hidden="true" />
                  保存配置
                </Button>
              </>
            )}
          </>
        }
      />
      {(message || error) && (
        <div role={error ? 'alert' : 'status'} aria-live="polite">
          {error ? <Notice tone="error">{error}</Notice> : <Notice>{message}</Notice>}
        </div>
      )}
      <div className="youtube-ai-grid">
        {(['text', 'image'] as const).map((role) => (
          <ChannelCard
            key={role}
            role={role}
            channel={draft[role]}
            canShare={draft.text.preset !== 'platform' && draft.image.preset === draft.text.preset}
            health={dirty ? undefined : settings.ai_health?.[role]}
            hasKey={
              draft[role].preset === saved[role].preset &&
              (draft[role].base_url ?? '') === (saved[role].base_url ?? '') &&
              draft[role].share_text_key === saved[role].share_text_key &&
              Boolean(settings.ai_channel_status?.[role].has_key)
            }
            keyValue={keys[role]}
            checking={checking || checkingModels}
            disabled={busy}
            listDisabled={dirty || busy || !settings.ai_channel_status?.[role].has_key}
            models={models[role] ?? []}
            change={(next) => change(role, next)}
            saveKey={(value) => {
              setKeys((previous) => ({ ...previous, [role]: value }));
              setError('');
              setMessage('');
            }}
            list={() => void list(role)}
          />
        ))}
      </div>
    </section>
  );
}

function ChannelCard({
  role,
  channel,
  canShare,
  health,
  hasKey,
  keyValue,
  checking,
  disabled,
  listDisabled,
  models,
  change,
  saveKey,
  list,
}: {
  role: AiRole;
  channel: AiChannel;
  canShare: boolean;
  health?: Health[AiRole];
  hasKey: boolean;
  keyValue: string;
  checking: boolean;
  disabled: boolean;
  listDisabled: boolean;
  models: string[];
  change: (next: AiChannel) => void;
  saveKey: (value: string) => void;
  list: () => void;
}) {
  const uid = useId();
  const isText = role === 'text';
  const label = isText ? '文字' : '封面';
  const preset = channel.preset;
  const custom = preset !== 'platform';
  const defaults = custom ? aiProviderDefaults[preset] : null;
  const shared = !isText && Boolean(channel.share_text_key);
  const needsReference = !isText && channel.image_protocol === 'edits';
  const explicitText = isText && (preset === 'volcengine_ark' || preset === 'openai_compatible');
  const unverified = health?.message.includes('模型权限未验证') === true;
  const status = checking
    ? '正在检测…'
    : unverified
      ? '模型权限未验证 · 可在任务中使用'
      : health?.ok
        ? '可用'
        : health
          ? '暂不可用'
          : '尚未检测';
  const update = (next: Partial<AiChannel>) => change({ ...channel, ...next });
  const choose = (next: string) => {
    const selection = customAiPresets.find((p) => p === next);
    if (!selection) return;
    const defaults = aiProviderDefaults[selection];
    change({ preset: selection, base_url: defaults.base, model: defaults[role][0] ?? '' });
  };

  return (
    <Card
      className={`youtube-ai-card youtube-ai-${role}`}
      title={isText ? '文字生成通道' : '封面图片通道'}
      description={isText ? '标题、简介、关键词和封面创意' : '16:9 视频发布封面'}
      actions={
        <div
          className="youtube-ai-status"
          role="status"
          aria-label={`${label}连接状态`}
          aria-live="polite"
        >
          <StatusLabel
            pending={checking}
            tone={health?.ok ? 'success' : unverified || health ? 'warning' : 'neutral'}
          >
            {status}
          </StatusLabel>
        </div>
      }
    >
      <Select
        label={`${label}服务来源`}
        value={custom ? 'custom' : 'platform'}
        disabled={disabled}
        onValueChange={(value) =>
          value === 'platform' ? change(platform) : choose(isText ? 'deepseek' : 'volcengine_ark')
        }
      >
        <option value="platform">平台内置 AI（推荐）</option>
        <option value="custom">{isText ? '自定义模型服务' : '自定义生图服务'}</option>
      </Select>
      <p className="hint youtube-ai-billing">
        {custom ? (
          <KeyRound size={14} aria-hidden="true" />
        ) : (
          <Coins size={14} aria-hidden="true" />
        )}
        {custom
          ? '使用自己的 API Key，由服务商计费，不扣平台积分。'
          : isText
            ? '自动配置，使用平台积分。'
            : '支持原海报重绘，使用平台积分。'}
      </p>
      {health && !health.ok && !unverified && !checking && (
        <p className="hint youtube-ai-health-note">
          <CircleAlert size={15} aria-hidden="true" />
          {health.message}
        </p>
      )}
      {custom && defaults && (
        <>
          <Select
            label={`${label}服务厂商`}
            value={preset}
            disabled={disabled}
            onValueChange={choose}
          >
            {customAiPresets
              .filter((provider) => isText || provider !== 'deepseek')
              .map((provider) => (
                <option key={provider} value={provider}>
                  {aiProviderNames[provider]}
                </option>
              ))}
          </Select>
          {!isText && canShare && (
            <Toggle
              label="复用文字通道的接口地址与 API Key"
              checked={shared}
              disabled={disabled}
              onChange={(event) => {
                const enabled = event.target.checked;
                saveKey('');
                update({ share_text_key: enabled, base_url: enabled ? undefined : defaults.base });
              }}
            />
          )}
          {!shared && (
            <>
              <TextField
                label={`${label} API 根地址`}
                icon={<Link2 size={15} />}
                type="url"
                value={channel.base_url ?? ''}
                spellCheck={false}
                disabled={disabled}
                onChange={(event) => update({ base_url: event.target.value })}
              />
              <TextField
                label={`${label} API Key`}
                icon={<KeyRound size={15} />}
                type="password"
                value={keyValue}
                placeholder={hasKey ? '已保存' : '待填写'}
                autoComplete="new-password"
                spellCheck={false}
                disabled={disabled}
                onChange={(event) => saveKey(event.target.value)}
              />
            </>
          )}
          <Field label={`${label}模型名称或接入点`} id={`${uid}-model`}>
            <div className="youtube-ai-model">
              <ModelInput
                id={`${uid}-model`}
                label={`${label}模型名称或接入点`}
                value={channel.model ?? ''}
                options={[...defaults[role], ...models]}
                disabled={disabled}
                onValueChange={(model) =>
                  update({
                    model,
                    ...(!isText && !compatibleImageReference({ ...channel, model })
                      ? { image_reference: false }
                      : {}),
                  })
                }
              />
              {!(preset === 'volcengine_ark' && channel.model?.startsWith('ep-')) && (
                <Button variant="ghost" disabled={listDisabled} onClick={list}>
                  拉取可用模型
                </Button>
              )}
            </div>
          </Field>
          {explicitText && (
            <>
              <Toggle
                label="让文字模型查看原海报"
                checked={channel.vision ?? false}
                disabled={disabled}
                onChange={(event) => update({ vision: event.target.checked })}
              />
              <Select
                label="结构化输出"
                value={channel.structured_output ?? 'json_object'}
                disabled={disabled}
                onValueChange={(value) =>
                  update({
                    structured_output: value === 'json_schema' ? 'json_schema' : 'json_object',
                  })
                }
              >
                <option value="json_object">JSON 对象</option>
                <option value="json_schema">JSON 结构约束</option>
              </Select>
            </>
          )}
          {!isText && preset === 'openai_compatible' && (
            <>
              <Select
                label="图片协议"
                value={channel.image_protocol ?? 'generations'}
                disabled={disabled}
                onValueChange={(value) =>
                  update(
                    value === 'edits'
                      ? { image_protocol: 'edits', image_reference: true }
                      : { image_protocol: 'generations' },
                  )
                }
              >
                <option value="generations">图片生成 JSON</option>
                <option value="edits">图片编辑 multipart</option>
              </Select>
              <TextField
                label="静态图片域名（可选）"
                hint="图片存放在 API 之外的 HTTPS 域名时填写。"
                value={channel.image_download_host ?? ''}
                spellCheck={false}
                disabled={disabled}
                onChange={(event) => update({ image_download_host: event.target.value })}
              />
            </>
          )}
          {!isText && (
            <Toggle
              label="发送原海报参考图"
              hint={
                needsReference
                  ? '图片编辑协议需要原海报。'
                  : !compatibleImageReference(channel)
                    ? '此型号支持文生图。'
                    : '关闭时根据封面创意生成图片。'
              }
              checked={channel.image_reference ?? false}
              disabled={disabled || needsReference || !compatibleImageReference(channel)}
              onChange={(event) => update({ image_reference: event.target.checked })}
            />
          )}
        </>
      )}
    </Card>
  );
}
